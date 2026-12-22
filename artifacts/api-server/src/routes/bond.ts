import { Router, type IRouter } from "express";
import { db, bondApplicationsTable, lenderOffersTable, casesTable, auditEventsTable, casePartiesTable, caseTasksTable, notificationsTable, caseDocumentsTable } from "@workspace/db";
import { sql } from "drizzle-orm";
import { eq, desc, asc, and } from "drizzle-orm";
import { requireAuth, type AuthRequest } from "../middlewares/auth";
import { LENDER_PROVIDERS, rankOffers, type LenderApplication } from "../services/bond-marketplace";
import { assessBondDocuments, recheckBondApplicationDocuments } from "../services/bond-document-policy";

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

async function isCaseCancelled(caseId: string) {
  const [txCase] = await db
    .select({ status: casesTable.status })
    .from(casesTable)
    .where(eq(casesTable.id, caseId));
  return txCase?.status === "cancelled";
}

const COMPLEXITY_REASONS = new Set([
  "self_employed_income", "irregular_income", "repeated_lender_declines",
  "missing_documents", "exceptional_documents", "lender_escalation",
  "buyer_requested_assistance", "admin_requested_assistance",
]);

export function classifyApplicationComplexity(employmentType: string, priorDeclineCount: number): string[] {
  return [
    ...(employmentType === "self_employed" ? ["self_employed_income"] : []),
    ...(employmentType === "contract" ? ["irregular_income"] : []),
    ...(priorDeclineCount > 0 ? ["repeated_lender_declines"] : []),
  ];
}

async function getCaseParty(caseId: string, userId: string) {
  const [party] = await db.select().from(casePartiesTable).where(and(
    eq(casePartiesTable.caseId, caseId),
    eq(casePartiesTable.userId, userId),
    eq(casePartiesTable.status, "active"),
  ));
  return party ?? null;
}

async function canAccessBond(caseId: string, userId: string, userRole?: string) {
  if (userRole === "admin") return true;
  const party = await getCaseParty(caseId, userId);
  if (!party) return false;
  if (party.role !== "bond_originator") return true;
  const application = await getApplication(caseId);
  return application?.originationMode === "human_assisted"
    && application.escalationStatus === "assigned";
}

export async function createAttorneyHandoff(caseId: string, applicationId: string, lenderName: string) {
  const [bondAttorney] = await db.select().from(casePartiesTable).where(and(
    eq(casePartiesTable.caseId, caseId),
    eq(casePartiesTable.role, "bond_attorney"),
    eq(casePartiesTable.status, "active"),
  ));
  const title = "Review platform guarantee instruction";
  const [task] = await db.insert(caseTasksTable).values({
    caseId,
    title,
    assignedRole: "bond_attorney",
    assignedUserId: bondAttorney?.userId ?? null,
    lane: "bond_attorney",
    description: `TransactaHome accepted the ${lenderName} outcome and issued the guarantee instruction for attorney processing.`,
    dueDate: new Date(Date.now() + 14 * 86400000),
    targetDays: 14,
  }).onConflictDoNothing().returning();
  if (task && bondAttorney?.userId) {
    await db.insert(notificationsTable).values({
      userId: bondAttorney.userId,
      type: "task_assigned",
      title: `Action required: ${title}`,
      message: `TransactaHome has issued the guarantee instruction for the accepted ${lenderName} bond outcome.`,
      caseId,
      actionUrl: `/cases/${caseId}`,
    });
  }
  if (task) {
    await db.insert(auditEventsTable).values({
      caseId,
      eventType: "bond_attorney_handoff",
      description: `TransactaHome issued guarantee instructions to the bond attorney for ${lenderName}.`,
      milestone: true,
      stage: "bond_application",
      createdBy: (await db.select({ buyerId: bondApplicationsTable.buyerId }).from(bondApplicationsTable).where(eq(bondApplicationsTable.id, applicationId)))[0].buyerId,
      metadata: { applicationId, lenderName, taskCreated: true },
    });
  }
}

