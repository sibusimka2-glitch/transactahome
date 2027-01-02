import { Router, type IRouter } from "express";
import { and, eq, inArray, sql } from "drizzle-orm";
import { db, listingsTable, mediaAssetsTable, tourHotspotsTable, tourRoomsTable, tourScenesTable, tourViewsTable, usersTable } from "@workspace/db";
import { optionalAuth, requireAuth, type AuthRequest } from "../middlewares/auth";
import { upload } from "./upload";
import fs from "node:fs/promises";
import { timingSafeEqual } from "node:crypto";
import path from "node:path";
import multer from "multer";
import { isEquirectangularPanorama, readImageDimensions } from "../lib/panorama-dimensions";
import { uploadDirectory } from "../lib/upload-storage";
import { persistUpload, ensureLocalCopy, deleteRemote } from "../lib/object-storage";
import { tourProcessingProvider } from "../lib/tour-processing";

const router: IRouter = Router();

const param = (value: string | string[]) => Array.isArray(value) ? value[0] : value;

async function getListingForManagement(listingId: string, req: AuthRequest, res: import("express").Response) {
  const [listing] = await db.select().from(listingsTable).where(eq(listingsTable.id, listingId));
  if (!listing) {
    res.status(404).json({ error: "Listing not found" });
    return null;
  }
  if (listing.sellerId !== req.userId && req.userRole !== "admin") {
    res.status(403).json({ error: "Forbidden" });
    return null;
  }
  return listing;
}

async function refreshHasTour(listingId: string) {
  const [panoramaRooms] = await db.select({ count: sql<number>`count(*)` }).from(tourRoomsTable)
    .where(eq(tourRoomsTable.listingId, listingId));
  const [splatScenes] = await db.select({ count: sql<number>`count(*)` }).from(tourScenesTable)
    .where(eq(tourScenesTable.listingId, listingId));
  const hasTour = Number(panoramaRooms?.count ?? 0) > 0 || Number(splatScenes?.count ?? 0) > 0;
  await db.update(listingsTable).set({ hasTour }).where(eq(listingsTable.id, listingId));
}

async function tourPayload(listingId: string) {
  const rooms = await db.select({
    id: tourRoomsTable.id, name: tourRoomsTable.name, sortOrder: tourRoomsTable.sortOrder,
    isStart: tourRoomsTable.isStart, panoramaAssetId: tourRoomsTable.panoramaAssetId, panoramaUrl: mediaAssetsTable.url,
  }).from(tourRoomsTable)
    .innerJoin(mediaAssetsTable, eq(tourRoomsTable.panoramaAssetId, mediaAssetsTable.id))
    .where(eq(tourRoomsTable.listingId, listingId)).orderBy(tourRoomsTable.sortOrder);
  const roomIds = rooms.map(room => room.id);
  const hotspots = roomIds.length === 0 ? [] : await db.select().from(tourHotspotsTable)
    .where(inArray(tourHotspotsTable.roomId, roomIds));
  return {
    listingId,
    startRoomId: rooms.find(room => room.isStart)?.id ?? rooms[0]?.id ?? null,
    rooms: rooms.map(room => ({
      ...room,
      hotspots: hotspots.filter(hotspot =>
        hotspot.roomId === room.id && roomIds.includes(hotspot.targetRoomId)
      ).map(hotspot => ({
        id: hotspot.id, targetRoomId: hotspot.targetRoomId, yaw: hotspot.yaw, pitch: hotspot.pitch,
        label: hotspot.label ?? null,
      })),
    })),
  };
}

// Public tours are only available for live listings. Sellers and admins may
// inspect their own unpublished work through this same endpoint.
router.get("/listings/:listingId/tour", optionalAuth, async (req: AuthRequest, res): Promise<void> => {
  const listingId = param(req.params.listingId);
  const [listing] = await db.select().from(listingsTable).where(eq(listingsTable.id, listingId));
  if (!listing || !listing.hasTour || (listing.status !== "live" && listing.sellerId !== req.userId && req.userRole !== "admin")) {
    res.status(404).json({ error: "Tour not found" });
    return;
  }
  res.json(await tourPayload(listingId));
});

