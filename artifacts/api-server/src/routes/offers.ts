import { Router, type IRouter } from "express";
import { db, offersTable, casesTable, casePartiesTable, caseTasksTable, auditEventsTable, listingsTable, usersTable, notificationsTable } from "@workspace/db";
import { eq, and } from "drizzle-orm";
import { requireAuth, type AuthRequest } from "../middlewares/auth";

const router: IRouter = Router();

function formatOffer(o: typeof offersTable.$inferSelect) {
  return {
    id: o.id,
    listingId: o.listingId,
    caseId: o.caseId ?? null,
    buyerId: o.buyerId,
    sellerId: o.sellerId,
    parentOfferId: o.parentOfferId ?? null,
    version: o.version,
    status: o.status,
    offerPrice: o.offerPrice,
    depositAmount: o.depositAmount,
    financeType: o.financeType,
    bondAmount: o.bondAmount ?? null,
    occupationDate: o.occupationDate,
    occupationalRent: o.occupationalRent ?? null,
    suspensiveConditions: o.suspensiveConditions ?? null,
    fixturesList: o.fixturesList ?? null,
    has72HourClause: o.has72HourClause,
    signedDocumentUrl: o.signedDocumentUrl ?? null,
    declineReason: o.declineReason ?? null,
    createdAt: o.createdAt.toISOString(),
    updatedAt: o.updatedAt.toISOString(),
  };
}

// POST /listings/:listingId/offers
router.post("/listings/:listingId/offers", requireAuth, async (req: AuthRequest, res): Promise<void> => {
  const listingId = Array.isArray(req.params.listingId) ? req.params.listingId[0] : req.params.listingId;

  if ((req.userTier ?? 0) < 1) {
    res.status(403).json({ error: "You must complete identity verification before submitting an offer." });
    return;
  }

  const [listing] = await db.select().from(listingsTable).where(eq(listingsTable.id, listingId));
  if (!listing) { res.status(404).json({ error: "Listing not found" }); return; }

  const { offerPrice, depositAmount, financeType, bondAmount, occupationDate,
    occupationalRent, suspensiveConditions, fixturesList, has72HourClause, message } = req.body;

  if (!offerPrice || !depositAmount || !financeType || !occupationDate) {
    res.status(400).json({ error: "offerPrice, depositAmount, financeType, and occupationDate are required" });
    return;
  }

  const [offer] = await db.insert(offersTable).values({
    listingId,
    buyerId: req.userId!,
    sellerId: listing.sellerId,
    version: 1,
    offerPrice: parseInt(offerPrice, 10),
    depositAmount: parseInt(depositAmount, 10),
    financeType,
    bondAmount: bondAmount ? parseInt(bondAmount, 10) : null,
    occupationDate,
    occupationalRent: occupationalRent ? parseInt(occupationalRent, 10) : null,
    suspensiveConditions: suspensiveConditions ?? null,
    fixturesList: fixturesList ?? null,
    has72HourClause: has72HourClause ?? false,
    message: message ?? null,
  }).returning();

  // Create a transaction case immediately
  const [txCase] = await db.insert(casesTable).values({
    listingId,
    offerId: offer.id,
    stage: "offer_submitted",
  }).returning();

  // Update offer with caseId
  await db.update(offersTable).set({ caseId: txCase.id }).where(eq(offersTable.id, offer.id));

  // Add parties
  const [buyer] = await db.select({ firstName: usersTable.firstName, lastName: usersTable.lastName }).from(usersTable).where(eq(usersTable.id, req.userId!));
  const [seller] = await db.select({ firstName: usersTable.firstName, lastName: usersTable.lastName }).from(usersTable).where(eq(usersTable.id, listing.sellerId));

  await db.insert(casePartiesTable).values([
    { caseId: txCase.id, role: "buyer", userId: req.userId!, name: buyer ? `${buyer.firstName} ${buyer.lastName}` : "Buyer", email: null },
    { caseId: txCase.id, role: "seller", userId: listing.sellerId, name: seller ? `${seller.firstName} ${seller.lastName}` : "Seller", email: null },
  ]);

  // Create initial tasks
  await db.insert(caseTasksTable).values([
    { caseId: txCase.id, title: "Review submitted offer", assignedRole: "seller", status: "pending", lane: "seller", dueDate: new Date(Date.now() + 2 * 24 * 60 * 60 * 1000), description: "Review the Offer to Purchase and either accept, decline, or counter." },
    { caseId: txCase.id, title: "Confirm buyer details and verification tier", assignedRole: "seller", status: "pending", lane: "seller", description: "Check the buyer's verification status before responding to the offer." },
  ]);

  // Record audit event
  await db.insert(auditEventsTable).values({
    caseId: txCase.id,
    eventType: "offer_submitted",
    description: `Offer of R ${(parseInt(offerPrice, 10) / 100).toLocaleString("en-ZA")} submitted by buyer.`,
    milestone: true,
    stage: "offer_submitted",
    createdBy: req.userId!,
  });

  // Notify seller
  await db.insert(notificationsTable).values({
    userId: listing.sellerId,
    type: "offer",
    title: "New offer received",
    message: `You have received an offer of R ${(parseInt(offerPrice, 10) / 100).toLocaleString("en-ZA")} on your ${listing.suburb} property.`,
    caseId: txCase.id,
    listingId,
    actionUrl: `/cases/${txCase.id}`,
  });

  // Update listing status
  await db.update(listingsTable).set({ status: "under_offer" }).where(eq(listingsTable.id, listingId));

  const updatedOffer = { ...formatOffer(offer), caseId: txCase.id };
  res.status(201).json(updatedOffer);
});

