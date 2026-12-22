/**
 * Lender (bank) workspace routes.
 *
 * A bank consultant mapped in lender_users works their bank's application
 * queue: progresses each application through the assessment stages, issues the
 * decision (approval-in-principle or decline), and answers buyer questions on
 * the per-lender message thread. Every stage change advises the buyer via an
 * in-app notification and the case audit trail, and the buyer's bond tracker
 * shows the stage live.
 *
 * Access comes ONLY from the lender_users mapping (seed/admin-granted) — a
 * self-registered account can never act as a bank.
 */
import { Router, type IRouter } from "express";
import { and, desc, eq, sql } from "drizzle-orm";
import {
  db,
  bondApplicationsTable,
  lenderOffersTable,
  lenderUsersTable,
  casesTable,
  usersTable,
  notificationsTable,
  auditEventsTable,
} from "@workspace/db";
import { requireAuth, type AuthRequest } from "../middlewares/auth";
import { LENDER_PROGRESS_STAGES, type LenderProgressStage } from "../services/bond-marketplace";

const router: IRouter = Router();

function qrows(result: any): any[] { return (result?.rows ?? []) as any[]; }
const param = (value: string | string[]) => (Array.isArray(value) ? value[0] : value) as string;

async function getLenderMembership(userId: string) {
  const [membership] = await db.select().from(lenderUsersTable)
    .where(eq(lenderUsersTable.userId, userId));
  return membership ?? null;
}

const STAGE_LABELS: Record<LenderProgressStage, string> = {
  received: "Application received",
  in_assessment: "In assessment",
  credit_check: "Credit check in progress",
  valuation: "Property valuation in progress",
  decision_issued: "Decision issued",
};

// ─── GET /lender/me — the caller's bank membership (used for nav gating) ──────
router.get("/lender/me", requireAuth, async (req: AuthRequest, res): Promise<void> => {
  const membership = await getLenderMembership(req.userId!);
  res.json(membership
    ? { lenderCode: membership.lenderCode, bankName: membership.bankName }
    : { lenderCode: null, bankName: null });
});

// ─── GET /lender/queue — the bank's application queue ─────────────────────────
router.get("/lender/queue", requireAuth, async (req: AuthRequest, res): Promise<void> => {
  const membership = await getLenderMembership(req.userId!);
  if (!membership) { res.status(403).json({ error: "No lender workspace for this account" }); return; }

  const rows = qrows(await db.execute(sql`
    SELECT
      offer.id AS offer_id, offer.status, offer.progress_stage, offer.created_at AS routed_at,
      offer.interest_rate, offer.approved_amount, offer.decline_reason,
      application.id AS application_id, application.case_id,
      application.loan_amount, application.deposit_amount, application.property_value,
      application.income_monthly, application.expenses_monthly,
      application.employment_type, application.employment_duration_months, application.term_months,
      buyer.first_name AS buyer_first_name, buyer.last_name AS buyer_last_name,
      listing.suburb, listing.city,
      tx_case.status AS case_status
    FROM lender_offers offer
    JOIN bond_applications application ON application.id = offer.application_id
    JOIN cases tx_case ON tx_case.id = application.case_id
    JOIN listings listing ON listing.id = tx_case.listing_id
    JOIN users buyer ON buyer.id = application.buyer_id
    WHERE offer.lender_code = ${membership.lenderCode}
    ORDER BY (offer.status = 'pending') DESC, offer.created_at DESC
    LIMIT 100
  `));

  res.json({
    bankName: membership.bankName,
    lenderCode: membership.lenderCode,
    applications: rows.map(row => ({
      offerId: row.offer_id,
      applicationId: row.application_id,
      caseId: row.case_id,
      status: row.status,
      progressStage: row.progress_stage,
      progressLabel: STAGE_LABELS[row.progress_stage as LenderProgressStage] ?? row.progress_stage,
      routedAt: row.routed_at,
      caseStatus: row.case_status,
      buyerName: `${row.buyer_first_name} ${row.buyer_last_name}`,
      area: `${row.suburb}, ${row.city}`,
      loanAmount: Number(row.loan_amount),
      depositAmount: Number(row.deposit_amount),
      propertyValue: Number(row.property_value),
      incomeMonthly: Number(row.income_monthly),
      expensesMonthly: Number(row.expenses_monthly),
      employmentType: row.employment_type,
      employmentDurationMonths: row.employment_duration_months,
      termMonths: row.term_months,
      decidedRate: row.interest_rate ? Number(row.interest_rate) : null,
      declineReason: row.decline_reason ?? null,
    })),
  });
});

/** Shared: load the bank's own offer row for an application, or 404/403. */
type LenderOfferResolution =
  | { error: 403 | 404; message: string }
  | { error?: never; membership: typeof lenderUsersTable.$inferSelect; offer: typeof lenderOffersTable.$inferSelect };

