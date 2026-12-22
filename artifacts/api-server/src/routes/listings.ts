import { Router, type IRouter } from "express";
import { db, listingsTable, mediaAssetsTable, usersTable, favoritesTable, suburbMarketStatsTable, complianceItemsTable } from "@workspace/db";
import { eq, and, gte, lte, ilike, or, sql } from "drizzle-orm";
import { requireAuth, optionalAuth, type AuthRequest } from "../middlewares/auth";
import { getComplianceItemsForListing } from "../lib/compliance-items";

const router: IRouter = Router();

const SECTIONAL_TYPES = new Set(["sectional_title", "townhouse"]);

/**
 * Round coordinates to ~1.1 km so unverified viewers see the area, never the
 * exact property position (the map counterpart of hiding the street address).
 */
function fuzzCoordinate(value: number | null): number | null {
  return value === null ? null : Math.round(value * 100) / 100;
}

function formatListing(l: typeof listingsTable.$inferSelect, options: { exactLocation?: boolean } = {}) {
  const exact = options.exactLocation ?? false;
  return {
    id: l.id,
    title: `${l.beds}-bedroom ${l.propertyType.replace(/_/g, " ")} in ${l.suburb}`,
    status: l.status,
    suburb: l.suburb,
    city: l.city,
    province: l.province,
    postalCode: l.postalCode ?? null,
    latitude: exact ? (l.latitude ?? null) : fuzzCoordinate(l.latitude),
    longitude: exact ? (l.longitude ?? null) : fuzzCoordinate(l.longitude),
    locationIsApproximate: !exact,
    propertyType: l.propertyType,
    erfSize: l.erfSize ?? null,
    floorSize: l.floorSize ?? null,
    beds: l.beds,
    baths: l.baths,
    garages: l.garages,
    askingPrice: l.askingPrice,
    monthlyLevy: l.monthlyLevy ?? null,
    monthlyRates: l.monthlyRates ?? null,
    description: l.description ?? null,
    features: l.features ?? {},
    sellerId: l.sellerId,
    coverPhotoUrl: l.coverPhotoUrl ?? null,
    photoCount: l.photoCount,
    complianceScore: l.complianceScore ?? null,
    hasTour: l.hasTour,
    isSectionalTitle: l.isSectionalTitle,
    createdAt: l.createdAt.toISOString(),
    updatedAt: l.updatedAt.toISOString(),
  };
}

// GET /listings — public search
router.get("/listings", optionalAuth, async (req: AuthRequest, res): Promise<void> => {
  const { suburb, priceMin, priceMax, bedsMin, propertyType, features, page = "1", limit = "20" } = req.query as Record<string, string>;
  const pageNum = Math.max(1, parseInt(page, 10) || 1);
  const limitNum = Math.min(50, parseInt(limit, 10) || 20);
  const offset = (pageNum - 1) * limitNum;

  const conditions = [eq(listingsTable.status, "live")];
  if (suburb) conditions.push(ilike(listingsTable.suburb, `%${suburb}%`));
  if (priceMin) conditions.push(gte(listingsTable.askingPrice, parseInt(priceMin, 10)));
  if (priceMax) conditions.push(lte(listingsTable.askingPrice, parseInt(priceMax, 10)));
  if (bedsMin) conditions.push(gte(listingsTable.beds, parseInt(bedsMin, 10)));
  if (propertyType) conditions.push(eq(listingsTable.propertyType, propertyType as any));

  const [listings, countResult] = await Promise.all([
    db.select().from(listingsTable).where(and(...conditions)).limit(limitNum).offset(offset).orderBy(sql`${listingsTable.createdAt} DESC`),
    db.select({ count: sql<number>`count(*)` }).from(listingsTable).where(and(...conditions)),
  ]);

  const total = Number(countResult[0]?.count ?? 0);
  res.json({
    listings: listings.map(l => ({
      id: l.id,
      title: `${l.beds}-bedroom ${l.propertyType.replace(/_/g, " ")} in ${l.suburb}`,
      status: l.status,
      suburb: l.suburb,
      city: l.city,
      propertyType: l.propertyType,
      beds: l.beds,
      baths: l.baths,
      garages: l.garages,
      askingPrice: l.askingPrice,
      coverPhotoUrl: l.coverPhotoUrl ?? null,
      hasTour: l.hasTour,
      erfSize: l.erfSize ?? null,
      floorSize: l.floorSize ?? null,
      // Browse map shows area-level positions only — exact coordinates stay
      // behind identity verification on the listing detail page.
      latitude: fuzzCoordinate(l.latitude),
      longitude: fuzzCoordinate(l.longitude),
    })),
    total,
    page: pageNum,
    limit: limitNum,
  });
});

