import { Router, type IRouter } from "express";
import { db, offersTable, casesTable, casePartiesTable, caseTasksTable, auditEventsTable, listingsTable, usersTable, notificationsTable } from "@workspace/db";
import { eq, and, sql } from "drizzle-orm";
import { requireAuth, type AuthRequest } from "../middlewares/auth";

const router: IRouter = Router();

function formatClause72Deadline(expiresAt: Date): string {
  return `${expiresAt.toLocaleString("en-ZA", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "Africa/Johannesburg",
  })} SAST`;
}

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
  const { offerPrice, depositAmount, financeType, bondAmount, occupationDate,
    occupationalRent, suspensiveConditions, fixturesList, has72HourClause, message } = req.body;
  if (!offerPrice || !depositAmount || !financeType || !occupationDate) {
    res.status(400).json({ error: "offerPrice, depositAmount, financeType, and occupationDate are required" });
    return;
  }
  const parsedOfferPrice = parseInt(offerPrice, 10);

  const result = await db.transaction(async tx => {
    // Offer creation and lapse both lock this row, so they cannot observe or
    // overwrite an intermediate listing/case state.
    await tx.execute(sql`SELECT id FROM listings WHERE id = ${listingId} FOR UPDATE`);
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${listingId}, 0))`);
    const [listing] = await tx.select().from(listingsTable).where(eq(listingsTable.id, listingId));
    if (!listing) return { error: "not_found" as const };
    const existingOffers = await tx.select().from(offersTable).where(eq(offersTable.listingId, listingId));
    const triggeredOffer = existingOffers.find(existing =>
      existing.buyerId !== req.userId &&
      existing.has72HourClause &&
      ["accepted", "signed_buyer", "signed_seller", "fully_signed"].includes(existing.status) &&
      parsedOfferPrice > existing.offerPrice
    );
    if (listing.status !== "live") {
      // A listing that is under offer normally rejects new offers — unless the
      // accepted offer carries a 72-hour clause and this offer beats its price,
      // in which case the competing offer must be allowed through to activate
      // the clause (the whole point of a 72-hour continued-marketing clause).
      const hasActiveOffer = existingOffers.some(o => o.status !== "declined");
      if (hasActiveOffer && !triggeredOffer) {
        return { error: "not_live" as const, status: listing.status };
      }
    }

    const [offer] = await tx.insert(offersTable).values({
      listingId, buyerId: req.userId!, sellerId: listing.sellerId, version: 1,
      proposedBy: req.userId!, offerPrice: parsedOfferPrice,
      depositAmount: parseInt(depositAmount, 10), financeType,
      bondAmount: bondAmount ? parseInt(bondAmount, 10) : null, occupationDate,
      occupationalRent: occupationalRent ? parseInt(occupationalRent, 10) : null,
      suspensiveConditions: suspensiveConditions ?? null, fixturesList: fixturesList ?? null,
      has72HourClause: has72HourClause ?? false, message: message ?? null,
    } as any).returning();
    const [txCase] = await tx.insert(casesTable).values({
      listingId, offerId: offer.id, stage: "offer_submitted",
    }).returning();
    await tx.update(offersTable).set({ caseId: txCase.id }).where(eq(offersTable.id, offer.id));

    const [buyer] = await tx.select({ firstName: usersTable.firstName, lastName: usersTable.lastName }).from(usersTable).where(eq(usersTable.id, req.userId!));
    const [seller] = await tx.select({ firstName: usersTable.firstName, lastName: usersTable.lastName }).from(usersTable).where(eq(usersTable.id, listing.sellerId));
    await tx.insert(casePartiesTable).values([
      { caseId: txCase.id, role: "buyer", userId: req.userId!, name: buyer ? `${buyer.firstName} ${buyer.lastName}` : "Buyer", email: null },
      { caseId: txCase.id, role: "seller", userId: listing.sellerId, name: seller ? `${seller.firstName} ${seller.lastName}` : "Seller", email: null },
    ]);
    await tx.insert(caseTasksTable).values([
      { caseId: txCase.id, title: "Review submitted offer", assignedRole: "seller", status: "pending", lane: "seller", dueDate: new Date(Date.now() + 2 * 24 * 60 * 60 * 1000), description: "Review the Offer to Purchase and either accept, decline, or counter." },
      { caseId: txCase.id, title: "Confirm buyer details and verification tier", assignedRole: "seller", status: "pending", lane: "seller", description: "Check the buyer's verification status before responding to the offer." },
    ]);
    await tx.insert(auditEventsTable).values({
      caseId: txCase.id, eventType: "offer_submitted",
      description: `Offer of R ${(parseInt(offerPrice, 10) / 100).toLocaleString("en-ZA")} submitted by buyer.`,
      milestone: true, stage: "offer_submitted", createdBy: req.userId!,
    });
    await tx.insert(notificationsTable).values({
      userId: listing.sellerId, type: "offer", title: "New offer received",
      message: `You have received an offer of R ${(parseInt(offerPrice, 10) / 100).toLocaleString("en-ZA")} on your ${listing.suburb} property.`,
      caseId: txCase.id, listingId, actionUrl: `/cases/${txCase.id}`,
    });
    if (triggeredOffer?.caseId) {
      const [activation] = await tx.select({ id: auditEventsTable.id }).from(auditEventsTable)
        .where(and(
          eq(auditEventsTable.caseId, triggeredOffer.caseId),
          eq(auditEventsTable.eventType, "72_hour_clause_activated"),
        )).limit(1);
      if (!activation) {
        const expiresAt = new Date(Date.now() + 72 * 60 * 60 * 1000);
        const formattedDeadline = formatClause72Deadline(expiresAt);
        await tx.update(casesTable).set({
          clause72ExpiresAt: expiresAt,
          competingCaseId: txCase.id,
          clause72Resolution: "pending",
          clause72ResolvedAt: null,
        }).where(eq(casesTable.id, triggeredOffer.caseId));
        await tx.insert(notificationsTable).values({
          userId: triggeredOffer.buyerId, type: "offer", title: "72-hour clause activated",
          message: `The seller has received a better offer. Remove your suspensive conditions before ${formattedDeadline} or the sale will proceed with the competing offer.`,
          caseId: triggeredOffer.caseId, listingId, actionUrl: `/cases/${triggeredOffer.caseId}`,
        });
        await tx.insert(auditEventsTable).values({
          caseId: triggeredOffer.caseId, eventType: "72_hour_clause_activated",
          description: `A better competing offer activated the 72-hour clause. The original buyer has until ${expiresAt.toISOString()} to remove their suspensive conditions.`,
          milestone: true, stage: "suspensive_conditions", createdBy: req.userId!,
          metadata: { expiresAt: expiresAt.toISOString(), competingCaseId: txCase.id },
        });
      }
    }
    await tx.update(listingsTable).set({ status: "under_offer" }).where(eq(listingsTable.id, listingId));
    return { offer, txCase };
  });

  if ("error" in result) {
    if (result.error === "not_found") res.status(404).json({ error: "Listing not found" });
    else res.status(409).json({ error: "This listing is not available for offers.", currentStatus: result.status });
    return;
  }
  res.status(201).json({ ...formatOffer(result.offer), caseId: result.txCase.id });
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
// The party that did NOT propose the current version accepts it.
// proposedBy is tracked explicitly on each offer/counter row.
router.post("/offers/:offerId/accept", requireAuth, async (req: AuthRequest, res): Promise<void> => {
  const offerId = Array.isArray(req.params.offerId) ? req.params.offerId[0] : req.params.offerId;
  const result = await db.transaction(async tx => {
    // Acceptance and decline must claim the listing and offer in the same
    // order. This prevents either decision from acting on a stale pending
    // offer or publishing side effects after the other decision wins.
    const offerRows = await tx.execute(sql`
      SELECT listing_id
      FROM offers
      WHERE id = ${offerId}
    `);
    const foundOffer = offerRows.rows?.[0] as { listing_id?: string } | undefined;
    if (!foundOffer?.listing_id) return { error: "not_found" as const };

    await tx.execute(sql`SELECT id FROM listings WHERE id = ${foundOffer.listing_id} FOR UPDATE`);
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${foundOffer.listing_id}, 0))`);
    await tx.execute(sql`SELECT id FROM offers WHERE id = ${offerId} FOR UPDATE`);

    const [offer] = await tx.select().from(offersTable).where(eq(offersTable.id, offerId));
    if (!offer) return { error: "not_found" as const };
    if (offer.buyerId !== req.userId && offer.sellerId !== req.userId) {
      return { error: "forbidden" as const };
    }

    // Must be pending to accept (cannot accept a countered/declined/signed offer).
    // A concurrent decline may have claimed the offer while this request was
    // waiting for the lifecycle locks, so this is a conflict rather than a
    // malformed request.
    if (offer.status !== "pending") {
      return { error: "not_acceptable" as const, status: offer.status };
    }

    // Use explicit proposedBy to determine who must accept
    const proposedById = offer.proposedBy ?? offer.buyerId;
    if (req.userId === proposedById) {
      const proposerLabel = proposedById === offer.buyerId ? "buyer" : "seller";
      return { error: "proposer" as const, proposerLabel };
    }

    const [updated] = await tx.update(offersTable).set({ status: "accepted" })
      .where(and(eq(offersTable.id, offerId), eq(offersTable.status, "pending"))).returning();
    if (!updated) return { error: "not_acceptable" as const, status: offer.status };

    if (offer.caseId) {
      await tx.update(casesTable).set({ stage: "otp_signing" }).where(eq(casesTable.id, offer.caseId));
      await tx.insert(auditEventsTable).values({
        caseId: offer.caseId,
        eventType: "offer_accepted",
        description: `Offer accepted. Proceeding to OTP signing.`,
        milestone: true,
        stage: "otp_signing",
        createdBy: req.userId!,
      });

      // Add OTP signing tasks
      await tx.insert(caseTasksTable).values([
        { caseId: offer.caseId, title: "Sign Offer to Purchase (buyer)", assignedRole: "buyer", status: "pending", lane: "buyer", dueDate: new Date(Date.now() + 3 * 24 * 60 * 60 * 1000), description: "Review and sign the accepted Offer to Purchase via e-signature or print-sign-scan." },
        { caseId: offer.caseId, title: "Sign Offer to Purchase (seller)", assignedRole: "seller", status: "pending", lane: "seller", dueDate: new Date(Date.now() + 3 * 24 * 60 * 60 * 1000), description: "Sign the Offer to Purchase to complete the OTP." },
      ]);

      // Notify the other party
      const otherPartyId = offer.proposedBy === offer.sellerId ? offer.buyerId : offer.sellerId;
      await tx.insert(notificationsTable).values({
        userId: otherPartyId,
        type: "offer",
        title: "Offer accepted",
        message: "The offer has been accepted. Both parties must now sign the OTP.",
        caseId: offer.caseId,
        actionUrl: `/cases/${offer.caseId}`,
      });
    }

    return { updated };
  });

  if ("error" in result) {
    if (result.error === "not_found") res.status(404).json({ error: "Not found" });
    else if (result.error === "forbidden") res.status(403).json({ error: "Forbidden" });
    else if (result.error === "proposer") {
      res.status(403).json({
        error: `This offer was proposed by the ${result.proposerLabel}. Only the other party can accept it.`,
      });
    } else {
      res.status(409).json({
        error: `Cannot accept an offer with status "${result.status}". Only pending offers can be accepted.`,
        currentStatus: result.status,
      });
    }
    return;
  }

  res.json(formatOffer(result.updated));
});

