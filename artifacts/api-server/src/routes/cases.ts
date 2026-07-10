import { Router, type IRouter } from "express";
import { db, casesTable, casePartiesTable, caseTasksTable, caseDocumentsTable, auditEventsTable, offersTable, listingsTable, mediaAssetsTable, usersTable } from "@workspace/db";
import { eq, and, sql, inArray } from "drizzle-orm";
import { requireAuth, type AuthRequest } from "../middlewares/auth";

const router: IRouter = Router();

function formatTask(t: typeof caseTasksTable.$inferSelect) {
  return {
    id: t.id,
    caseId: t.caseId,
    title: t.title,
    description: t.description ?? null,
    assignedRole: t.assignedRole,
    status: t.status,
    lane: t.lane,
    dueDate: t.dueDate?.toISOString() ?? null,
    completedAt: t.completedAt?.toISOString() ?? null,
    dependsOn: t.dependsOn ?? [],
    isBlocked: (t.dependsOn ?? []).length > 0 && t.status === "pending",
    createdAt: t.createdAt.toISOString(),
  };
}

// GET /cases
router.get("/cases", requireAuth, async (req: AuthRequest, res): Promise<void> => {
  // Find cases where user is a party
  const parties = await db.select({ caseId: casePartiesTable.caseId }).from(casePartiesTable).where(eq(casePartiesTable.userId, req.userId!));
  const caseIds = parties.map(p => p.caseId);

  if (caseIds.length === 0) { res.json([]); return; }

  const cases = await db.select().from(casesTable).where(inArray(casesTable.id, caseIds)).orderBy(sql`${casesTable.updatedAt} DESC`);

  const result = await Promise.all(cases.map(async c => {
    const [offer] = await db.select().from(offersTable).where(eq(offersTable.id, c.offerId));
    const [listing] = await db.select({ suburb: listingsTable.suburb, coverPhotoUrl: listingsTable.coverPhotoUrl }).from(listingsTable).where(eq(listingsTable.id, c.listingId));
    const pendingTasks = await db.select({ count: sql<number>`count(*)` }).from(caseTasksTable).where(and(eq(caseTasksTable.caseId, c.id), sql`${caseTasksTable.status} IN ('pending', 'in_progress')`));
    const myParty = await db.select({ role: casePartiesTable.role }).from(casePartiesTable).where(and(eq(casePartiesTable.caseId, c.id), eq(casePartiesTable.userId, req.userId!)));

    return {
      id: c.id,
      listingId: c.listingId,
      listingSuburb: listing?.suburb ?? "",
      listingCoverPhotoUrl: listing?.coverPhotoUrl ?? null,
      status: c.status,
      stage: c.stage,
      offerId: c.offerId,
      offerPrice: offer?.offerPrice ?? 0,
      myRole: myParty[0]?.role ?? req.userRole ?? "buyer",
      pendingTaskCount: Number(pendingTasks[0]?.count ?? 0),
      createdAt: c.createdAt.toISOString(),
      updatedAt: c.updatedAt.toISOString(),
    };
  }));

  res.json(result);
});