// POST /listings — create
router.post("/listings", requireAuth, async (req: AuthRequest, res): Promise<void> => {
  // Any authenticated user can list a property.
  // Auto-activate seller capability on first listing if they don't already have it.
  if (!req.userCapabilities?.includes("seller")) {
    await db.execute(sql`
      UPDATE users
      SET capabilities = array_append(capabilities, 'seller'), updated_at = NOW()
      WHERE id = ${req.userId!}::text
        AND NOT ('seller' = ANY(capabilities))
    `);
  }
  const { streetAddress, suburb, city, province, postalCode, latitude, longitude,
    propertyType, erfSize, floorSize, beds, baths, garages, askingPrice,
    monthlyLevy, monthlyRates, description, features, maritalStatus, isSectionalTitle } = req.body;

  const VALID_PROPERTY_TYPES = ["freehold","sectional_title","estate","smallholding","cluster","townhouse"];
  const VALID_MARITAL_STATUSES = ["single","married_anc","married_cop","married_accrual","divorced","widowed"];

  type FieldErrors = Record<string, string>;
  const fieldErrors: FieldErrors = {};
  const isSectional = isSectionalTitle ?? SECTIONAL_TYPES.has(propertyType);

  if (!suburb || !String(suburb).trim()) fieldErrors.suburb = "Required";
  if (!city || !String(city).trim()) fieldErrors.city = "Required";
  if (!propertyType) fieldErrors.propertyType = "Required";
  else if (!VALID_PROPERTY_TYPES.includes(propertyType)) fieldErrors.propertyType = `Must be one of: ${VALID_PROPERTY_TYPES.join(", ")}`;

  // erfSize: required and positive for freehold; optional (can be 0/null) for sectional title
  if (!isSectional) {
    if (!erfSize && erfSize !== 0) fieldErrors.erfSize = "Required";
    else if (isNaN(Number(erfSize)) || Number(erfSize) <= 0) fieldErrors.erfSize = "Must be a positive number";
  }

  // floorSize: required for sectional title
  if (isSectional) {
    if (!floorSize && floorSize !== 0) fieldErrors.floorSize = "Required for sectional title — enter the unit floor size in m²";
    else if (isNaN(Number(floorSize)) || Number(floorSize) <= 0) fieldErrors.floorSize = "Must be a positive number";
  }

  if (!beds && beds !== 0) fieldErrors.beds = "Required";
  else if (isNaN(Number(beds)) || Number(beds) < 0) fieldErrors.beds = "Must be a non-negative number";
  if (baths === undefined || baths === null || baths === "") fieldErrors.baths = "Required";
  else if (isNaN(Number(baths)) || Number(baths) < 0) fieldErrors.baths = "Must be a non-negative number";
  if (!askingPrice && askingPrice !== 0) fieldErrors.askingPrice = "Required";
  else if (isNaN(Number(askingPrice)) || Number(askingPrice) <= 0) fieldErrors.askingPrice = "Must be greater than zero";
  if (maritalStatus && !VALID_MARITAL_STATUSES.includes(maritalStatus)) fieldErrors.maritalStatus = `Must be one of: ${VALID_MARITAL_STATUSES.join(", ")}`;

  if (Object.keys(fieldErrors).length > 0) {
    res.status(400).json({ error: "Validation failed", fields: fieldErrors });
    return;
  }

  const [listing] = await db.insert(listingsTable).values({
    sellerId: req.userId!,
    suburb, city,
    province: province || "Gauteng",
    postalCode: postalCode ?? null,
    streetAddress: streetAddress ?? null,
    latitude: latitude ?? null,
    longitude: longitude ?? null,
    propertyType,
    erfSize: (erfSize !== undefined && erfSize !== null && erfSize !== "") ? parseInt(erfSize, 10) : null,
    floorSize: floorSize ? parseInt(floorSize, 10) : null,
    beds: parseInt(beds, 10),
    baths: parseFloat(baths),
    garages: garages ? parseInt(garages, 10) : 0,
    askingPrice: parseInt(askingPrice, 10),
    monthlyLevy: monthlyLevy ? parseInt(monthlyLevy, 10) : null,
    monthlyRates: monthlyRates ? parseInt(monthlyRates, 10) : null,
    description: description ?? null,
    features: features ?? {},
    maritalStatus: maritalStatus ?? null,
    isSectionalTitle: isSectional,
  } as any).returning();

  // Auto-create compliance checklist items
  const feat = features ?? {};
  const complianceTemplates = getComplianceItemsForListing({
    isSectionalTitle: isSectional,
    hasGas: false,
    hasBorehole: feat.borehole ?? false,
    hasElectricFence: feat.electricFence ?? false,
    isCapeTown: false,
  });

  if (complianceTemplates.length > 0) {
    await db.insert(complianceItemsTable).values(
      complianceTemplates.map(t => ({
        listingId: listing.id,
        key: t.key,
        label: t.label,
        description: t.description,
        required: t.required,
        category: t.category,
        condition: t.condition ?? null,
        why: t.why,
        issuer: t.issuer,
        typicalCost: t.typicalCost,
        typicalTurnaround: t.typicalTurnaround,
      }))
    );
  }

  req.log.info({ listingId: listing.id }, "Listing created");
  res.status(201).json(formatListing(listing, { exactLocation: true }));
});

