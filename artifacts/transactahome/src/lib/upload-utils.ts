/**
 * File upload utilities for the TransactaHome frontend.
 * Uses raw fetch (not the generated client) because multipart/form-data uploads
 * require FormData bodies that the OpenAPI-generated client does not handle.
 */

function getToken(): string | null {
  return localStorage.getItem("transactahome_token");
}

function authHeaders(): HeadersInit {
  const token = getToken();
  return token ? { Authorization: `Bearer ${token}` } : {};
}

// ─── Generic file upload ──────────────────────────────────────────────────────

export interface UploadResult {
  fileKey: string;
  url: string;
  originalName: string;
  size: number;
  mimeType: string;
}

/**
 * Upload any file to /api/upload.
 * Returns the fileKey needed to associate the file with a compliance item.
 */
export async function uploadFile(file: File): Promise<UploadResult> {
  const form = new FormData();
  form.append("file", file);

  const res = await fetch("/api/upload", {
    method: "POST",
    headers: authHeaders(),
    body: form,
  });

  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new Error((body as { error?: string }).error ?? `Upload failed (${res.status})`);
  }

  return res.json() as Promise<UploadResult>;
}

// ─── Listing photo upload ─────────────────────────────────────────────────────

export interface PhotoUploadResult {
  id: string;
  url: string;
  roomLabel: string | null;
  sortOrder: number;
  isCover: boolean;
  visionTags: string[];
  visionRoomType: string | null;
  qualityFlag: "ok" | "low_quality" | "duplicate" | null;
}

/**
 * Upload a listing photo to /api/listings/:id/upload-photo.
 * Triggers server-side vision analysis; returns the MediaAsset with suggested tags.
 */
export async function uploadListingPhoto(
  listingId: string,
  file: File,
  roomLabel?: string,
): Promise<PhotoUploadResult> {
  const form = new FormData();
  form.append("file", file);
  if (roomLabel) form.append("roomLabel", roomLabel);

  const res = await fetch(`/api/listings/${listingId}/upload-photo`, {
    method: "POST",
    headers: authHeaders(),
    body: form,
  });

  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new Error(
      (body as { error?: string }).error ?? `Photo upload failed (${res.status})`,
    );
  }

  return res.json() as Promise<PhotoUploadResult>;
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

/** Convert a ZAR string like "1 500 000" or "1500000" to cents */
export function zarStringToCents(value: string): number {
  const digits = value.replace(/[^0-9]/g, "");
  return digits ? parseInt(digits, 10) * 100 : 0;
}

/** Format cents as a ZAR display string (no "R" prefix) */
export function centsToZarString(cents: number): string {
  return Math.round(cents / 100).toLocaleString("en-ZA");
}

/** Parse a bare ZAR integer input (user types "1500000") to cents */
export function zarAmountToCents(zarAmount: number): number {
  return Math.round(zarAmount) * 100;
}
