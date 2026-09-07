/**
 * Deadline Chaser — SLA-based escalation for overdue tasks.
 *
 * Escalation tiers (using target_days):
 *   1× targetDays overdue  → reminder to responsible party
 *   1.5× targetDays overdue → counterparty notification + healthStatus='at_risk'
 *   2× targetDays overdue   → healthStatus='stalled'
 */

import { db, pool, caseTasksTable, casePartiesTable, notificationsTable } from "@workspace/db";
import { eq, and, sql } from "drizzle-orm";

const WARN_DAYS_BEFORE = 2;

/** How long an admin health reset is protected from automatic escalation. */
export const HEALTH_RESET_GRACE_HOURS = 24;

const invalidDedupEnvironmentVariables: string[] = [];
function dedupHours(envName: string, defaultHours: number): number {
  const configuredValue = process.env[envName];
  if (configuredValue === undefined) return defaultHours;

  const rawValue = configuredValue.trim();
  const configuredHours = rawValue === "" ? Number.NaN : Number(rawValue);
  if (Number.isFinite(configuredHours) && configuredHours >= 0) {
    return configuredHours;
  }

  invalidDedupEnvironmentVariables.push(envName);
  return defaultHours;
}

/**
 * Deduplication windows for escalation notifications.
 * Tune these to match the chaser schedule — keeping windows longer than the
 * chaser interval prevents users from receiving the same alert on every run.
 */
const DEDUP_WINDOWS = {
  /** How long before re-sending a 1× SLA reminder to the responsible party. */
  responsiblePartyReminderHours: dedupHours("CHASER_DEDUP_RESPONSIBLE_HOURS", 24),
  /** How long before re-sending a 1.5× counterparty "at risk" notification. */
  counterpartyAtRiskHours: dedupHours("CHASER_DEDUP_COUNTERPARTY_HOURS", 48),
  /** How long before re-sending an orphaned-case alert to admins. */
  adminOrphanAlertHours: dedupHours("CHASER_DEDUP_ADMIN_HOURS", 24),
} as const;

export const INVALID_CHASER_TIMING_ENVIRONMENT_VARIABLES =
  invalidDedupEnvironmentVariables as readonly string[];
export interface DeadlineWarning {
  taskId: string;
  taskTitle: string;
  dueDate: string;
  assignedRole: string;
  daysRemaining: number;
}

function qrows(result: any): any[] { return (result?.rows ?? []) as any[]; }

export async function checkAndChaseDeadlines(caseId: string): Promise<{ warned: DeadlineWarning[]; notified: number }> {
  const now = new Date();
  const warnThreshold = new Date(now.getTime() + WARN_DAYS_BEFORE * 86400000);

  const tasks = await db.select().from(caseTasksTable).where(
    and(
      eq(caseTasksTable.caseId, caseId),
      sql`${caseTasksTable.status} IN ('pending', 'in_progress')`,
      sql`${caseTasksTable.dueDate} IS NOT NULL`,
      sql`${caseTasksTable.dueDate} <= ${warnThreshold.toISOString()}`
    )
  );

  if (tasks.length === 0) return { warned: [], notified: 0 };

  const parties = await db.select().from(casePartiesTable).where(eq(casePartiesTable.caseId, caseId));

  let notified = 0;
  const warned: DeadlineWarning[] = [];

  for (const task of tasks) {
    const dueDate = task.dueDate!;
    const daysRemaining = Math.ceil((dueDate.getTime() - now.getTime()) / 86400000);
    const isPast = daysRemaining < 0;

    warned.push({
      taskId: task.id,
      taskTitle: task.title,
      dueDate: dueDate.toISOString(),
      assignedRole: task.assignedRole,
      daysRemaining,
    });

    const responsibleParty = parties.find(p => p.role === task.assignedRole && p.userId);
    if (!responsibleParty?.userId) continue;

    const recentNotif = await db.select({ id: notificationsTable.id }).from(notificationsTable).where(
      and(
        eq(notificationsTable.userId, responsibleParty.userId),
        eq(notificationsTable.caseId, caseId),
        sql`${notificationsTable.title} = ${'Deadline approaching: ' + task.title}`,
        sql`${notificationsTable.createdAt} > NOW() - (${DEDUP_WINDOWS.responsiblePartyReminderHours} * INTERVAL '1 hour')`
      )
    ).limit(1);

    if (recentNotif.length > 0) continue;

    const inserted = qrows(await db.execute(sql`
      INSERT INTO notifications (id, user_id, type, title, message, case_id, action_url)
      SELECT gen_random_uuid()::text, ${responsibleParty.userId}, 'milestone',
        ${`Deadline ${isPast ? "passed" : "approaching"}: ${task.title}`},
        ${isPast
          ? `The task "${task.title}" was due ${Math.abs(daysRemaining)} day(s) ago and is still incomplete. Please action this urgently.`
          : `The task "${task.title}" is due in ${daysRemaining} day(s). Please complete it on time to avoid delays.`},
        ${caseId}, ${`/cases/${caseId}`}
      WHERE EXISTS (
        SELECT 1 FROM case_tasks
        WHERE id = ${task.id}
          AND case_id = ${caseId}
          AND status IN ('pending', 'in_progress')
      )
      RETURNING id
    `));
    notified += inserted.length;
  }

  return { warned, notified };
}