router.post("/listings/:listingId/tour/panorama", requireAuth, upload.single("file"), async (req: AuthRequest, res): Promise<void> => {
  const listingId = param(req.params.listingId);
  if (!await getListingForManagement(listingId, req, res)) return;
  if (!req.file) { res.status(400).json({ error: "No file provided" }); return; }
  if (!["image/jpeg", "image/png", "image/webp"].includes(req.file.mimetype)) {
    res.status(400).json({ error: "Panorama must be a JPEG, PNG, or WebP image" }); return;
  }
  const dimensions = readImageDimensions(await fs.readFile(req.file.path), req.file.mimetype);
  if (!dimensions || !isEquirectangularPanorama(dimensions)) {
    await fs.unlink(req.file.path).catch(() => undefined);
    res.status(400).json({
      error: dimensions
        ? `This image is ${dimensions.width}×${dimensions.height}. Choose an equirectangular panorama that is approximately twice as wide as it is tall (2:1).`
        : "Could not read this image. Choose a valid JPEG, PNG, or WebP panorama.",
    });
    return;
  }
  await persistUpload(req.file.filename);
  const [asset] = await db.insert(mediaAssetsTable).values({
    listingId, url: `/api/files/${req.file.filename}`, storageKey: req.file.filename,
    assetType: "panorama", roomLabel: req.body.roomLabel ?? null, isCover: false,
  }).returning();
  res.status(201).json({ id: asset.id, url: asset.url, assetType: asset.assetType });
});

router.post("/listings/:listingId/tour/rooms", requireAuth, async (req: AuthRequest, res): Promise<void> => {
  const listingId = param(req.params.listingId);
  if (!await getListingForManagement(listingId, req, res)) return;
  const { name, panoramaAssetId, sortOrder } = req.body;
  if (typeof name !== "string" || !name.trim() || typeof panoramaAssetId !== "string") {
    res.status(400).json({ error: "name and panoramaAssetId are required" }); return;
  }
  const [asset] = await db.select().from(mediaAssetsTable).where(and(
    eq(mediaAssetsTable.id, panoramaAssetId), eq(mediaAssetsTable.listingId, listingId), eq(mediaAssetsTable.assetType, "panorama"),
  ));
  if (!asset) { res.status(400).json({ error: "panoramaAssetId must be a panorama for this listing" }); return; }
  const room = await db.transaction(async tx => {
    await tx.execute(sql`SELECT id FROM listings WHERE id = ${listingId} FOR UPDATE`);
    const [existingStart] = await tx.select({ id: tourRoomsTable.id }).from(tourRoomsTable)
      .where(and(eq(tourRoomsTable.listingId, listingId), eq(tourRoomsTable.isStart, true))).limit(1);
    const [created] = await tx.insert(tourRoomsTable).values({
      listingId, panoramaAssetId, name: name.trim(), sortOrder: Number.isInteger(sortOrder) ? sortOrder : 0,
      isStart: !existingStart,
    }).returning();
    return created;
  });
  await refreshHasTour(listingId);
  res.status(201).json({ ...room, panoramaUrl: asset.url });
});

router.patch("/listings/:listingId/tour/rooms/:roomId", requireAuth, async (req: AuthRequest, res): Promise<void> => {
  const listingId = param(req.params.listingId), roomId = param(req.params.roomId);
  if (!await getListingForManagement(listingId, req, res)) return;
  const { name, sortOrder, isStart } = req.body;
  if (name !== undefined && (typeof name !== "string" || !name.trim())) { res.status(400).json({ error: "name must be non-empty" }); return; }
  if (sortOrder !== undefined && !Number.isInteger(sortOrder)) { res.status(400).json({ error: "sortOrder must be an integer" }); return; }
  if (isStart !== undefined && typeof isStart !== "boolean") { res.status(400).json({ error: "isStart must be a boolean" }); return; }
  if (isStart === false) {
    res.status(400).json({ error: "Choose another room as the start room instead" }); return;
  }
  const room = await db.transaction(async tx => {
    await tx.execute(sql`SELECT id FROM listings WHERE id = ${listingId} FOR UPDATE`);
    const [existing] = await tx.select({ id: tourRoomsTable.id }).from(tourRoomsTable)
      .where(and(eq(tourRoomsTable.id, roomId), eq(tourRoomsTable.listingId, listingId)));
    if (!existing) return null;
    if (isStart) {
      await tx.update(tourRoomsTable).set({ isStart: false }).where(eq(tourRoomsTable.listingId, listingId));
    }
    const [updated] = await tx.update(tourRoomsTable).set({
      ...(name !== undefined ? { name: name.trim() } : {}), ...(sortOrder !== undefined ? { sortOrder } : {}),
      ...(isStart ? { isStart: true } : {}),
    }).where(and(eq(tourRoomsTable.id, roomId), eq(tourRoomsTable.listingId, listingId))).returning();
    return updated;
  });
  if (!room) { res.status(404).json({ error: "Room not found" }); return; }
  res.json(room);
});

