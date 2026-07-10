import { Router, type IRouter } from "express";
import { db } from "@workspace/db";
import { sql } from "drizzle-orm";
import { requireAuth, type AuthRequest } from "../middlewares/auth";
import { LENDER_PROVIDERS, rankOffers, type LenderApplication } from "../services/bond-marketplace";

const router: IRouter = Router();

// ─── Helpers ──────────────────────────────────────────────────────────────────

function qrows(result: any): any[] { return (result?.rows ?? []) as any[]; }

async function getApplication(caseId: string) {
  const rows = qrows(await db.execute(sql`SELECT * FROM bond_applications WHERE case_id = ${caseId} ORDER BY created_at DESC LIMIT 1`));
  return rows[0] ?? null;
}

async function getOffers(applicationId: string) {
  return qrows(await db.execute(sql`SELECT * FROM lender_offers WHERE application_id = ${applicationId} ORDER BY created_at ASC`));
}

// Fan-out to all lenders — runs as fire-and-forget after response is sent
async function fanOutToLenders(applicationId: string, caseId: string, app: LenderApplication) {
  const promises = LENDER_PROVIDERS.map(async provider => {
    try {
      const result = await provider.evaluate(app);
      await db.execute(sql`
        INSERT INTO lender_offers (id, application_id, case_id, lender_code, lender_name, status,
          approved_amount, interest_rate, term_months, monthly_payment, conditions, decline_reason)
        VALUES (
          gen_random_uuid()::text, ${applicationId}, ${caseId},
          ${result.lenderCode}, ${result.lenderName}, ${result.status},
          ${result.approvedAmount ?? null}, ${result.interestRate ?? null},
          ${result.termMonths ?? null}, ${result.monthlyPayment ?? null},
          ${result.conditions ?? null}, ${result.declineReason ?? null}
        )
      `);
    } catch (e) {
      console.error(`Lender ${provider.code} failed:`, e);
    }
  });

  await Promise.allSettled(promises);

  // Determine final status: if every lender declined, mark as 'declined' so the
  // buyer can resubmit; otherwise mark as 'responses_received'.
  const offersAfterFanOut = qrows(await db.execute(sql`SELECT status FROM lender_offers WHERE application_id = ${applicationId}`));
  const allDeclined = offersAfterFanOut.length > 0 && offersAfterFanOut.every((o: any) => o.status === "declined");
  const finalStatus = allDeclined ? "declined" : "responses_received";

  await db.execute(sql`
    UPDATE bond_applications SET status = ${finalStatus}, updated_at = NOW()
    WHERE id = ${applicationId}
  `);

  // Notify buyer
  const [appRow] = qrows(await db.execute(sql`SELECT buyer_id FROM bond_applications WHERE id = ${applicationId}`));
  if (appRow?.buyer_id) {
    await db.execute(sql`
      INSERT INTO notifications (id, user_id, type, title, message, case_id, action_url)
      VALUES (gen_random_uuid()::text, ${appRow.buyer_id}, 'milestone',
        'Bond application results ready',
        'Your bond application has been assessed by multiple lenders. Review your offers now.',
        ${caseId}, ${`/cases/${caseId}`})
    `);
  }
}

// ─── POST /bond/apply — submit bond application ──────────────────────────────

