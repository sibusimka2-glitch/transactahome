/**
 * ensure-tables.ts
 * Applies any ALTER TABLE additions that pre-date the current Drizzle schema
 * for the main Drizzle-managed tables (cases, case_tasks).
 *
 * bond_applications, lender_offers, clearance_requests, and case_issues are
 * now declared in lib/db/src/schema/transactions.ts and created by
 * `drizzle-kit push` — no raw CREATE TABLE blocks needed here.
 *
 * Safe to run on every startup — uses ADD COLUMN IF NOT EXISTS.
 *
 * IMPORTANT: Every column added here via ALTER TABLE that is also read by
 * API routes using db.select() MUST be declared in the corresponding Drizzle
 * table schema (lib/db/src/schema/transactions.ts). Drizzle's db.select()
 * only fetches schema-declared columns — columns missing from the schema are
 * silently dropped, causing reads to fall through to hardcoded defaults.
 */
import { db } from "@workspace/db";
import { sql } from "drizzle-orm";

export async function ensureTables(): Promise<void> {
  // Add bond_application_status (used by routes via raw SQL)
  await db.execute(sql`
    ALTER TABLE cases ADD COLUMN IF NOT EXISTS bond_application_status TEXT NOT NULL DEFAULT 'not_started'
  `);

  // Add health_status and suspensive_deadline to cases
  await db.execute(sql`
    ALTER TABLE cases ADD COLUMN IF NOT EXISTS health_status TEXT NOT NULL DEFAULT 'on_track'
  `);
  await db.execute(sql`
    ALTER TABLE cases ADD COLUMN IF NOT EXISTS suspensive_deadline DATE
  `);

  // Add target_days to case_tasks
  await db.execute(sql`
    ALTER TABLE case_tasks ADD COLUMN IF NOT EXISTS target_days INTEGER
  `);
  await db.execute(sql`
    ALTER TABLE case_tasks ADD COLUMN IF NOT EXISTS assigned_user_id TEXT
  `);

  // Remove any duplicate active case_tasks rows (same case_id + title, non-cancelled)
  // that may have been left by previous test runs before the unique index existed.
  // Keep the row with the latest created_at; cancel the earlier duplicates so the
  // index creation below always succeeds on a dirty database.
  await db.execute(sql`
    UPDATE case_tasks SET status = 'cancelled'
    WHERE id IN (
      SELECT id FROM (
        SELECT id,
               ROW_NUMBER() OVER (PARTITION BY case_id, title ORDER BY created_at DESC) AS rn
        FROM case_tasks
        WHERE status != 'cancelled'
      ) ranked
      WHERE rn > 1
    )
  `);

  // Partial unique index on (case_id, title) for case_tasks — prevents duplicate
  // task rows if createStageTasks is called concurrently for the same case+stage,
  // while still allowing re-insertion of the same titles after a stage regression
  // (which marks the old rows as 'cancelled', removing them from the index).
  await db.execute(sql`
    CREATE UNIQUE INDEX IF NOT EXISTS case_tasks_case_id_title_active_unique
    ON case_tasks (case_id, title)
    WHERE status != 'cancelled'
  `);

  // Create case_archives table for buyer-specific archival of lapsed/cancelled cases
  await db.execute(sql`
    CREATE TABLE IF NOT EXISTS case_archives (
      id TEXT PRIMARY KEY,
      case_id TEXT NOT NULL REFERENCES cases(id) ON DELETE CASCADE,
      user_id TEXT NOT NULL,
      archived_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      UNIQUE (case_id, user_id)
    )
  `);

  // GET /cases filters archived cases by user_id; keep that lookup fast as
  // archive rows accumulate over the lifetime of the platform.
  await db.execute(sql`
    CREATE INDEX IF NOT EXISTS case_archives_user_id_idx
    ON case_archives (user_id)
  `);
}