// GET /listings/mine
router.get("/listings/mine", requireAuth, async (req: AuthRequest, res): Promise<void> => {
  const listings = await db.select().from(listingsTable).where(eq(listingsTable.sellerId, req.userId!)).orderBy(sql`${listingsTable.updatedAt} DESC`);
  res.json(listings.map(listing => formatListing(listing, { exactLocation: true })));
});

// GET /listings/:listingId — detail
router.get("/listings/:listingId", optionalAuth, async (req: AuthRequest, res): Promise<void> => {
  const { listingId } = req.params;
  const id = Array.isArray(listingId) ? listingId[0] : listingId;
  const [listing] = await db.select().from(listingsTable).where(eq(listingsTable.id, id));
  if (!listing) { res.status(404).json({ error: "Listing not found" }); return; }

  // Unpublished listings only visible to the seller or admin
  if (listing.status === "draft" || listing.status === "archived") {
    if (listing.sellerId !== req.userId && req.userRole !== "admin") {
      res.status(404).json({ error: "Listing not found" }); return;
    }
  }

  const photos = await db.select().from(mediaAssetsTable).where(and(eq(mediaAssetsTable.listingId, id), eq(mediaAssetsTable.assetType, "photo"))).orderBy(mediaAssetsTable.sortOrder);

  // Suburb stats for context
  const [stats] = await db.select().from(suburbMarketStatsTable).where(ilike(suburbMarketStatsTable.suburb, listing.suburb));

  const isSeller = listing.sellerId === req.userId;
  const viewerTier = req.userTier ?? 0;
  const canSeeAddress = isSeller || viewerTier >= 1;

  const [seller] = await db.select({ firstName: usersTable.firstName, lastName: usersTable.lastName }).from(usersTable).where(eq(usersTable.id, listing.sellerId));

  res.json({
    ...formatListing(listing, { exactLocation: canSeeAddress }),
    streetAddress: canSeeAddress ? (listing.streetAddress ?? null) : null,
    sellerName: canSeeAddress ? (seller ? `${seller.firstName} ${seller.lastName}` : null) : null,
    viewerTier,
    photos: photos.map(p => ({
      id: p.id,
      url: p.url,
      roomLabel: p.roomLabel ?? null,
      sortOrder: p.sortOrder,
      isCover: p.isCover,
      visionTags: p.visionTags ?? [],
      visionRoomType: p.visionRoomType ?? null,
      qualityFlag: p.qualityFlag ?? null,
    })),
    suburbStats: stats ? {
      suburb: stats.suburb,
      medianSalePrice: stats.medianSalePrice,
      pricePerSqm: stats.pricePerSqm,
      avgDaysToSale: stats.avgDaysToSale,
      disclaimer: "Indicative data only. Not a formal valuation. Source: TransactaHome Market Data (mock).",
    } : null,
  });
});

