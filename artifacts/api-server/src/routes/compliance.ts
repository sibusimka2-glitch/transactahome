import { Router, type IRouter } from "express";
import { db, listingsTable, complianceItemsTable } from "@workspace/db";
import { eq, and } from "drizzle-orm";
import { requireAuth, type AuthRequest } from "../middlewares/auth";
import { visionService } from "../lib/vision-service";

const router: IRouter = Router();

function formatItem(item: typeof complianceItemsTable.$inferSelect) {
  return {
    key: item.key,
    label: item.label,
    description: item.description ?? "",
    required: item.required,
    status: item.status,
    category: item.category,
    condition: item.condition ?? null,
    why: item.why ?? "",
    issuer: item.issuer ?? "",
    typicalCost: item.typicalCost ?? "",
    typicalTurnaround: item.typicalTurnaround ?? "",
    documentId: item.documentId ?? null,
    documentUrl: item.documentUrl ?? null,
    visionTriageResult: item.visionTriageResult ?? null,
    visionTriageMessage: item.visionTriageMessage ?? null,
    updatedAt: item.updatedAt?.toISOString() ?? null,
  };
}

// Statuses that count as "ready to publish"
const PUBLISH_STATUSES = new Set(["triage_passed", "attorney_confirmed", "uploaded"]);

function calculateScore(items: (typeof complianceItemsTable.$inferSelect)[]) {
  const mandatory = items.filter(i => i.required && i.category !== "tour");
  // Only items that are fully acceptable count toward the score numerator
  const readyItems = mandatory.filter(i => PUBLISH_STATUSES.has(i.status));
  const score = mandatory.length === 0 ? 100 : Math.round((readyItems.length / mandatory.length) * 100);
  const canPublish = mandatory.every(i => PUBLISH_STATUSES.has(i.status));
  const blockedItems = mandatory
    .filter(i => !PUBLISH_STATUSES.has(i.status))
    .map(i => ({ key: i.key, label: i.label, status: i.status, reason: i.visionTriageMessage ?? null }));
  return {
    score,
    canPublish,
    mandatoryComplete: readyItems.length,
    totalMandatory: mandatory.length,
    totalUploaded: items.filter(i => i.status !== "not_started").length,
    blockedItems,
  };
}

// GET /listings/:listingId/compliance
router.get("/listings/:listingId/compliance", requireAuth, async (req: AuthRequest, res): Promise<void> => {
  const listingId = Array.isArray(req.params.listingId) ? req.params.listingId[0] : req.params.listingId;
  const [listing] = await db.select().from(listingsTable).where(eq(listingsTable.id, listingId));
  if (!listing) { res.status(404).json({ error: "Not found" }); return; }
  if (listing.sellerId !== req.userId && req.userRole !== "admin" && req.userRole !== "transfer_attorney") {
    res.status(403).json({ error: "Forbidden" }); return;
  }

  const items = await db.select().from(complianceItemsTable).where(eq(complianceItemsTable.listingId, listingId));
  const scoreData = calculateScore(items);

  await db.update(listingsTable).set({ complianceScore: scoreData.score }).where(eq(listingsTable.id, listingId));

  res.json({ listingId, items: items.map(formatItem), ...scoreData });
});

// PATCH /listings/:listingId/compliance/:itemKey
router.patch("/listings/:listingId/compliance/:itemKey", requireAuth, async (req: AuthRequest, res): Promise<void> => {
  const listingId = Array.isArray(req.params.listingId) ? req.params.listingId[0] : req.params.listingId;
  const itemKey = Array.isArray(req.params.itemKey) ? req.params.itemKey[0] : req.params.itemKey;
  const [listing] = await db.select().from(listingsTable).where(eq(listingsTable.id, listingId));
  if (!listing) { res.status(404).json({ error: "Not found" }); return; }
  if (listing.sellerId !== req.userId && req.userRole !== "admin" && req.userRole !== "transfer_attorney") {
    res.status(403).json({ error: "Forbidden" }); return;
  }

  const { status, notes } = req.body;
  const updates: Partial<typeof complianceItemsTable.$inferInsert> = {};
  if (status) updates.status = status;
  if (notes !== undefined) updates.notes = notes;

  const [updated] = await db.update(complianceItemsTable)
    .set(updates)
    .where(and(eq(complianceItemsTable.listingId, listingId), eq(complianceItemsTable.key, itemKey)))
    .returning();

  if (!updated) { res.status(404).json({ error: "Compliance item not found" }); return; }

  const allItems = await db.select().from(complianceItemsTable).where(eq(complianceItemsTable.listingId, listingId));
  const { score } = calculateScore(allItems);
  await db.update(listingsTable).set({ complianceScore: score }).where(eq(listingsTable.id, listingId));

  res.json(formatItem(updated));
});

// POST /listings/:listingId/compliance/:itemKey/upload
router.post("/listings/:listingId/compliance/:itemKey/upload", requireAuth, async (req: AuthRequest, res): Promise<void> => {
  const listingId = Array.isArray(req.params.listingId) ? req.params.listingId[0] : req.params.listingId;
  const itemKey = Array.isArray(req.params.itemKey) ? req.params.itemKey[0] : req.params.itemKey;
  const [listing] = await db.select().from(listingsTable).where(eq(listingsTable.id, listingId));
  if (!listing) { res.status(404).json({ error: "Not found" }); return; }
  if (listing.sellerId !== req.userId && req.userRole !== "admin") { res.status(403).json({ error: "Forbidden" }); return; }

  const { uploadedFileKey } = req.body;
  if (!uploadedFileKey) { res.status(400).json({ error: "uploadedFileKey required" }); return; }

  // VisionService — triage the document via the active provider
  const visionResult = await visionService.triageComplianceDocument(itemKey, uploadedFileKey);

  const [updated] = await db.update(complianceItemsTable)
    .set({
      status: visionResult.passed ? "triage_passed" : "triage_flagged",
      documentUrl: `/api/files/${uploadedFileKey}`,
      documentId: uploadedFileKey,
      visionTriageResult: visionResult.passed ? "pass" : "flag",
      visionTriageMessage: visionResult.message,
    })
    .where(and(eq(complianceItemsTable.listingId, listingId), eq(complianceItemsTable.key, itemKey)))
    .returning();

  if (!updated) { res.status(404).json({ error: "Compliance item not found" }); return; }

  const allItems = await db.select().from(complianceItemsTable).where(eq(complianceItemsTable.listingId, listingId));
  const scoreData = calculateScore(allItems);
  await db.update(listingsTable).set({ complianceScore: scoreData.score }).where(eq(listingsTable.id, listingId));

  res.json(formatItem(updated));
});

// GET /listings/:listingId/compliance/score
router.get("/listings/:listingId/compliance/score", requireAuth, async (req: AuthRequest, res): Promise<void> => {
  const listingId = Array.isArray(req.params.listingId) ? req.params.listingId[0] : req.params.listingId;
  const [listing] = await db.select().from(listingsTable).where(eq(listingsTable.id, listingId));
  if (!listing) { res.status(404).json({ error: "Not found" }); return; }
  if (listing.sellerId !== req.userId && req.userRole !== "admin" && req.userRole !== "transfer_attorney") {
    res.status(403).json({ error: "Forbidden" }); return;
  }
  const items = await db.select().from(complianceItemsTable).where(eq(complianceItemsTable.listingId, listingId));
  const scoreData = calculateScore(items);
  res.json(scoreData);
});

export default router;