export async function alertTotalLenderFailure(applicationId: string, caseId: string) {
  const alertTitle = `Bond marketplace unavailable: ${applicationId}`;
  const alertMessage = `Every lender failed while processing bond application ${applicationId} for case ${caseId}. No buyer financial details are included in this alert.`;

  const createdEvents = await db.transaction(async tx => {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${"bond-marketplace-failure:" + applicationId}, 0))`);

    const [application] = await tx
      .select({ buyerId: bondApplicationsTable.buyerId })
      .from(bondApplicationsTable)
      .where(and(
        eq(bondApplicationsTable.id, applicationId),
        eq(bondApplicationsTable.caseId, caseId),
      ));
    if (!application) return [];

    const events = qrows(await tx.execute(sql`
      INSERT INTO audit_events (id, case_id, event_type, description, milestone, stage, created_by, metadata)
      SELECT gen_random_uuid()::text, ${caseId}, 'bond_marketplace_total_failure',
        ${alertMessage}, FALSE, 'bond_application', ${application.buyerId},
        ${JSON.stringify({ applicationId })}::jsonb
      WHERE NOT EXISTS (
        SELECT 1 FROM audit_events
        WHERE event_type = 'bond_marketplace_total_failure'
          AND case_id = ${caseId}
          AND metadata->>'applicationId' = ${applicationId}
      )
      RETURNING id
    `));

    await tx.execute(sql`
      INSERT INTO notifications (id, user_id, type, title, message, case_id, action_url)
      SELECT gen_random_uuid()::text, admins.id, 'milestone', ${alertTitle},
        ${alertMessage}, ${caseId}, ${"/cases/" + caseId}
      FROM users admins
      WHERE admins.role = 'admin'
        AND NOT EXISTS (
          SELECT 1 FROM notifications existing
          WHERE existing.user_id = admins.id
            AND existing.case_id = ${caseId}
            AND existing.title = ${alertTitle}
        )
    `);

    return events;
  });

  if (createdEvents.length > 0) {
    console.error(`[bond-marketplace] Every lender failed for application ${applicationId} on case ${caseId}`);
  }
}

export async function recoverTotalLenderFailure(applicationId: string, caseId: string) {
  const recoveryMessage = `Bond marketplace lender responses recovered for application ${applicationId} on case ${caseId}.`;

  const recoveredEvents = await db.transaction(async tx => {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${"bond-marketplace-failure:" + applicationId}, 0))`);

    const failures = qrows(await tx.execute(sql`
      SELECT event.id, event.created_by
      FROM audit_events event
      WHERE event.event_type = 'bond_marketplace_total_failure'
        AND event.case_id = ${caseId}
        AND event.metadata->>'applicationId' = ${applicationId}
        AND event.metadata->>'recoveredAt' IS NULL
      ORDER BY event.created_at DESC
      LIMIT 1
      FOR UPDATE
    `));
    const failure = failures[0];
    if (!failure) return [];

    const recoveries = qrows(await tx.execute(sql`
      INSERT INTO audit_events (id, case_id, event_type, description, milestone, stage, created_by, metadata)
      SELECT gen_random_uuid()::text, ${caseId}, 'bond_marketplace_recovered',
        ${recoveryMessage}, FALSE, 'bond_application', ${failure.created_by},
        ${JSON.stringify({ applicationId, failureEventId: failure.id })}::jsonb
      WHERE NOT EXISTS (
        SELECT 1 FROM audit_events
        WHERE event_type = 'bond_marketplace_recovered'
          AND case_id = ${caseId}
          AND metadata->>'applicationId' = ${applicationId}
          AND metadata->>'failureEventId' = ${failure.id}
      )
      RETURNING id, created_at
    `));
    const recovery = recoveries[0];
    if (!recovery) return [];

    await tx.execute(sql`
      UPDATE audit_events
      SET metadata = COALESCE(metadata, '{}'::jsonb) || ${JSON.stringify({
        recovered: true,
        recoveryEventId: recovery.id,
      })}::jsonb || jsonb_build_object('recoveredAt', ${recovery.created_at}::timestamptz)
      WHERE id = ${failure.id}
    `);

    return recoveries;
  });

  if (recoveredEvents.length > 0) {
    console.info(`[bond-marketplace] Lender responses recovered for application ${applicationId} on case ${caseId}`);
  }
}
export interface LenderRetryOptions {
  maxAttempts?: number;
  retryDelayMs?: number;
}