// GET /offers/:offerId
router.get("/offers/:offerId", requireAuth, async (req: AuthRequest, res): Promise<void> => {
  const offerId = Array.isArray(req.params.offerId) ? req.params.offerId[0] : req.params.offerId;
  const [offer] = await db.select().from(offersTable).where(eq(offersTable.id, offerId));
  if (!offer) { res.status(404).json({ error: "Not found" }); return; }
  if (offer.buyerId !== req.userId && offer.sellerId !== req.userId && req.userRole !== "admin") {
    res.status(403).json({ error: "Forbidden" }); return;
  }
  res.json(formatOffer(offer));
});

// POST /offers/:offerId/accept
router.post("/offers/:offerId/accept", requireAuth, async (req: AuthRequest, res): Promise<void> => {
  const offerId = Array.isArray(req.params.offerId) ? req.params.offerId[0] : req.params.offerId;
  const [offer] = await db.select().from(offersTable).where(eq(offersTable.id, offerId));
  if (!offer) { res.status(404).json({ error: "Not found" }); return; }
  if (offer.sellerId !== req.userId) { res.status(403).json({ error: "Only the seller can accept" }); return; }

  const [updated] = await db.update(offersTable).set({ status: "accepted" }).where(eq(offersTable.id, offerId)).returning();

  if (offer.caseId) {
    await db.update(casesTable).set({ stage: "otp_signing" }).where(eq(casesTable.id, offer.caseId));
    await db.insert(auditEventsTable).values({
      caseId: offer.caseId,
      eventType: "offer_accepted",
      description: "Seller accepted the offer. Proceeding to OTP signing.",
      milestone: true,
      stage: "otp_signing",
      createdBy: req.userId!,
    });

    // Add OTP signing tasks
    await db.insert(caseTasksTable).values([
      { caseId: offer.caseId, title: "Sign Offer to Purchase (buyer)", assignedRole: "buyer", status: "pending", lane: "buyer", dueDate: new Date(Date.now() + 3 * 24 * 60 * 60 * 1000), description: "Review and sign the accepted Offer to Purchase via e-signature or print-sign-scan." },
      { caseId: offer.caseId, title: "Sign Offer to Purchase (seller)", assignedRole: "seller", status: "pending", lane: "seller", dueDate: new Date(Date.now() + 3 * 24 * 60 * 60 * 1000), description: "Sign the Offer to Purchase to complete the OTP." },
    ]);

    // Notify buyer
    await db.insert(notificationsTable).values({
      userId: offer.buyerId,
      type: "offer",
      title: "Offer accepted!",
      message: "The seller has accepted your offer. Please sign the Offer to Purchase to proceed.",
      caseId: offer.caseId,
      actionUrl: `/cases/${offer.caseId}`,
    });
  }

  res.json(formatOffer(updated));
});

// POST /offers/:offerId/decline
router.post("/offers/:offerId/decline", requireAuth, async (req: AuthRequest, res): Promise<void> => {
  const offerId = Array.isArray(req.params.offerId) ? req.params.offerId[0] : req.params.offerId;
  const [offer] = await db.select().from(offersTable).where(eq(offersTable.id, offerId));
  if (!offer) { res.status(404).json({ error: "Not found" }); return; }
  if (offer.sellerId !== req.userId && offer.buyerId !== req.userId) { res.status(403).json({ error: "Forbidden" }); return; }

  const { reason } = req.body;
  const [updated] = await db.update(offersTable).set({ status: "declined", declineReason: reason ?? null }).where(eq(offersTable.id, offerId)).returning();

  if (offer.caseId) {
    await db.insert(auditEventsTable).values({
      caseId: offer.caseId,
      eventType: "offer_declined",
      description: `Offer declined. Reason: ${reason ?? "No reason provided"}`,
      milestone: false,
      createdBy: req.userId!,
    });
  }

  res.json(formatOffer(updated));
});