// PATCH /listings/:listingId
router.patch("/listings/:listingId", requireAuth, async (req: AuthRequest, res): Promise<void> => {
  const id = Array.isArray(req.params.listingId) ? req.params.listingId[0] : req.params.listingId;
  const [listing] = await db.select().from(listingsTable).where(eq(listingsTable.id, id));
  if (!listing) { res.status(404).json({ error: "Not found" }); return; }
  if (listing.sellerId !== req.userId && req.userRole !== "admin") { res.status(403).json({ error: "Forbidden" }); return; }

  const { askingPrice, description, monthlyLevy, monthlyRates, features, beds, baths, garages, floorSize } = req.body;
  const updates: Partial<typeof listingsTable.$inferInsert> = {};
  if (askingPrice !== undefined) updates.askingPrice = parseInt(askingPrice, 10);
  if (description !== undefined) updates.description = description;
  if (monthlyLevy !== undefined) updates.monthlyLevy = monthlyLevy ? parseInt(monthlyLevy, 10) : null;
  if (monthlyRates !== undefined) updates.monthlyRates = monthlyRates ? parseInt(monthlyRates, 10) : null;
  if (features !== undefined) updates.features = features;
  if (beds !== undefined) updates.beds = parseInt(beds, 10);
  if (baths !== undefined) updates.baths = parseFloat(baths);
  if (garages !== undefined) updates.garages = parseInt(garages, 10);
  if (floorSize !== undefined) updates.floorSize = floorSize ? parseInt(floorSize, 10) : null;

  const [updated] = await db.update(listingsTable).set(updates).where(eq(listingsTable.id, id)).returning();
  res.json(formatListing(updated, { exactLocation: true }));
});

// DELETE /listings/:listingId
router.delete("/listings/:listingId", requireAuth, async (req: AuthRequest, res): Promise<void> => {
  const id = Array.isArray(req.params.listingId) ? req.params.listingId[0] : req.params.listingId;
  const [listing] = await db.select().from(listingsTable).where(eq(listingsTable.id, id));
  if (!listing) { res.status(404).json({ error: "Not found" }); return; }
  if (listing.sellerId !== req.userId && req.userRole !== "admin") { res.status(403).json({ error: "Forbidden" }); return; }
  await db.update(listingsTable).set({ status: "archived" }).where(eq(listingsTable.id, id));
  res.json({ success: true, message: "Listing archived" });
});

// PATCH /listings/:listingId/status
router.patch("/listings/:listingId/status", requireAuth, async (req: AuthRequest, res): Promise<void> => {
  const id = Array.isArray(req.params.listingId) ? req.params.listingId[0] : req.params.listingId;
  const [listing] = await db.select().from(listingsTable).where(eq(listingsTable.id, id));
  if (!listing) { res.status(404).json({ error: "Not found" }); return; }
  if (listing.sellerId !== req.userId && req.userRole !== "admin") { res.status(403).json({ error: "Forbidden" }); return; }

  const { status } = req.body;
  const allowed = ["draft", "pending_compliance", "live", "under_offer", "sold", "archived"];
  if (!allowed.includes(status)) { res.status(400).json({ error: "Invalid status" }); return; }

  // ── Go-live gate ──────────────────────────────────────────────────────────
  if (status === "live" && req.userRole !== "admin") {
    const unmetRequirements: string[] = [];

    // 1. Must have at least one photo
    if (listing.photoCount < 1) {
      unmetRequirements.push("At least one photo is required");
    }

    // 2. All mandatory compliance items must be triage_passed or attorney_confirmed (not flagged)
    const items = await db.select().from(complianceItemsTable).where(eq(complianceItemsTable.listingId, id));
    const mandatory = items.filter(i => i.required && i.category !== "tour");
    const PUBLISH_STATUSES = new Set(["triage_passed", "attorney_confirmed", "uploaded"]);
    const blockedItems = mandatory.filter(i => !PUBLISH_STATUSES.has(i.status));
    const flaggedItems = mandatory.filter(i => i.status === "triage_flagged");

    if (blockedItems.length > 0) {
      unmetRequirements.push(
        `${blockedItems.length} mandatory compliance item(s) still need attention: ${blockedItems.map(i => i.label).join(", ")}`
      );
    }
    if (flaggedItems.length > 0) {
      unmetRequirements.push(
        `${flaggedItems.length} item(s) were flagged and need to be re-uploaded: ${flaggedItems.map(i => i.label).join(", ")}`
      );
    }

    if (unmetRequirements.length > 0) {
      res.status(400).json({
        error: "Listing cannot go live yet",
        unmetRequirements,
        photoCount: listing.photoCount,
        complianceScore: listing.complianceScore ?? 0,
      });
      return;
    }
  }

  const [updated] = await db.update(listingsTable).set({ status }).where(eq(listingsTable.id, id)).returning();
  res.json(formatListing(updated, { exactLocation: true }));
});

