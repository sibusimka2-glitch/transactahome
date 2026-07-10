/**
 * Deadline Chaser — detects approaching task and suspensive-condition deadlines
 * and sends in-app notifications to the responsible party.
 *
 * Can be triggered:
 *   a) On-demand via GET /cases/:caseId/check-deadlines (called by the frontend on page load)
 *   b) Scheduled (future: add a cron job or interval in index.ts)
 *
 * Threshold: warns when a task due date is ≤ 2 days away and the task is still pending.
 */

import { db, caseTasksTable, casePartiesTable, notificationsTable, casesTable } from "@workspace/db";
import { eq, and, sql, inArray } from "drizzle-orm";

const WARN_DAYS_BEFORE = 2;

export interface DeadlineWarning {
  taskId: string;
  taskTitle: string;
  dueDate: string;
  assignedRole: string;
  daysRemaining: number;
}

export async function checkAndChaseDeadlines(caseId: string): Promise<{ warned: DeadlineWarning[]; notified: number }> {
  const now = new Date();
  const warnThreshold = new Date(now.getTime() + WARN_DAYS_BEFORE * 86400000);

  // Find pending tasks with due dates approaching or past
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

    // Find the party responsible for this task
    const responsibleParty = parties.find(p => p.role === task.assignedRole && p.userId);
    if (!responsibleParty?.userId) continue;

    // Check if we've already sent this notification recently (within 24h)
    const recentNotif = await db.select({ id: notificationsTable.id }).from(notificationsTable).where(
      and(
        eq(notificationsTable.userId, responsibleParty.userId),
        eq(notificationsTable.caseId, caseId),
        sql`${notificationsTable.title} = ${'Deadline approaching: ' + task.title}`,
        sql`${notificationsTable.createdAt} > NOW() - INTERVAL '24 hours'`
      )
    ).limit(1);

    if (recentNotif.length > 0) continue; // Already notified

    await db.insert(notificationsTable).values({
      userId: responsibleParty.userId,
      type: "milestone",
      title: `Deadline ${isPast ? "passed" : "approaching"}: ${task.title}`,
      message: isPast
        ? `The task "${task.title}" was due ${Math.abs(daysRemaining)} day(s) ago and is still incomplete. Please action this urgently.`
        : `The task "${task.title}" is due in ${daysRemaining} day(s). Please complete it on time to avoid delays.`,
      caseId,
      actionUrl: `/cases/${caseId}`,
    });
    notified++;
  }

  return { warned, notified };
}