// POST /offers/:offerId/decline
router.post("/offers/:offerId/decline", requireAuth, async (req: AuthRequest, res): Promise<void> => {
  const offerId = Array.isArray(req.params.offerId) ? req.params.offerId[0] : req.params.offerId;
  const { reason } = req.body;
  const result = await db.transaction(async tx => {
    const offerRows = await tx.execute(sql`
      SELECT listing_id
      FROM offers
      WHERE id = ${offerId}
    `);
    const foundOffer = offerRows.rows?.[0] as { listing_id?: string } | undefined;
    if (!foundOffer?.listing_id) return { error: "not_found" as const };

    await tx.execute(sql`SELECT id FROM listings WHERE id = ${foundOffer.listing_id} FOR UPDATE`);
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${foundOffer.listing_id}, 0))`);
    await tx.execute(sql`SELECT id FROM offers WHERE id = ${offerId} FOR UPDATE`);

    const [offer] = await tx.select().from(offersTable).where(eq(offersTable.id, offerId));
    if (!offer) return { error: "not_found" as const };
    if (offer.sellerId !== req.userId && offer.buyerId !== req.userId) {
      return { error: "forbidden" as const };
    }
    if (offer.status !== "pending") {
      return { error: "not_declinable" as const, status: offer.status };
    }

    const [updated] = await tx.update(offersTable)
      .set({ status: "declined", declineReason: reason ?? null })
      .where(eq(offersTable.id, offerId))
      .returning();

    if (offer.caseId) {
      await tx.update(casesTable)
        .set({ status: "cancelled" })
        .where(eq(casesTable.id, offer.caseId));
      await tx.insert(auditEventsTable).values({
        caseId: offer.caseId,
        eventType: "offer_declined",
        description: `Offer declined. Reason: ${reason ?? "No reason provided"}`,
        milestone: false,
        createdBy: req.userId!,
      });
    }

    await tx.execute(sql`
      UPDATE listings
      SET status = 'live', updated_at = NOW()
      WHERE id = ${offer.listingId}
        AND NOT EXISTS (
          SELECT 1
          FROM offers
          WHERE listing_id = ${offer.listingId}
            AND status <> 'declined'
        )
    `);

    return { updated };
  });

  if ("error" in result) {
    if (result.error === "not_found") res.status(404).json({ error: "Not found" });
    else if (result.error === "forbidden") res.status(403).json({ error: "Forbidden" });
    else res.status(409).json({
      error: `Cannot decline an offer with status "${result.status}". Only pending offers can be declined.`,
      currentStatus: result.status,
    });
    return;
  }

  res.json(formatOffer(result.updated));
});

// POST /offers/:offerId/counter
// Inherits all terms from parent offer; caller can override any of them.
// Required: offerPrice. All other fields fall back to parent values if omitted.
router.post("/offers/:offerId/counter", requireAuth, async (req: AuthRequest, res): Promise<void> => {
  const offerId = Array.isArray(req.params.offerId) ? req.params.offerId[0] : req.params.offerId;
  const [original] = await db.select().from(offersTable).where(eq(offersTable.id, offerId));
  if (!original) { res.status(404).json({ error: "Not found" }); return; }
  if (original.sellerId !== req.userId && original.buyerId !== req.userId) {
    res.status(403).json({ error: "Forbidden" }); return;
  }
  if (original.status !== "pending") {
    res.status(409).json({
      error: `Cannot counter an offer with status "${original.status}". Only pending offers can be countered.`,
      currentStatus: original.status,
    });
    return;
  }

  // Negotiation must alternate: only the party who received this version may counter it.
  const proposedById = original.proposedBy ?? original.buyerId;
  if (req.userId === proposedById) {
    const proposerLabel = proposedById === original.buyerId ? "buyer" : "seller";
    res.status(403).json({
      error: `This offer was proposed by the ${proposerLabel}. Only the other party can counter it.`,
    });
    return;
  }

  // Only the new price is mandatory; every omitted term inherits from the
  // parent offer below, so a price-only counter keeps the other OTP terms.
  const { offerPrice, depositAmount, financeType, bondAmount, occupationDate,
    occupationalRent, suspensiveConditions, fixturesList, has72HourClause, message } = req.body;

  if (!offerPrice) {
    res.status(400).json({ error: "offerPrice is required" });
    return;
  }

  const parsedPrice = parseInt(String(offerPrice).replace(/\D/g, ""), 10);
  if (isNaN(parsedPrice) || parsedPrice <= 0) {
    res.status(400).json({ error: "offerPrice must be a positive integer (ZAR cents)" });
    return;
  }

  // Inherit omitted fields from the parent offer
  const parsedDeposit = depositAmount !== undefined
    ? parseInt(String(depositAmount).replace(/\D/g, ""), 10)
    : original.depositAmount;
  if (isNaN(parsedDeposit) || parsedDeposit < 0) {
    res.status(400).json({ error: "depositAmount must be a non-negative integer (ZAR cents)" });
    return;
  }

  const resolvedBondAmount = bondAmount !== undefined
    ? (bondAmount ? parseInt(String(bondAmount).replace(/\D/g, ""), 10) : null)
    : original.bondAmount;

  const counter = await db.transaction(async tx => {
    const [claimedParent] = await tx.update(offersTable)
      .set({ status: "countered" })
      .where(and(eq(offersTable.id, offerId), eq(offersTable.status, "pending")))
      .returning({ id: offersTable.id });

    if (!claimedParent) return null;

    const [createdCounter] = await tx.insert(offersTable).values({
      listingId: original.listingId,
      buyerId: original.buyerId,
      sellerId: original.sellerId,
      caseId: original.caseId,
      parentOfferId: original.id,
      version: original.version + 1,
      proposedBy: req.userId!,
      offerPrice: parsedPrice,
      depositAmount: parsedDeposit,
      financeType: financeType ?? original.financeType,
      bondAmount: resolvedBondAmount,
      occupationDate: occupationDate ?? original.occupationDate,
      occupationalRent: occupationalRent !== undefined
        ? (occupationalRent ? parseInt(String(occupationalRent).replace(/\D/g, ""), 10) : null)
        : original.occupationalRent,
      suspensiveConditions: suspensiveConditions !== undefined ? suspensiveConditions : original.suspensiveConditions,
      fixturesList: fixturesList !== undefined ? fixturesList : original.fixturesList,
      has72HourClause: has72HourClause !== undefined ? has72HourClause : original.has72HourClause,
      message: message ?? null,
    } as any).returning();

    return createdCounter;
  });

  if (!counter) {
    res.status(409).json({ error: "This offer has already been countered or is no longer pending." });
    return;
  }
  if (original.caseId) {
    await db.insert(auditEventsTable).values({
      caseId: original.caseId, eventType: "counter_offer",
      description: `Counter-offer of R ${(parsedPrice / 100).toLocaleString("en-ZA")} submitted.`,
      milestone: false, createdBy: req.userId!,
    });
    const otherPartyId = req.userId === original.buyerId ? original.sellerId : original.buyerId;
    await db.insert(notificationsTable).values({
      userId: otherPartyId,
      type: "offer",
      title: "Counter-offer received",
      message: `A counter-offer of R ${(parsedPrice / 100).toLocaleString("en-ZA")} has been submitted.`,
      caseId: original.caseId,
      actionUrl: `/cases/${original.caseId}`,
    });
  }

  res.status(201).json(formatOffer(counter));
});

// POST /offers/:offerId/remove-suspensive-conditions
router.post("/offers/:offerId/remove-suspensive-conditions", requireAuth, async (req: AuthRequest, res): Promise<void> => {
  const offerId = Array.isArray(req.params.offerId) ? req.params.offerId[0] : req.params.offerId;
  const [offer] = await db.select().from(offersTable).where(eq(offersTable.id, offerId));
  if (!offer?.caseId) { res.status(404).json({ error: "Offer not found" }); return; }
  if (offer.buyerId !== req.userId) { res.status(403).json({ error: "Only the original buyer can remove these conditions" }); return; }

  const [txCase] = await db.select().from(casesTable).where(eq(casesTable.id, offer.caseId));
  if (!txCase || txCase.clause72Resolution !== "pending" || !txCase.clause72ExpiresAt) {
    res.status(409).json({ error: "There is no active 72-hour clause for this transaction" }); return;
  }
  if (txCase.clause72ExpiresAt.getTime() <= Date.now()) {
    res.status(410).json({ error: "The 72-hour response window has expired" }); return;
  }

  const resolvedAt = new Date();
  const result = await db.transaction(async trx => {
    const [claimed] = await trx.update(casesTable).set({
      clause72Resolution: "conditions_removed",
      clause72ResolvedAt: resolvedAt,
    }).where(and(
      eq(casesTable.id, txCase.id),
      eq(casesTable.clause72Resolution, "pending"),
      sql`${casesTable.clause72ExpiresAt} > NOW()`,
    )).returning();
    if (!claimed) return null;

    const [updatedOffer] = await trx.update(offersTable)
      .set({ suspensiveConditions: null })
      .where(eq(offersTable.id, offer.id))
      .returning();
    if (txCase.competingCaseId) {
      const [competingCase] = await trx.select().from(casesTable).where(eq(casesTable.id, txCase.competingCaseId));
      if (competingCase) {
        const [competingOffer] = await trx.select().from(offersTable).where(eq(offersTable.id, competingCase.offerId));
        await trx.update(offersTable).set({
          status: "declined",
          declineReason: "Original buyer removed suspensive conditions within the 72-hour window.",
        }).where(eq(offersTable.id, competingCase.offerId));
        await trx.update(casesTable).set({ status: "cancelled" }).where(eq(casesTable.id, competingCase.id));
        await trx.insert(auditEventsTable).values({
          caseId: competingCase.id,
          eventType: "competing_offer_declined",
          description: "The original buyer removed their suspensive conditions within the 72-hour window, so this competing transaction was cancelled.",
          milestone: true,
          stage: competingCase.stage,
          createdBy: req.userId!,
          metadata: { originalCaseId: txCase.id, resolvedAt: resolvedAt.toISOString() },
        });
        if (competingOffer) {
          await trx.insert(notificationsTable).values([
            {
              userId: competingOffer.buyerId,
              type: "offer",
              title: "Competing offer did not proceed",
              message: "The original buyer removed their suspensive conditions within the 72-hour window, so your competing transaction has been cancelled.",
              caseId: competingCase.id,
              actionUrl: `/cases/${competingCase.id}`,
            },
            {
              userId: competingOffer.sellerId,
              type: "offer",
              title: "Original transaction retained",
              message: "The original buyer removed their suspensive conditions in time. The original transaction continues and the competing offer was declined.",
              caseId: txCase.id,
              actionUrl: `/cases/${txCase.id}`,
            },
          ]);
        }
      }
    }
    await trx.insert(auditEventsTable).values({
      caseId: txCase.id,
      eventType: "72_hour_conditions_removed",
      description: "The original buyer removed all suspensive conditions before the 72-hour deadline. The original transaction continues.",
      milestone: true,
      stage: txCase.stage,
      createdBy: req.userId!,
      metadata: { resolvedAt: resolvedAt.toISOString(), competingCaseId: txCase.competingCaseId },
    });
    return updatedOffer;
  });

  if (!result) { res.status(409).json({ error: "The 72-hour clause has already been resolved" }); return; }
  res.json(formatOffer(result));
});

// POST /offers/:offerId/sign
// Only permitted when offer.status is "accepted", "signed_buyer", or "signed_seller".
// A party may not sign again if they already have.
router.post("/offers/:offerId/sign", requireAuth, async (req: AuthRequest, res): Promise<void> => {
  const offerId = Array.isArray(req.params.offerId) ? req.params.offerId[0] : req.params.offerId;
  const [offer] = await db.select().from(offersTable).where(eq(offersTable.id, offerId));
  if (!offer) { res.status(404).json({ error: "Not found" }); return; }
  if (offer.buyerId !== req.userId && offer.sellerId !== req.userId) {
    res.status(403).json({ error: "Forbidden" }); return;
  }

  const isBuyer = offer.buyerId === req.userId;

  // State gate: can only sign an accepted offer or one where the other party has already signed
  const SIGNABLE_STATUSES = new Set(["accepted", "signed_buyer", "signed_seller"]);
  if (!SIGNABLE_STATUSES.has(offer.status)) {
    res.status(400).json({
      error: `Cannot sign an offer with status "${offer.status}". The offer must be accepted first.`,
      currentStatus: offer.status,
    });
    return;
  }

  // Double-sign guard
  if (isBuyer && offer.status === "signed_buyer") {
    res.status(400).json({ error: "You have already signed this offer." }); return;
  }
  if (!isBuyer && offer.status === "signed_seller") {
    res.status(400).json({ error: "You have already signed this offer." }); return;
  }

  const { signatureMethod, signedDocumentKey } = req.body;

  const docUrl = signedDocumentKey ? `/api/files/${signedDocumentKey}` : `/api/files/esign-${offer.id}-${isBuyer ? "buyer" : "seller"}`;

  // Determine if this signature completes the OTP (both parties have now signed)
  const bothSigned = (isBuyer && offer.status === "signed_seller") || (!isBuyer && offer.status === "signed_buyer");
  // When both have signed set a terminal status so the sign endpoint rejects further calls
  const terminalStatus = bothSigned ? "fully_signed" : (isBuyer ? "signed_buyer" : "signed_seller");

  const [updated] = await db.update(offersTable)
    .set({ status: terminalStatus as any, signedDocumentUrl: docUrl })
    .where(eq(offersTable.id, offerId))
    .returning();

  if (offer.caseId) {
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

      // Notify all parties
      const parties = await db.select().from(casePartiesTable).where(eq(casePartiesTable.caseId, offer.caseId));
      const others = parties.filter(p => p.userId && p.userId !== req.userId);
      if (others.length > 0) {
        await db.insert(notificationsTable).values(
          others.map(p => ({
            userId: p.userId!,
            type: "milestone" as const,
            title: "OTP fully signed",
            message: "Both parties have signed the Offer to Purchase. The transaction is now legally binding.",
            caseId: offer.caseId!,
            actionUrl: `/cases/${offer.caseId}`,
          }))
        );
      }
    } else {
      await db.insert(auditEventsTable).values({
        caseId: offer.caseId,
        eventType: "otp_signed_partial",
        description: `OTP signed by ${isBuyer ? "buyer" : "seller"} via ${signatureMethod ?? "esign"}.`,
        milestone: false,
        stage: "otp_signing",
        createdBy: req.userId!,
      });

      // Notify other party that their signature is needed
      const otherPartyId = isBuyer ? offer.sellerId : offer.buyerId;
      await db.insert(notificationsTable).values({
        userId: otherPartyId,
        type: "offer",
        title: "Your signature is required",
        message: `The ${isBuyer ? "buyer" : "seller"} has signed the OTP. Please sign to complete the agreement.`,
        caseId: offer.caseId,
        actionUrl: `/cases/${offer.caseId}`,
      });
    }
  }

  res.json(formatOffer(updated));
});

export default router;
