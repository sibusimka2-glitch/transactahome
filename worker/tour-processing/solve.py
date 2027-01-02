"""Camera solving: video → frames → COLMAP (direct) → transforms.json.

Replaces ns-process-data's wrapper. Production showed the wrapper solving the
same video at 100% registration on one host and 1% on another; these are the
exact COLMAP settings that solved real capture footage 100% repeatedly on a
reference machine (CPU SIFT, OPENCV single camera, sequential matching with
overlap 15 and no loop detection), run directly so every knob is pinned, with
one automatic mapper retry because COLMAP's incremental mapper is not
deterministic across hosts.
"""
from __future__ import annotations

import glob
import json
import math
import shutil
import subprocess
from pathlib import Path

import numpy as np


def _run(cmd: list[str], timeout: int = 3600) -> None:
    print(f"[solve] $ {' '.join(cmd)}", flush=True)
    proc = subprocess.run(cmd, timeout=timeout, capture_output=True, text=True)
    if proc.returncode != 0:
        tail = (proc.stdout + "\n" + proc.stderr)[-2000:]
        print(f"[solve] output tail:\n{tail}", flush=True)
        raise subprocess.CalledProcessError(proc.returncode, cmd, proc.stdout, proc.stderr)


def _extract_frames(video_path: str, images_dir: Path, target: int) -> int:
    out = subprocess.run(
        ["ffprobe", "-v", "error", "-select_streams", "v:0", "-count_packets",
         "-show_entries", "stream=nb_read_packets", "-of", "csv=p=0", video_path],
        capture_output=True, text=True, check=True,
    ).stdout.strip()
    total = int(out or 0) or target
    spacing = max(1, total // target)
    images_dir.mkdir(parents=True, exist_ok=True)
    _run([
        "ffmpeg", "-y", "-v", "error", "-i", video_path,
        "-vf", f"select='not(mod(n\\,{spacing}))'", "-vsync", "vfr",
        "-q:v", "2", str(images_dir / "frame_%05d.jpg"),
    ], timeout=1800)
    return len(list(images_dir.glob("frame_*.jpg")))


def _qvec2rotmat(q: np.ndarray) -> np.ndarray:
    w, x, y, z = q
    return np.array([
        [1 - 2 * y * y - 2 * z * z, 2 * x * y - 2 * z * w, 2 * x * z + 2 * y * w],
        [2 * x * y + 2 * z * w, 1 - 2 * x * x - 2 * z * z, 2 * y * z - 2 * x * w],
        [2 * x * z - 2 * y * w, 2 * y * z + 2 * x * w, 1 - 2 * x * x - 2 * y * y],
    ])


def _registered_count(model_dir: Path) -> int:
    # images.bin opens with the number of registered images as a uint64.
    import struct

    path = model_dir / "images.bin"
    if not path.exists():
        return 0
    with open(path, "rb") as fh:
        return struct.unpack("<Q", fh.read(8))[0]


def _best_model(sparse_dir: Path) -> tuple[Path | None, int]:
    best, best_n = None, 0
    for model in sorted(sparse_dir.glob("*/")):
        if not (model / "images.bin").exists():
            continue
        n = _registered_count(model)
        if n > best_n:
            best, best_n = model, n
    return best, best_n


def _write_transforms(model_txt: Path, data_dir: Path) -> int:
    """cameras.txt + images.txt → nerfstudio transforms.json (same conversion
    ns-process-data performs: COLMAP w2c → c2w, flip y/z columns, swap x/y
    rows, negate z row)."""
    cam_line = next(
        line for line in (model_txt / "cameras.txt").read_text().splitlines()
        if line and not line.startswith("#")
    )
    parts = cam_line.split()
    model_name, width, height = parts[1], int(parts[2]), int(parts[3])
    params = [float(v) for v in parts[4:]]
    if model_name != "OPENCV":
        raise RuntimeError(f"unexpected camera model {model_name}")
    fl_x, fl_y, cx, cy, k1, k2, p1, p2 = params

    frames = []
    valid_names = {p.name for p in (data_dir / "images").glob("frame_*.jpg")}
    # images.txt alternates pose lines and 2D-point lines; identify pose
    # lines by their shape instead of position (a registered image with no
    # 2D points yields an empty line, which breaks blind alternation).
    lines = [
        line for line in (model_txt / "images.txt").read_text().splitlines()
        if line.strip() and not line.startswith("#")
    ]
    pose_lines = [
        line for line in lines
        if len(line.split()) == 10 and line.split()[9] in valid_names
    ]
    for pose_line in pose_lines:
        e = pose_line.split()
        qvec = np.array([float(v) for v in e[1:5]])
        tvec = np.array([float(v) for v in e[5:8]])
        name = e[9]
        rot = _qvec2rotmat(qvec)
        w2c = np.eye(4)
        w2c[:3, :3] = rot
        w2c[:3, 3] = tvec
        c2w = np.linalg.inv(w2c)
        c2w[0:3, 1:3] *= -1
        c2w = c2w[np.array([1, 0, 2, 3]), :]
        c2w[2, :] *= -1
        frames.append({
            "file_path": f"images/{name}",
            "transform_matrix": c2w.tolist(),
        })
    frames.sort(key=lambda f: f["file_path"])

    transforms = {
        "camera_model": "OPENCV",
        "fl_x": fl_x, "fl_y": fl_y, "cx": cx, "cy": cy,
        "w": width, "h": height,
        "k1": k1, "k2": k2, "p1": p1, "p2": p2,
        "frames": frames,
    }
    with open(data_dir / "transforms.json", "w") as fh:
        json.dump(transforms, fh, indent=2)
    return len(frames)


def solve_cameras(video_path: str, data_dir: Path, num_frames_target: int = 300) -> tuple[int, int]:
    """Extract frames and solve poses. Returns (extracted, registered);
    transforms.json and images/ land in data_dir for ns-train."""
    images_dir = data_dir / "images"
    extracted = _extract_frames(video_path, images_dir, num_frames_target)
    print(f"[solve] extracted {extracted} frames", flush=True)

    db_path = data_dir / "colmap.db"
    sparse_dir = data_dir / "sparse"

    _run([
        "colmap", "feature_extractor",
        "--database_path", str(db_path),
        "--image_path", str(images_dir),
        "--ImageReader.single_camera", "1",
        "--ImageReader.camera_model", "OPENCV",
        "--SiftExtraction.use_gpu", "0",
        "--SiftExtraction.num_threads", "4",
    ], timeout=3600)
    _run([
        "colmap", "sequential_matcher",
        "--database_path", str(db_path),
        "--SiftMatching.use_gpu", "0",
        "--SequentialMatching.overlap", "15",
        "--SequentialMatching.loop_detection", "0",
    ], timeout=3600)

    best, best_n = None, 0
    for attempt in (1, 2):
        if sparse_dir.exists():
            shutil.rmtree(sparse_dir)
        sparse_dir.mkdir(parents=True)
        _run([
            "colmap", "mapper",
            "--database_path", str(db_path),
            "--image_path", str(images_dir),
            "--output_path", str(sparse_dir),
            "--Mapper.num_threads", "4",
            # NOTE: deliberately NOT passing ba_global_function_tolerance.
            # nerfstudio's wrapper sets it to 1e-6 as a speed shortcut; with
            # it, this same video registered 45/160 — without it, 160/160.
        ], timeout=5400)
        best, best_n = _best_model(sparse_dir)
        print(f"[solve] mapper attempt {attempt}: best model registers {best_n}/{extracted}", flush=True)
        if extracted and best_n / extracted >= 0.6:
            break

    if not best or not best_n:
        return extracted, 0

    txt_dir = data_dir / "sparse_txt"
    if txt_dir.exists():
        shutil.rmtree(txt_dir)
    txt_dir.mkdir()
    _run([
        "colmap", "model_converter",
        "--input_path", str(best),
        "--output_path", str(txt_dir),
        "--output_type", "TXT",
    ], timeout=600)
    registered = _write_transforms(txt_dir, data_dir)
    return extracted, registered
