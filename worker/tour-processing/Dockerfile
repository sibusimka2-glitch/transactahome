# TransactaHome tour-processing worker — video → 3D Gaussian splat.
# Runs on RunPod serverless GPU endpoints (CUDA, RTX 40-series class).
#
# Based on the official nerfstudio image, which ships nerfstudio, COLMAP,
# ffmpeg and prebuilt gsplat CUDA kernels — resolving that dependency tree
# ourselves repeatedly broke pip. We only add the worker glue.
FROM ghcr.io/nerfstudio-project/nerfstudio:latest

USER root
ENV PIP_NO_CACHE_DIR=1

WORKDIR /worker
COPY requirements.txt .
# The base image exposes python3 but not a bare `pip` on PATH.
RUN python3 -m pip install --no-cache-dir -r requirements.txt

COPY ply_to_splat.py pipeline.py handler.py solve.py ./

CMD ["python", "-u", "handler.py"]