// GET /cases/:caseId
router.get("/cases/:caseId", requireAuth, async (req: AuthRequest, res): Promise<void> => {
  const caseId = Array.isArray(req.params.caseId) ? req.params.caseId[0] : req.params.caseId;
  const [txCase] = await db.select().from(casesTable).where(eq(casesTable.id, caseId));
  if (!txCase) { res.status(404).json({ error: "Case not found" }); return; }

  // Verify access
  const [party] = await db.select().from(casePartiesTable).where(and(eq(casePartiesTable.caseId, caseId), eq(casePartiesTable.userId, req.userId!)));
  if (!party && req.userRole !== "admin") { res.status(403).json({ error: "Access denied" }); return; }

  const [offer] = await db.select().from(offersTable).where(eq(offersTable.id, txCase.offerId));
  const [listing] = await db.select().from(listingsTable).where(eq(listingsTable.id, txCase.listingId));
  const [coverPhoto] = listing ? await db.select().from(mediaAssetsTable).where(and(eq(mediaAssetsTable.listingId, listing.id), eq(mediaAssetsTable.isCover, true))) : [null];
  const parties = await db.select().from(casePartiesTable).where(eq(casePartiesTable.caseId, caseId));
  const tasks = await db.select().from(caseTasksTable).where(eq(caseTasksTable.caseId, caseId)).orderBy(caseTasksTable.createdAt);

  const formatOfferFull = (o: typeof offersTable.$inferSelect) => ({
    id: o.id, listingId: o.listingId, caseId: o.caseId ?? null,
    buyerId: o.buyerId, sellerId: o.sellerId, parentOfferId: o.parentOfferId ?? null,
    version: o.version, status: o.status, offerPrice: o.offerPrice, depositAmount: o.depositAmount,
    financeType: o.financeType, bondAmount: o.bondAmount ?? null, occupationDate: o.occupationDate,
    occupationalRent: o.occupationalRent ?? null, suspensiveConditions: o.suspensiveConditions ?? null,
    fixturesList: o.fixturesList ?? null, has72HourClause: o.has72HourClause,
    signedDocumentUrl: o.signedDocumentUrl ?? null, declineReason: o.declineReason ?? null,
    createdAt: o.createdAt.toISOString(), updatedAt: o.updatedAt.toISOString(),
  });

  res.json({
    id: txCase.id,
    listingId: txCase.listingId,
    offerId: txCase.offerId,
    currentOffer: offer ? formatOfferFull(offer) : null,
    status: txCase.status,
    stage: txCase.stage,
    parties: parties.map(p => ({
      role: p.role, userId: p.userId ?? null, name: p.name,
      email: p.email ?? null, status: p.status,
    })),
    tasks: tasks.map(formatTask),
    listing: listing ? {
      id: listing.id, status: listing.status, suburb: listing.suburb, city: listing.city,
      propertyType: listing.propertyType, beds: listing.beds, baths: listing.baths,
      garages: listing.garages, askingPrice: listing.askingPrice,
      coverPhotoUrl: listing.coverPhotoUrl ?? null, hasTour: listing.hasTour, erfSize: listing.erfSize,
    } : null,
    createdAt: txCase.createdAt.toISOString(),
    updatedAt: txCase.updatedAt.toISOString(),
  });
});

// GET /cases/:caseId/timeline
router.get("/cases/:caseId/timeline", requireAuth, async (req: AuthRequest, res): Promise<void> => {
  const caseId = Array.isArray(req.params.caseId) ? req.params.caseId[0] : req.params.caseId;
  const [party] = await db.select().from(casePartiesTable).where(and(eq(casePartiesTable.caseId, caseId), eq(casePartiesTable.userId, req.userId!)));
  if (!party && req.userRole !== "admin") { res.status(403).json({ error: "Access denied" }); return; }

  const events = await db.select().from(auditEventsTable).where(eq(auditEventsTable.caseId, caseId)).orderBy(sql`${auditEventsTable.createdAt} ASC`);

  const result = await Promise.all(events.map(async e => {
    const [creator] = await db.select({ firstName: usersTable.firstName, lastName: usersTable.lastName }).from(usersTable).where(eq(usersTable.id, e.createdBy));
    return {
      id: e.id,
      caseId: e.caseId,
      eventType: e.eventType,
      description: e.description,
      milestone: e.milestone,
      stage: e.stage ?? null,
      createdBy: e.createdBy,
      createdByName: creator ? `${creator.firstName} ${creator.lastName}` : null,
      createdAt: e.createdAt.toISOString(),
    };
  }));

  res.json(result);
});

// GET /cases/:caseId/tasks
router.get("/cases/:caseId/tasks", requireAuth, async (req: AuthRequest, res): Promise<void> => {
  const caseId = Array.isArray(req.params.caseId) ? req.params.caseId[0] : req.params.caseId;
  const [party] = await db.select().from(casePartiesTable).where(and(eq(casePartiesTable.caseId, caseId), eq(casePartiesTable.userId, req.userId!)));
  if (!party && req.userRole !== "admin") { res.status(403).json({ error: "Access denied" }); return; }

  const tasks = await db.select().from(caseTasksTable).where(eq(caseTasksTable.caseId, caseId)).orderBy(caseTasksTable.createdAt);
  res.json(tasks.map(formatTask));
});