async function getOwnOfferRow(req: AuthRequest, applicationId: string): Promise<LenderOfferResolution> {
  const membership = await getLenderMembership(req.userId!);
  if (!membership) return { error: 403 as const, message: "No lender workspace for this account" };
  const [offer] = await db.select().from(lenderOffersTable).where(and(
    eq(lenderOffersTable.applicationId, applicationId),
    eq(lenderOffersTable.lenderCode, membership.lenderCode),
  ));
  if (!offer) return { error: 404 as const, message: "Application not found in your bank's queue" };
  return { membership, offer };
}

async function notifyBuyer(applicationId: string, title: string, message: string) {
  const [application] = await db.select().from(bondApplicationsTable)
    .where(eq(bondApplicationsTable.id, applicationId));
  if (!application) return;
  await db.insert(notificationsTable).values({
    userId: application.buyerId,
    type: "offer",
    title,
    message,
    caseId: application.caseId,
    actionUrl: `/cases/${application.caseId}?tab=bond`,
  });
}

// ─── PATCH /lender/applications/:applicationId/progress — advise progress ─────
router.patch("/lender/applications/:applicationId/progress", requireAuth, async (req: AuthRequest, res): Promise<void> => {
  const applicationId = param(req.params.applicationId);
  const resolved = await getOwnOfferRow(req, applicationId);
  if (resolved.error) { res.status(resolved.error).json({ error: resolved.message }); return; }
  const { membership, offer } = resolved;

  const { stage } = req.body as { stage?: string };
  const workableStages = LENDER_PROGRESS_STAGES.filter(value => value !== "decision_issued");
  if (!stage || !(workableStages as readonly string[]).includes(stage)) {
    res.status(400).json({ error: `stage must be one of: ${workableStages.join(", ")}` });
    return;
  }
  if (offer.status !== "pending") {
    res.status(409).json({ error: "A decision has already been issued for this application" });
    return;
  }

  const [updated] = await db.update(lenderOffersTable)
    .set({ progressStage: stage })
    .where(eq(lenderOffersTable.id, offer.id)).returning();

  const label = STAGE_LABELS[stage as LenderProgressStage];
  await notifyBuyer(applicationId,
    `${membership.bankName}: ${label}`,
    `${membership.bankName} has updated your bond application: ${label.toLowerCase()}.`);
  await db.insert(auditEventsTable).values({
    caseId: offer.caseId,
    eventType: "lender_progress_update",
    description: `${membership.bankName} advised progress on the bond application: ${label}.`,
    milestone: false,
    stage: "bond_application",
    createdBy: req.userId!,
    metadata: { applicationId, lenderCode: membership.lenderCode, stage },
  });

  res.json({ offerId: updated.id, progressStage: updated.progressStage, progressLabel: label });
});

