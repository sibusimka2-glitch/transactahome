import { Router, type IRouter } from "express";
import { and, eq, inArray, sql } from "drizzle-orm";
import { db, listingsTable, mediaAssetsTable, tourHotspotsTable, tourRoomsTable } from "@workspace/db";
import { optionalAuth, requireAuth, type AuthRequest } from "../middlewares/auth";
import { upload } from "./upload";
import fs from "node:fs/promises";
import { isEquirectangularPanorama, readImageDimensions } from "../lib/panorama-dimensions";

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
  const [result] = await db.select({ count: sql<number>`count(*)` }).from(tourRoomsTable)
    .where(eq(tourRoomsTable.listingId, listingId));
  await db.update(listingsTable).set({ hasTour: Number(result?.count ?? 0) > 0 }).where(eq(listingsTable.id, listingId));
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

export default router;