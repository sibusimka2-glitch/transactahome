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

    # 1+2. Frame extraction + COLMAP via nerfstudio's wrapper. The sequential
    # matcher exploits the fact that walkthrough video frames are ordered.
    try:
        _run([
            "ns-process-data", "video",
            "--data", video_path,
            "--output-dir", str(data_dir),
            "--num-frames-target", str(num_frames_target),
            "--matching-method", "sequential",
        ], timeout=5400)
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

    stats = {
        "framesExtracted": extracted,
        "framesRegistered": registered,
        "registrationRatio": round(ratio, 2),
        "gaussians": count,
        "iterations": max_iterations,
    }
    return splat_path, stats


if __name__ == "__main__":
    if len(sys.argv) < 2:
        print("usage: pipeline.py <video> [workdir]", file=sys.stderr)
        sys.exit(2)
    out, stats = process_video(sys.argv[1], sys.argv[2] if len(sys.argv) > 2 else "/tmp/tour-work")
    print(out)
    print(json.dumps(stats))
