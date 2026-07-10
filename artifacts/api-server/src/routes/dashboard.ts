import { Router, type IRouter } from "express";
import { db, listingsTable, casesTable, casePartiesTable, caseTasksTable, notificationsTable, offersTable, savedSearchesTable, favoritesTable, viewingRequestsTable, verificationRecordsTable, usersTable, complianceItemsTable } from "@workspace/db";
import { eq, and, sql, inArray } from "drizzle-orm";
import { requireAuth, type AuthRequest } from "../middlewares/auth";

const router: IRouter = Router();

const PUBLISH_STATUSES = new Set(["triage_passed", "attorney_confirmed", "uploaded"]);

// GET /dashboard/seller
router.get("/dashboard/seller", requireAuth, async (req: AuthRequest, res): Promise<void> => {
  const [listings, cases] = await Promise.all([
    db.select().from(listingsTable).where(eq(listingsTable.sellerId, req.userId!)).orderBy(sql`${listingsTable.updatedAt} DESC`).limit(10),
    (async () => {
      const parties = await db.select({ caseId: casePartiesTable.caseId }).from(casePartiesTable).where(and(eq(casePartiesTable.userId, req.userId!), eq(casePartiesTable.role, "seller")));
      const caseIds = parties.map(p => p.caseId);
      if (!caseIds.length) return [];
      return db.select().from(casesTable).where(and(inArray(casesTable.id, caseIds), eq(casesTable.status, "active"))).orderBy(sql`${casesTable.updatedAt} DESC`).limit(5);
    })(),
  ]);

  // ── Real compliance alerts: batch-fetch all blocking items for seller's listings ──
  const listingIds = listings.map(l => l.id);
  const complianceAlerts: { listingId: string; suburb: string; blockedItems: { key: string; label: string; status: string; reason: string | null }[] }[] = [];

  if (listingIds.length > 0) {
    const allItems = await db.select().from(complianceItemsTable)
      .where(and(inArray(complianceItemsTable.listingId, listingIds), eq(complianceItemsTable.required, true)));
    const byListing = new Map<string, typeof allItems>();
    for (const item of allItems) {
      const existing = byListing.get(item.listingId) ?? [];
      existing.push(item);
      byListing.set(item.listingId, existing);
    }
    for (const listing of listings) {
      const items = byListing.get(listing.id) ?? [];
      const blocked = items.filter(i => !PUBLISH_STATUSES.has(i.status)).map(i => ({
        key: i.key,
        label: i.label,
        status: i.status,
        reason: i.visionTriageMessage ?? (
          i.status === "triage_flagged" ? `${i.label} was flagged — needs replacement or attorney review` :
          i.status === "not_started" ? `${i.label} has not been uploaded yet` :
          null
        ),
      }));
      if (blocked.length > 0) {
        complianceAlerts.push({ listingId: listing.id, suburb: listing.suburb, blockedItems: blocked });
      }
    }
  }

  // ── Real viewing requests with buyer info ──
  const pendingViewings = listingIds.length > 0
    ? await db.select({
        viewing: viewingRequestsTable,
        suburb: listingsTable.suburb,
        buyerFirstName: usersTable.firstName,
        buyerLastName: usersTable.lastName,
        buyerTier: usersTable.verificationTier,
      })
      .from(viewingRequestsTable)
      .innerJoin(listingsTable, eq(viewingRequestsTable.listingId, listingsTable.id))
      .innerJoin(usersTable, eq(viewingRequestsTable.buyerId, usersTable.id))
      .where(and(inArray(viewingRequestsTable.listingId, listingIds), eq(viewingRequestsTable.status, "pending")))
      .orderBy(sql`${viewingRequestsTable.createdAt} ASC`)
      .limit(20)
    : [];

  const activeCaseSummaries = await Promise.all(cases.map(async c => {
    const [offer] = await db.select({ offerPrice: offersTable.offerPrice }).from(offersTable).where(eq(offersTable.id, c.offerId));
    const [listing] = await db.select({ suburb: listingsTable.suburb, coverPhotoUrl: listingsTable.coverPhotoUrl }).from(listingsTable).where(eq(listingsTable.id, c.listingId));
    const [pendingCount] = await db.select({ count: sql<number>`count(*)` }).from(caseTasksTable).where(and(eq(caseTasksTable.caseId, c.id), sql`${caseTasksTable.status} IN ('pending', 'in_progress')`));
    return {
      id: c.id, listingId: c.listingId, listingSuburb: listing?.suburb ?? "",
      listingCoverPhotoUrl: listing?.coverPhotoUrl ?? null, status: c.status, stage: c.stage,
      offerId: c.offerId, offerPrice: offer?.offerPrice ?? 0, myRole: "seller",
      pendingTaskCount: Number(pendingCount?.count ?? 0),
      createdAt: c.createdAt.toISOString(), updatedAt: c.updatedAt.toISOString(),
    };
  }));

  const caseIds = cases.map(c => c.id);
  const pendingTasks = caseIds.length > 0
    ? await db.select().from(caseTasksTable).where(and(inArray(caseTasksTable.caseId, caseIds), sql`${caseTasksTable.status} IN ('pending', 'in_progress')`, eq(caseTasksTable.lane, "seller"))).orderBy(sql`${caseTasksTable.dueDate} ASC`).limit(10)
    : [];

  const recentOffers = await db.select().from(offersTable).where(eq(offersTable.sellerId, req.userId!)).orderBy(sql`${offersTable.createdAt} DESC`).limit(5);

  const sellerListingSummaries = listings.map(l => ({
    id: l.id, status: l.status, suburb: l.suburb, city: l.city, propertyType: l.propertyType,
    beds: l.beds, baths: l.baths, garages: l.garages, askingPrice: l.askingPrice,
    coverPhotoUrl: l.coverPhotoUrl ?? null, hasTour: l.hasTour, erfSize: l.erfSize,
    complianceScore: l.complianceScore ?? 0,
    title: (l as any).title ?? `${l.beds}-bedroom ${l.propertyType.replace(/_/g, " ")} in ${l.suburb}`,
  }));

  res.json({
    listings: sellerListingSummaries,
    activeCases: activeCaseSummaries,
    pendingTasks: pendingTasks.map(t => ({
      id: t.id, caseId: t.caseId, title: t.title, description: t.description ?? null,
      assignedRole: t.assignedRole, status: t.status, lane: t.lane,
      notes: t.notes ?? null,
      dueDate: t.dueDate?.toISOString() ?? null, completedAt: t.completedAt?.toISOString() ?? null,
      dependsOn: t.dependsOn ?? [], isBlocked: false, createdAt: t.createdAt.toISOString(),
    })),
    complianceAlerts,
    pendingViewings: pendingViewings.map(row => ({
      id: row.viewing.id,
      listingId: row.viewing.listingId,
      suburb: row.suburb,
      buyerId: row.viewing.buyerId,
      buyerName: `${row.buyerFirstName} ${row.buyerLastName}`.trim(),
      buyerTier: row.buyerTier ?? 0,
      status: row.viewing.status,
      preferredDate: row.viewing.preferredDate,
      preferredTime: row.viewing.preferredTime,
      message: row.viewing.message ?? null,
      confirmedDate: row.viewing.confirmedDate ?? null,
      confirmedTime: row.viewing.confirmedTime ?? null,
      createdAt: row.viewing.createdAt.toISOString(),
    })),
    totalViewingRequests: pendingViewings.length,
    recentOffers: recentOffers.map(o => ({
      id: o.id, listingId: o.listingId, caseId: o.caseId ?? null, buyerId: o.buyerId, sellerId: o.sellerId,
      parentOfferId: o.parentOfferId ?? null, version: o.version, status: o.status,
      offerPrice: o.offerPrice, depositAmount: o.depositAmount, financeType: o.financeType,
      bondAmount: o.bondAmount ?? null, occupationDate: o.occupationDate,
      occupationalRent: o.occupationalRent ?? null, suspensiveConditions: o.suspensiveConditions ?? null,
      fixturesList: o.fixturesList ?? null, has72HourClause: o.has72HourClause,
      signedDocumentUrl: o.signedDocumentUrl ?? null, declineReason: o.declineReason ?? null,
      createdAt: o.createdAt.toISOString(), updatedAt: o.updatedAt.toISOString(),
    })),
  });
});