router.post("/bond/apply", requireAuth, async (req: AuthRequest, res): Promise<void> => {
  const {
    caseId, loanAmount, depositAmount, propertyValue,
    incomeMonthly, expensesMonthly, employmentType,
    employmentDurationMonths, termMonths,
  } = req.body;

  if (!caseId || !loanAmount || !incomeMonthly || !propertyValue) {
    res.status(400).json({ error: "caseId, loanAmount, incomeMonthly, and propertyValue are required" });
    return;
  }

  // Verify user is the buyer for this case
  const [party] = qrows(await db.execute(sql`
    SELECT * FROM case_parties WHERE case_id = ${caseId} AND user_id = ${req.userId!} AND role = 'buyer'
  `));
  if (!party && req.userRole !== "admin") {
    res.status(403).json({ error: "Only the buyer for this case can submit a bond application" });
    return;
  }

  // Check for existing active application
  const existing = await getApplication(caseId);
  if (existing && existing.status !== "declined") {
    res.status(409).json({ error: "A bond application already exists for this case", applicationId: existing.id });
    return;
  }

  const applicationId = `ba-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;

  await db.execute(sql`
    INSERT INTO bond_applications (id, case_id, buyer_id, loan_amount, deposit_amount, property_value,
      income_monthly, expenses_monthly, employment_type, employment_duration_months, term_months, status)
    VALUES (
      ${applicationId}, ${caseId}, ${req.userId!},
      ${Number(loanAmount)}, ${Number(depositAmount)}, ${Number(propertyValue)},
      ${Number(incomeMonthly)}, ${Number(expensesMonthly)},
      ${employmentType ?? "employed"}, ${Number(employmentDurationMonths ?? 12)},
      ${Number(termMonths ?? 240)}, 'submitted'
    )
  `);

  // Fire-and-forget fan-out to lenders
  const lenderApp: LenderApplication = {
    applicationId, caseId,
    loanAmount: Number(loanAmount), depositAmount: Number(depositAmount),
    propertyValue: Number(propertyValue), incomeMonthly: Number(incomeMonthly),
    expensesMonthly: Number(expensesMonthly),
    employmentType: employmentType ?? "employed",
    employmentDurationMonths: Number(employmentDurationMonths ?? 12),
    termMonths: Number(termMonths ?? 240),
  };
  setImmediate(() => fanOutToLenders(applicationId, caseId, lenderApp).catch(console.error));

  res.status(202).json({
    applicationId,
    status: "submitted",
    message: `Application submitted to ${LENDER_PROVIDERS.length} lenders. Results will appear shortly.`,
    lenderCount: LENDER_PROVIDERS.length,
  });
});

// ─── GET /cases/:caseId/bond — get application + lender offers ────────────────

router.get("/cases/:caseId/bond", requireAuth, async (req: AuthRequest, res): Promise<void> => {
  const caseId = req.params.caseId as string;

  // Verify party membership
  const [party] = qrows(await db.execute(sql`
    SELECT * FROM case_parties WHERE case_id = ${caseId} AND user_id = ${req.userId!}
  `));
  if (!party && req.userRole !== "admin") {
    res.status(403).json({ error: "Forbidden" }); return;
  }

  const application = await getApplication(caseId);
  if (!application) {
    res.json({ application: null, offers: [], rankedOffers: [] });
    return;
  }

  const rawOffers = await getOffers(application.id);
  const ranked = rankOffers(rawOffers);

  const offersPending = LENDER_PROVIDERS.length - rawOffers.length;

  // Compute recommendation: best approved offer by rate then monthly payment
  const approvedOffers = rawOffers.filter((o: any) => o.status === "approved_in_principle");
  let recommendedId: string | null = null;
  let recommendedReason: string | null = null;
  if (approvedOffers.length > 0) {
    const sorted = [...approvedOffers].sort((a: any, b: any) => {
      const rA = a.interest_rate ? Number(a.interest_rate) : 99;
      const rB = b.interest_rate ? Number(b.interest_rate) : 99;
      if (rA !== rB) return rA - rB;
      return (a.monthly_payment ?? 0) - (b.monthly_payment ?? 0);
    });
    recommendedId = sorted[0].id;
    const allSameRate = sorted.every((o: any) => Number(o.interest_rate) === Number(sorted[0].interest_rate));
    recommendedReason = allSameRate ? "Lowest monthly instalment" : "Lowest effective rate";
  }

  res.json({
    application: {
      id: application.id,
      caseId: application.case_id,
      status: application.status,
      loanAmount: application.loan_amount,
      depositAmount: application.deposit_amount,
      propertyValue: application.property_value,
      incomeMonthly: application.income_monthly,
      expensesMonthly: application.expenses_monthly,
      termMonths: application.term_months,
      submittedAt: application.created_at,
    },
    offers: rawOffers.map((o: any) => ({
      id: o.id, lenderCode: o.lender_code, lenderName: o.lender_name,
      status: o.status, approvedAmount: o.approved_amount,
      interestRate: o.interest_rate ? Number(o.interest_rate) : null,
      termMonths: o.term_months, monthlyPayment: o.monthly_payment,
      conditions: o.conditions, declineReason: o.decline_reason,
      buyerAccepted: o.buyer_accepted, createdAt: o.created_at,
    })),
    rankedOffers: ranked.map((o: any) => o.lender_code ?? o.lenderCode),
    recommendedId,
    recommendedReason,
    pendingResponses: offersPending,
    totalLenders: LENDER_PROVIDERS.length,
  });
});

// ─── POST /cases/:caseId/bond/accept/:offerId — buyer accepts a lender offer ──

router.post("/cases/:caseId/bond/accept/:offerId", requireAuth, async (req: AuthRequest, res): Promise<void> => {
  const { caseId, offerId } = req.params;

  const [party] = qrows(await db.execute(sql`
    SELECT * FROM case_parties WHERE case_id = ${caseId} AND user_id = ${req.userId!} AND role = 'buyer'
  `));
  if (!party && req.userRole !== "admin") {
    res.status(403).json({ error: "Only the buyer can accept a lender offer" }); return;
  }

  const [offer] = qrows(await db.execute(sql`SELECT * FROM lender_offers WHERE id = ${offerId} AND case_id = ${caseId}`));
  if (!offer) { res.status(404).json({ error: "Offer not found" }); return; }
  if (offer.status !== "approved_in_principle") {
    res.status(400).json({ error: "Can only accept an approved-in-principle offer" }); return;
  }

  // Mark this offer as accepted, clear others
  await db.execute(sql`UPDATE lender_offers SET buyer_accepted = TRUE WHERE id = ${offerId}`);
  await db.execute(sql`UPDATE lender_offers SET buyer_accepted = FALSE WHERE application_id = ${offer.application_id} AND id != ${offerId}`);

  // Update bond application status and case bond status
  await db.execute(sql`UPDATE bond_applications SET status = 'granted', updated_at = NOW() WHERE id = ${offer.application_id}`);
  await db.execute(sql`UPDATE cases SET bond_application_status = 'final_grant', updated_at = NOW() WHERE id = ${caseId}`);

  // Write audit event
  await db.execute(sql`
    INSERT INTO audit_events (id, case_id, event_type, description, milestone, stage, created_by)
    VALUES (
      gen_random_uuid()::text, ${caseId}, 'bond_granted',
      ${'Bond granted by ' + offer.lender_name + ' at ' + offer.interest_rate + '% p.a. Instructing bond attorney.'},
      TRUE, 'bond_application', ${req.userId!}
    )
  `);

  // Notify all parties
  const parties = qrows(await db.execute(sql`SELECT * FROM case_parties WHERE case_id = ${caseId}`));
  const bondAtty = parties.find((p: any) => p.role === "bond_attorney" && p.user_id);

  await Promise.all(parties.filter((p: any) => p.user_id && p.user_id !== req.userId!).map((p: any) =>
    db.execute(sql`
      INSERT INTO notifications (id, user_id, type, title, message, case_id, action_url)
      VALUES (gen_random_uuid()::text, ${p.user_id}, 'milestone',
        'Bond granted',
        ${'Bond granted by ' + offer.lender_name + '. Proceeding to attorney instruction.'},
        ${caseId}, ${`/cases/${caseId}`})
    `)
  ));

  res.json({
    offerId, lenderName: offer.lender_name, interestRate: Number(offer.interest_rate),
    approvedAmount: offer.approved_amount, monthlyPayment: offer.monthly_payment,
    message: `Bond accepted from ${offer.lender_name}. Bond attorney will be instructed to proceed.`,
  });
});

// ─── GET /cases/:caseId/bond/messages/:lenderCode — message thread per lender ─
// Messages are stored as audit events with eventType = 'bond_message_<lenderCode>'

router.get("/cases/:caseId/bond/messages/:lenderCode", requireAuth, async (req: AuthRequest, res): Promise<void> => {
  const { caseId, lenderCode } = req.params;
  const [party] = qrows(await db.execute(sql`SELECT * FROM case_parties WHERE case_id = ${caseId} AND user_id = ${req.userId!}`));
  if (!party && req.userRole !== "admin") { res.status(403).json({ error: "Forbidden" }); return; }

  const messages = qrows(await db.execute(sql`
    SELECT ae.*, u.first_name, u.last_name FROM audit_events ae
    LEFT JOIN users u ON ae.created_by = u.id
    WHERE ae.case_id = ${caseId} AND ae.event_type = ${'bond_message_' + lenderCode}
    ORDER BY ae.created_at ASC
  `));

  res.json(messages.map((m: any) => ({
    id: m.id, message: m.description,
    senderName: m.first_name ? `${m.first_name} ${m.last_name}` : "System",
    createdAt: m.created_at,
  })));
});

// ─── POST /cases/:caseId/bond/messages/:lenderCode — send message ─────────────

router.post("/cases/:caseId/bond/messages/:lenderCode", requireAuth, async (req: AuthRequest, res): Promise<void> => {
  const { caseId, lenderCode } = req.params;
  const { message } = req.body;
  if (!message?.trim()) { res.status(400).json({ error: "message is required" }); return; }

  const [party] = qrows(await db.execute(sql`SELECT * FROM case_parties WHERE case_id = ${caseId} AND user_id = ${req.userId!}`));
  if (!party && req.userRole !== "admin") { res.status(403).json({ error: "Forbidden" }); return; }

  await db.execute(sql`
    INSERT INTO audit_events (id, case_id, event_type, description, milestone, created_by)
    VALUES (gen_random_uuid()::text, ${caseId}, ${'bond_message_' + lenderCode}, ${message.trim()}, FALSE, ${req.userId!})
  `);

  res.status(201).json({ message: "Sent", lenderCode });
});

export default router;