router.patch("/listings/:listingId/tour/rooms", requireAuth, async (req: AuthRequest, res): Promise<void> => {
  const listingId = param(req.params.listingId);
  if (!await getListingForManagement(listingId, req, res)) return;
  const { roomIds, startRoomId } = req.body;
  if (!Array.isArray(roomIds) || roomIds.some(id => typeof id !== "string") ||
      (startRoomId !== undefined && typeof startRoomId !== "string")) {
    res.status(400).json({ error: "roomIds must be an array and startRoomId must be a string" }); return;
  }
  const reordered = await db.transaction(async tx => {
    await tx.execute(sql`SELECT id FROM listings WHERE id = ${listingId} FOR UPDATE`);
    const existing = await tx.select({ id: tourRoomsTable.id }).from(tourRoomsTable)
      .where(eq(tourRoomsTable.listingId, listingId));
    if (existing.length !== roomIds.length || existing.some(room => !roomIds.includes(room.id)) ||
        (startRoomId && !roomIds.includes(startRoomId))) {
      return false;
    }
    await tx.update(tourRoomsTable).set({ isStart: false }).where(eq(tourRoomsTable.listingId, listingId));
    for (let index = 0; index < roomIds.length; index++) {
      const [updated] = await tx.update(tourRoomsTable).set({
        sortOrder: index,
        isStart: roomIds[index] === (startRoomId ?? roomIds[0]),
      }).where(and(eq(tourRoomsTable.id, roomIds[index]), eq(tourRoomsTable.listingId, listingId))).returning({ id: tourRoomsTable.id });
      if (!updated) throw new Error("Tour room changed during reorder");
    }
    return true;
  });
  if (!reordered) {
    res.status(400).json({ error: "roomIds and startRoomId must belong to this listing" }); return;
  }
  res.json(await tourPayload(listingId));
});

router.delete("/listings/:listingId/tour/rooms/:roomId", requireAuth, async (req: AuthRequest, res): Promise<void> => {
  const listingId = param(req.params.listingId), roomId = param(req.params.roomId);
  if (!await getListingForManagement(listingId, req, res)) return;
  const room = await db.transaction(async tx => {
    await tx.execute(sql`SELECT id FROM listings WHERE id = ${listingId} FOR UPDATE`);
    const [deleted] = await tx.delete(tourRoomsTable).where(and(eq(tourRoomsTable.id, roomId), eq(tourRoomsTable.listingId, listingId))).returning();
    if (deleted?.isStart) {
      const [next] = await tx.select().from(tourRoomsTable).where(eq(tourRoomsTable.listingId, listingId))
        .orderBy(tourRoomsTable.sortOrder).limit(1);
      if (next) await tx.update(tourRoomsTable).set({ isStart: true }).where(eq(tourRoomsTable.id, next.id));
    }
    return deleted;
  });
  if (!room) { res.status(404).json({ error: "Room not found" }); return; }
  await refreshHasTour(listingId);
  res.json({ success: true, message: "Tour room deleted" });
});

