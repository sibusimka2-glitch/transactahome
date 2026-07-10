/**
 * Deadline Chaser — SLA-based escalation for overdue tasks.
 *
 * Escalation tiers (using target_days):
 *   1× targetDays overdue  → reminder to responsible party
 *   1.5× targetDays overdue → counterparty notification + healthStatus='at_risk'
 *   2× targetDays overdue   → healthStatus='stalled'
 */

import { db, caseTasksTable, casePartiesTable, notificationsTable } from "@workspace/db";
import { eq, and, sql } from "drizzle-orm";

const WARN_DAYS_BEFORE = 2;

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
        sql`${notificationsTable.createdAt} > NOW() - INTERVAL '24 hours'`
      )
    ).limit(1);

    if (recentNotif.length > 0) continue;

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

// ─── Global SLA escalation chaser ─────────────────────────────────────────────

export async function runGlobalEscalationChaser(): Promise<void> {
  const now = new Date();

  // Find all overdue tasks with target_days set across active cases
  const overdueTasks = qrows(await db.execute(sql`
    SELECT ct.id, ct.case_id, ct.title, ct.assigned_role, ct.due_date, ct.target_days,
           c.health_status
    FROM case_tasks ct
    JOIN cases c ON c.id = ct.case_id
    WHERE ct.status IN ('pending', 'in_progress')
      AND ct.due_date IS NOT NULL
      AND ct.due_date < NOW()
      AND ct.target_days IS NOT NULL
      AND c.status = 'active'
  `));

  for (const task of overdueTasks) {
    try {
      const dueDate = new Date(task.due_date);
      const daysOverdue = Math.floor((now.getTime() - dueDate.getTime()) / 86400000);
      const targetDays = task.target_days as number;

      const parties = qrows(await db.execute(sql`
        SELECT * FROM case_parties WHERE case_id = ${task.case_id}
      `));

      const responsible = parties.find((p: any) => p.role === task.assigned_role && p.user_id);

      // 1× targetDays: remind responsible party
      if (daysOverdue >= targetDays && responsible?.user_id) {
        const already = qrows(await db.execute(sql`
          SELECT id FROM notifications
          WHERE user_id = ${responsible.user_id}
            AND case_id = ${task.case_id}
            AND title = ${'SLA reminder: ' + task.title}
            AND created_at > NOW() - INTERVAL '24 hours'
          LIMIT 1
        `));
        if (already.length === 0) {
          await db.execute(sql`
            INSERT INTO notifications (id, user_id, type, title, message, case_id, action_url)
            VALUES (gen_random_uuid()::text, ${responsible.user_id}, 'milestone',
              ${'SLA reminder: ' + task.title},
              ${`Task "${task.title}" is ${daysOverdue} day(s) overdue. Please complete it urgently.`},
              ${task.case_id}, ${'/cases/' + task.case_id})
          `);
        }
      }

      // 1.5× targetDays: notify counterparty + set at_risk
      if (daysOverdue >= Math.floor(targetDays * 1.5)) {
        if (task.health_status === 'on_track') {
          await db.execute(sql`
            UPDATE cases SET health_status = 'at_risk', updated_at = NOW()
            WHERE id = ${task.case_id} AND health_status = 'on_track'
          `);
          const counterparties = parties.filter((p: any) => p.role !== task.assigned_role && p.user_id);
          for (const cp of counterparties) {
            const already = qrows(await db.execute(sql`
              SELECT id FROM notifications
              WHERE user_id = ${cp.user_id}
                AND case_id = ${task.case_id}
                AND title LIKE 'Transaction at risk%'
                AND created_at > NOW() - INTERVAL '48 hours'
              LIMIT 1
            `));
            if (already.length === 0) {
              await db.execute(sql`
                INSERT INTO notifications (id, user_id, type, title, message, case_id, action_url)
                VALUES (gen_random_uuid()::text, ${cp.user_id}, 'milestone',
                  'Transaction at risk: overdue task',
                  ${`The task "${task.title}" is significantly overdue. The transaction may be delayed.`},
                  ${task.case_id}, ${'/cases/' + task.case_id})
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
        `);
      }
    } catch (e) {
      console.error('Escalation chaser error for task', task.id, e);
    }
  }
}