export const DEFAULT_LENDER_MAX_ATTEMPTS = 3;
export const DEFAULT_LENDER_RETRY_DELAY_MS = 30_000;

function wait(ms: number) {
  return new Promise<void>(resolve => setTimeout(resolve, ms));
}

async function isRetryEligible(applicationId: string, caseId: string) {
  const rows = qrows(await db.execute(sql`
    SELECT 1
    FROM bond_applications application
    JOIN cases tx_case ON tx_case.id = application.case_id
    WHERE application.id = ${applicationId}
      AND application.case_id = ${caseId}
      AND application.status = 'submitted'
      AND tx_case.status = 'active'
      AND application.id = (
        SELECT latest.id
        FROM bond_applications latest
        WHERE latest.case_id = ${caseId}
        ORDER BY latest.created_at DESC, latest.id DESC
        LIMIT 1
      )
      AND NOT EXISTS (
        SELECT 1 FROM lender_offers offer
        WHERE offer.application_id = application.id
      )
  `));
  return rows.length > 0;
}

async function claimRetryAttempt(applicationId: string, caseId: string, maxAttempts: number) {
  const rows = qrows(await db.execute(sql`
    UPDATE bond_applications application
    SET lender_retry_attempts = application.lender_retry_attempts + 1,
        updated_at = NOW()
    FROM cases tx_case
    WHERE application.id = ${applicationId}
      AND application.case_id = ${caseId}
      AND application.status = 'submitted'
      AND application.lender_retry_attempts < ${maxAttempts}
      AND tx_case.id = application.case_id
      AND tx_case.status = 'active'
      AND application.id = (
        SELECT latest.id
        FROM bond_applications latest
        WHERE latest.case_id = ${caseId}
        ORDER BY latest.created_at DESC, latest.id DESC
        LIMIT 1
      )
      AND NOT EXISTS (
        SELECT 1 FROM lender_offers offer
        WHERE offer.application_id = application.id
      )
    RETURNING application.lender_retry_attempts
  `));
  return rows[0]?.lender_retry_attempts as number | undefined;
}

export async function recoverInterruptedLenderRetries(
  options: LenderRetryOptions = {},
) {
  const maxAttempts = Math.max(1, options.maxAttempts ?? DEFAULT_LENDER_MAX_ATTEMPTS);
  const applications = qrows(await db.execute(sql`
    SELECT application.*
    FROM bond_applications application
    JOIN cases tx_case ON tx_case.id = application.case_id
    WHERE application.status = 'submitted'
      AND application.lender_retry_attempts < ${maxAttempts}
      AND tx_case.status = 'active'
      AND application.id = (
        SELECT latest.id
        FROM bond_applications latest
        WHERE latest.case_id = application.case_id
        ORDER BY latest.created_at DESC, latest.id DESC
        LIMIT 1
      )
      AND NOT EXISTS (
        SELECT 1 FROM lender_offers offer
        WHERE offer.application_id = application.id
      )
  `));

  await Promise.allSettled(applications.map(application => fanOutToLenders(
    application.id,
    application.case_id,
    {
      applicationId: application.id,
      caseId: application.case_id,
      loanAmount: Number(application.loan_amount),
      depositAmount: Number(application.deposit_amount),
      propertyValue: Number(application.property_value),
      incomeMonthly: Number(application.income_monthly),
      expensesMonthly: Number(application.expenses_monthly),
      employmentType: application.employment_type,
      employmentDurationMonths: application.employment_duration_months,
      termMonths: application.term_months,
    },
    options,
  )));

  return applications.length;
}