router.post("/listings/:listingId/tour/rooms/:roomId/hotspots", requireAuth, async (req: AuthRequest, res): Promise<void> => {
  const listingId = param(req.params.listingId), roomId = param(req.params.roomId);
  if (!await getListingForManagement(listingId, req, res)) return;
  const { targetRoomId, yaw, pitch, label } = req.body;
  if (typeof targetRoomId !== "string" || !Number.isFinite(yaw) || !Number.isFinite(pitch) || (label !== undefined && typeof label !== "string")) {
    res.status(400).json({ error: "targetRoomId, yaw, and pitch are required" }); return;
  }
  const hotspot = await db.transaction(async tx => {
    await tx.execute(sql`SELECT id FROM listings WHERE id = ${listingId} FOR UPDATE`);
    const rooms = await tx.select({ id: tourRoomsTable.id }).from(tourRoomsTable)
      .where(and(eq(tourRoomsTable.listingId, listingId), inArray(tourRoomsTable.id, [roomId, targetRoomId])));
    if (rooms.length !== 2) return null;
    const [created] = await tx.insert(tourHotspotsTable)
      .values({ roomId, targetRoomId, yaw, pitch, label: label ?? null }).returning();
    return created;
  });
  if (!hotspot) { res.status(400).json({ error: "Both rooms must belong to this listing" }); return; }
  res.status(201).json({ ...hotspot, label: hotspot.label ?? null });
});

router.patch("/listings/:listingId/tour/rooms/:roomId/hotspots/:hotspotId", requireAuth, async (req: AuthRequest, res): Promise<void> => {
  const listingId = param(req.params.listingId), roomId = param(req.params.roomId), hotspotId = param(req.params.hotspotId);
  if (!await getListingForManagement(listingId, req, res)) return;
  const { targetRoomId, yaw, pitch, label } = req.body;
  if (yaw !== undefined && !Number.isFinite(yaw) || pitch !== undefined && !Number.isFinite(pitch) ||
    label !== undefined && typeof label !== "string" || targetRoomId !== undefined && typeof targetRoomId !== "string") {
    res.status(400).json({ error: "Invalid hotspot update" }); return;
  }
  const result = await db.transaction(async tx => {
    await tx.execute(sql`SELECT id FROM listings WHERE id = ${listingId} FOR UPDATE`);
    if (targetRoomId !== undefined) {
      const [targetRoom] = await tx.select({ id: tourRoomsTable.id }).from(tourRoomsTable)
        .where(and(eq(tourRoomsTable.id, targetRoomId), eq(tourRoomsTable.listingId, listingId)));
      if (!targetRoom) return { invalidTarget: true, hotspot: null };
    }
    const [updated] = await tx.update(tourHotspotsTable).set({
      ...(targetRoomId !== undefined ? { targetRoomId } : {}), ...(yaw !== undefined ? { yaw } : {}),
      ...(pitch !== undefined ? { pitch } : {}), ...(label !== undefined ? { label } : {}),
    }).where(and(eq(tourHotspotsTable.id, hotspotId), eq(tourHotspotsTable.roomId, roomId),
      sql`EXISTS (SELECT 1 FROM tour_rooms WHERE tour_rooms.id = ${roomId} AND tour_rooms.listing_id = ${listingId})`)).returning();
    return { invalidTarget: false, hotspot: updated ?? null };
  });
  if (result.invalidTarget) { res.status(400).json({ error: "targetRoomId must belong to this listing" }); return; }
  if (!result.hotspot) { res.status(404).json({ error: "Hotspot not found" }); return; }
  const hotspot = result.hotspot;
  res.json({ ...hotspot, label: hotspot.label ?? null });
});

router.delete("/listings/:listingId/tour/rooms/:roomId/hotspots/:hotspotId", requireAuth, async (req: AuthRequest, res): Promise<void> => {
  const listingId = param(req.params.listingId), roomId = param(req.params.roomId), hotspotId = param(req.params.hotspotId);
  if (!await getListingForManagement(listingId, req, res)) return;
  const [hotspot] = await db.delete(tourHotspotsTable).where(and(eq(tourHotspotsTable.id, hotspotId), eq(tourHotspotsTable.roomId, roomId),
    sql`EXISTS (SELECT 1 FROM tour_rooms WHERE tour_rooms.id = ${roomId} AND tour_rooms.listing_id = ${listingId})`)).returning();
  if (!hotspot) { res.status(404).json({ error: "Hotspot not found" }); return; }
  res.json({ success: true, message: "Tour hotspot deleted" });
});

