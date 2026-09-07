import { constants } from "node:fs";
import { access, open, unlink } from "node:fs/promises";
import path from "node:path";

export const uploadDirectory = path.join(process.cwd(), "uploads");

export function isPrivateUploadOwnedBy(key: string, userId: string): boolean {
  return key.startsWith(`private_${userId}_`);
}

export function filePathFor(key: string): string {
  const decodedKey = key.startsWith("enc_") ? key.slice(4) : key;
  const safeName = path.basename(decodedKey);
  if (!safeName || safeName !== decodedKey || decodedKey.includes("..")) {
    throw new Error(`Invalid storage key: ${key}`);
  }
  return path.join(uploadDirectory, safeName);
}

export async function deleteUploadedFile(
  key: string,
  options: { sensitive: boolean },
): Promise<"deleted" | "already_missing"> {
  const filePath = filePathFor(key);
  try {
    await access(filePath, constants.F_OK);
  } catch {
    return "already_missing";
  }

  if (options.sensitive) {
    const file = await open(filePath, "r+");
    try {
      const { size } = await file.stat();
      const zeroes = Buffer.alloc(Math.min(size, 64 * 1024));
      let offset = 0;
      while (offset < size) {
        const length = Math.min(zeroes.length, size - offset);
        await file.write(zeroes, 0, length, offset);
        offset += length;
      }
      await file.sync();
    } finally {
      await file.close();
    }
  }

  await unlink(filePath);
  return "deleted";
}