import { afterEach, describe, expect, it } from "vitest";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { deleteUploadedFile, uploadDirectory } from "./upload-storage";

const created: string[] = [];

afterEach(async () => {
  await Promise.all(created.splice(0).map(file => rm(file, { force: true })));
});

describe("uploaded-file cleanup", () => {
  it("accepts encrypted verification keys and removes the underlying file", async () => {
    await mkdir(uploadDirectory, { recursive: true });
    const file = path.join(uploadDirectory, `cleanup-${process.pid}.bin`);
    created.push(file);
    await writeFile(file, Buffer.from("sensitive identity data"));

    await expect(deleteUploadedFile(`enc_${path.basename(file)}`, { sensitive: true }))
      .resolves.toBe("deleted");
    await expect(readFile(file)).rejects.toMatchObject({ code: "ENOENT" });
  });

  it("treats an already missing file as a successful idempotent retry", async () => {
    await expect(deleteUploadedFile(`missing-${process.pid}.pdf`, { sensitive: true }))
      .resolves.toBe("already_missing");
  });

  it("rejects keys that could escape the upload directory", async () => {
    await expect(deleteUploadedFile("../identity.pdf", { sensitive: true }))
      .rejects.toThrow("Invalid storage key");
  });
});