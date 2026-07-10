import { Router, type IRouter } from "express";
import { db, savedSearchesTable, viewingRequestsTable, usersTable } from "@workspace/db";
import { eq, and } from "drizzle-orm";
import { requireAuth, type AuthRequest } from "../middlewares/auth";

const router: IRouter = Router();

function formatSearch(s: typeof savedSearchesTable.$inferSelect) {
  return {
    id: s.id,
    name: s.name,
    suburb: s.suburb ?? null,
    priceMin: s.priceMin ?? null,
    priceMax: s.priceMax ?? null,
    bedsMin: s.bedsMin ?? null,
    propertyType: s.propertyType ?? null,
    features: s.features ?? null,
    alertsEnabled: s.alertsEnabled,
    createdAt: s.createdAt.toISOString(),
  };
}

// GET /saved-searches
router.get("/saved-searches", requireAuth, async (req: AuthRequest, res): Promise<void> => {
  const searches = await db.select().from(savedSearchesTable).where(eq(savedSearchesTable.userId, req.userId!)).orderBy(savedSearchesTable.createdAt);
  res.json(searches.map(formatSearch));
});

// POST /saved-searches
router.post("/saved-searches", requireAuth, async (req: AuthRequest, res): Promise<void> => {
  const { name, suburb, priceMin, priceMax, bedsMin, propertyType, features, alertsEnabled } = req.body;
  if (!name) { res.status(400).json({ error: "name required" }); return; }
  const [s] = await db.insert(savedSearchesTable).values({
    userId: req.userId!,
    name,
    suburb: suburb ?? null,
    priceMin: priceMin ? parseInt(priceMin, 10) : null,
    priceMax: priceMax ? parseInt(priceMax, 10) : null,
    bedsMin: bedsMin ? parseInt(bedsMin, 10) : null,
    propertyType: propertyType ?? null,
    features: features ?? null,
    alertsEnabled: alertsEnabled ?? true,
  }).returning();
  res.status(201).json(formatSearch(s));
});

// DELETE /saved-searches/:searchId
router.delete("/saved-searches/:searchId", requireAuth, async (req: AuthRequest, res): Promise<void> => {
  const searchId = Array.isArray(req.params.searchId) ? req.params.searchId[0] : req.params.searchId;
  await db.delete(savedSearchesTable).where(and(eq(savedSearchesTable.id, searchId), eq(savedSearchesTable.userId, req.userId!)));
  res.json({ success: true, message: "Saved search deleted" });
});

// GET /listings/:listingId/viewing-requests
router.get("/listings/:listingId/viewing-requests", requireAuth, async (req: AuthRequest, res): Promise<void> => {
  const listingId = Array.isArray(req.params.listingId) ? req.params.listingId[0] : req.params.listingId;
  const requests = await db
    .select({ vr: viewingRequestsTable, buyer: { firstName: usersTable.firstName, lastName: usersTable.lastName, verificationTier: usersTable.verificationTier } })
    .from(viewingRequestsTable)
    .innerJoin(usersTable, eq(viewingRequestsTable.buyerId, usersTable.id))
    .where(eq(viewingRequestsTable.listingId, listingId));

  res.json(requests.map(r => ({
    id: r.vr.id,
    listingId: r.vr.listingId,
    buyerId: r.vr.buyerId,
    buyerName: `${r.buyer.firstName} ${r.buyer.lastName}`,
    buyerTier: r.buyer.verificationTier,
    status: r.vr.status,
    preferredDate: r.vr.preferredDate,
    preferredTime: r.vr.preferredTime,
    message: r.vr.message ?? null,
    confirmedDate: r.vr.confirmedDate ?? null,
    confirmedTime: r.vr.confirmedTime ?? null,
    createdAt: r.vr.createdAt.toISOString(),
  })));
});

// POST /listings/:listingId/viewing-requests
router.post("/listings/:listingId/viewing-requests", requireAuth, async (req: AuthRequest, res): Promise<void> => {
  const listingId = Array.isArray(req.params.listingId) ? req.params.listingId[0] : req.params.listingId;
  if ((req.userTier ?? 0) < 1) {
    res.status(403).json({ error: "Identity verification required to request a viewing. Please verify your identity first." });
    return;
  }
  const { preferredDate, preferredTime, message } = req.body;
  if (!preferredDate || !preferredTime) {
    res.status(400).json({ error: "preferredDate and preferredTime required" });
    return;
  }
  const [vr] = await db.insert(viewingRequestsTable).values({
    listingId,
    buyerId: req.userId!,
    preferredDate,
    preferredTime,
    message: message ?? null,
  }).returning();

  const [buyer] = await db.select({ firstName: usersTable.firstName, lastName: usersTable.lastName, verificationTier: usersTable.verificationTier }).from(usersTable).where(eq(usersTable.id, req.userId!));

  res.status(201).json({
    id: vr.id, listingId: vr.listingId, buyerId: vr.buyerId,
    buyerName: buyer ? `${buyer.firstName} ${buyer.lastName}` : null,
    buyerTier: buyer?.verificationTier ?? 1,
    status: vr.status, preferredDate: vr.preferredDate, preferredTime: vr.preferredTime,
    message: vr.message ?? null, confirmedDate: null, confirmedTime: null,
    createdAt: vr.createdAt.toISOString(),
  });
});

// PATCH /viewing-requests/:requestId
router.patch("/viewing-requests/:requestId", requireAuth, async (req: AuthRequest, res): Promise<void> => {
  const requestId = Array.isArray(req.params.requestId) ? req.params.requestId[0] : req.params.requestId;
  const { status, message, confirmedDate, confirmedTime } = req.body;
  const updates: Partial<typeof viewingRequestsTable.$inferInsert> = {};
  if (status) updates.status = status;
  if (message !== undefined) updates.message = message;
  if (confirmedDate) updates.confirmedDate = confirmedDate;
  if (confirmedTime) updates.confirmedTime = confirmedTime;

  const [updated] = await db.update(viewingRequestsTable).set(updates).where(eq(viewingRequestsTable.id, requestId)).returning();
  if (!updated) { res.status(404).json({ error: "Not found" }); return; }

  const [buyer] = await db.select({ firstName: usersTable.firstName, lastName: usersTable.lastName, verificationTier: usersTable.verificationTier }).from(usersTable).where(eq(usersTable.id, updated.buyerId));

  res.json({
    id: updated.id, listingId: updated.listingId, buyerId: updated.buyerId,
    buyerName: buyer ? `${buyer.firstName} ${buyer.lastName}` : null,
    buyerTier: buyer?.verificationTier ?? 1,
    status: updated.status, preferredDate: updated.preferredDate, preferredTime: updated.preferredTime,
    message: updated.message ?? null, confirmedDate: updated.confirmedDate ?? null, confirmedTime: updated.confirmedTime ?? null,
    createdAt: updated.createdAt.toISOString(),
  });
});

export default router;