// PATCH /cases/:caseId/tasks/:taskId
router.patch("/cases/:caseId/tasks/:taskId", requireAuth, async (req: AuthRequest, res): Promise<void> => {
  const caseId = Array.isArray(req.params.caseId) ? req.params.caseId[0] : req.params.caseId;
  const taskId = Array.isArray(req.params.taskId) ? req.params.taskId[0] : req.params.taskId;
  const [party] = await db.select().from(casePartiesTable).where(and(eq(casePartiesTable.caseId, caseId), eq(casePartiesTable.userId, req.userId!)));
  if (!party && req.userRole !== "admin") { res.status(403).json({ error: "Access denied" }); return; }

  const { status, notes } = req.body;
  const updates: Partial<typeof caseTasksTable.$inferInsert> = {};
  if (status) updates.status = status;
  if (notes !== undefined) updates.notes = notes;
  if (status === "completed") updates.completedAt = new Date();

  const [updated] = await db.update(caseTasksTable).set(updates).where(and(eq(caseTasksTable.id, taskId), eq(caseTasksTable.caseId, caseId))).returning();
  if (!updated) { res.status(404).json({ error: "Task not found" }); return; }

  if (status === "completed") {
    await db.insert(auditEventsTable).values({
      caseId,
      eventType: "task_completed",
      description: `Task completed: ${updated.title}`,
      milestone: false,
      createdBy: req.userId!,
    });
  }

  res.json(formatTask(updated));
});

// GET /cases/:caseId/documents
router.get("/cases/:caseId/documents", requireAuth, async (req: AuthRequest, res): Promise<void> => {
  const caseId = Array.isArray(req.params.caseId) ? req.params.caseId[0] : req.params.caseId;
  const [party] = await db.select().from(casePartiesTable).where(and(eq(casePartiesTable.caseId, caseId), eq(casePartiesTable.userId, req.userId!)));
  if (!party && req.userRole !== "admin") { res.status(403).json({ error: "Access denied" }); return; }

  const docs = await db.select().from(caseDocumentsTable).where(eq(caseDocumentsTable.caseId, caseId)).orderBy(sql`${caseDocumentsTable.createdAt} DESC`);

  // Filter by visible roles for this user
  const filtered = docs.filter(d => !d.visibleToRoles || d.visibleToRoles.includes(req.userRole!));

  const result = await Promise.all(filtered.map(async d => {
    const [uploader] = await db.select({ firstName: usersTable.firstName, lastName: usersTable.lastName }).from(usersTable).where(eq(usersTable.id, d.uploadedBy));
    return {
      id: d.id,
      caseId: d.caseId,
      label: d.label,
      documentType: d.documentType,
      url: d.url, // In production, this would be a signed short-lived URL
      uploadedBy: d.uploadedBy,
      uploadedByName: uploader ? `${uploader.firstName} ${uploader.lastName}` : null,
      visibleToRoles: d.visibleToRoles ?? [],
      createdAt: d.createdAt.toISOString(),
    };
  }));

  res.json(result);
});

// POST /cases/:caseId/documents
router.post("/cases/:caseId/documents", requireAuth, async (req: AuthRequest, res): Promise<void> => {
  const caseId = Array.isArray(req.params.caseId) ? req.params.caseId[0] : req.params.caseId;
  const [party] = await db.select().from(casePartiesTable).where(and(eq(casePartiesTable.caseId, caseId), eq(casePartiesTable.userId, req.userId!)));
  if (!party && req.userRole !== "admin") { res.status(403).json({ error: "Access denied" }); return; }

  const { label, documentType, fileKey, visibleToRoles } = req.body;
  if (!label || !documentType || !fileKey) {
    res.status(400).json({ error: "label, documentType and fileKey are required" });
    return;
  }

  const roles = visibleToRoles ? visibleToRoles.split(",").map((r: string) => r.trim()) : ["seller", "buyer", "transfer_attorney", "bond_attorney", "admin"];

  const [doc] = await db.insert(caseDocumentsTable).values({
    caseId,
    label,
    documentType,
    storageKey: fileKey,
    url: `/mock-storage/${fileKey}`,
    uploadedBy: req.userId!,
    visibleToRoles: roles,
  }).returning();

  await db.insert(auditEventsTable).values({
    caseId,
    eventType: "document_uploaded",
    description: `Document uploaded: ${label} (${documentType})`,
    milestone: false,
    createdBy: req.userId!,
  });

  const [uploader] = await db.select({ firstName: usersTable.firstName, lastName: usersTable.lastName }).from(usersTable).where(eq(usersTable.id, req.userId!));

  res.status(201).json({
    id: doc.id, caseId: doc.caseId, label: doc.label, documentType: doc.documentType,
    url: doc.url, uploadedBy: doc.uploadedBy,
    uploadedByName: uploader ? `${uploader.firstName} ${uploader.lastName}` : null,
    visibleToRoles: doc.visibleToRoles ?? [], createdAt: doc.createdAt.toISOString(),
  });
});

export default router;
