import { Router, type IRouter } from "express";
import multer from "multer";
import path from "path";
import fs from "fs";
import { requireAuth, type AuthRequest } from "../middlewares/auth";
import { db, mediaAssetsTable, listingsTable } from "@workspace/db";
import { and, eq, sql } from "drizzle-orm";
import { visionService } from "../lib/vision-service";

const router: IRouter = Router();

// In-memory storage for dev; production would use object storage
const uploadDir = path.join(process.cwd(), "uploads");
if (!fs.existsSync(uploadDir)) {
  fs.mkdirSync(uploadDir, { recursive: true });
}

const storage = multer.diskStorage({
  destination: (_req, _file, cb) => cb(null, uploadDir),
  filename: (_req, file, cb) => {
    const ext = path.extname(file.originalname);
    cb(null, `${crypto.randomUUID()}${ext}`);
  },
});

export const upload = multer({
  storage,
  limits: { fileSize: 20 * 1024 * 1024 }, // 20MB
  fileFilter: (_req, file, cb) => {
    const allowed = ["image/jpeg", "image/png", "image/webp", "application/pdf", "video/mp4", "video/quicktime"];
    if (allowed.includes(file.mimetype)) { cb(null, true); }
    else { cb(new Error("File type not allowed")); }
  },
});

// POST /upload — generic file upload; returns fileKey for use in compliance confirmations
router.post("/upload", requireAuth, upload.single("file"), async (req: AuthRequest, res): Promise<void> => {
  if (!req.file) {
    res.status(400).json({ error: "No file provided" });
    return;
  }

  const fileKey = req.file.filename;
  const fileUrl = `/api/files/${fileKey}`;

  req.log.info({ fileKey, size: req.file.size }, "File uploaded");
  res.json({ fileKey, url: fileUrl, originalName: req.file.originalname, size: req.file.size, mimeType: req.file.mimetype });
});

// POST /listings/:listingId/upload-photo — photo upload with VisionService analysis
router.post("/listings/:listingId/upload-photo", requireAuth, upload.single("file"), async (req: AuthRequest, res): Promise<void> => {
  const listingId = Array.isArray(req.params.listingId) ? req.params.listingId[0] : req.params.listingId;
  if (!req.file) { res.status(400).json({ error: "No file provided" }); return; }

  const [listing] = await db.select().from(listingsTable).where(eq(listingsTable.id, listingId));
  if (!listing || listing.sellerId !== req.userId) { res.status(403).json({ error: "Forbidden" }); return; }

  const fileKey = req.file.filename;
  const fileUrl = `/api/files/${fileKey}`;
  const roomLabel = req.body.roomLabel ?? null;

  // VisionService — analyse the photo via the active provider
  const visionResult = await visionService.analyzeListingPhoto(req.file.originalname, roomLabel);

  // Count existing photos to determine sort order
  const [countResult] = await db.select({ count: sql<number>`count(*)` }).from(mediaAssetsTable).where(
    and(eq(mediaAssetsTable.listingId, listingId), eq(mediaAssetsTable.assetType, "photo"))
  );
  const count = Number(countResult?.count ?? 0);
  const isFirst = count === 0;

  const [asset] = await db.insert(mediaAssetsTable).values({
    listingId,
    url: fileUrl,
    storageKey: fileKey,
    roomLabel,
    sortOrder: count,
    isCover: isFirst,
    visionTags: visionResult.tags,
    visionRoomType: visionResult.roomType,
    qualityFlag: visionResult.qualityFlag as any,
  }).returning();

  // Update listing photo count and cover URL
  await db.update(listingsTable).set({
    photoCount: count + 1,
    ...(isFirst ? { coverPhotoUrl: fileUrl } : {}),
  }).where(eq(listingsTable.id, listingId));

  res.status(201).json({
    id: asset.id, url: asset.url, roomLabel: asset.roomLabel ?? null,
    sortOrder: asset.sortOrder, isCover: asset.isCover,
    visionTags: asset.visionTags ?? [], visionRoomType: asset.visionRoomType ?? null,
    qualityFlag: asset.qualityFlag ?? null,
  });
});

// GET /files/:fileKey — serve uploaded files publicly (photos on live listings must be
// accessible to logged-out visitors; sensitive assets like compliance docs are served
// through separate authenticated routes, not this one)
router.get("/files/:fileKey", async (req, res): Promise<void> => {
  const fileKey = Array.isArray(req.params.fileKey) ? req.params.fileKey[0] : req.params.fileKey;
  const safeName = path.basename(fileKey);
  if (safeName !== fileKey || fileKey.includes("..")) {
    res.status(400).json({ error: "Invalid file key" }); return;
  }
  const filePath = path.join(uploadDir, safeName);
  if (!fs.existsSync(filePath)) {
    res.status(404).json({ error: "File not found" });
    return;
  }
  res.sendFile(filePath);
});

export default router;
