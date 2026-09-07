import { Router, type IRouter } from "express";
import { db, casesTable, casePartiesTable, caseTasksTable, listingsTable, offersTable, usersTable, auditEventsTable, bondApplicationsTable, caseArchivesTable } from "@workspace/db";
import { eq, and, sql, inArray } from "drizzle-orm";
import { requireAuth, type AuthRequest } from "../middlewares/auth";
import { runGlobalEscalationChaser } from "../services/deadline-chaser";

const router: IRouter = Router();
function qrows(result: any): any[] { return (result?.rows ?? []) as any[]; }

// ─── Admin-only guard ──────────────────────────────────────────────────────────

function requireAdmin(req: AuthRequest, res: any, next: any) {
  if (req.userRole !== "admin") {
    res.status(403).json({ error: "Admin access required" });
    return;
  }
  next();
}

// ─── GET /admin/cases ─────────────────────────────────────────────────────────
// Returns all active cases with health status, overdue tasks, and responsible
// party details — for the cross-case admin oversight view.

router.get("/admin/cases", requireAuth, requireAdmin, async (req: AuthRequest, res): Promise<void> => {
  try {
    // Fetch all active + at_risk + stalled cases
    const allCases = qrows(await db.execute(sql`
      SELECT c.id, c.listing_id, c.offer_id, c.status, c.stage,
             c.health_status, c.created_at, c.updated_at,
             l.suburb, l.cover_photo_url,
             o.offer_price
      FROM cases c
      LEFT JOIN listings l ON l.id = c.listing_id
      LEFT JOIN offers o ON o.id = c.offer_id
      WHERE c.status = 'active'
      ORDER BY
        CASE c.health_status
          WHEN 'stalled'   THEN 1
          WHEN 'at_risk'   THEN 2
          ELSE 3
        END,
        c.updated_at DESC
    `));

    if (allCases.length === 0) {
      res.json({ cases: [], summary: { stalled: 0, at_risk: 0, on_track: 0 } });
      return;
    }

    const caseIds = allCases.map((c: any) => c.id);

    const caseIdList = sql.join(caseIds.map((id: string) => sql`${id}`), sql`, `);
    const overdueTasks = qrows(await db.execute(sql`
      SELECT ct.id, ct.case_id, ct.title, ct.assigned_role,
             ct.due_date, ct.target_days,
             EXTRACT(DAY FROM NOW() - ct.due_date)::int AS days_overdue
      FROM case_tasks ct
      WHERE ct.case_id IN (${caseIdList})
        AND ct.status IN ('pending', 'in_progress')
        AND ct.due_date IS NOT NULL
        AND ct.due_date < NOW()
      ORDER BY ct.due_date ASC
    `));

    // Fetch all parties for these cases to find responsible person names
    const allParties = qrows(await db.execute(sql`
      SELECT cp.case_id, cp.role, cp.name, cp.email, cp.user_id, cp.status
      FROM case_parties cp
      WHERE cp.case_id IN (${caseIdList})
    `));

    // Pending task counts
    const taskCounts = qrows(await db.execute(sql`
      SELECT case_id, COUNT(*)::int AS count
      FROM case_tasks
      WHERE case_id IN (${caseIdList})
        AND status IN ('pending', 'in_progress')
      GROUP BY case_id
    `));
    const taskCountMap: Record<string, number> = {};
    for (const row of taskCounts) taskCountMap[row.case_id] = row.count;

    const latestBondApplications = await db.select({
      caseId: bondApplicationsTable.caseId,
      originationMode: bondApplicationsTable.originationMode,
      escalationStatus: bondApplicationsTable.escalationStatus,
      complexityReasons: bondApplicationsTable.complexityReasons,
      createdAt: bondApplicationsTable.createdAt,
    }).from(bondApplicationsTable)
      .where(inArray(bondApplicationsTable.caseId, caseIds))
      .orderBy(sql`${bondApplicationsTable.createdAt} DESC`);
    const bondByCase = new Map<string, typeof latestBondApplications[number]>();
    for (const application of latestBondApplications) {
      if (!bondByCase.has(application.caseId)) bondByCase.set(application.caseId, application);
    }

    // Group overdue tasks by case
    const overdueByCase: Record<string, any[]> = {};
    for (const task of overdueTasks) {
      if (!overdueByCase[task.case_id]) overdueByCase[task.case_id] = [];
      // Find the responsible party for this task's role
      const responsible = allParties.find(
        (p: any) => p.case_id === task.case_id && p.role === task.assigned_role
      );
      overdueByCase[task.case_id].push({
        taskId: task.id,
        taskTitle: task.title,
        assignedRole: task.assigned_role,
        dueDate: task.due_date,
        daysOverdue: Math.max(0, Number(task.days_overdue) || 0),
        responsiblePartyName: responsible?.name ?? null,
        responsiblePartyEmail: responsible?.email ?? null,
      });
    }

    // Determine which cases are missing transfer_attorney or bond_attorney
    const proRoles = new Set(["transfer_attorney", "bond_attorney"]);

    const activeRolesByCase: Record<string, Set<string>> = {};
    const invitedRolesByCase: Record<string, Set<string>> = {};
    for (const p of allParties) {
      if (p.status === "active") {
        if (!activeRolesByCase[p.case_id]) activeRolesByCase[p.case_id] = new Set();
        activeRolesByCase[p.case_id].add(p.role);
      } else if (p.status === "invited") {
        if (!invitedRolesByCase[p.case_id]) invitedRolesByCase[p.case_id] = new Set();
        invitedRolesByCase[p.case_id].add(p.role);
      }
    }

  const result = await db.execute(sql`
    UPDATE audit_events
    SET created_at = NOW() - (${hoursAgo} * INTERVAL '1 hour')
    WHERE id = (
      SELECT id
      FROM audit_events
      WHERE case_id = ${caseId}
        AND event_type = 'admin_health_reset'
      ORDER BY created_at DESC
      LIMIT 1
    )
    RETURNING id
  `);

    const summary = {
      stalled: result.filter((c: any) => c.healthStatus === "stalled").length,
      at_risk: result.filter((c: any) => c.healthStatus === "at_risk").length,
      on_track: result.filter((c: any) => c.healthStatus === "on_track").length,
    };

  const archives = qrows(await db.execute(sql`
    SELECT ca.id, ca.case_id, ca.archived_at, ca.legal_hold, ca.retain_until,
           ca.retention_reason, c.status, l.suburb,
           u.first_name, u.last_name,
           latest_event.description AS latest_change,
           latest_event.created_at AS latest_change_at,
           actor.first_name AS changed_by_first_name,
           actor.last_name AS changed_by_last_name
    FROM case_archives ca
    JOIN cases c ON c.id = ca.case_id
    LEFT JOIN listings l ON l.id = c.listing_id
    LEFT JOIN users u ON u.id = ca.user_id
    LEFT JOIN LATERAL (
      SELECT ae.description, ae.created_at, ae.created_by
      FROM audit_events ae
      WHERE ae.case_id = ca.case_id
        AND ae.event_type = 'archive_retention_changed'
        AND ae.metadata->>'archiveId' = ca.id
      ORDER BY ae.created_at DESC
      LIMIT 1
    ) latest_event ON TRUE
    LEFT JOIN users actor ON actor.id = latest_event.created_by
    ORDER BY ca.legal_hold DESC, ca.retain_until DESC NULLS LAST, ca.archived_at DESC
  `));
  const caseId = Array.isArray(req.params.caseId) ? req.params.caseId[0] : req.params.caseId;
  const { healthStatus } = req.body;

  const VALID = ["on_track", "at_risk", "stalled"];
  if (!VALID.includes(healthStatus)) {
    res.status(400).json({ error: `healthStatus must be one of: ${VALID.join(", ")}` });
    return;
  }

  await db.execute(sql`
    UPDATE cases
    SET health_status = ${healthStatus},
        health_reset_grace_until = NOW() + INTERVAL '24 hours',
        updated_at = NOW()
    WHERE id = ${caseId}
  `);

  // Audit the reset
  await db.insert(auditEventsTable).values({
    caseId,
    eventType: "admin_health_reset",
    description: `Admin reset health status to "${healthStatus}"`,
    milestone: false,
    createdBy: req.userId!,
  });

  res.json({ caseId, healthStatus });
});

// ─── POST /admin/escalation-chaser ────────────────────────────────────────────
// Triggers the global SLA escalation chaser immediately on demand.
// Returns a count of cases with overdue tasks that were evaluated.
// An in-memory lock prevents concurrent runs — a second POST while one is
// in-flight returns 409 immediately.

let escalationChaserRunning = false;

router.post("/admin/escalation-chaser", requireAuth, requireAdmin, async (req: AuthRequest, res): Promise<void> => {
  if (escalationChaserRunning) {
    res.status(409).json({ error: "Escalation chaser is already running. Please wait for it to finish." });
    return;
  }
  escalationChaserRunning = true;
  try {
    // Count active cases with overdue tasks before running, so we can report
    const beforeCounts = qrows(await db.execute(sql`
      SELECT
        SUM(CASE WHEN health_status = 'stalled'  THEN 1 ELSE 0 END)::int AS stalled,
        SUM(CASE WHEN health_status = 'at_risk'  THEN 1 ELSE 0 END)::int AS at_risk,
        SUM(CASE WHEN health_status = 'on_track' THEN 1 ELSE 0 END)::int AS on_track
      FROM cases
      WHERE status = 'active'
    `));
    const before = beforeCounts[0] ?? { stalled: 0, at_risk: 0, on_track: 0 };

    await runGlobalEscalationChaser();

    const afterCounts = qrows(await db.execute(sql`
      SELECT
        SUM(CASE WHEN health_status = 'stalled'  THEN 1 ELSE 0 END)::int AS stalled,
        SUM(CASE WHEN health_status = 'at_risk'  THEN 1 ELSE 0 END)::int AS at_risk,
        SUM(CASE WHEN health_status = 'on_track' THEN 1 ELSE 0 END)::int AS on_track
      FROM cases
      WHERE status = 'active'
    `));
    const after = afterCounts[0] ?? { stalled: 0, at_risk: 0, on_track: 0 };

    const stalledDelta  = Number(after.stalled)   - Number(before.stalled);
    const atRiskDelta   = Number(after.at_risk)    - Number(before.at_risk);

    res.json({
      ran: true,
      summary: {
        stalledBefore:  Number(before.stalled),
        stalledAfter:   Number(after.stalled),
        atRiskBefore:   Number(before.at_risk),
        atRiskAfter:    Number(after.at_risk),
        newlyStalled:   Math.max(0, stalledDelta),
        newlyAtRisk:    Math.max(0, atRiskDelta),
      },
    });
  } catch (err) {
    console.error("Escalation chaser trigger error:", err);
    res.status(500).json({ error: "Failed to run escalation chaser" });
  } finally {
    escalationChaserRunning = false;
  }
});

// ─── POST /admin/dev/backdate-tasks ───────────────────────────────────────────
// DEV/TEST ONLY: backdates all pending/in_progress tasks for a case so the
// escalation chaser sees them as overdue. Used by E2E tests only.
// Requires: admin role.

router.post("/admin/dev/backdate-tasks", requireAuth, requireAdmin, async (req: AuthRequest, res): Promise<void> => {
  if (process.env.NODE_ENV === "production") {
    res.status(404).json({ error: "Not found" });
    return;
  }

  const { caseId, daysOverdue } = req.body;
  if (!caseId || typeof daysOverdue !== "number" || daysOverdue < 1) {
    res.status(400).json({ error: "caseId (string) and daysOverdue (number >= 1) are required" });
    return;
  }

  await db.execute(sql`
    UPDATE case_tasks
    SET due_date = NOW() - (${daysOverdue} || ' days')::interval,
        updated_at = NOW()
    WHERE case_id = ${caseId}
      AND status IN ('pending', 'in_progress')
      AND target_days IS NOT NULL
  `);

  const updated = await db.execute(sql`
    SELECT COUNT(*)::int AS count
    FROM case_tasks
    WHERE case_id = ${caseId}
      AND due_date < NOW()
      AND status IN ('pending', 'in_progress')
  `);
  const count = Number(qrows(updated)[0]?.count ?? 0);

  res.json({ caseId, daysOverdue, backdatedTaskCount: count });
});

// DEV/TEST ONLY: ages the latest admin health reset so integration tests can
// verify escalation behavior after the reset grace period without waiting.
router.post("/admin/dev/backdate-health-reset", requireAuth, requireAdmin, async (req: AuthRequest, res): Promise<void> => {
  if (process.env.NODE_ENV === "production") {
    res.status(404).json({ error: "Not found" });
    return;
  }

  const { caseId, hoursAgo } = req.body;
  if (!caseId || !Number.isInteger(hoursAgo) || hoursAgo < 0) {
    res.status(400).json({ error: "caseId and a non-negative integer hoursAgo are required" });
    return;
  }

  const result = await db.execute(sql`
    UPDATE audit_events
    SET created_at = NOW() - (${hoursAgo} * INTERVAL '1 hour')
    WHERE id = (
      SELECT id
      FROM audit_events
      WHERE case_id = ${caseId}
        AND event_type = 'admin_health_reset'
      ORDER BY created_at DESC
      LIMIT 1
    )
    RETURNING id
  `);

  const backdatedResetCount = qrows(result).length;
  if (backdatedResetCount === 0) {
    res.status(404).json({ error: "Admin health reset not found" });
    return;
  }

  res.json({ caseId, hoursAgo, backdatedResetCount });
});

export default router;

    const invitedRolesByCase: Record<string, Set<string>> = {};

  const { legalHold, retainUntil, reason } = req.body ?? {};

  const archiveId = Array.isArray(req.params.archiveId) ? req.params.archiveId[0] : req.params.archiveId;

  let parsedRetainUntil: Date | null | undefined;