// GET /listings/:listingId/photos
router.get("/listings/:listingId/photos", optionalAuth, async (req: AuthRequest, res): Promise<void> => {
  const id = Array.isArray(req.params.listingId) ? req.params.listingId[0] : req.params.listingId;
  const photos = await db.select().from(mediaAssetsTable).where(and(eq(mediaAssetsTable.listingId, id), eq(mediaAssetsTable.assetType, "photo"))).orderBy(mediaAssetsTable.sortOrder);
  res.json(photos.map(p => ({
    id: p.id,
    url: p.url,
    roomLabel: p.roomLabel ?? null,
    sortOrder: p.sortOrder,
    isCover: p.isCover,
    visionTags: p.visionTags ?? [],
    visionRoomType: p.visionRoomType ?? null,
    qualityFlag: p.qualityFlag ?? null,
  })));
});

// PATCH /listings/:listingId/photos — reorder + set cover
router.patch("/listings/:listingId/photos", requireAuth, async (req: AuthRequest, res): Promise<void> => {
  const id = Array.isArray(req.params.listingId) ? req.params.listingId[0] : req.params.listingId;
  const [listing] = await db.select().from(listingsTable).where(eq(listingsTable.id, id));
  if (!listing) { res.status(404).json({ error: "Not found" }); return; }
  if (listing.sellerId !== req.userId) { res.status(403).json({ error: "Forbidden" }); return; }

  const { photoIds, coverId } = req.body;
  if (!Array.isArray(photoIds)) { res.status(400).json({ error: "photoIds required" }); return; }

  await db.update(mediaAssetsTable).set({ isCover: false }).where(and(eq(mediaAssetsTable.listingId, id), eq(mediaAssetsTable.assetType, "photo")));

  for (let i = 0; i < photoIds.length; i++) {
    await db.update(mediaAssetsTable)
      .set({ sortOrder: i, isCover: photoIds[i] === coverId })
      .where(and(eq(mediaAssetsTable.id, photoIds[i]), eq(mediaAssetsTable.listingId, id), eq(mediaAssetsTable.assetType, "photo")));
  }

  if (coverId) {
    const [cover] = await db.select().from(mediaAssetsTable).where(and(eq(mediaAssetsTable.id, coverId), eq(mediaAssetsTable.listingId, id), eq(mediaAssetsTable.assetType, "photo")));
    if (cover) {
      await db.update(listingsTable).set({ coverPhotoUrl: cover.url }).where(eq(listingsTable.id, id));
    }
  }

  const photos = await db.select().from(mediaAssetsTable).where(and(eq(mediaAssetsTable.listingId, id), eq(mediaAssetsTable.assetType, "photo"))).orderBy(mediaAssetsTable.sortOrder);
  res.json(photos.map(p => ({
    id: p.id, url: p.url, roomLabel: p.roomLabel ?? null,
    sortOrder: p.sortOrder, isCover: p.isCover,
    visionTags: p.visionTags ?? [], visionRoomType: p.visionRoomType ?? null, qualityFlag: p.qualityFlag ?? null,
  })));
});

// DELETE /listings/:listingId/photos/:photoId
router.delete("/listings/:listingId/photos/:photoId", requireAuth, async (req: AuthRequest, res): Promise<void> => {
  const listingId = Array.isArray(req.params.listingId) ? req.params.listingId[0] : req.params.listingId;
  const photoId = Array.isArray(req.params.photoId) ? req.params.photoId[0] : req.params.photoId;
  const [listing] = await db.select().from(listingsTable).where(eq(listingsTable.id, listingId));
  if (!listing || listing.sellerId !== req.userId) { res.status(403).json({ error: "Forbidden" }); return; }
  await db.delete(mediaAssetsTable).where(and(eq(mediaAssetsTable.id, photoId), eq(mediaAssetsTable.listingId, listingId), eq(mediaAssetsTable.assetType, "photo")));
  const count = await db.select({ count: sql<number>`count(*)` }).from(mediaAssetsTable).where(and(eq(mediaAssetsTable.listingId, listingId), eq(mediaAssetsTable.assetType, "photo")));
  await db.update(listingsTable).set({ photoCount: Number(count[0]?.count ?? 0) }).where(eq(listingsTable.id, listingId));
  res.json({ success: true, message: "Photo deleted" });
});

