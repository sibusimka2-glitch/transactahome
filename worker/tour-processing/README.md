# Tour-processing worker — video → 3D Gaussian splat

Self-hosted replacement for commercial splatting APIs. A seller's walkthrough
video goes in; a `.splat` scene the web viewer can render comes out. Runs as a
RunPod **serverless GPU endpoint**, so it costs nothing while idle and roughly
R5–R15 of GPU time per room.

```
phone video ──▶ R2 bucket ──▶ this worker (GPU)
                               ffmpeg → COLMAP → splatfacto → .splat
                                          │
                 R2 bucket ◀── splat ─────┘
                 API callback: scene ready / failed
```

Only metadata touches the API server; video and splat move directly between
R2 and the GPU.

## One-time deployment

1. **Image** — pushed automatically by GitHub Actions
   (`.github/workflows/build-tour-worker.yml`) to
   `ghcr.io/sibusimka2-glitch/transactahome/tour-worker:latest`
   on any change under `worker/tour-processing/`. (First build: check the
   Actions tab; the CUDA image takes a while.) Make the package pullable by
   RunPod: GitHub → Packages → tour-worker → either set visibility to public,
   or add a registry credential in RunPod using a GitHub PAT with
   `read:packages`.

2. **RunPod endpoint** (runpod.io → Serverless → New Endpoint)
   - Image: the GHCR image above
   - GPU: RTX 4090 / L4 class, 1 worker max to start, idle timeout ~60 s
   - Container disk: ≥ 30 GB
   - Environment variables:
     | name | value |
     |---|---|
     | `R2_ACCOUNT_ID` | same as the API's |
     | `R2_ACCESS_KEY_ID` | same as the API's |
     | `R2_SECRET_ACCESS_KEY` | same as the API's |
     | `R2_BUCKET` | `transactahome` |
     | `TOUR_CALLBACK_SECRET` | long random string — must equal the API's |

3. **API (Render → Environment)** — add:
   | name | value |
   |---|---|
   | `RUNPOD_API_KEY` | from runpod.io → Settings → API Keys |
   | `RUNPOD_ENDPOINT_ID` | the endpoint's id |
   | `TOUR_CALLBACK_SECRET` | the same random string |

   With all three set, the API switches from the mock generator to this
   pipeline at next boot — no code change. Remove them to fall back to mock.

## Failure behaviour

- Pipeline failures carry seller-facing messages (shaky footage, too little
  overlap, blank walls) and flip the scene to `failed` with a re-upload prompt.
- The API only marks a scene `ready` after it can actually fetch the claimed
  splat from R2 (integrity check in `/api/tour3d/processing-callback`).
- The callback is authenticated by `TOUR_CALLBACK_SECRET`; without it the
  route answers 503, with a wrong secret 401.

## Tuning

- `maxIterations` (job input, default 15000): quality vs GPU minutes.
  30000 ≈ paper-quality, 7000 ≈ fast preview.
- `--num-frames-target` in `pipeline.py` (default 300): more frames help big
  rooms, cost COLMAP time.
- If pose-solving dominates runtime, build COLMAP with CUDA in the Dockerfile
  (apt's build is CPU-only) or switch to GLOMAP.

## Local test of the converter

`python ply_to_splat.py scene.ply scene.splat` — unit-tested in CI-less
fashion via the golden test in the repo history; the `.splat` format matches
what `SplatTourViewer` already renders.
