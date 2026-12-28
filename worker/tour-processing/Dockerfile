# TransactaHome tour-processing worker — video → 3D Gaussian splat.
# Built for RunPod serverless GPU endpoints (CUDA 12.x, RTX 40-series class).
#
# Build is heavy (nerfstudio + gsplat CUDA kernels); it runs in GitHub Actions
# (.github/workflows/build-tour-worker.yml) and is pushed to GHCR — do not
# build it on the API host.
FROM runpod/pytorch:2.4.0-py3.11-cuda12.4.1-devel-ubuntu22.04

ENV DEBIAN_FRONTEND=noninteractive \
    PIP_NO_CACHE_DIR=1 \
    # Compile gsplat kernels for common serverless GPUs (Ampere→Ada) without
    # needing a GPU at image-build time.
    TORCH_CUDA_ARCH_LIST="8.0;8.6;8.9"

# ffmpeg for frame extraction; colmap for structure-from-motion.
# (apt colmap is CPU-only — fine with sequential matching on ordered video
# frames; swap in a CUDA build of COLMAP later if pose-solving dominates.)
RUN apt-get update && apt-get install -y --no-install-recommends \
      ffmpeg colmap git \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /worker
COPY requirements.txt .
RUN pip install -r requirements.txt

COPY ply_to_splat.py pipeline.py handler.py ./

CMD ["python", "-u", "handler.py"]
