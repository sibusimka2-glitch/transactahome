"""Video → Gaussian-splat pipeline.

Stages:
  1. ffmpeg      — extract sharp frames from the walkthrough video
  2. COLMAP      — recover per-frame camera poses (via ns-process-data)
  3. splatfacto  — train the 3D Gaussian splat (nerfstudio)
  4. export      — .ply, then convert to the viewer's .splat format

Runs inside the worker container; every stage logs progress and the caller
gets either the path to the finished .splat or a TourPipelineError whose
message is safe to show the seller.
"""
from __future__ import annotations

import glob
import json
import os
import shutil
import subprocess
import sys
import time
from pathlib import Path

from ply_to_splat import ply_to_splat

CAPTURE_ADVICE = (
    "Re-film in daylight with the curtains open and the TV off: walk slowly around the room, "
    "keep furniture and doorways in frame (not blank walls), and allow 60-90 seconds."
)


class TourPipelineError(Exception):
    """Failure with a seller-facing message."""


def _run(cmd: list[str], cwd: str | None = None, timeout: int = 3600) -> None:
    print(f"[pipeline] $ {' '.join(cmd)}", flush=True)
    started = time.time()
    proc = subprocess.run(cmd, cwd=cwd, timeout=timeout, capture_output=True, text=True)
    print(f"[pipeline] exited {proc.returncode} in {time.time() - started:.0f}s", flush=True)
    if proc.returncode != 0:
        tail = (proc.stdout + "\n" + proc.stderr)[-4000:]
        print(f"[pipeline] output tail:\n{tail}", flush=True)
        raise subprocess.CalledProcessError(proc.returncode, cmd, proc.stdout, proc.stderr)


def _probe_video(path: str) -> dict:
    # Keep the probe minimal: older ffprobe builds (like the one in the
    # nerfstudio base image) reject fancier -show_entries sections, and a
    # probe failure must never kill the job — it only loses HDR detection.
    # Rotation needs no probing: ffmpeg applies rotation metadata when
    # transcoding.
    try:
        out = subprocess.run(
            ["ffprobe", "-v", "error", "-select_streams", "v:0", "-show_entries",
             "stream=codec_name,width,height,color_transfer,pix_fmt",
             "-of", "json", path],
            capture_output=True, text=True, check=True,
        ).stdout
        streams = json.loads(out).get("streams", [])
        return streams[0] if streams else {}
    except Exception as exc:  # noqa: BLE001 — diagnostics only
        print(f"[pipeline] ffprobe failed ({exc}); continuing without probe", flush=True)
        return {}


def normalize_video(video_path: str, work: Path) -> str:
    """Transcode to canonical SDR h264 ≤1920px with rotation baked in."""
    info = _probe_video(video_path)
    transfer = (info.get("color_transfer") or "").lower()
    is_hdr = transfer in ("smpte2084", "arib-std-b67")  # PQ / HLG
    w, h = int(info.get("width") or 0), int(info.get("height") or 0)
    print(f"[pipeline] input video: codec={info.get('codec_name')} {w}x{h} "
          f"pix_fmt={info.get('pix_fmt')} transfer={transfer or 'sdr'}", flush=True)

    out_path = str(work / "normalized.mp4")
    filters = []
    if is_hdr:
        # Tone-map HDR to SDR so frame contrast survives extraction.
        filters.append(
            "zscale=t=linear:npl=100,format=gbrpf32le,zscale=p=bt709,"
            "tonemap=tonemap=hable:desat=0,zscale=t=bt709:m=bt709:r=tv"
        )
    # Cap the long side at 1280 (keeps aspect, never upscales). Beyond
    # cost, this is a hard requirement: CPU feature extraction on ~320
    # frames of 1920px footage was OOM-killed in the serverless container,
    # while the identical footage at sub-1280px solves 100% of frames.
    filters.append("scale=w='min(1280,iw)':h='min(1280,ih)':force_original_aspect_ratio=decrease")
    filters.append("format=yuv420p")
    cmd = [
        "ffmpeg", "-y", "-v", "error", "-i", video_path,
        "-vf", ",".join(filters),
        "-r", "30", "-c:v", "libx264", "-preset", "fast", "-crf", "18",
        "-an", out_path,
    ]
    try:
        subprocess.run(cmd, check=True, capture_output=True, text=True)
    except subprocess.CalledProcessError as exc:
        print(f"[pipeline] normalize (full) failed: {exc.stderr[-300:]}", flush=True)
        if is_hdr:
            # The tone-mapping chain needs ffmpeg's zscale filter; without it,
            # still fix codec/rotation/size — that alone rescues most inputs.
            cmd[cmd.index("-vf") + 1] = ",".join(filters[1:])
            try:
                subprocess.run(cmd, check=True, capture_output=True, text=True)
                print("[pipeline] normalized without tone-mapping", flush=True)
                return out_path
            except subprocess.CalledProcessError as exc2:
                print(f"[pipeline] normalize (basic) failed too: {exc2.stderr[-300:]}", flush=True)
        # Normalisation is a robustness step — fall back to the original
        # rather than failing the whole job over an exotic input.
        return video_path
    print(f"[pipeline] normalized → {out_path} ({os.path.getsize(out_path)} bytes)", flush=True)
    return out_path