// ═══════════════════════════════════════════════════════════════════════════
// Video-sourced 3D tours (Gaussian splat pipeline)
//
// Seller uploads one walkthrough video per room → TourProcessingProvider turns
// it asynchronously into a navigable .splat scene → verified buyers (Tier 1+)
// walk the space freely in the browser. The splat file itself is only served
// through the gated endpoint below — never as a public static file.
// ═══════════════════════════════════════════════════════════════════════════

const videoStorage = multer.diskStorage({
  destination: (_req, _file, cb) => cb(null, uploadDirectory),
  filename: (_req, file, cb) => {
    const ext = path.extname(file.originalname) || ".mp4";
    cb(null, `tourvideo_${crypto.randomUUID()}${ext}`);
  },
});

const videoUpload = multer({
  storage: videoStorage,
  limits: { fileSize: 300 * 1024 * 1024 }, // 300MB — 2-4 min of 1080p walkthrough
  fileFilter: (_req, file, cb) => {
    const allowed = ["video/mp4", "video/quicktime", "video/webm"];
    if (allowed.includes(file.mimetype)) cb(null, true);
    else cb(new Error("Video must be MP4, MOV, or WebM"));
  },
});

/** Owner/admin always; buyers need a live listing and Tier 1 verification. */
async function canViewTour3d(listingId: string, req: AuthRequest):
  Promise<{ ok: true; listing: typeof listingsTable.$inferSelect } | { ok: false; status: number; error: string }> {
  const [listing] = await db.select().from(listingsTable).where(eq(listingsTable.id, listingId));
  if (!listing) return { ok: false, status: 404, error: "Listing not found" };
  const isOwner = listing.sellerId === req.userId || req.userRole === "admin";
  if (isOwner) return { ok: true, listing };
  if (listing.status !== "live") return { ok: false, status: 404, error: "Tour not found" };
  if ((req.userTier ?? 0) < 1) {
    return { ok: false, status: 403, error: "Complete identity verification to view the 3D tour." };
  }
  return { ok: true, listing };
}

function formatScene(scene: typeof tourScenesTable.$inferSelect) {
  return {
    id: scene.id,
    roomName: scene.roomName,
    sortOrder: scene.sortOrder,
    isStart: scene.isStart,
    status: scene.status,
    northHeading: scene.northHeading,
    cameraPath: scene.cameraPath ?? null,
    errorMessage: scene.errorMessage,
    splatUrl: scene.status === "ready" && scene.splatFileKey
      ? `/api/tour3d/scenes/${scene.id}/splat`
      : null,
    createdAt: scene.createdAt,
  };
}

// POST /listings/:listingId/tour3d/videos — seller uploads a room walkthrough
router.post("/listings/:listingId/tour3d/videos", requireAuth, videoUpload.single("file"), async (req: AuthRequest, res): Promise<void> => {
  const listingId = param(req.params.listingId);
  const listing = await getListingForManagement(listingId, req, res);
  if (!listing) return;
  if (!req.file) { res.status(400).json({ error: "A walkthrough video file is required" }); return; }
  const roomName = typeof req.body.roomName === "string" && req.body.roomName.trim()
    ? req.body.roomName.trim() : "Room";
  const northHeading = req.body.northHeading !== undefined && req.body.northHeading !== ""
    ? Number(req.body.northHeading) : null;
  if (northHeading !== null && (Number.isNaN(northHeading) || northHeading < 0 || northHeading >= 360)) {
    res.status(400).json({ error: "northHeading must be a compass bearing between 0 and 359 degrees" });
    return;
  }

  await persistUpload(req.file.filename);
  const [maxSort] = await db.select({ max: sql<number>`COALESCE(MAX(sort_order), -1)` })
    .from(tourScenesTable).where(eq(tourScenesTable.listingId, listingId));
  const [existingStart] = await db.select({ id: tourScenesTable.id }).from(tourScenesTable)
    .where(and(eq(tourScenesTable.listingId, listingId), eq(tourScenesTable.isStart, true))).limit(1);

  const [scene] = await db.insert(tourScenesTable).values({
    listingId,
    roomName,
    sortOrder: Number(maxSort?.max ?? -1) + 1,
    isStart: !existingStart,
    status: "queued",
    sourceVideoKey: req.file.filename,
    northHeading,
  }).returning();

  await tourProcessingProvider.submitScene({
    sceneId: scene.id, listingId, roomName, sourceVideoKey: req.file.filename,
  });
  await refreshHasTour(listingId);

  res.status(202).json({
    scene: formatScene(scene),
    message: "Walkthrough received. Your 3D scene is being generated — this usually takes a few minutes.",
  });
});

