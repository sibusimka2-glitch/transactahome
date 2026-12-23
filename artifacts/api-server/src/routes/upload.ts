import { Router, type IRouter } from "express";
import multer from "multer";
import path from "path";
import fs from "fs";
import { requireAuth, type AuthRequest } from "../middlewares/auth";
import {
  caseDocumentsTable,
  complianceItemsTable,
  db,
  mediaAssetsTable,
  listingsTable,
  verificationRecordsTable,
} from "@workspace/db";
import { and, eq, or, sql } from "drizzle-orm";
import { visionService } from "../lib/vision-service";
import { filePathFor, uploadDirectory } from "../lib/upload-storage";
import { persistUpload, ensureLocalCopy } from "../lib/object-storage";

const router: IRouter = Router();

// In-memory storage for dev; production would use object storage
const uploadDir = uploadDirectory;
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

const privateStorage = multer.diskStorage({
  destination: (_req, _file, cb) => cb(null, uploadDir),
  filename: (req, file, cb) => {
    const ext = path.extname(file.originalname);
    cb(null, `private_${(req as AuthRequest).userId}_${crypto.randomUUID()}${ext}`);
  },
});

const privateUpload = multer({
  storage: privateStorage,
  limits: { fileSize: 20 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    const allowed = ["image/jpeg", "image/png", "image/webp", "application/pdf", "video/mp4", "video/quicktime"];
    if (allowed.includes(file.mimetype)) { cb(null, true); }
    else { cb(new Error("File type not allowed")); }
  },
});

// POST /upload — sensitive/general documents are private from the moment they land.
router.post("/upload", requireAuth, privateUpload.single("file"), async (req: AuthRequest, res): Promise<void> => {
  if (!req.file) {
    res.status(400).json({ error: "No file provided" });
    return;
  }

  const fileKey = req.file.filename;
  const fileUrl = `/api/private-files/${fileKey}`;
  await persistUpload(fileKey);

  req.log.info({ fileKey, size: req.file.size }, "File uploaded");
  res.json({ fileKey, url: fileUrl, originalName: req.file.originalname, size: req.file.size, mimeType: req.file.mimetype });
});

// GET /private-files/:fileKey — owner-bound staging download. Once attached to a
// case, documents are downloaded through the case route and its role policy.
router.get("/private-files/:fileKey", requireAuth, async (req: AuthRequest, res): Promise<void> => {
  const fileKey = Array.isArray(req.params.fileKey) ? req.params.fileKey[0] : req.params.fileKey;
  const ownerPrefix = `private_${req.userId}_`;
  if (!fileKey.startsWith(ownerPrefix) && req.userRole !== "admin") {
    res.status(403).json({ error: "Access denied" });
    return;
  }

  const encryptedKey = `enc_${fileKey}`;
  const [attachedCaseDocument, attachedComplianceItem, attachedVerification] = await Promise.all([
    db.select({ id: caseDocumentsTable.id }).from(caseDocumentsTable).where(
      or(eq(caseDocumentsTable.storageKey, fileKey), eq(caseDocumentsTable.storageKey, encryptedKey)),
    ).limit(1),
    db.select({ id: complianceItemsTable.id }).from(complianceItemsTable)
      .where(eq(complianceItemsTable.documentId, fileKey)).limit(1),
    db.select({ id: verificationRecordsTable.id }).from(verificationRecordsTable).where(or(
      eq(verificationRecordsTable.idFileKey, encryptedKey),
      eq(verificationRecordsTable.selfieFileKey, encryptedKey),
      eq(verificationRecordsTable.proofFileKey, encryptedKey),
    )).limit(1),
  ]);
  if (attachedCaseDocument.length || attachedComplianceItem.length || attachedVerification.length) {
    res.status(404).json({ error: "File not found" });
    return;
  }

  let filePath: string;
  try {
    filePath = filePathFor(fileKey);
  } catch {
    res.status(400).json({ error: "Invalid file key" });
    return;
  }
  const localPath = await ensureLocalCopy(fileKey);
  if (!localPath) {
    res.status(404).json({ error: "File not found" });
    return;
  }
  res.sendFile(localPath);
});

// POST /listings/:listingId/upload-photo — photo upload with VisionService analysis
router.post("/listings/:listingId/upload-photo", requireAuth, upload.single("file"), async (req: AuthRequest, res): Promise<void> => {
  const listingId = Array.isArray(req.params.listingId) ? req.params.listingId[0] : req.params.listingId;
  if (!req.file) { res.status(400).json({ error: "No file provided" }); return; }

  const [listing] = await db.select().from(listingsTable).where(eq(listingsTable.id, listingId));
  if (!listing || listing.sellerId !== req.userId) { res.status(403).json({ error: "Forbidden" }); return; }

  const fileKey = req.file.filename;
  const fileUrl = `/api/files/${fileKey}`;
  await persistUpload(fileKey);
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
  // Public serving is allow-listed, rather than trying to enumerate every
  // sensitive table. This quarantines all legacy generic uploads by default.
  const [publicAsset] = await db
    .select({ id: mediaAssetsTable.id })
    .from(mediaAssetsTable)
    .where(eq(mediaAssetsTable.storageKey, fileKey))
    .limit(1);
  if (!publicAsset) {
    res.status(404).json({ error: "File not found" });
    return;
  }
  const localPath = await ensureLocalCopy(safeName);
  if (!localPath) {
    res.status(404).json({ error: "File not found" });
    return;
  }
  res.sendFile(localPath);
});

export default router;
