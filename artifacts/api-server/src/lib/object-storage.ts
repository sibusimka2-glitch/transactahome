/**
 * Object storage for uploads (photos, tour videos, splat scenes, encrypted
 * KYC documents) backed by Cloudflare R2 — or any S3-compatible endpoint.
 *
 * Behaviour:
 * - Unconfigured (no R2_* env vars): every function is a no-op and the app
 *   behaves exactly as before, reading and writing the local uploads/ dir.
 *   Dev, tests and the mock pipeline are untouched.
 * - Configured: files written to uploads/ are mirrored to the bucket
 *   (persistUpload), and reads go through ensureLocalCopy, which re-downloads
 *   a file that is missing locally (e.g. after a redeploy wiped the
 *   container's ephemeral disk). The local directory acts as a cache.
 *
 * Configuration (Render → Environment):
 *   R2_ACCOUNT_ID        Cloudflare account id (forms the endpoint URL)
 *   R2_ACCESS_KEY_ID     R2 API token access key
 *   R2_SECRET_ACCESS_KEY R2 API token secret
 *   R2_BUCKET            bucket name, e.g. "transactahome"
 *   R2_ENDPOINT          optional endpoint override (used by tests against a
 *                        local S3 fake; defaults to the R2 endpoint)
 */
import { createWriteStream } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import { pipeline } from "node:stream/promises";
import type { Readable } from "node:stream";
import {
  S3Client,
  PutObjectCommand,
  GetObjectCommand,
  DeleteObjectCommand,
} from "@aws-sdk/client-s3";
import { filePathFor } from "./upload-storage";

interface StorageConfig {
  endpoint: string;
  accessKeyId: string;
  secretAccessKey: string;
  bucket: string;
}

function readConfig(): StorageConfig | null {
  const accountId = process.env.R2_ACCOUNT_ID;
  const accessKeyId = process.env.R2_ACCESS_KEY_ID;
  const secretAccessKey = process.env.R2_SECRET_ACCESS_KEY;
  const bucket = process.env.R2_BUCKET;
  const endpoint =
    process.env.R2_ENDPOINT ??
    (accountId ? `https://${accountId}.r2.cloudflarestorage.com` : undefined);
  if (!endpoint || !accessKeyId || !secretAccessKey || !bucket) return null;
  return { endpoint, accessKeyId, secretAccessKey, bucket };
}

let cached: { client: S3Client; bucket: string } | null | undefined;

function getStorage(): { client: S3Client; bucket: string } | null {
  if (cached !== undefined) return cached;
  const config = readConfig();
  if (!config) {
    cached = null;
    return cached;
  }
  cached = {
    bucket: config.bucket,
    client: new S3Client({
      region: "auto",
      endpoint: config.endpoint,
      forcePathStyle: true, // works for R2 and for local S3 fakes alike
      credentials: {
        accessKeyId: config.accessKeyId,
        secretAccessKey: config.secretAccessKey,
      },
    }),
  };
  return cached;
}

/** Test hook: forget the cached client so changed env vars take effect. */
export function resetObjectStorageForTests(): void {
  cached = undefined;
}

export function objectStorageEnabled(): boolean {
  return getStorage() !== null;
}

/** The bucket object key for a storage key ("enc_x.jpg" and "x.jpg" share a disk file and an object). */
function objectKeyFor(key: string): string {
  return path.basename(filePathFor(key));
}

/**
 * Mirror an arbitrary local file to the bucket under the given object key.
 * Throws on failure when storage is configured — a visible upload error
 * beats silently losing the file on the next deploy.
 */
export async function persistFileAt(objectKey: string, localPath: string): Promise<void> {
  const storage = getStorage();
  if (!storage) return;
  const body = await fs.readFile(localPath);
  await storage.client.send(
    new PutObjectCommand({ Bucket: storage.bucket, Key: objectKey, Body: body }),
  );
}

/**
 * Fetch the bucket copy of an object to the given local path when the local
 * file is missing. Returns true when the file exists locally afterwards.
 */
export async function ensureLocalFileAt(objectKey: string, localPath: string): Promise<boolean> {
  try {
    await fs.access(localPath);
    return true;
  } catch {
    // fall through to remote fetch
  }
  const storage = getStorage();
  if (!storage) return false;
  try {
    const result = await storage.client.send(
      new GetObjectCommand({ Bucket: storage.bucket, Key: objectKey }),
    );
    if (!result.Body) return false;
    const temporaryPath = `${localPath}.fetch-${process.pid}-${Date.now()}`;
    await pipeline(result.Body as Readable, createWriteStream(temporaryPath));
    await fs.rename(temporaryPath, localPath);
    return true;
  } catch {
    return false;
  }
}

/**
 * Mirror a locally written upload to the bucket. Call after any handler that
 * writes a file into uploads/.
 */
export async function persistUpload(key: string): Promise<void> {
  const storage = getStorage();
  if (!storage) return;
  await persistFileAt(objectKeyFor(key), filePathFor(key));
}

/**
 * Make sure the file for a storage key exists locally, fetching it from the
 * bucket if the local copy was lost. Returns the local path, or null when the
 * file exists neither locally nor remotely.
 */
export async function ensureLocalCopy(key: string): Promise<string | null> {
  const filePath = filePathFor(key);
  return (await ensureLocalFileAt(objectKeyFor(key), filePath)) ? filePath : null;
}

/**
 * Best-effort removal of the bucket copy. Local deletion (including the
 * zero-overwrite for sensitive files) is handled by deleteUploadedFile; the
 * bucket object is simply deleted — R2 encrypts at rest and keeps no
 * versions unless versioning is enabled.
 */
export async function deleteRemote(key: string): Promise<void> {
  const storage = getStorage();
  if (!storage) return;
  try {
    await storage.client.send(
      new DeleteObjectCommand({ Bucket: storage.bucket, Key: objectKeyFor(key) }),
    );
  } catch (error) {
    console.error(`object-storage: failed to delete remote copy of ${objectKeyFor(key)}:`, error);
  }
}