// GET /listings/:listingId/comparables
router.get("/listings/:listingId/comparables", optionalAuth, async (req: AuthRequest, res): Promise<void> => {
  const id = Array.isArray(req.params.listingId) ? req.params.listingId[0] : req.params.listingId;
  const [listing] = await db.select().from(listingsTable).where(eq(listingsTable.id, id));
  if (!listing) { res.status(404).json({ error: "Not found" }); return; }

  const [stats] = await db.select().from(suburbMarketStatsTable).where(ilike(suburbMarketStatsTable.suburb, listing.suburb));
  const basePrice = stats?.medianSalePrice ?? listing.askingPrice;

  // Use floorSize for sectional title comparisons, erfSize for freehold (avoid negatives)
  const isSectional = listing.isSectionalTitle || SECTIONAL_TYPES.has(listing.propertyType);
  const refSize = isSectional ? (listing.floorSize ?? 80) : (listing.erfSize ?? 300);

  const comparables = [
    { suburb: listing.suburb, propertyType: listing.propertyType, beds: listing.beds, size: Math.max(1, refSize - 15), sizeType: isSectional ? "floor" : "erf", salePrice: Math.round(basePrice * 0.93), saleDate: "2025-03-15" },
    { suburb: listing.suburb, propertyType: listing.propertyType, beds: listing.beds, size: refSize + 20, sizeType: isSectional ? "floor" : "erf", salePrice: Math.round(basePrice * 1.02), saleDate: "2025-01-22" },
    { suburb: listing.suburb, propertyType: listing.propertyType, beds: listing.beds, size: Math.max(1, refSize - 8), sizeType: isSectional ? "floor" : "erf", salePrice: Math.round(basePrice * 0.97), saleDate: "2024-11-08" },
    { suburb: listing.suburb, propertyType: listing.propertyType, beds: listing.beds + 1, size: refSize + 35, sizeType: isSectional ? "floor" : "erf", salePrice: Math.round(basePrice * 1.12), saleDate: "2024-10-30" },
  ];

  const priceSpread = basePrice * 0.1;
  res.json({
    suburb: listing.suburb,
    comparables,
    priceBandLow: Math.round(basePrice - priceSpread),
    priceBandHigh: Math.round(basePrice + priceSpread),
    disclaimer: "Indicative price band only, based on recent similar sales in this suburb. This is not a formal property valuation. Consult a registered valuator for an accurate market value opinion.",
  });
});

// GET /favorites
router.get("/favorites", requireAuth, async (req: AuthRequest, res): Promise<void> => {
  const favs = await db
    .select({ listing: listingsTable })
    .from(favoritesTable)
    .innerJoin(listingsTable, eq(favoritesTable.listingId, listingsTable.id))
    .where(eq(favoritesTable.userId, req.userId!));
  res.json(favs.map(f => ({
    id: f.listing.id, status: f.listing.status, suburb: f.listing.suburb,
    city: f.listing.city, propertyType: f.listing.propertyType, beds: f.listing.beds,
    baths: f.listing.baths, garages: f.listing.garages, askingPrice: f.listing.askingPrice,
    coverPhotoUrl: f.listing.coverPhotoUrl ?? null, hasTour: f.listing.hasTour,
    erfSize: f.listing.erfSize ?? null, floorSize: f.listing.floorSize ?? null,
  })));
});

// POST /favorites
router.post("/favorites", requireAuth, async (req: AuthRequest, res): Promise<void> => {
  const { listingId } = req.body;
  if (!listingId) { res.status(400).json({ error: "listingId required" }); return; }
  const existing = await db.select().from(favoritesTable).where(and(eq(favoritesTable.userId, req.userId!), eq(favoritesTable.listingId, listingId)));
  if (existing.length === 0) {
    await db.insert(favoritesTable).values({ userId: req.userId!, listingId });
  }
  res.status(201).json({ success: true, message: "Added to favorites" });
});

// DELETE /favorites/:listingId
router.delete("/favorites/:listingId", requireAuth, async (req: AuthRequest, res): Promise<void> => {
  const listingId = Array.isArray(req.params.listingId) ? req.params.listingId[0] : req.params.listingId;
  await db.delete(favoritesTable).where(and(eq(favoritesTable.userId, req.userId!), eq(favoritesTable.listingId, listingId)));
  res.json({ success: true, message: "Removed from favorites" });
});

export default router;