// POST /tour3d/scenes/:sceneId/reprocess — owner re-runs processing on the
// already-uploaded video (pipeline improvements land without a re-upload).
router.post("/tour3d/scenes/:sceneId/reprocess", requireAuth, async (req: AuthRequest, res): Promise<void> => {
  const sceneId = param(req.params.sceneId);
  const [scene] = await db.select().from(tourScenesTable).where(eq(tourScenesTable.id, sceneId));
  if (!scene) { res.status(404).json({ error: "Scene not found" }); return; }
  const listing = await getListingForManagement(scene.listingId, req, res);
  if (!listing) return;
  // Block double-submission only while a run is plausibly still going; a
  // lost callback (e.g. the worker died) must not wedge the scene forever.
  const staleMs = 15 * 60 * 1000;
  const busy = (scene.status === "processing" || scene.status === "queued")
    && Date.now() - new Date(scene.updatedAt).getTime() < staleMs;
  if (busy) {
    res.status(409).json({ error: "This scene is already being processed" });
    return;
  }
  await db.update(tourScenesTable)
    .set({ status: "queued", errorMessage: null })
    .where(eq(tourScenesTable.id, sceneId));
  await tourProcessingProvider.submitScene({
    sceneId: scene.id, listingId: scene.listingId,
    roomName: scene.roomName, sourceVideoKey: scene.sourceVideoKey,
  });
  res.status(202).json({ ok: true, message: "Re-generating the 3D scene from your original video." });
});

// GET /listings/:listingId/tour3d — scene list with processing status
router.get("/listings/:listingId/tour3d", optionalAuth, async (req: AuthRequest, res): Promise<void> => {
  const listingId = param(req.params.listingId);
  const access = await canViewTour3d(listingId, req);
  if (!access.ok) { res.status(access.status).json({ error: access.error }); return; }
  const isOwner = access.listing.sellerId === req.userId || req.userRole === "admin";
  const scenes = await db.select().from(tourScenesTable)
    .where(eq(tourScenesTable.listingId, listingId)).orderBy(tourScenesTable.sortOrder);
  // Buyers only see ready scenes; the seller sees processing status too.
  const visible = isOwner ? scenes : scenes.filter(scene => scene.status === "ready");
  if (!isOwner && req.userId && visible.length > 0) {
    // Fire-and-forget view log — the seller sees who walked through their home
    void db.insert(tourViewsTable).values({ listingId, viewerId: req.userId }).catch(() => {});
  }
  res.json({
    listingId,
    startSceneId: visible.find(scene => scene.isStart && scene.status === "ready")?.id
      ?? visible.find(scene => scene.status === "ready")?.id ?? null,
    scenes: visible.map(formatScene),
  });
});

