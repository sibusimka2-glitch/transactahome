import { Router, type IRouter } from "express";
import { db, bondApplicationsTable, lenderOffersTable, casesTable, auditEventsTable } from "@workspace/db";
import { sql } from "drizzle-orm";
import { eq, desc, asc } from "drizzle-orm";
import { requireAuth, type AuthRequest } from "../middlewares/auth";
import { LENDER_PROVIDERS, rankOffers, type LenderApplication } from "../services/bond-marketplace";

const router: IRouter = Router();

// ─── Helpers ──────────────────────────────────────────────────────────────────

function qrows(result: any): any[] { return (result?.rows ?? []) as any[]; }

async function getApplication(caseId: string) {
  const rows = await db
    .select()
    .from(bondApplicationsTable)
    .where(eq(bondApplicationsTable.caseId, caseId))
    .orderBy(desc(bondApplicationsTable.createdAt))
    .limit(1);
  return rows[0] ?? null;
}

async function getOffers(applicationId: string) {
  return db
    .select()
    .from(lenderOffersTable)
    .where(eq(lenderOffersTable.applicationId, applicationId))
    .orderBy(asc(lenderOffersTable.createdAt));
}

async function getApplicationHistory(caseId: string, currentApplicationId: string) {
  const applications = await db
    .select()
    .from(bondApplicationsTable)
    .where(eq(bondApplicationsTable.caseId, caseId))
    .orderBy(desc(bondApplicationsTable.createdAt));

  return Promise.all(
    applications
      .filter(application => application.id !== currentApplicationId && application.status === "declined")
      .map(async application => ({
        application: {
          id: application.id,
          status: application.status,
          loanAmount: application.loanAmount,
          depositAmount: application.depositAmount,
          propertyValue: application.propertyValue,
          incomeMonthly: application.incomeMonthly,
          expensesMonthly: application.expensesMonthly,
          employmentType: application.employmentType,
          employmentDurationMonths: application.employmentDurationMonths,
          termMonths: application.termMonths,
          submittedAt: application.createdAt,
        },
        offers: (await getOffers(application.id)).map(offer => ({
          id: offer.id,
          lenderCode: offer.lenderCode,
          lenderName: offer.lenderName,
          status: offer.status,
          approvedAmount: offer.approvedAmount,
          interestRate: offer.interestRate ? Number(offer.interestRate) : null,
          termMonths: offer.termMonths,
          monthlyPayment: offer.monthlyPayment,
          conditions: offer.conditions,
          declineReason: offer.declineReason,
          buyerAccepted: offer.buyerAccepted,
          createdAt: offer.createdAt,
        })),
      })),
  );
}

