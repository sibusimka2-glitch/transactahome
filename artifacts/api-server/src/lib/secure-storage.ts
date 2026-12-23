/**
 * At-rest encryption for sensitive uploads (identity documents, selfies,
 * proof of funds) — AES-256-GCM, per-file random IV, authenticated.
 *
 * POPIA requires appropriate technical measures for special personal
 * information; a filename prefix is not one. Encrypted files carry a magic
 * header so serving code can transparently decrypt for authorised readers.
 *
 * Key: VERIFICATION_ENCRYPTION_KEY (64 hex chars). In development a derived
 * fallback key is used and a warning logged — set a real key in production.
 */
import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { uploadDirectory, filePathFor } from "./upload-storage";
import { persistUpload, ensureLocalCopy } from "./object-storage";
import { logger } from "./logger";

const MAGIC = Buffer.from("THENC1"); // TransactaHome ENCrypted v1
const IV_LENGTH = 12;
const TAG_LENGTH = 16;

function encryptionKey(): Buffer {
  const fromEnv = process.env["VERIFICATION_ENCRYPTION_KEY"];
  if (fromEnv && /^[0-9a-fA-F]{64}$/.test(fromEnv)) {
    return Buffer.from(fromEnv, "hex");
  }
  if (fromEnv && fromEnv.length >= 32) {
    // Any strong random secret works: derive the 256-bit key from it. This
    // lets hosts auto-generate the env value with no human handling the key.
    return crypto.createHash("sha256").update(fromEnv).digest();
  }
  logger.warn("VERIFICATION_ENCRYPTION_KEY not set — using a development-only derived key");
  return crypto.createHash("sha256").update("transactahome-dev-only-key").digest();
}

export function encryptBuffer(plain: Buffer): Buffer {
  const iv = crypto.randomBytes(IV_LENGTH);
  const cipher = crypto.createCipheriv("aes-256-gcm", encryptionKey(), iv);
  const ciphertext = Buffer.concat([cipher.update(plain), cipher.final()]);
  return Buffer.concat([MAGIC, iv, cipher.getAuthTag(), ciphertext]);
}

export function isEncryptedBuffer(data: Buffer): boolean {
  return data.length > MAGIC.length + IV_LENGTH + TAG_LENGTH && data.subarray(0, MAGIC.length).equals(MAGIC);
}

export function decryptBuffer(data: Buffer): Buffer {
  if (!isEncryptedBuffer(data)) throw new Error("Not an encrypted payload");
  const iv = data.subarray(MAGIC.length, MAGIC.length + IV_LENGTH);
  const tag = data.subarray(MAGIC.length + IV_LENGTH, MAGIC.length + IV_LENGTH + TAG_LENGTH);
  const ciphertext = data.subarray(MAGIC.length + IV_LENGTH + TAG_LENGTH);
  const decipher = crypto.createDecipheriv("aes-256-gcm", encryptionKey(), iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(ciphertext), decipher.final()]);
}

/**
 * Encrypt an uploaded file in place (same storage key, encrypted content).
 * Idempotent: an already-encrypted file is left as is.
 */
export async function encryptUploadInPlace(fileKey: string): Promise<void> {
  const filePath = path.join(uploadDirectory, path.basename(fileKey));
  const plain = await fs.readFile(filePath);
  if (isEncryptedBuffer(plain)) return;
  await fs.writeFile(filePath, encryptBuffer(plain));
  // Overwrite the bucket copy too, so only ciphertext remains in object storage.
  await persistUpload(fileKey);
}

/** Read an upload, transparently decrypting when it is encrypted at rest. */
export async function readUploadDecrypted(fileKey: string): Promise<Buffer> {
  await ensureLocalCopy(fileKey);
  const data = await fs.readFile(filePathFor(fileKey));
  return isEncryptedBuffer(data) ? decryptBuffer(data) : data;
}