// GET /listings/:listingId/tour3d/views — seller's view log summary
router.get("/listings/:listingId/tour3d/views", requireAuth, async (req: AuthRequest, res): Promise<void> => {
  const listingId = param(req.params.listingId);
  if (!await getListingForManagement(listingId, req, res)) return;
  const rows = await db.select({
    viewerId: tourViewsTable.viewerId,
    viewedAt: tourViewsTable.createdAt,
    firstName: usersTable.firstName,
    lastName: usersTable.lastName,
    tier: usersTable.verificationTier,
  }).from(tourViewsTable)
    .innerJoin(usersTable, eq(tourViewsTable.viewerId, usersTable.id))
    .where(eq(tourViewsTable.listingId, listingId))
    .orderBy(sql`${tourViewsTable.createdAt} DESC`).limit(200);
  const viewers = new Map<string, { name: string; tier: number; views: number; lastViewedAt: Date }>();
  for (const row of rows) {
    const existing = viewers.get(row.viewerId);
    if (existing) { existing.views += 1; }
    else viewers.set(row.viewerId, { name: `${row.firstName} ${row.lastName.charAt(0)}.`, tier: row.tier, views: 1, lastViewedAt: row.viewedAt });
  }
  res.json({
    totalViews: rows.length,
    uniqueViewers: viewers.size,
    viewers: [...viewers.values()],
  });
});

// GET /tour3d/scenes/:sceneId/splat — gated splat file download
router.get("/tour3d/scenes/:sceneId/splat", requireAuth, async (req: AuthRequest, res): Promise<void> => {
  const sceneId = param(req.params.sceneId);
  const [scene] = await db.select().from(tourScenesTable).where(eq(tourScenesTable.id, sceneId));
  if (!scene || scene.status !== "ready" || !scene.splatFileKey) {
    res.status(404).json({ error: "Scene not found" });
    return;
  }
  const access = await canViewTour3d(scene.listingId, req);
  if (!access.ok) { res.status(access.status).json({ error: access.error }); return; }
  const filePath = await ensureLocalCopy(scene.splatFileKey)
    ?? path.join(uploadDirectory, path.basename(scene.splatFileKey));
  try {
    await fs.access(filePath);
  } catch {
    // Self-heal: the file vanished (ephemeral storage reset on redeploy).
    // Flip the scene to failed with a clear message so the owner sees a
    // re-upload prompt instead of a silently broken viewer.
    await db.update(tourScenesTable)
      .set({
        status: "failed",
        errorMessage: "The tour file was lost when server storage was reset. Please re-upload this room's video.",
      })
      .where(eq(tourScenesTable.id, scene.id));
    await refreshHasTour(scene.listingId);
    res.status(404).json({ error: "The tour file was lost when server storage was reset. Please re-upload this room's video." });
    return;
  }
  res.setHeader("Content-Type", "application/octet-stream");
  res.setHeader("Cache-Control", "private, max-age=3600");
  res.sendFile(filePath);
});

// PATCH /listings/:listingId/tour3d/scenes/:sceneId — rename / reorder / align
router.patch("/listings/:listingId/tour3d/scenes/:sceneId", requireAuth, async (req: AuthRequest, res): Promise<void> => {
  const listingId = param(req.params.listingId), sceneId = param(req.params.sceneId);
  if (!await getListingForManagement(listingId, req, res)) return;
  const { roomName, sortOrder, isStart, northHeading } = req.body;
  const updates: Partial<typeof tourScenesTable.$inferInsert> = {};
  if (typeof roomName === "string" && roomName.trim()) updates.roomName = roomName.trim();
  if (sortOrder !== undefined) updates.sortOrder = Number(sortOrder);
  if (northHeading !== undefined) {
    const heading = northHeading === null || northHeading === "" ? null : Number(northHeading);
    if (heading !== null && (Number.isNaN(heading) || heading < 0 || heading >= 360)) {
      res.status(400).json({ error: "northHeading must be a compass bearing between 0 and 359 degrees" });
      return;
    }
    updates.northHeading = heading;
  }
  if (isStart === true) {
    await db.update(tourScenesTable).set({ isStart: false }).where(eq(tourScenesTable.listingId, listingId));
    updates.isStart = true;
  }
  const [scene] = await db.update(tourScenesTable).set(updates)
    .where(and(eq(tourScenesTable.id, sceneId), eq(tourScenesTable.listingId, listingId))).returning();
  if (!scene) { res.status(404).json({ error: "Scene not found" }); return; }
  res.json(formatScene(scene));
});

