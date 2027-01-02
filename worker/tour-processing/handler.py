"""RunPod serverless handler for TransactaHome tour processing.

Job input (from SelfHostedTourProcessingProvider):
  {
    "sceneId":        tour scene row id,
    "videoKey":       object key of the walkthrough video in the R2 bucket,
    "callbackUrl":    e.g. https://transactahome.onrender.com/api/tour3d/processing-callback,
    "maxIterations":  optional training iteration override
  }

Worker environment (set on the RunPod endpoint, never in job input):
  R2_ACCOUNT_ID / R2_ACCESS_KEY_ID / R2_SECRET_ACCESS_KEY / R2_BUCKET
  (or R2_ENDPOINT override), TOUR_CALLBACK_SECRET

Flow: download video from R2 → run pipeline → upload tourscene_<id>.splat to
R2 → POST the callback so the API flips the scene to ready/failed. The splat
never travels through the API process; the callback is metadata only.
"""
from __future__ import annotations

import os
import shutil
import tempfile
import traceback
import urllib.request

import boto3
import runpod

from pipeline import TourPipelineError, process_video


def _s3():
    endpoint = os.environ.get("R2_ENDPOINT") or (
        f"https://{os.environ['R2_ACCOUNT_ID']}.r2.cloudflarestorage.com"
    )
    return boto3.client(
        "s3",
        endpoint_url=endpoint,
        aws_access_key_id=os.environ["R2_ACCESS_KEY_ID"],
        aws_secret_access_key=os.environ["R2_SECRET_ACCESS_KEY"],
        region_name="auto",
    )


def _callback(url: str, payload: dict) -> None:
    """POST the result to the API, patiently.

    The API runs on a free tier that sleeps when idle: the first request can
    take ~50s to wake it and may answer 502 from the gateway meanwhile. A
    lost callback leaves the scene stuck on "processing" forever, so retry
    with generous waits before giving up.
    """
    import json
    import time

    request = urllib.request.Request(
        url,
        data=json.dumps(payload).encode(),
        headers={
            "Content-Type": "application/json",
            "Authorization": f"Bearer {os.environ['TOUR_CALLBACK_SECRET']}",
        },
        method="POST",
    )
    attempts = 6
    for attempt in range(1, attempts + 1):
        try:
            with urllib.request.urlopen(request, timeout=75) as response:
                print(f"[handler] callback → {response.status} (attempt {attempt})", flush=True)
                return
        except Exception as exc:  # noqa: BLE001 — retried below
            print(f"[handler] callback attempt {attempt}/{attempts} failed: {exc}", flush=True)
            if attempt == attempts:
                raise
            time.sleep(20)


def handle(job):
    inp = job["input"]
    scene_id = inp["sceneId"]
    video_key = inp["videoKey"]
    callback_url = inp["callbackUrl"]
    bucket = os.environ["R2_BUCKET"]
    work = tempfile.mkdtemp(prefix=f"tour_{scene_id}_")

    try:
        s3 = _s3()
        video_path = os.path.join(work, "input-video")
        print(f"[handler] downloading {video_key}", flush=True)
        s3.download_file(bucket, video_key, video_path)

        splat_path, stats = process_video(
            video_path, work, max_iterations=int(inp.get("maxIterations", 30000))
        )

        splat_key = f"tourscene_{scene_id}.splat"
        print(f"[handler] uploading {splat_key} (stats: {stats})", flush=True)
        s3.upload_file(splat_path, bucket, splat_key)

        _callback(callback_url, {
            "sceneId": scene_id, "status": "ready", "splatFileKey": splat_key, "stats": stats,
        })
        return {"status": "ready", "splatFileKey": splat_key, "stats": stats}

    except TourPipelineError as error:
        _callback(callback_url, {"sceneId": scene_id, "status": "failed", "errorMessage": str(error)})
        return {"status": "failed", "error": str(error)}

    except Exception as error:  # noqa: BLE001 — anything else is an internal fault
        traceback.print_exc()
        message = "Processing hit an internal error. Please try re-uploading the room video."
        try:
            _callback(callback_url, {"sceneId": scene_id, "status": "failed", "errorMessage": message})
        except Exception:
            traceback.print_exc()
        return {"status": "failed", "error": f"{type(error).__name__}: {error}"}

    finally:
        shutil.rmtree(work, ignore_errors=True)


runpod.serverless.start({"handler": handle})