// POST /offers/:offerId/counter
router.post("/offers/:offerId/counter", requireAuth, async (req: AuthRequest, res): Promise<void> => {
  const offerId = Array.isArray(req.params.offerId) ? req.params.offerId[0] : req.params.offerId;
  const [original] = await db.select().from(offersTable).where(eq(offersTable.id, offerId));
  if (!original) { res.status(404).json({ error: "Not found" }); return; }
  if (original.sellerId !== req.userId && original.buyerId !== req.userId) { res.status(403).json({ error: "Forbidden" }); return; }

  // Mark original as countered
  await db.update(offersTable).set({ status: "countered" }).where(eq(offersTable.id, offerId));

  const { offerPrice, depositAmount, financeType, bondAmount, occupationDate,
    occupationalRent, suspensiveConditions, fixturesList, has72HourClause, message } = req.body;

  const [counter] = await db.insert(offersTable).values({
    listingId: original.listingId,
    buyerId: original.buyerId,
    sellerId: original.sellerId,
    caseId: original.caseId,
    parentOfferId: original.id,
    version: original.version + 1,
    offerPrice: parseInt(offerPrice, 10),
    depositAmount: parseInt(depositAmount, 10),
    financeType,
    bondAmount: bondAmount ? parseInt(bondAmount, 10) : null,
    occupationDate,
    occupationalRent: occupationalRent ? parseInt(occupationalRent, 10) : null,
    suspensiveConditions: suspensiveConditions ?? null,
    fixturesList: fixturesList ?? null,
    has72HourClause: has72HourClause ?? false,
    message: message ?? null,
  }).returning();

  if (original.caseId) {
    await db.update(casesTable).set({ stage: "negotiating", offerId: counter.id }).where(eq(casesTable.id, original.caseId));
    await db.insert(auditEventsTable).values({
      caseId: original.caseId,
      eventType: "counter_offer",
      description: `Counter-offer version ${counter.version} submitted at R ${(parseInt(offerPrice, 10) / 100).toLocaleString("en-ZA")}.`,
      milestone: false,
      stage: "negotiating",
      createdBy: req.userId!,
    });
  }

  res.status(201).json(formatOffer(counter));
});

// POST /offers/:offerId/sign
router.post("/offers/:offerId/sign", requireAuth, async (req: AuthRequest, res): Promise<void> => {
  const offerId = Array.isArray(req.params.offerId) ? req.params.offerId[0] : req.params.offerId;
  const [offer] = await db.select().from(offersTable).where(eq(offersTable.id, offerId));
  if (!offer) { res.status(404).json({ error: "Not found" }); return; }
  if (offer.buyerId !== req.userId && offer.sellerId !== req.userId) { res.status(403).json({ error: "Forbidden" }); return; }

  const { signatureMethod, signedDocumentKey } = req.body;

  const isBuyer = offer.buyerId === req.userId;
  const newStatus = isBuyer ? "signed_buyer" : "signed_seller";
  const docUrl = signedDocumentKey ? `/mock-storage/${signedDocumentKey}` : `/mock-storage/esign-${offer.id}-${isBuyer ? "buyer" : "seller"}`;

  const [updated] = await db.update(offersTable)
    .set({ status: newStatus, signedDocumentUrl: docUrl })
    .where(eq(offersTable.id, offerId))
    .returning();

  if (offer.caseId) {
    // Check if both parties have signed
    const bothSigned = (isBuyer && offer.status === "signed_seller") || (!isBuyer && offer.status === "signed_buyer");
    if (bothSigned) {
      await db.update(casesTable).set({ stage: "signed" }).where(eq(casesTable.id, offer.caseId));
      await db.insert(auditEventsTable).values({
        caseId: offer.caseId,
        eventType: "otp_signed",
        description: "Offer to Purchase signed by all parties. Transaction is now legally binding.",
        milestone: true,
        stage: "signed",
        createdBy: req.userId!,
      });
    } else {
      await db.insert(auditEventsTable).values({
        caseId: offer.caseId,
        eventType: "otp_signed_partial",
        description: `OTP signed by ${isBuyer ? "buyer" : "seller"} via ${signatureMethod}.`,
        milestone: false,
        stage: "otp_signing",
        createdBy: req.userId!,
      });
    }
  }

  res.json(formatOffer(updated));
});

export default router;