const ESCALATION_CHASER_LOCK_ID = 1_435_001;
export const ESCALATION_CHASER_SCHEDULE_INTERVAL_MS = 5 * 60 * 1000;
export const ESCALATION_CHASER_REPEATED_SKIP_THRESHOLD = 3;

// ─── Global SLA escalation chaser ─────────────────────────────────────────────

let escalationChaserRunning = false;

export type EscalationChaserRunResult<T> =
  | { ran: false }
  | { ran: true; result: T };

export interface ScheduledChaserLockContention {
  consecutiveSkips: number;
  firstSkippedAt: string;
  skippedAt: string;
  scheduleIntervalMs: number;
}

/**
 * Tracks database-lock misses for one scheduler process. A successful lock
 * acquisition resets the streak; normal runs do not produce an event.
 */
export function createScheduledChaserContentionTracker(
  scheduleIntervalMs = ESCALATION_CHASER_SCHEDULE_INTERVAL_MS,
): {
  record(databaseLockAcquired: boolean, now?: Date): ScheduledChaserLockContention | null;
} {
  let consecutiveSkips = 0;
  let firstSkippedAt: string | null = null;

  return {
    record(databaseLockAcquired: boolean, now = new Date()) {
      if (databaseLockAcquired) {
        consecutiveSkips = 0;
        firstSkippedAt = null;
        return null;
      }

      const skippedAt = now.toISOString();
      consecutiveSkips++;
      firstSkippedAt ??= skippedAt;
      return {
        consecutiveSkips,
        firstSkippedAt,
        skippedAt,
        scheduleIntervalMs,
      };
    },
  };
}

/**
 * Runs an operation while holding the process-level escalation chaser lock.
 * All scheduled and manual entry points must use this wrapper.
 */
export async function runWithEscalationChaserLock<T>(
  operation: () => Promise<T>,
): Promise<EscalationChaserRunResult<T>> {
  if (escalationChaserRunning) return { ran: false };

  escalationChaserRunning = true;
  try {
    return { ran: true, result: await operation() };
  } finally {
    escalationChaserRunning = false;
  }
}

export function runGlobalEscalationChaserIfIdle(): Promise<EscalationChaserRunResult<boolean>> {
  return runWithEscalationChaserLock(runGlobalEscalationChaser);
}

/**
 * Runs the global chaser only when this database session can acquire the
 * application-wide advisory lock. Session-scoped advisory locks are released
 * by PostgreSQL when the client disconnects, including after an instance exits.
 */
