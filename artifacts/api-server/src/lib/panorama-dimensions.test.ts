import { describe, expect, it } from "vitest";
import { isEquirectangularPanorama, readImageDimensions } from "./panorama-dimensions";

describe("panorama dimensions", () => {
  it("reads PNG dimensions and accepts an approximately 2:1 panorama", () => {
    const png = Buffer.alloc(24);
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(png);
    png.writeUInt32BE(4000, 16);
    png.writeUInt32BE(2000, 20);

    const dimensions = readImageDimensions(png, "image/png");
    expect(dimensions).toEqual({ width: 4000, height: 2000 });
    expect(dimensions && isEquirectangularPanorama(dimensions)).toBe(true);
  });

  it("reads extended WebP dimensions", () => {
    const webp = Buffer.alloc(30);
    webp.write("RIFF", 0, "ascii");
    webp.write("WEBP", 8, "ascii");
    webp.write("VP8X", 12, "ascii");
    webp.writeUIntLE(4095, 24, 3);
    webp.writeUIntLE(2047, 27, 3);

    expect(readImageDimensions(webp, "image/webp")).toEqual({ width: 4096, height: 2048 });
  });

  it("rejects clearly flat images and unreadable files", () => {
    expect(isEquirectangularPanorama({ width: 1600, height: 1200 })).toBe(false);
    expect(readImageDimensions(Buffer.from("not an image"), "image/jpeg")).toBeNull();
  });
});