"""Convert a 3D Gaussian Splatting .ply (as exported by nerfstudio/gsplat,
INRIA-format properties) into the compact antimatter15 .splat format that the
TransactaHome web viewer renders.

.splat layout — 32 bytes per splat:
  float32[3] position (x, y, z)
  float32[3] scale    (exp of the ply's log-scales)
  uint8[4]   color    (SH DC term * 0.2820948 + 0.5, alpha = sigmoid(opacity))
  uint8[4]   rotation (normalized quaternion * 128 + 128)

Splats are sorted by opacity-weighted volume, largest first, which lets the
viewer draw a reasonable image before the whole file streams in.
"""
from __future__ import annotations

import sys
from io import BufferedReader

import numpy as np
from plyfile import PlyData

SH_C0 = 0.28209479177387814


def ply_to_splat(ply_path: str, splat_path: str) -> int:
    ply = PlyData.read(ply_path)
    v = ply["vertex"].data

    n = len(v)
    if n == 0:
        raise ValueError("PLY contains no vertices")

    position = np.stack([v["x"], v["y"], v["z"]], axis=1).astype(np.float32)
    scales = np.exp(
        np.stack([v["scale_0"], v["scale_1"], v["scale_2"]], axis=1).astype(np.float32)
    )
    rot = np.stack([v["rot_0"], v["rot_1"], v["rot_2"], v["rot_3"]], axis=1).astype(np.float32)
    rot = rot / (np.linalg.norm(rot, axis=1, keepdims=True) + 1e-12)

    rgb = np.stack([v["f_dc_0"], v["f_dc_1"], v["f_dc_2"]], axis=1).astype(np.float32)
    rgb = np.clip(rgb * SH_C0 + 0.5, 0.0, 1.0)
    alpha = 1.0 / (1.0 + np.exp(-v["opacity"].astype(np.float32)))

    # Floater/needle cull. "Crystals" in the viewer are gaussians that are
    # nearly transparent, absurdly large, or extremely elongated; drop them
    # before export. Thresholds are relative to the scene so ordinary
    # gaussians survive: keep at least 90% of splats no matter what.
    max_axis = scales.max(axis=1)
    min_axis = scales.min(axis=1)
    med = float(np.median(max_axis)) + 1e-12
    elongation = max_axis / (min_axis + 1e-12)
    bad = (alpha < 0.04) | (max_axis > 20.0 * med) | ((elongation > 60.0) & (max_axis > 5.0 * med))
    if bad.mean() > 0.10:
        # Safety valve: only ever trim the worst 10%.
        score = (max_axis / med) + np.where(alpha < 0.04, 1e3, 0.0)
        cutoff = np.quantile(score[bad], 1.0 - 0.10 / max(bad.mean(), 1e-9))
        bad = bad & (score >= cutoff)
    if bad.any():
        keep = ~bad
        position, scales, rot, rgb, alpha = (
            position[keep], scales[keep], rot[keep], rgb[keep], alpha[keep]
        )
        print(f"[ply_to_splat] culled {int(bad.sum())} floater/needle splats "
              f"of {n} ({bad.mean():.1%})", flush=True)

    # Sort: biggest, most opaque splats first.
    volume = scales[:, 0] * scales[:, 1] * scales[:, 2]
    order = np.argsort(-(volume * alpha))

    position = position[order]
    scales = scales[order]
    rot = rot[order]
    rgb = rgb[order]
    alpha = alpha[order]

    color_u8 = np.concatenate(
        [np.round(rgb * 255.0), np.round(alpha[:, None] * 255.0)], axis=1
    ).clip(0, 255).astype(np.uint8)
    rot_u8 = np.round(rot * 128.0 + 128.0).clip(0, 255).astype(np.uint8)

    out = bytearray()
    pos_bytes = position.astype("<f4").tobytes()
    scale_bytes = scales.astype("<f4").tobytes()
    for i in range(len(position)):
        out += pos_bytes[i * 12 : i * 12 + 12]
        out += scale_bytes[i * 12 : i * 12 + 12]
        out += color_u8[i].tobytes()
        out += rot_u8[i].tobytes()

    with open(splat_path, "wb") as f:
        f.write(bytes(out))
    return len(position)


if __name__ == "__main__":
    if len(sys.argv) != 3:
        print("usage: ply_to_splat.py <in.ply> <out.splat>", file=sys.stderr)
        sys.exit(2)
    count = ply_to_splat(sys.argv[1], sys.argv[2])
    print(f"wrote {count} splats")
