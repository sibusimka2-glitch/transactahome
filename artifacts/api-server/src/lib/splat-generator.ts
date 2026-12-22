/**
 * Synthetic Gaussian-splat scene generator.
 *
 * The mock TourProcessingProvider cannot run real video photogrammetry, but a
 * believable, navigable 3D room can be generated procedurally in the standard
 * antimatter15 .splat format (32 bytes per splat):
 *   position  3 × float32
 *   scale     3 × float32
 *   color     4 × uint8 (RGBA)
 *   rotation  4 × uint8 (unit quaternion, each component stored as c*128+128)
 *
 * The real provider (Luma AI or equivalent) replaces this file's output with a
 * reconstruction of the seller's actual video; the viewer is format-identical.
 */

type Splat = {
  x: number; y: number; z: number;
  sx: number; sy: number; sz: number;
  r: number; g: number; b: number; a: number;
};

/** Deterministic PRNG so the same scene id always yields the same room. */
function mulberry32(seed: number) {
  let t = seed >>> 0;
  return () => {
    t += 0x6d2b79f5;
    let x = Math.imul(t ^ (t >>> 15), 1 | t);
    x ^= x + Math.imul(x ^ (x >>> 7), 61 | x);
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
  };
}

function hashString(value: string): number {
  let hash = 2166136261;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

/** Fill an axis-aligned surface patch with gaussian splats. */
function patch(
  splats: Splat[], rand: () => number, count: number,
  x0: number, x1: number, y0: number, y1: number, z0: number, z1: number,
  color: [number, number, number], jitter = 0.02, size = 0.05,
  skip?: (x: number, y: number, z: number) => boolean,
) {
  for (let index = 0; index < count; index += 1) {
    const x = x0 + rand() * (x1 - x0);
    const y = y0 + rand() * (y1 - y0);
    const z = z0 + rand() * (z1 - z0);
    if (skip?.(x, y, z)) continue;
    const shade = 0.88 + rand() * 0.24;
    splats.push({
      x: x + (rand() - 0.5) * jitter,
      y: y + (rand() - 0.5) * jitter,
      z: z + (rand() - 0.5) * jitter,
      sx: size * (0.7 + rand() * 0.6), sy: size * (0.7 + rand() * 0.6), sz: size * (0.7 + rand() * 0.6),
      r: Math.min(255, color[0] * shade), g: Math.min(255, color[1] * shade), b: Math.min(255, color[2] * shade),
      a: 235 + Math.floor(rand() * 20),
    });
  }
}

/** A soft box (furniture) made of surface splats. */
function box(
  splats: Splat[], rand: () => number, density: number,
  cx: number, cy: number, cz: number, wx: number, wy: number, wz: number,
  color: [number, number, number],
) {
  const faces: Array<[number, number, number, number, number, number]> = [
    [cx - wx / 2, cx + wx / 2, cy + wy / 2, cy + wy / 2, cz - wz / 2, cz + wz / 2], // top
    [cx - wx / 2, cx + wx / 2, cy - wy / 2, cy + wy / 2, cz - wz / 2, cz - wz / 2], // front
    [cx - wx / 2, cx + wx / 2, cy - wy / 2, cy + wy / 2, cz + wz / 2, cz + wz / 2], // back
    [cx - wx / 2, cx - wx / 2, cy - wy / 2, cy + wy / 2, cz - wz / 2, cz + wz / 2], // left
    [cx + wx / 2, cx + wx / 2, cy - wy / 2, cy + wy / 2, cz - wz / 2, cz + wz / 2], // right
  ];
  for (const [x0, x1, y0, y1, z0, z1] of faces) {
    patch(splats, rand, density, x0, x1, y0, y1, z0, z1, color, 0.015, 0.04);
  }
}

const ROOM_PALETTES: Array<{
  wall: [number, number, number]; floor: [number, number, number]; accent: [number, number, number];
}> = [
  { wall: [226, 220, 208], floor: [148, 110, 78], accent: [84, 110, 148] },   // warm neutral + wood + blue
  { wall: [234, 230, 224], floor: [120, 120, 124], accent: [150, 96, 72] },   // light grey + concrete + rust
  { wall: [218, 224, 214], floor: [160, 128, 92], accent: [96, 128, 104] },   // sage + oak + green
];

/**
 * Generate a furnished rectangular room as a .splat binary.
 * Coordinate system: x right, y up (gsplat expects y-down; the viewer flips),
 * z into the scene. Room is centred on the origin at floor level y = 0.
 */
export function generateSyntheticRoomSplat(sceneId: string, roomName: string): Buffer {
  const seed = hashString(sceneId + roomName);
  const rand = mulberry32(seed);
  const palette = ROOM_PALETTES[seed % ROOM_PALETTES.length];

  const width = 4.2 + rand() * 1.6;   // x extent
  const depth = 3.6 + rand() * 1.8;   // z extent
  const height = 2.6;

  const splats: Splat[] = [];
  const hx = width / 2;
  const hz = depth / 2;

  // Floor and ceiling
  patch(splats, rand, 9000, -hx, hx, 0, 0, -hz, hz, palette.floor, 0.01, 0.055);
  patch(splats, rand, 5200, -hx, hx, height, height, -hz, hz, [242, 240, 236], 0.01, 0.07);

  // Window on the back wall: skip a glowing rectangle, add sky splats behind it
  const winX0 = -hx * 0.45, winX1 = hx * 0.45, winY0 = 0.9, winY1 = 2.1;
  patch(splats, rand, 6800, -hx, hx, 0, height, hz, hz, palette.wall, 0.01, 0.06,
    (x, y) => x > winX0 && x < winX1 && y > winY0 && y < winY1);
  patch(splats, rand, 2200, winX0, winX1, winY0, winY1, hz + 0.06, hz + 0.06, [196, 222, 244], 0.02, 0.09);

  // Remaining walls, with a door gap on the front wall
  const doorX0 = -hx * 0.25, doorX1 = hx * 0.1;
  patch(splats, rand, 6800, -hx, hx, 0, height, -hz, -hz, palette.wall, 0.01, 0.06,
    (x, y) => x > doorX0 && x < doorX1 && y < 2.05);
  patch(splats, rand, 6200, -hx, -hx, 0, height, -hz, hz, palette.wall, 0.01, 0.06);
  patch(splats, rand, 6200, hx, hx, 0, height, -hz, hz, palette.wall, 0.01, 0.06);

  // Skirting accent
  patch(splats, rand, 1400, -hx, hx, 0.02, 0.1, hz - 0.02, hz - 0.02, [255, 255, 255], 0.004, 0.03);
  patch(splats, rand, 1400, -hx, hx, 0.02, 0.1, -hz + 0.02, -hz + 0.02, [255, 255, 255], 0.004, 0.03);

  // Furniture by room type
  const nameKey = roomName.toLowerCase();
  if (nameKey.includes("bed")) {
    box(splats, rand, 1500, 0, 0.3, hz * 0.45, 1.9, 0.6, 2.1, [236, 236, 240]);           // bed
    box(splats, rand, 500, -1.4, 0.45, hz * 0.55, 0.5, 0.9, 0.45, palette.accent);        // side table
    box(splats, rand, 400, 1.4, 0.45, hz * 0.55, 0.5, 0.9, 0.45, palette.accent);
  } else if (nameKey.includes("kitchen")) {
    box(splats, rand, 1700, -hx * 0.6, 0.45, 0, 0.7, 0.9, depth * 0.7, [210, 210, 214]);  // counter run
    box(splats, rand, 900, hx * 0.4, 0.5, hz * 0.4, 1.3, 1.0, 0.7, palette.accent);       // island
  } else if (nameKey.includes("bath")) {
    box(splats, rand, 900, hx * 0.5, 0.3, hz * 0.3, 1.7, 0.55, 0.8, [244, 246, 248]);     // bath
    box(splats, rand, 500, -hx * 0.55, 0.45, hz * 0.4, 0.6, 0.85, 0.5, [238, 240, 244]);  // vanity
  } else if (nameKey.includes("garage")) {
    box(splats, rand, 1600, 0, 0.7, 0, 1.8, 1.4, 4.0, [96, 100, 108]);                    // car silhouette
  } else {
    box(splats, rand, 1600, 0, 0.35, hz * 0.3, 2.2, 0.7, 0.95, palette.accent);           // sofa
    box(splats, rand, 600, 0, 0.25, -hz * 0.15, 1.1, 0.4, 0.6, palette.floor);            // coffee table
    box(splats, rand, 500, hx * 0.55, 0.8, hz * 0.6, 0.4, 1.6, 0.4, [226, 214, 180]);     // lamp/plant
  }

  // Pack into the antimatter15 .splat binary (y is flipped: format is y-down)
  const buffer = Buffer.alloc(splats.length * 32);
  splats.forEach((splat, index) => {
    const offset = index * 32;
    buffer.writeFloatLE(splat.x, offset);
    buffer.writeFloatLE(-splat.y + height / 2, offset + 4); // flip y, centre vertically
    buffer.writeFloatLE(splat.z, offset + 8);
    buffer.writeFloatLE(splat.sx, offset + 12);
    buffer.writeFloatLE(splat.sy, offset + 16);
    buffer.writeFloatLE(splat.sz, offset + 20);
    buffer.writeUInt8(Math.round(splat.r), offset + 24);
    buffer.writeUInt8(Math.round(splat.g), offset + 25);
    buffer.writeUInt8(Math.round(splat.b), offset + 26);
    buffer.writeUInt8(Math.round(splat.a), offset + 27);
    // Identity rotation quaternion (w=1, x=y=z=0) in uint8 encoding
    buffer.writeUInt8(255, offset + 28);
    buffer.writeUInt8(128, offset + 29);
    buffer.writeUInt8(128, offset + 30);
    buffer.writeUInt8(128, offset + 31);
  });
  return buffer;
}