// GET /dashboard/buyer
router.get("/dashboard/buyer", requireAuth, async (req: AuthRequest, res): Promise<void> => {
  const [user] = await db.select().from(usersTable).where(eq(usersTable.id, req.userId!));
  const [verRecord, favListings, searches, pendingViewings] = await Promise.all([
    db.select().from(verificationRecordsTable).where(eq(verificationRecordsTable.userId, req.userId!)).orderBy(sql`${verificationRecordsTable.createdAt} DESC`).limit(1),
    db.select({ listing: listingsTable }).from(favoritesTable).innerJoin(listingsTable, eq(favoritesTable.listingId, listingsTable.id)).where(eq(favoritesTable.userId, req.userId!)).limit(6),
    db.select().from(savedSearchesTable).where(eq(savedSearchesTable.userId, req.userId!)).orderBy(sql`${savedSearchesTable.createdAt} DESC`).limit(5),
    // Join with listings to get suburb
    db.select({
      viewing: viewingRequestsTable,
      suburb: listingsTable.suburb,
      listingTitle: sql<string>`COALESCE(${listingsTable.suburb} || ', ' || ${listingsTable.city}, ${listingsTable.suburb})`,
    })
    .from(viewingRequestsTable)
    .innerJoin(listingsTable, eq(viewingRequestsTable.listingId, listingsTable.id))
    .where(and(eq(viewingRequestsTable.buyerId, req.userId!), sql`${viewingRequestsTable.status} IN ('pending', 'confirmed')`))
    .orderBy(sql`${viewingRequestsTable.createdAt} DESC`)
    .limit(5),
  ]);

  const verStatus = verRecord[0] ? {
    tier: parseInt(verRecord[0].tier, 10),
    status: verRecord[0].status,
    message: verRecord[0].message ?? null,
    submittedAt: verRecord[0].submittedAt?.toISOString() ?? null,
    completedAt: verRecord[0].completedAt?.toISOString() ?? null,
  } : { tier: user?.verificationTier ?? 0, status: "not_started" as const, message: null, submittedAt: null, completedAt: null };

  const parties = await db.select({ caseId: casePartiesTable.caseId }).from(casePartiesTable).where(and(eq(casePartiesTable.userId, req.userId!), eq(casePartiesTable.role, "buyer")));
  const caseIds = parties.map(p => p.caseId);
  const cases = caseIds.length > 0 ? await db.select().from(casesTable).where(and(inArray(casesTable.id, caseIds), eq(casesTable.status, "active"))).limit(5) : [];

  const activeCaseSummaries = await Promise.all(cases.map(async c => {
    const [offer] = await db.select({ offerPrice: offersTable.offerPrice }).from(offersTable).where(eq(offersTable.id, c.offerId));
    const [listing] = await db.select({ suburb: listingsTable.suburb, coverPhotoUrl: listingsTable.coverPhotoUrl }).from(listingsTable).where(eq(listingsTable.id, c.listingId));
    const [pendingCount] = await db.select({ count: sql<number>`count(*)` }).from(caseTasksTable).where(and(eq(caseTasksTable.caseId, c.id), sql`${caseTasksTable.status} IN ('pending', 'in_progress')`));
    return {
      id: c.id, listingId: c.listingId, listingSuburb: listing?.suburb ?? "",
      listingCoverPhotoUrl: listing?.coverPhotoUrl ?? null, status: c.status, stage: c.stage,
      offerId: c.offerId, offerPrice: offer?.offerPrice ?? 0, myRole: "buyer",
      pendingTaskCount: Number(pendingCount?.count ?? 0),
      createdAt: c.createdAt.toISOString(), updatedAt: c.updatedAt.toISOString(),
    };
  }));

  const pendingTasks = caseIds.length > 0
    ? await db.select().from(caseTasksTable).where(and(inArray(caseTasksTable.caseId, caseIds), sql`${caseTasksTable.status} IN ('pending', 'in_progress')`, eq(caseTasksTable.lane, "buyer"))).limit(5)
    : [];

  const buyerName = user ? `${user.firstName} ${user.lastName}`.trim() : "Buyer";
  const buyerTier = user?.verificationTier ?? 0;

  res.json({
    verificationStatus: verStatus,
    savedListings: favListings.map(f => ({
      id: f.listing.id, status: f.listing.status, suburb: f.listing.suburb, city: f.listing.city,
      propertyType: f.listing.propertyType, beds: f.listing.beds, baths: f.listing.baths,
      garages: f.listing.garages, askingPrice: f.listing.askingPrice,
      coverPhotoUrl: f.listing.coverPhotoUrl ?? null, hasTour: f.listing.hasTour, erfSize: f.listing.erfSize,
    })),
    activeCases: activeCaseSummaries,
    pendingTasks: pendingTasks.map(t => ({
      id: t.id, caseId: t.caseId, title: t.title, description: t.description ?? null,
      notes: t.notes ?? null, assignedRole: t.assignedRole, status: t.status, lane: t.lane,
      dueDate: t.dueDate?.toISOString() ?? null, completedAt: t.completedAt?.toISOString() ?? null,
      dependsOn: t.dependsOn ?? [], isBlocked: false, createdAt: t.createdAt.toISOString(),
    })),
    recentSearches: searches.map(s => ({
      id: s.id, name: s.name, suburb: s.suburb ?? null, priceMin: s.priceMin ?? null,
      priceMax: s.priceMax ?? null, bedsMin: s.bedsMin ?? null, propertyType: s.propertyType ?? null,
      features: s.features ?? null, alertsEnabled: s.alertsEnabled, createdAt: s.createdAt.toISOString(),
    })),
    pendingViewings: pendingViewings.map(row => ({
      id: row.viewing.id,
      listingId: row.viewing.listingId,
      suburb: row.suburb,
      listingTitle: row.listingTitle,
      buyerId: row.viewing.buyerId,
      buyerName,
      buyerTier,
      status: row.viewing.status,
      preferredDate: row.viewing.preferredDate,
      preferredTime: row.viewing.preferredTime,
      message: row.viewing.message ?? null,
      confirmedDate: row.viewing.confirmedDate ?? null,
      confirmedTime: row.viewing.confirmedTime ?? null,
      createdAt: row.viewing.createdAt.toISOString(),
    })),
  });
});

export default router;