// Fan-out to all lenders — runs as fire-and-forget after response is sent.
// A total provider outage is retried in this same bounded processing run.
export async function fanOutToLenders(
  applicationId: string,
  caseId: string,
  app: LenderApplication,
  options: LenderRetryOptions = {},
) {
  const maxAttempts = Math.max(1, options.maxAttempts ?? DEFAULT_LENDER_MAX_ATTEMPTS);
  const retryDelayMs = Math.max(0, options.retryDelayMs ?? DEFAULT_LENDER_RETRY_DELAY_MS);

  while (true) {
    const attempt = await claimRetryAttempt(applicationId, caseId, maxAttempts);
    if (attempt === undefined) return;

    const promises = LENDER_PROVIDERS.map(async provider => {
      try {
        const result = await provider.evaluate(app);
        await db.execute(sql`
        INSERT INTO lender_offers (id, application_id, case_id, lender_code, lender_name, status,
          approved_amount, interest_rate, term_months, monthly_payment, conditions, decline_reason, progress_stage)
        SELECT
          gen_random_uuid()::text, ${applicationId}, ${caseId},
          ${result.lenderCode}, ${result.lenderName}, ${result.status},
          ${result.approvedAmount ?? null}, ${result.interestRate ?? null},
          ${result.termMonths ?? null}, ${result.monthlyPayment ?? null},
          ${result.conditions ?? null}, ${result.declineReason ?? null},
          ${result.status === "pending" ? "received" : "decision_issued"}
        WHERE NOT EXISTS (
          SELECT 1 FROM lender_offers existing_offer
          WHERE existing_offer.application_id = ${applicationId}
            AND existing_offer.lender_code = ${result.lenderCode}
        )
          AND EXISTS (
          SELECT 1 FROM ${casesTable}
          WHERE ${casesTable.id} = ${caseId}
            AND ${casesTable.status} = 'active'
        )
          AND EXISTS (
          SELECT 1 FROM bond_applications application
          WHERE application.id = ${applicationId}
            AND application.case_id = ${caseId}
            AND application.status = 'submitted'
            AND application.id = (
              SELECT latest.id FROM bond_applications latest
              WHERE latest.case_id = ${caseId}
              ORDER BY latest.created_at DESC, latest.id DESC
              LIMIT 1
            )
        )
        ON CONFLICT (application_id, lender_code) DO NOTHING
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

    if (offersAfterFanOut.length === 0) {
      if (attempt < maxAttempts && await isRetryEligible(applicationId, caseId)) {
        await wait(retryDelayMs);
        continue;
      }
      await alertTotalLenderFailure(applicationId, caseId);
      return;
    }

    await recoverTotalLenderFailure(applicationId, caseId);

    const allDeclined = offersAfterFanOut.every(o => o.status === "declined");
    const finalStatus = allDeclined ? "declined" : "responses_received";

  // Make the case-status check and application update one database statement.
  // This prevents cancellation from slipping between a separate check and write.
  const updatedApplications = await db
    .update(bondApplicationsTable)
    .set({ status: finalStatus, updatedAt: new Date() })
    .where(sql`
      ${bondApplicationsTable.id} = ${applicationId}
      AND ${bondApplicationsTable.status} = 'submitted'
      AND EXISTS (
        SELECT 1 FROM ${casesTable}
        WHERE ${casesTable.id} = ${caseId}
          AND ${casesTable.status} = 'active'
      )
      AND ${bondApplicationsTable.id} = (
        SELECT latest.id FROM bond_applications latest
        WHERE latest.case_id = ${caseId}
        ORDER BY latest.created_at DESC, latest.id DESC
        LIMIT 1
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
    return;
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

  const party = await getCaseParty(caseId, req.userId!);
  if (party?.role !== "buyer" && req.userRole !== "admin") {
    res.status(403).json({ error: "Only the buyer for this case can submit a bond application" });
    return;
  }

  const applicationId = `ba-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;

  const existingApplication = await db.transaction(async tx => {
    // Serialize submissions per case so concurrent resubmits cannot both observe
    // the same declined application and insert a new active application.
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${caseId}, 0))`);
    const caseRows = qrows(await tx.execute(sql`SELECT status FROM cases WHERE id = ${caseId} FOR UPDATE`));
    if (!caseRows[0] || caseRows[0].status !== "active") return { blockedByCaseStatus: caseRows[0]?.status ?? "missing" };

    const [existing] = await tx
      .select()
      .from(bondApplicationsTable)
      .where(eq(bondApplicationsTable.caseId, caseId))
      .orderBy(desc(bondApplicationsTable.createdAt), desc(bondApplicationsTable.id))
      .limit(1);

    if (existing && existing.status !== "declined") {
      return existing;
    }

    const priorDeclines = await tx.select({ id: bondApplicationsTable.id }).from(bondApplicationsTable).where(and(
      eq(bondApplicationsTable.caseId, caseId),
      eq(bondApplicationsTable.status, "declined"),
    ));
    const documents = await tx.select({ documentType: caseDocumentsTable.documentType })
      .from(caseDocumentsTable).where(eq(caseDocumentsTable.caseId, caseId));
    const documentAssessment = assessBondDocuments(
      documents.map(document => document.documentType),
      employmentType ?? "employed",
    );
    const automaticReasons = [
      ...classifyApplicationComplexity(employmentType ?? "employed", priorDeclines.length),
      ...(documentAssessment.missing.length ? ["missing_documents"] : []),
      ...(documentAssessment.exceptional.length ? ["exceptional_documents"] : []),
    ];
    const [createdApplication] = await tx.insert(bondApplicationsTable).values({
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
      originationMode: automaticReasons.length ? "human_assisted" : "app_led",
      escalationStatus: automaticReasons.length ? "requested" : "not_escalated",
      complexityReasons: automaticReasons,
      documentAssessment,
      escalationInitiatedBy: automaticReasons.length ? req.userId! : null,
      escalatedAt: automaticReasons.length ? new Date() : null,
    }).returning();

    return { createdApplication };
  });

  if ("blockedByCaseStatus" in existingApplication) {
    res.status(409).json({
      error: existingApplication.blockedByCaseStatus === "missing"
        ? "Case not found"
        : `A bond application cannot be submitted on a ${existingApplication.blockedByCaseStatus} case — only an active case accepts applications.`,
    });
    return;
  }
  if (!("createdApplication" in existingApplication)) {
    // An active (non-declined) application already exists — do not fan out again.
    res.status(409).json({
      applicationId: existingApplication.id,
      status: existingApplication.status,
      error: "A bond application is already in progress for this case.",
      lenderCount: LENDER_PROVIDERS.length,
    });
    return;
  }

  const { createdApplication } = existingApplication;
  const assessment = await recheckBondApplicationDocuments(caseId, req.userId!);
  const automaticReasons = createdApplication?.complexityReasons ?? [];
  if (automaticReasons.length > 0) {
    await db.insert(auditEventsTable).values({
      caseId,
      eventType: "bond_origination_escalated",
      description: `Bond application classified for human assistance: ${automaticReasons.join(", ").replace(/_/g, " ")}.`,
      milestone: false,
      stage: "bond_application",
      createdBy: req.userId!,
      metadata: { applicationId, reasons: automaticReasons, trigger: "policy", documentAssessment: assessment },
    });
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

  if (!(await canAccessBond(caseId, req.userId!, req.userRole))) {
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
      originationMode: application.originationMode,
      escalationStatus: application.escalationStatus,
      complexityReasons: application.complexityReasons,
      documentAssessment: application.documentAssessment,
      escalationInitiatedBy: application.escalationInitiatedBy,
      escalatedAt: application.escalatedAt,
    },
    offers: rawOffers.map(o => ({
      id: o.id, lenderCode: o.lenderCode, lenderName: o.lenderName,
      status: o.status, approvedAmount: o.approvedAmount,
      interestRate: o.interestRate ? Number(o.interestRate) : null,
      termMonths: o.termMonths, monthlyPayment: o.monthlyPayment,
      conditions: o.conditions, declineReason: o.declineReason,
      buyerAccepted: o.buyerAccepted, createdAt: o.createdAt,
      progressStage: o.progressStage ?? null,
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

  const party = await getCaseParty(caseId, req.userId!);
  if (party?.role !== "buyer") {
    res.status(403).json({ error: "Only the buyer can accept a lender offer" }); return;
  }

  const transition = await db.transaction(async tx => {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${caseId}, 0))`);
    const caseRows = qrows(await tx.execute(sql`SELECT status FROM cases WHERE id = ${caseId} FOR UPDATE`));
    if (!caseRows[0] || caseRows[0].status !== "active") return { error: "cancelled" as const };
    const [offer] = await tx.select().from(lenderOffersTable).where(eq(lenderOffersTable.id, offerId));
    if (!offer || offer.caseId !== caseId) return { error: "not_found" as const };
    if (offer.status !== "approved_in_principle") return { error: "invalid_offer" as const };
    const [application] = await tx.select({ status: bondApplicationsTable.status })
      .from(bondApplicationsTable).where(eq(bondApplicationsTable.id, offer.applicationId));
    if (application?.status === "granted") return { error: "already_granted" as const };
    await tx.update(lenderOffersTable).set({ buyerAccepted: false }).where(eq(lenderOffersTable.applicationId, offer.applicationId));
    await tx.update(lenderOffersTable).set({ buyerAccepted: true }).where(eq(lenderOffersTable.id, offerId));
    await tx.update(bondApplicationsTable).set({ status: "granted", updatedAt: new Date() }).where(eq(bondApplicationsTable.id, offer.applicationId));
    await tx.update(casesTable).set({ bondApplicationStatus: "final_grant", updatedAt: new Date() }).where(eq(casesTable.id, caseId));
    const [bondAttorney] = await tx.select().from(casePartiesTable).where(and(
      eq(casePartiesTable.caseId, caseId),
      eq(casePartiesTable.role, "bond_attorney"),
      eq(casePartiesTable.status, "active"),
    ));
    const handoffTitle = "Review platform guarantee instruction";
    const [handoffTask] = await tx.insert(caseTasksTable).values({
      caseId,
      title: handoffTitle,
      assignedRole: "bond_attorney",
      assignedUserId: bondAttorney?.userId ?? null,
      lane: "bond_attorney",
      description: `TransactaHome accepted the ${offer.lenderName} outcome and issued the guarantee instruction for attorney processing.`,
      dueDate: new Date(Date.now() + 14 * 86400000),
      targetDays: 14,
    }).onConflictDoNothing().returning();
    if (handoffTask) {
      await tx.insert(auditEventsTable).values({
        caseId, eventType: "bond_attorney_handoff",
        description: `TransactaHome issued guarantee instructions to the bond attorney for ${offer.lenderName}.`,
        milestone: true, stage: "bond_application", createdBy: req.userId!,
        metadata: { applicationId: offer.applicationId, lenderName: offer.lenderName, taskCreated: true },
      });
      if (bondAttorney?.userId) {
        await tx.insert(notificationsTable).values({
          userId: bondAttorney.userId, type: "task_assigned",
          title: `Action required: ${handoffTitle}`,
          message: `TransactaHome has issued the guarantee instruction for the accepted ${offer.lenderName} bond outcome.`,
          caseId, actionUrl: `/cases/${caseId}`,
        });
      }
    }
    await tx.insert(auditEventsTable).values({
      caseId, eventType: "bond_granted",
      description: `Bond granted by ${offer.lenderName} at ${offer.interestRate}% p.a. Instructing bond attorney.`,
      milestone: true, stage: "bond_application", createdBy: req.userId!,
    });
    const parties = await tx.select().from(casePartiesTable).where(and(
      eq(casePartiesTable.caseId, caseId),
      eq(casePartiesTable.status, "active"),
    ));
    const recipients = parties.filter(p => p.userId && p.userId !== req.userId!);
    if (recipients.length > 0) {
      await tx.insert(notificationsTable).values(recipients.map(p => ({
        userId: p.userId!, type: "milestone" as const, title: "Bond granted",
        message: `Bond granted by ${offer.lenderName}. Proceeding to attorney instruction.`,
        caseId, actionUrl: `/cases/${caseId}`,
      })));
    }
    return { offer };
  });
  if ("error" in transition) {
    const status = transition.error === "not_found" ? 404 : 409;
    const message = transition.error === "not_found" ? "Lender offer not found for this case"
      : transition.error === "cancelled" ? "Lender offers can only be accepted on an active case"
      : transition.error === "invalid_offer" ? "Only an approved-in-principle offer can be accepted"
      : "A bond has already been granted for this case";
    res.status(status).json({ error: message }); return;
  }
  const offer = transition.offer;

  res.json({
    offerId, lenderName: offer.lenderName, interestRate: Number(offer.interestRate),
    approvedAmount: offer.approvedAmount, monthlyPayment: offer.monthlyPayment,
    message: `Bond accepted from ${offer.lenderName}. Bond attorney will be instructed to proceed.`,
  });
});

router.post("/cases/:caseId/bond/escalate", requireAuth, async (req: AuthRequest, res): Promise<void> => {
  const caseId = req.params.caseId as string;
  const party = await getCaseParty(caseId, req.userId!);
  if (party?.role !== "buyer" && req.userRole !== "admin") {
    res.status(403).json({ error: "Only the buyer or an admin can request human bond assistance" }); return;
  }
  const application = await getApplication(caseId);
  if (!application) { res.status(404).json({ error: "Submit a bond application before requesting assistance" }); return; }
  const requestedReasons: unknown[] = Array.isArray(req.body?.reasons) ? req.body.reasons : [];
  const reasons: string[] = [...new Set(requestedReasons.filter(
    (reason): reason is string => typeof reason === "string" && COMPLEXITY_REASONS.has(reason),
  ))];
  const defaultReason = req.userRole === "admin" ? "admin_requested_assistance" : "buyer_requested_assistance";
  if (reasons.length === 0) reasons.push(defaultReason);
  const existingReasons = Array.isArray(application.complexityReasons)
    ? application.complexityReasons.filter((reason): reason is string => typeof reason === "string")
    : [];
  const mergedReasons: string[] = [...new Set([...existingReasons, ...reasons])];
  const nextStatus = application.escalationStatus === "assigned" ? "assigned" : "requested";
  const reasonsChanged = mergedReasons.length !== (application.complexityReasons ?? []).length;
  const stateChanged = application.originationMode !== "human_assisted" || application.escalationStatus !== nextStatus;
  await db.update(bondApplicationsTable).set({
    originationMode: "human_assisted",
    escalationStatus: application.escalationStatus === "assigned" ? "assigned" : "requested",
    complexityReasons: mergedReasons,
    escalationInitiatedBy: application.escalationInitiatedBy ?? req.userId!,
    escalatedAt: application.escalatedAt ?? new Date(),
    updatedAt: new Date(),
  }).where(eq(bondApplicationsTable.id, application.id));
  if (stateChanged || reasonsChanged) {
    await db.insert(auditEventsTable).values({
      caseId, eventType: "bond_origination_escalated",
      description: `Bond application escalated for human assistance: ${mergedReasons.join(", ").replace(/_/g, " ")}.`,
      milestone: false, stage: "bond_application", createdBy: req.userId!,
      metadata: { applicationId: application.id, reasons: mergedReasons },
    });
  }
  res.json({ applicationId: application.id, originationMode: "human_assisted", escalationStatus: nextStatus, complexityReasons: mergedReasons });
});

router.post("/cases/:caseId/bond/resolve-escalation", requireAuth, async (req: AuthRequest, res): Promise<void> => {
  const caseId = req.params.caseId as string;
  if (req.userRole !== "admin") {
    res.status(403).json({ error: "Only an admin can resolve human bond assistance" }); return;
  }
  const note = typeof req.body?.note === "string" ? req.body.note.trim() : "";
  if (!note) {
    res.status(400).json({ error: "A resolution note is required" }); return;
  }
  if (note.length > 2000) {
    res.status(400).json({ error: "Resolution note must be 2000 characters or fewer" }); return;
  }

  const result = await db.transaction(async tx => {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${caseId}, 0))`);
    const caseRows = qrows(await tx.execute(sql`SELECT status FROM cases WHERE id = ${caseId} FOR UPDATE`));
    if (!caseRows[0]) return { error: "not_found" as const };
    if (caseRows[0].status !== "active") return { error: "inactive_case" as const };

    const applications = qrows(await tx.execute(sql`
      SELECT id, buyer_id, origination_mode, escalation_status
      FROM bond_applications
      WHERE case_id = ${caseId}
      ORDER BY created_at DESC
      LIMIT 1
      FOR UPDATE
    `));
    const application = applications[0];
    if (!application) return { error: "no_application" as const };
    if (application.origination_mode !== "human_assisted"
      || !["requested", "assigned"].includes(application.escalation_status)) {
      return { error: "not_escalated" as const };
    }

    await tx.update(bondApplicationsTable).set({
      originationMode: "app_led",
      escalationStatus: "resolved",
      updatedAt: new Date(),
    }).where(eq(bondApplicationsTable.id, application.id));

    const removedParties = await tx.update(casePartiesTable).set({ status: "removed" }).where(and(
      eq(casePartiesTable.caseId, caseId),
      eq(casePartiesTable.role, "bond_originator"),
      sql`${casePartiesTable.status} IN ('invited', 'accepted', 'active')`,
    )).returning({
      id: casePartiesTable.id,
      userId: casePartiesTable.userId,
    });

    const cancelledTasks = await tx.update(caseTasksTable).set({
      status: "cancelled",
      notes: note,
      updatedAt: new Date(),
    }).where(and(
      eq(caseTasksTable.caseId, caseId),
      eq(caseTasksTable.lane, "bond_originator"),
      sql`${caseTasksTable.status} IN ('pending', 'in_progress', 'waiting', 'blocked')`,
    )).returning({ id: caseTasksTable.id });

    await tx.insert(auditEventsTable).values({
      caseId,
      eventType: "bond_origination_resolved",
      description: `Human bond assistance resolved: ${note}`,
      milestone: false,
      stage: "bond_application",
      createdBy: req.userId!,
      metadata: {
        applicationId: application.id,
        resolutionNote: note,
        originatorAccessClosed: removedParties.length,
        exceptionalTasksClosed: cancelledTasks.length,
      },
    });

    const originatorUserIds = [...new Set(
      removedParties
        .map(party => party.userId)
        .filter((userId): userId is string => Boolean(userId)),
    )];
    await tx.insert(notificationsTable).values([
      {
        userId: application.buyer_id,
        type: "system",
        title: "Human bond assistance resolved",
        message: "Human bond assistance has ended. TransactaHome has resumed app-led processing for your bond application.",
        caseId,
        actionUrl: `/cases/${caseId}`,
      },
      ...originatorUserIds.map(userId => ({
        userId,
        type: "system" as const,
        title: "Bond case access ended",
        message: "Human bond assistance has been resolved and your access to this case has ended.",
        caseId,
        actionUrl: null,
      })),
    ]);

    return {
      applicationId: application.id,
      originatorAccessClosed: removedParties.length,
      exceptionalTasksClosed: cancelledTasks.length,
    };
  });

  if ("error" in result) {
    const status = result.error === "not_found" || result.error === "no_application" ? 404 : 409;
    const message = result.error === "not_found" ? "Case not found"
      : result.error === "no_application" ? "No bond application exists for this case"
      : result.error === "inactive_case" ? "Human assistance can only be resolved for an active case"
      : "This bond application does not have an active human-assistance escalation";
    res.status(status).json({ error: message }); return;
  }

  res.json({
    ...result,
    originationMode: "app_led",
    escalationStatus: "resolved",
    message: "Human assistance resolved. TransactaHome has resumed app-led processing.",
  });
});

// ─── GET /cases/:caseId/bond/messages/:lenderCode — message thread per lender ─
// Messages are stored as audit events with eventType = 'bond_message_<lenderCode>'

router.get("/cases/:caseId/bond/messages/:lenderCode", requireAuth, async (req: AuthRequest, res): Promise<void> => {
  const caseId = req.params.caseId as string;
  const lenderCode = req.params.lenderCode as string;
  if (!(await canAccessBond(caseId, req.userId!, req.userRole))) { res.status(403).json({ error: "Forbidden" }); return; }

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
  const caseId = req.params.caseId as string;
  const lenderCode = req.params.lenderCode as string;
  const { message } = req.body;
  if (!message?.trim()) { res.status(400).json({ error: "message is required" }); return; }

  if (!(await canAccessBond(caseId, req.userId!, req.userRole))) { res.status(403).json({ error: "Forbidden" }); return; }

  await db.execute(sql`
    INSERT INTO audit_events (id, case_id, event_type, description, milestone, created_by)
    VALUES (gen_random_uuid()::text, ${caseId}, ${'bond_message_' + lenderCode}, ${message.trim()}, FALSE, ${req.userId!})
  `);

  res.status(201).json({ message: "Sent", lenderCode });
});

export default router;