// ─── POST /lender/applications/:applicationId/decision — approve or decline ───
router.post("/lender/applications/:applicationId/decision", requireAuth, async (req: AuthRequest, res): Promise<void> => {
  const applicationId = param(req.params.applicationId);
  const resolved = await getOwnOfferRow(req, applicationId);
  if (resolved.error) { res.status(resolved.error).json({ error: resolved.message }); return; }
  const { membership, offer } = resolved;

  if (offer.status !== "pending") {
    res.status(409).json({ error: "A decision has already been issued for this application" });
    return;
  }

  const { decision, interestRate, approvedAmount, termMonths, monthlyPayment, conditions, declineReason } = req.body;
  if (decision !== "approve" && decision !== "decline") {
    res.status(400).json({ error: "decision must be 'approve' or 'decline'" });
    return;
  }

  let updates: Partial<typeof lenderOffersTable.$inferInsert>;
  if (decision === "approve") {
    const rate = Number(interestRate);
    const amount = Number(approvedAmount);
    const term = Number(termMonths ?? 240);
    if (!rate || rate <= 0 || rate >= 40) { res.status(400).json({ error: "interestRate must be a sensible annual percentage" }); return; }
    if (!amount || amount <= 0) { res.status(400).json({ error: "approvedAmount (ZAR cents) is required for an approval" }); return; }
    // Standard amortised instalment when the bank doesn't supply one
    const monthlyRate = rate / 100 / 12;
    const computedInstalment = Math.round(
      (amount * monthlyRate) / (1 - Math.pow(1 + monthlyRate, -term)),
    );
    updates = {
      status: "approved_in_principle",
      progressStage: "decision_issued",
      interestRate: String(rate),
      approvedAmount: amount,
      termMonths: term,
      monthlyPayment: monthlyPayment ? Number(monthlyPayment) : computedInstalment,
      conditions: typeof conditions === "string" && conditions.trim() ? conditions.trim() : null,
      declineReason: null,
    };
  } else {
    if (typeof declineReason !== "string" || !declineReason.trim()) {
      res.status(400).json({ error: "declineReason is required for a decline" });
      return;
    }
    updates = {
      status: "declined",
      progressStage: "decision_issued",
      declineReason: declineReason.trim(),
      approvedAmount: null,
      interestRate: null,
      monthlyPayment: null,
      conditions: null,
    };
  }

  const settled = await db.transaction(async tx => {
    const [updated] = await tx.update(lenderOffersTable)
      .set(updates)
      .where(and(eq(lenderOffersTable.id, offer.id), eq(lenderOffersTable.status, "pending")))
      .returning();
    if (!updated) return null;

    // Recompute the application's overall status now that this decision is in:
    // declined only when every lender has decided and all declined.
    const allOffers = await tx.select().from(lenderOffersTable)
      .where(eq(lenderOffersTable.applicationId, applicationId));
    const anyPending = allOffers.some(o => o.status === "pending");
    const allDeclined = !anyPending && allOffers.every(o => o.status === "declined");
    await tx.update(bondApplicationsTable)
      .set({
        status: allDeclined ? "declined" : "responses_received",
        updatedAt: new Date(),
      })
      .where(and(
        eq(bondApplicationsTable.id, applicationId),
        sql`${bondApplicationsTable.status} IN ('submitted', 'responses_received')`,
      ));

    // The bond_application_outcome timeline event was snapshotted when the
    // automated lenders finished — before this portal decision existed. Refresh
    // its decision set so the preserved history reflects the final outcome.
    const lenderDecisions = allOffers.map(o => ({
      lenderCode: o.lenderCode,
      lenderName: o.lenderName,
      status: o.status,
      declineReason: o.declineReason,
    }));
    await tx.execute(sql`
      UPDATE audit_events
      SET metadata = jsonb_set(metadata, '{lenderDecisions}', ${JSON.stringify(lenderDecisions)}::jsonb)
      WHERE case_id = ${offer.caseId}
        AND event_type = 'bond_application_outcome'
        AND metadata->>'applicationId' = ${applicationId}
    `);
    return updated;
  });

  if (!settled) {
    res.status(409).json({ error: "A decision has already been issued for this application" });
    return;
  }

  const outcomeText = decision === "approve"
    ? `${membership.bankName} has approved your bond in principle at ${updates.interestRate}% p.a. Review and compare your offers.`
    : `${membership.bankName} has declined your bond application: ${updates.declineReason}`;
  await notifyBuyer(applicationId, `${membership.bankName}: decision issued`, outcomeText);
  await db.insert(auditEventsTable).values({
    caseId: offer.caseId,
    eventType: "lender_decision_issued",
    description: `${membership.bankName} issued a bond decision: ${decision === "approve" ? "approved in principle" : "declined"}.`,
    milestone: true,
    stage: "bond_application",
    createdBy: req.userId!,
    metadata: { applicationId, lenderCode: membership.lenderCode, decision },
  });

  res.json({
    offerId: settled.id,
    status: settled.status,
    progressStage: settled.progressStage,
  });
});

// ─── Lender side of the per-lender buyer message thread ───────────────────────
router.get("/lender/applications/:applicationId/messages", requireAuth, async (req: AuthRequest, res): Promise<void> => {
  const applicationId = param(req.params.applicationId);
  const resolved = await getOwnOfferRow(req, applicationId);
  if (resolved.error) { res.status(resolved.error).json({ error: resolved.message }); return; }
  const { membership, offer } = resolved;

  const messages = qrows(await db.execute(sql`
    SELECT ae.*, u.first_name, u.last_name FROM audit_events ae
    LEFT JOIN users u ON ae.created_by = u.id
    WHERE ae.case_id = ${offer.caseId} AND ae.event_type = ${"bond_message_" + membership.lenderCode}
    ORDER BY ae.created_at ASC
  `));
  res.json(messages.map((m: any) => ({
    id: m.id,
    message: m.description,
    senderName: m.created_by === req.userId ? "You" : (m.first_name ? `${m.first_name} ${m.last_name}` : "Buyer"),
    fromBank: m.created_by === req.userId,
    createdAt: m.created_at,
  })));
});

router.post("/lender/applications/:applicationId/messages", requireAuth, async (req: AuthRequest, res): Promise<void> => {
  const applicationId = param(req.params.applicationId);
  const resolved = await getOwnOfferRow(req, applicationId);
  if (resolved.error) { res.status(resolved.error).json({ error: resolved.message }); return; }
  const { membership, offer } = resolved;

  const { message } = req.body;
  if (!message?.trim()) { res.status(400).json({ error: "message is required" }); return; }

  await db.execute(sql`
    INSERT INTO audit_events (id, case_id, event_type, description, milestone, created_by)
    VALUES (gen_random_uuid()::text, ${offer.caseId}, ${"bond_message_" + membership.lenderCode}, ${message.trim()}, FALSE, ${req.userId!})
  `);
  await notifyBuyer(applicationId,
    `Message from ${membership.bankName}`,
    message.trim().slice(0, 140));
  res.status(201).json({ message: "Sent" });
});

export default router;