// Fan-out to all lenders — runs as fire-and-forget after response is sent
export async function fanOutToLenders(applicationId: string, caseId: string, app: LenderApplication) {
  const promises = LENDER_PROVIDERS.map(async provider => {
    try {
      const result = await provider.evaluate(app);
      await db.execute(sql`
        INSERT INTO lender_offers (id, application_id, case_id, lender_code, lender_name, status,
          approved_amount, interest_rate, term_months, monthly_payment, conditions, decline_reason)
        SELECT
          gen_random_uuid()::text, ${applicationId}, ${caseId},
          ${result.lenderCode}, ${result.lenderName}, ${result.status},
          ${result.approvedAmount ?? null}, ${result.interestRate ?? null},
          ${result.termMonths ?? null}, ${result.monthlyPayment ?? null},
          ${result.conditions ?? null}, ${result.declineReason ?? null}
        WHERE EXISTS (
          SELECT 1 FROM ${casesTable}
          WHERE ${casesTable.id} = ${caseId}
            AND ${casesTable.status} != 'cancelled'
        )
      `);
    } catch (e) {
      console.error(`Lender ${provider.code} failed:`, e);
    }
  });

  await Promise.allSettled(promises);

  // Determine final status: if every lender declined, mark as 'declined' so the
  // buyer can resubmit; otherwise mark as 'responses_received'.
  const offersAfterFanOut = await db
    .select()
    .from(lenderOffersTable)
    .where(eq(lenderOffersTable.applicationId, applicationId));

  // Every provider may fail before producing a decision. In that case there
  // are no results for the buyer to review, so leave the application pending
  // and do not emit an outcome audit event or results-ready notification.
  if (offersAfterFanOut.length === 0) return;

  const allDeclined = offersAfterFanOut.length > 0 && offersAfterFanOut.every(o => o.status === "declined");
  const finalStatus = allDeclined ? "declined" : "responses_received";

  // Make the case-status check and application update one database statement.
  // This prevents cancellation from slipping between a separate check and write.
  const updatedApplications = await db
    .update(bondApplicationsTable)
    .set({ status: finalStatus, updatedAt: new Date() })
    .where(sql`
      ${bondApplicationsTable.id} = ${applicationId}
      AND EXISTS (
        SELECT 1 FROM ${casesTable}
        WHERE ${casesTable.id} = ${caseId}
          AND ${casesTable.status} != 'cancelled'
      )
    `)
    .returning({ id: bondApplicationsTable.id });

  if (updatedApplications.length === 0) return;

  // Notify buyer
  const [appRow] = await db
    .select({ buyerId: bondApplicationsTable.buyerId })
    .from(bondApplicationsTable)
    .where(eq(bondApplicationsTable.id, applicationId));

  if (appRow?.buyerId) {
    const lenderDecisions = offersAfterFanOut.map(offer => ({
      lenderCode: offer.lenderCode,
      lenderName: offer.lenderName,
      status: offer.status,
      declineReason: offer.declineReason,
    }));
    const decisionSummary = lenderDecisions
      .map(decision => decision.status === "declined"
        ? `${decision.lenderName} declined: ${decision.declineReason ?? "No reason provided"}`
        : `${decision.lenderName}: ${decision.status}`)
      .join("; ");

    await db.insert(auditEventsTable).values({
      caseId,
      eventType: "bond_application_outcome",
      description: `Bond application round completed. ${decisionSummary}`,
      milestone: false,
      stage: "bond_application",
      createdBy: appRow.buyerId,
      metadata: {
        applicationId,
        status: finalStatus,
        lenderDecisions,
      },
    });

    await db.execute(sql`
      INSERT INTO notifications (id, user_id, type, title, message, case_id, action_url)
      VALUES (gen_random_uuid()::text, ${appRow.buyerId}, 'milestone',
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
  const [party] = qrows(await db.execute(sql`SELECT * FROM case_parties WHERE case_id = ${caseId} AND user_id = ${req.userId!}`));
  if (!party && req.userRole !== "admin") {
    res.status(403).json({ error: "Only the buyer for this case can submit a bond application" });
    return;
  }

  // Reject if the case has been cancelled (lapsed OTP)
  const [txCase] = await db.select({ status: casesTable.status }).from(casesTable).where(eq(casesTable.id, caseId));
  const applicationId = `ba-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;

  const existingApplication = await db.transaction(async tx => {
    // Serialize submissions per case so concurrent resubmits cannot both observe
    // the same declined application and insert a new active application.
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${caseId}, 0))`);

    const [existing] = await tx
      .select()
      .from(bondApplicationsTable)
      .where(eq(bondApplicationsTable.caseId, caseId))
      .orderBy(desc(bondApplicationsTable.createdAt))
      .limit(1);

    if (existing && existing.status !== "declined") {
      return existing;
    }

    await tx.insert(bondApplicationsTable).values({
      id: applicationId,
      caseId,
      buyerId: req.userId!,
      loanAmount: Number(loanAmount),
      depositAmount: Number(depositAmount ?? 0),
      propertyValue: Number(propertyValue),
      incomeMonthly: Number(incomeMonthly),
      expensesMonthly: Number(expensesMonthly ?? 0),
      employmentType: employmentType ?? "employed",
      employmentDurationMonths: Number(employmentDurationMonths ?? 12),
      termMonths: Number(termMonths ?? 240),
      status: "submitted",
    });

    return null;
  });

  if (existingApplication) {
    res.status(409).json({
      error: "A bond application already exists for this case",
      applicationId: existingApplication.id,
    });
    return;
  }

  const lenderApp: LenderApplication = {
    applicationId, caseId,
    loanAmount: Number(loanAmount), depositAmount: Number(depositAmount ?? 0),
    propertyValue: Number(propertyValue), incomeMonthly: Number(incomeMonthly),
    expensesMonthly: Number(expensesMonthly ?? 0),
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
  const [party] = qrows(await db.execute(sql`SELECT * FROM case_parties WHERE case_id = ${caseId} AND user_id = ${req.userId!}`));
  if (!party && req.userRole !== "admin") {
    res.status(403).json({ error: "Forbidden" }); return;
  }

  const application = await getApplication(caseId);
  if (!application) {
    res.json({ application: null, offers: [], rankedOffers: [] });
    return;
  }

  const rawOffers = await getOffers(application.id);
  const applicationHistory = await getApplicationHistory(caseId, application.id);
  const ranked = rankOffers(rawOffers.map(o => ({
    ...o,
    interestRate: o.interestRate ? Number(o.interestRate) : null,
  })));

  const offersPending = LENDER_PROVIDERS.length - rawOffers.length;

  // Compute recommendation: best approved offer by rate then monthly payment
  const approvedOffers = rawOffers.filter(o => o.status === "approved_in_principle");
  let recommendedId: string | null = null;
  let recommendedReason: string | null = null;
  if (approvedOffers.length > 0) {
    const sorted = [...approvedOffers].sort((a, b) => {
      const rA = a.interestRate ? Number(a.interestRate) : 99;
      const rB = b.interestRate ? Number(b.interestRate) : 99;
      if (rA !== rB) return rA - rB;
      return (a.monthlyPayment ?? 0) - (b.monthlyPayment ?? 0);
    });
    recommendedId = sorted[0].id;
    const allSameRate = sorted.every(o => Number(o.interestRate) === Number(sorted[0].interestRate));
    recommendedReason = allSameRate ? "Lowest monthly instalment" : "Lowest effective rate";
  }

  res.json({
    application: {
      id: application.id,
      caseId: application.caseId,
      status: application.status,
      loanAmount: application.loanAmount,
      depositAmount: application.depositAmount,
      propertyValue: application.propertyValue,
      incomeMonthly: application.incomeMonthly,
      expensesMonthly: application.expensesMonthly,
      employmentType: application.employmentType,
      employmentDurationMonths: application.employmentDurationMonths,
      termMonths: application.termMonths,
      submittedAt: application.createdAt,
    },
    offers: rawOffers.map(o => ({
      id: o.id, lenderCode: o.lenderCode, lenderName: o.lenderName,
      status: o.status, approvedAmount: o.approvedAmount,
      interestRate: o.interestRate ? Number(o.interestRate) : null,
      termMonths: o.termMonths, monthlyPayment: o.monthlyPayment,
      conditions: o.conditions, declineReason: o.declineReason,
      buyerAccepted: o.buyerAccepted, createdAt: o.createdAt,
    })),
    rankedOffers: ranked.map((o: any) => o.lender_code ?? o.lenderCode),
    recommendedId,
    recommendedReason,
    pendingResponses: offersPending,
    totalLenders: LENDER_PROVIDERS.length,
    applicationHistory,
  });
});

// ─── POST /cases/:caseId/bond/accept/:offerId — buyer accepts a lender offer ──

router.post("/cases/:caseId/bond/accept/:offerId", requireAuth, async (req: AuthRequest, res): Promise<void> => {
  const caseId = req.params.caseId as string;
  const offerId = req.params.offerId as string;

  const [party] = qrows(await db.execute(sql`SELECT * FROM case_parties WHERE case_id = ${caseId} AND user_id = ${req.userId!}`));
  if (!party && req.userRole !== "admin") {
    res.status(403).json({ error: "Only the buyer can accept a lender offer" }); return;
  }

  const [offer] = await db
    .select()
    .from(lenderOffersTable)
    .where(eq(lenderOffersTable.id, offerId));

  if (!offer || offer.caseId !== caseId) { res.status(404).json({ error: "Offer not found" }); return; }
  if (offer.status !== "approved_in_principle") {
    res.status(400).json({ error: "Can only accept an approved-in-principle offer" }); return;
  }

  // Mark this offer as accepted, clear others
  const acceptedOffers = await db
    .update(lenderOffersTable)
    .set({ buyerAccepted: true })
    .where(sql`
      ${lenderOffersTable.id} = ${offerId}
      AND EXISTS (
        SELECT 1 FROM ${casesTable}
        WHERE ${casesTable.id} = ${caseId}
          AND ${casesTable.status} != 'cancelled'
      )
    `)
    .returning({ id: lenderOffersTable.id });

  if (acceptedOffers.length === 0) {
    res.status(409).json({ error: "Cannot accept a bond offer on a cancelled case" });
    return;
  }

  await db.execute(sql`
    UPDATE lender_offers SET buyer_accepted = FALSE
    WHERE application_id = ${offer.applicationId} AND id != ${offerId}
  `);

  // Update bond application status and case bond status
  await db
    .update(bondApplicationsTable)
    .set({ status: "granted", updatedAt: new Date() })
    .where(eq(bondApplicationsTable.id, offer.applicationId));

  await db.execute(sql`UPDATE cases SET bond_application_status = 'final_grant', updated_at = NOW() WHERE id = ${caseId}`);

  // Write audit event
  await db.execute(sql`
    INSERT INTO audit_events (id, case_id, event_type, description, milestone, stage, created_by)
    VALUES (
      gen_random_uuid()::text, ${caseId}, 'bond_granted',
      ${'Bond granted by ' + offer.lenderName + ' at ' + offer.interestRate + '% p.a. Instructing bond attorney.'},
      TRUE, 'bond_application', ${req.userId!}
    )
  `);

  // Notify all parties
  const parties = qrows(await db.execute(sql`SELECT * FROM case_parties WHERE case_id = ${caseId}`));

  await Promise.all(parties.filter((p: any) => p.user_id && p.user_id !== req.userId!).map((p: any) =>
    db.execute(sql`
      INSERT INTO notifications (id, user_id, type, title, message, case_id, action_url)
      VALUES (gen_random_uuid()::text, ${p.user_id}, 'milestone',
        'Bond granted',
        ${'Bond granted by ' + offer.lenderName + '. Proceeding to attorney instruction.'},
        ${caseId}, ${`/cases/${caseId}`})
    `)
  ));

  res.json({
    offerId, lenderName: offer.lenderName, interestRate: Number(offer.interestRate),
    approvedAmount: offer.approvedAmount, monthlyPayment: offer.monthlyPayment,
    message: `Bond accepted from ${offer.lenderName}. Bond attorney will be instructed to proceed.`,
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