def _camera_path(data_dir: Path, train_dir: Path, max_samples: int = 24) -> list[dict]:
    """Sampled filming-camera poses in the exported splat's coordinate space.

    transforms.json holds each registered frame's camera-to-world matrix in
    COLMAP/nerfstudio input space; dataparser_transforms.json holds the
    transform + scale nerfstudio applied before training, which is also the
    space ns-export writes the .ply in. A splat only renders correctly from
    viewpoints near the real camera path, so the viewer needs these poses.
    Returns [{"p": [x,y,z], "f": [fx,fy,fz]}, ...] (position, unit forward).
    Best-effort: any failure returns [] rather than failing the job.
    """
    try:
        import numpy as np

        with open(data_dir / "transforms.json") as fh:
            frames = json.load(fh).get("frames", [])
        if not frames:
            return []
        dp_files = sorted(glob.glob(str(train_dir / "**" / "dataparser_transforms.json"), recursive=True))
        if not dp_files:
            return []
        with open(dp_files[-1]) as fh:
            dp = json.load(fh)
        T = np.array(dp["transform"], dtype=np.float64)  # 3x4
        scale = float(dp["scale"])

        frames = sorted(frames, key=lambda f: f.get("file_path", ""))
        step = max(1, len(frames) // max_samples)
        path = []
        for fr in frames[::step][:max_samples]:
            c2w = np.array(fr["transform_matrix"], dtype=np.float64)  # 4x4, OpenGL
            pos = scale * (T[:, :3] @ c2w[:3, 3] + T[:, 3])
            # OpenGL camera looks down -Z; rotate into export space.
            fwd = T[:, :3] @ (-c2w[:3, 2])
            norm = np.linalg.norm(fwd)
            if norm < 1e-9 or not np.isfinite(pos).all():
                continue
            fwd = fwd / norm
            path.append({
                "p": [round(float(v), 4) for v in pos],
                "f": [round(float(v), 4) for v in fwd],
            })
        return path
    except Exception as exc:  # noqa: BLE001 — never fail the job over this
        print(f"[pipeline] camera path extraction failed: {exc}", flush=True)
        return []


def process_video(
    video_path: str,
    work_dir: str,
    *,
    max_iterations: int = 15000,
    num_frames_target: int = 300,
) -> tuple[str, dict]:
    """Run the full pipeline. Returns (path of the generated .splat, stats dict)."""
    work = Path(work_dir)
    data_dir = work / "data"
    train_dir = work / "train"
    data_dir.mkdir(parents=True, exist_ok=True)

    # 0. Normalise the video into a canonical form before anything touches it.
    # Phone originals are often HEVC, 10-bit HDR (arib-std-b67/smpte2084) or
    # carry rotation metadata — any of which leaves the extracted frames
    # washed out or mis-rotated and starves feature matching (seen in prod:
    # the same capture solved 100% of frames once transcoded, <25% raw).
    video_path = normalize_video(video_path, work)

    # 1+2. Frame extraction + COLMAP via nerfstudio's wrapper. The sequential
    # matcher exploits the fact that walkthrough video frames are ordered.
    # --no-gpu: run COLMAP's SIFT + matching on CPU. GPU SIFT inside the
    # serverless container silently produced near-zero registrations
    # (2/319 frames in prod) on footage that CPU solving registers 100%,
    # so trade ~10 min of extra CPU time for correct geometry.
    base_cmd = [
        "ns-process-data", "video",
        "--data", video_path,
        "--output-dir", str(data_dir),
        "--num-frames-target", str(num_frames_target),
        "--matching-method", "sequential",
    ]
    try:
        try:
            _run(base_cmd + ["--no-gpu"], timeout=5400)
        except subprocess.CalledProcessError as error:
            stderr = (error.stderr or "") + (error.stdout or "")
            if "unrecognized" not in stderr and "no-gpu" not in stderr:
                raise
            # Older/newer nerfstudio without the flag: run with defaults.
            print("[pipeline] --no-gpu not supported; retrying with defaults", flush=True)
            _run(base_cmd, timeout=5400)
    except subprocess.CalledProcessError as error:
        raise TourPipelineError(
            "We couldn't map the camera's path through this video. Film a slower, steadier "
            "walkthrough with good lighting and plenty of overlap between views, then re-upload."
        ) from error

    # COLMAP can succeed overall while registering too few frames for a usable
    # scene — catch that before burning GPU time on training. The images/ dir
    # holds every EXTRACTED frame; only transforms.json lists the frames whose
    # camera pose was actually solved (registered).
    extracted = len(glob.glob(str(data_dir / "images" / "*")))
    transforms_path = data_dir / "transforms.json"
    registered = 0
    if transforms_path.exists():
        with open(transforms_path) as fh:
            registered = len(json.load(fh).get("frames", []))
    ratio = registered / extracted if extracted else 0.0
    print(f"[pipeline] frames: extracted={extracted} registered={registered} ({ratio:.0%})", flush=True)
    if registered < 40:
        raise TourPipelineError(
            "Too little of the video could be used to reconstruct the room. " + CAPTURE_ADVICE
        )
    if ratio < 0.4:
        raise TourPipelineError(
            "The camera's path could only be followed through part of the video — usually from "
            "turning too fast, blank walls filling the frame, or dim lighting. " + CAPTURE_ADVICE
        )

    # 3. Train the splat.
    try:
        _run([
            "ns-train", "splatfacto",
            "--data", str(data_dir),
            "--output-dir", str(train_dir),
            "--max-num-iterations", str(max_iterations),
            "--viewer.quit-on-train-completion", "True",
            "--pipeline.model.cull-alpha-thresh", "0.1",
            # Penalise needle-shaped gaussians — the "crystal" spikes that
            # otherwise litter indoor scenes with reflective surfaces.
            "--pipeline.model.use-scale-regularization", "True",
        ], timeout=5400)
    except subprocess.CalledProcessError as error:
        raise TourPipelineError(
            "Reconstruction failed while building the 3D scene. Please re-upload the room video; "
            "if it keeps failing, re-film with more light and a slower pace."
        ) from error

    configs = sorted(glob.glob(str(train_dir / "**" / "config.yml"), recursive=True))
    if not configs:
        raise TourPipelineError("Training produced no model output. Please re-upload the video.")

    # 4. Export .ply → convert to .splat.
    export_dir = work / "export"
    export_dir.mkdir(exist_ok=True)
    _run([
        "ns-export", "gaussian-splat",
        "--load-config", configs[-1],
        "--output-dir", str(export_dir),
    ], timeout=900)

    plys = sorted(glob.glob(str(export_dir / "*.ply")))
    if not plys:
        raise TourPipelineError("Export produced no scene file. Please re-upload the video.")

    splat_path = str(work / "scene.splat")
    count = ply_to_splat(plys[-1], splat_path)
    print(f"[pipeline] converted {count} splats → {splat_path}", flush=True)

    # A healthy room scan lands in the hundreds of thousands of gaussians.
    # Far below that, the tour renders as unrecognisable smears — refuse to
    # publish it and tell the seller how to reshoot instead.
    if count < 150_000:
        raise TourPipelineError(
            "The video didn't carry enough visual detail for a usable 3D tour. " + CAPTURE_ADVICE
        )

    camera_path = _camera_path(data_dir, train_dir)
    print(f"[pipeline] camera path: {len(camera_path)} poses", flush=True)

    stats = {
        "framesExtracted": extracted,
        "framesRegistered": registered,
        "registrationRatio": round(ratio, 2),
        "gaussians": count,
        "iterations": max_iterations,
        "cameraPath": camera_path,
    }
    return splat_path, stats


if __name__ == "__main__":
    if len(sys.argv) < 2:
        print("usage: pipeline.py <video> [workdir]", file=sys.stderr)
        sys.exit(2)
    out, stats = process_video(sys.argv[1], sys.argv[2] if len(sys.argv) > 2 else "/tmp/tour-work")
    print(out)
    print(json.dumps(stats))