export async function runGlobalEscalationChaser(now: Date = new Date()): Promise<boolean> {
  const client = await pool.connect();
  let lockAcquired = false;

  try {
    const lockResult = await client.query<{ acquired: boolean }>(
      "SELECT pg_try_advisory_lock($1) AS acquired",
      [ESCALATION_CHASER_LOCK_ID],
    );
    lockAcquired = lockResult.rows[0]?.acquired === true;
    if (!lockAcquired) return false;

    await runGlobalEscalationChaserUnlocked(now);
    return true;
  } finally {
    if (lockAcquired) {
      try {
        await client.query("SELECT pg_advisory_unlock($1)", [ESCALATION_CHASER_LOCK_ID]);
        client.release();
      } catch (error) {
        client.release(error as Error);
        throw error;
      }
    } else {
      client.release();
    }
  }
}

async function runGlobalEscalationChaserUnlocked(now: Date): Promise<void> {
  // Find all overdue tasks with target_days set across active cases
  const overdueTasks = qrows(await db.execute(sql`
    SELECT ct.id, ct.case_id, ct.title, ct.assigned_role, ct.due_date, ct.target_days,
           c.health_status
    FROM case_tasks ct
    JOIN cases c ON c.id = ct.case_id
    WHERE ct.status IN ('pending', 'in_progress')
      AND ct.due_date IS NOT NULL
      AND ct.due_date < ${now}
      AND ct.target_days IS NOT NULL
      AND c.status = 'active'
      AND (
        c.health_reset_grace_until IS NULL
        OR c.health_reset_grace_until <= ${now}
      )
  `));

  // Track recipient gaps already warned about within this run to avoid duplicate admin alerts.
  const warnedRecipientGaps = new Set<string>();

  for (const task of overdueTasks) {
    try {
      const dueDate = new Date(task.due_date);
      const daysOverdue = Math.floor((now.getTime() - dueDate.getTime()) / 86400000);
      const targetDays = task.target_days as number;

      const parties = qrows(await db.execute(sql`
        SELECT * FROM case_parties WHERE case_id = ${task.case_id}
      `));

      const responsible = parties.find((p: any) => p.role === task.assigned_role && p.user_id);
      const hasNoParties = parties.length === 0;

      if (!responsible?.user_id) {
        // The responsible role is absent, so escalation cannot reach its intended recipient.
        const gapKey = `${task.case_id}:${hasNoParties ? "no-parties" : task.assigned_role}`;
        if (!warnedRecipientGaps.has(gapKey)) {
          warnedRecipientGaps.add(gapKey);
          const alertTitle = hasNoParties
            ? "Orphaned case: no parties found"
            : `Missing responsible party: ${task.assigned_role}`;
          const alertMessage = hasNoParties
            ? `Case ${task.case_id} has overdue tasks but no parties are registered. Escalation notifications cannot be delivered until parties are added.`
            : `Case ${task.case_id} has an overdue task assigned to ${task.assigned_role}, but no party in that role is registered. Escalation notifications cannot be delivered until that party is added.`;
          console.warn(
            hasNoParties
              ? `[escalation-chaser] Case ${task.case_id} has overdue tasks but no parties. Escalation notifications cannot be sent until parties are added.`
              : `[escalation-chaser] Case ${task.case_id} has an overdue task assigned to ${task.assigned_role}, but no matching responsible party. Escalation notifications cannot be sent until that party is added.`
          );

          // Notify all admin users so the recipient gap is visible in-app, deduped per 24 h.
          const admins = qrows(await db.execute(sql`
            SELECT id FROM users WHERE role = 'admin'
          `));
          for (const admin of admins) {
            const alreadyNotified = qrows(await db.execute(sql`
              SELECT id FROM notifications
              WHERE user_id = ${admin.id}
                AND case_id = ${task.case_id}
                 AND title = ${alertTitle}
                AND created_at > NOW() - (${DEDUP_WINDOWS.adminOrphanAlertHours} * INTERVAL '1 hour')
              LIMIT 1
            `));
            if (alreadyNotified.length === 0) {
              await db.execute(sql`
                INSERT INTO notifications (id, user_id, type, title, message, case_id, action_url)
                SELECT gen_random_uuid()::text, ${admin.id}, 'milestone',
                  ${alertTitle},
                  ${alertMessage},
                  ${task.case_id}, ${'/cases/' + task.case_id}
                WHERE EXISTS (
                  SELECT 1 FROM case_tasks
                  WHERE id = ${task.id} AND status IN ('pending', 'in_progress')
                )
              `);
            }
          }
        }
        continue; // Skip escalation for this task — its responsible recipient is missing.
      }

      // 1× targetDays: remind responsible party
      if (daysOverdue >= targetDays && responsible?.user_id) {
        const already = qrows(await db.execute(sql`
          SELECT id FROM notifications
          WHERE user_id = ${responsible.user_id}
            AND case_id = ${task.case_id}
            AND title = ${'SLA reminder: ' + task.title}
            AND created_at > NOW() - (${DEDUP_WINDOWS.responsiblePartyReminderHours} * INTERVAL '1 hour')
          LIMIT 1
        `));
        if (already.length === 0) {
          await db.execute(sql`
            INSERT INTO notifications (id, user_id, type, title, message, case_id, action_url)
            SELECT gen_random_uuid()::text, ${responsible.user_id}, 'milestone',
              ${'SLA reminder: ' + task.title},
              ${`Task "${task.title}" is ${daysOverdue} day(s) overdue. Please complete it urgently.`},
              ${task.case_id}, ${'/cases/' + task.case_id}
            WHERE EXISTS (
              SELECT 1 FROM case_tasks
              WHERE id = ${task.id} AND status IN ('pending', 'in_progress')
            )
          `);
        }
      }

      // 1.5× targetDays: notify counterparty + set at_risk
      if (daysOverdue >= Math.floor(targetDays * 1.5)) {
        if (task.health_status === 'on_track') {
          await db.execute(sql`
            UPDATE cases SET health_status = 'at_risk', updated_at = NOW()
            WHERE id = ${task.case_id} AND health_status = 'on_track'
              AND (
                health_reset_grace_until IS NULL
                OR health_reset_grace_until <= ${now}
              )
              AND EXISTS (
                SELECT 1 FROM case_tasks
                WHERE id = ${task.id} AND status IN ('pending', 'in_progress')
              )
          `);
          const counterparties = parties.filter((p: any) => p.role !== task.assigned_role && p.user_id);
          for (const cp of counterparties) {
            const already = qrows(await db.execute(sql`
              SELECT id FROM notifications
              WHERE user_id = ${cp.user_id}
                AND case_id = ${task.case_id}
                AND title LIKE 'Transaction at risk%'
                AND created_at > NOW() - (${DEDUP_WINDOWS.counterpartyAtRiskHours} * INTERVAL '1 hour')
              LIMIT 1
            `));
            if (already.length === 0) {
              await db.execute(sql`
                INSERT INTO notifications (id, user_id, type, title, message, case_id, action_url)
                SELECT gen_random_uuid()::text, ${cp.user_id}, 'milestone',
                  'Transaction at risk: overdue task',
                  ${`The task "${task.title}" is significantly overdue. The transaction may be delayed.`},
                  ${task.case_id}, ${'/cases/' + task.case_id}
                WHERE EXISTS (
                  SELECT 1 FROM case_tasks
                  WHERE id = ${task.id} AND status IN ('pending', 'in_progress')
                )
              `);
            }
          }
        }
      }

      // 2× targetDays: set stalled
      if (daysOverdue >= targetDays * 2 && task.health_status !== 'stalled') {
        await db.execute(sql`
          UPDATE cases SET health_status = 'stalled', updated_at = NOW()
          WHERE id = ${task.case_id} AND health_status != 'stalled'
            AND (
              health_reset_grace_until IS NULL
              OR health_reset_grace_until <= ${now}
            )
            AND EXISTS (
              SELECT 1 FROM case_tasks
              WHERE id = ${task.id} AND status IN ('pending', 'in_progress')
            )
        `);
      }
    } catch (e) {
      console.error('Escalation chaser error for task', task.id, e);
    }
  }
}
