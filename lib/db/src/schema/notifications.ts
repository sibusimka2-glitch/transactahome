import { sql } from "drizzle-orm";
import { pgTable, text, timestamp, boolean, uniqueIndex } from "drizzle-orm/pg-core";
import { usersTable } from "./users";
import { caseTasksTable } from "./transactions";

export const notificationsTable = pgTable(
  "notifications",
  {
    id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
    userId: text("user_id").notNull().references(() => usersTable.id, { onDelete: "cascade" }),
    type: text("type", {
      enum: ["task_assigned", "task_overdue", "milestone", "offer", "message", "system", "alert"],
    }).notNull(),
    title: text("title").notNull(),
    message: text("message").notNull(),
    read: boolean("read").notNull().default(false),
    caseId: text("case_id"),
    taskId: text("task_id").references(() => caseTasksTable.id, { onDelete: "cascade" }),
    listingId: text("listing_id"),
    actionUrl: text("action_url"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("notifications_task_assignment_unique")
      .on(table.userId, table.caseId, table.taskId)
      .where(sql`${table.type} = 'task_assigned' AND ${table.taskId} IS NOT NULL`),
  ],
);

export type Notification = typeof notificationsTable.$inferSelect;