// DELETE /listings/:listingId/tour3d/scenes/:sceneId
router.delete("/listings/:listingId/tour3d/scenes/:sceneId", requireAuth, async (req: AuthRequest, res): Promise<void> => {
  const listingId = param(req.params.listingId), sceneId = param(req.params.sceneId);
  if (!await getListingForManagement(listingId, req, res)) return;
  const [scene] = await db.delete(tourScenesTable)
    .where(and(eq(tourScenesTable.id, sceneId), eq(tourScenesTable.listingId, listingId))).returning();
  if (!scene) { res.status(404).json({ error: "Scene not found" }); return; }
  for (const key of [scene.splatFileKey, scene.sourceVideoKey]) {
    if (!key) continue;
    await fs.unlink(path.join(uploadDirectory, path.basename(key))).catch(() => {});
    await deleteRemote(key);
  }
  await refreshHasTour(listingId);
  res.json({ success: true, message: "Tour scene deleted" });
});

// POST /tour3d/processing-callback — the GPU worker reports a scene's outcome.
// Authenticated by the shared TOUR_CALLBACK_SECRET (Bearer), not a user session.
router.post("/tour3d/processing-callback", async (req, res) => {
  const secret = process.env["TOUR_CALLBACK_SECRET"];
  if (!secret) {
    res.status(503).json({ error: "Processing callback not configured" });
    return;
  }
  const presented = (req.headers.authorization ?? "").replace(/^Bearer\s+/i, "");
  const a = Buffer.from(presented);
  const b = Buffer.from(secret);
  if (a.length !== b.length || !timingSafeEqual(a, b)) {
    res.status(401).json({ error: "Unauthorized" });
    return;
  }

  const { sceneId, status, splatFileKey, errorMessage, stats } = (req.body ?? {}) as Record<string, unknown>;
  if (typeof sceneId !== "string" || (status !== "ready" && status !== "failed")) {
    res.status(400).json({ error: "sceneId and status (ready|failed) are required" });
    return;
  }
  if (stats && typeof stats === "object") {
    req.log.info({ sceneId, status, stats }, "Tour processing stats");
  }

  const [scene] = await db.select().from(tourScenesTable).where(eq(tourScenesTable.id, sceneId));
  if (!scene) {
    res.status(404).json({ error: "Scene not found" });
    return;
  }

  if (status === "ready") {
    const key = typeof splatFileKey === "string" && splatFileKey ? splatFileKey : `tourscene_${sceneId}.splat`;
    // Integrity check: the worker claims it uploaded the splat to object
    // storage — pull it down before telling anyone the scene is ready.
    const localPath = await ensureLocalCopy(key);
    if (!localPath) {
      await db.update(tourScenesTable)
        .set({ status: "failed", errorMessage: "Processing finished but the scene file is missing. Please re-upload the room video." })
        .where(eq(tourScenesTable.id, sceneId));
      res.status(409).json({ error: "Splat file not found in object storage" });
      return;
    }
    // Filming-camera poses from the worker: validated, capped, then stored so
    // the viewer can start buyers on the real camera path.
    const rawPath = (stats as Record<string, unknown> | undefined)?.cameraPath;
    const isVec3 = (v: unknown): v is [number, number, number] =>
      Array.isArray(v) && v.length === 3 && v.every(n => typeof n === "number" && Number.isFinite(n));
    const cameraPath = Array.isArray(rawPath)
      ? rawPath.slice(0, 32).filter(
          (e): e is { p: [number, number, number]; f: [number, number, number] } =>
            !!e && typeof e === "object"
            && isVec3((e as Record<string, unknown>).p)
            && isVec3((e as Record<string, unknown>).f),
        ).map(e => ({ p: e.p, f: e.f }))
      : [];
    await db.update(tourScenesTable)
      .set({
        status: "ready", splatFileKey: key, errorMessage: null,
        cameraPath: cameraPath.length ? cameraPath : null,
      })
      .where(eq(tourScenesTable.id, sceneId));
  } else {
    const message = typeof errorMessage === "string" && errorMessage
      ? errorMessage.slice(0, 500)
      : "Processing failed. Please re-upload the room video.";
    await db.update(tourScenesTable)
      .set({ status: "failed", errorMessage: message })
      .where(eq(tourScenesTable.id, sceneId));
  }

  await refreshHasTour(scene.listingId);
  res.json({ ok: true });
});

export default router;