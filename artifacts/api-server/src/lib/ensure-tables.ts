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
import { ensureUserReferenceConstraints } from "./user-reference-constraints";

type TablesDatabase = Pick<typeof db, "execute" | "transaction">;

export interface DuplicateCaseParty {
  id: string;
  userId: string | null;
  name: string;
  email: string | null;
  status: string;
  createdAt: Date | string | null;
}

export interface DuplicateCasePartyRole {
  caseId: string;
  role: string;
  parties: DuplicateCaseParty[];
}

type QueryRows = { rows?: Array<Record<string, unknown>> };

/**
 * Lists historical case-role conflicts without changing any assignment.
 *
 * The partial unique index below intentionally excludes removed assignments.
 * This report must therefore use the same predicate, so operators can review
 * exactly the rows that would prevent the index from being created.
 */
export async function listDuplicateCasePartyRoles(
  executor: Pick<TablesDatabase, "execute"> = db,
): Promise<DuplicateCasePartyRole[]> {
  const result = await executor.execute(sql`
    WITH duplicate_roles AS (
      SELECT case_id, role
      FROM case_parties
      WHERE status != 'removed'
      GROUP BY case_id, role
      HAVING COUNT(*) > 1
    )
    SELECT cp.case_id,
           cp.role,
           cp.id,
           cp.user_id,
           cp.name,
           cp.email,
           cp.status,
           cp.created_at
    FROM case_parties cp
    INNER JOIN duplicate_roles duplicate_role
      ON duplicate_role.case_id = cp.case_id
     AND duplicate_role.role = cp.role
    WHERE cp.status != 'removed'
    ORDER BY cp.case_id, cp.role, cp.created_at, cp.id
  `);

  const rows = ((result as QueryRows).rows ?? []) as Array<{
    case_id: string;
    role: string;
    id: string;
    user_id: string | null;
    name: string;
    email: string | null;
    status: string;
    created_at: Date | string | null;
  }>;
  const conflicts: DuplicateCasePartyRole[] = [];

  for (const row of rows) {
    const conflict = conflicts.at(-1);
    if (!conflict || conflict.caseId !== row.case_id || conflict.role !== row.role) {
      conflicts.push({
        caseId: row.case_id,
        role: row.role,
        parties: [],
      });
    }
    conflicts.at(-1)?.parties.push({
      id: row.id,
      userId: row.user_id,
      name: row.name,
      email: row.email,
      status: row.status,
      createdAt: row.created_at,
    });
  }

  return conflicts;
}

export class DuplicateCasePartyRoleError extends Error {
  constructor(public readonly conflicts: DuplicateCasePartyRole[]) {
    const conflictDetails = conflicts.map(conflict => {
      const partyDetails = conflict.parties.map(party =>
        `${party.id} (${party.name}${party.userId ? `, user ${party.userId}` : ""}, status ${party.status})`,
      ).join("; ");
      return `- case ${conflict.caseId}, role ${conflict.role}: ${partyDetails}`;
    }).join("\n");

    super([
      `Cannot enforce one active case party per role: ${conflicts.length} duplicate case/role assignment(s) found.`,
      conflictDetails,
      "No party assignments were changed.",
      "Review each listed assignment against the signed appointment and choose exactly one professional to remain active.",
      "After an explicit decision, mark every other historical assignment for that case and role as removed; do not delete records. Rerun startup to apply the uniqueness index.",
    ].join("\n"));
    this.name = "DuplicateCasePartyRoleError";
  }
}

export async function ensureTables(executor: TablesDatabase = db): Promise<void> {
  // Tour tables are retained here as well as in the Drizzle schema so existing
  // deployments remain bootable before their next drizzle-kit push.
  await executor.execute(sql`
    ALTER TABLE media_assets ADD COLUMN IF NOT EXISTS asset_type TEXT NOT NULL DEFAULT 'photo'
  `);
  await executor.execute(sql`
    CREATE TABLE IF NOT EXISTS tour_rooms (
      id TEXT PRIMARY KEY,
      listing_id TEXT NOT NULL REFERENCES listings(id) ON DELETE CASCADE,
      panorama_asset_id TEXT NOT NULL REFERENCES media_assets(id) ON DELETE RESTRICT,
      name TEXT NOT NULL,
      sort_order INTEGER NOT NULL DEFAULT 0,
      is_start BOOLEAN NOT NULL DEFAULT FALSE,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);
  await executor.execute(sql`ALTER TABLE tour_rooms ADD COLUMN IF NOT EXISTS is_start BOOLEAN NOT NULL DEFAULT FALSE`);
  await executor.execute(sql`
    CREATE TABLE IF NOT EXISTS tour_hotspots (
      id TEXT PRIMARY KEY,
      room_id TEXT NOT NULL REFERENCES tour_rooms(id) ON DELETE CASCADE,
      target_room_id TEXT NOT NULL REFERENCES tour_rooms(id) ON DELETE CASCADE,
      yaw REAL NOT NULL,
      pitch REAL NOT NULL,
      label TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);
  await executor.execute(sql`CREATE INDEX IF NOT EXISTS tour_rooms_listing_id_idx ON tour_rooms (listing_id, sort_order)`);
  await executor.execute(sql`
    CREATE UNIQUE INDEX IF NOT EXISTS tour_rooms_one_start_per_listing_idx
    ON tour_rooms (listing_id) WHERE is_start = TRUE
  `);
  await executor.execute(sql`CREATE INDEX IF NOT EXISTS tour_hotspots_room_id_idx ON tour_hotspots (room_id)`);

  // Refuse to guess how to merge legacy accounts that canonicalize to the same
  // email. Once collisions are ruled out, normalize safe rows and enforce the
  // same lower(trim(email)) identity used by the authentication routes.
  await executor.transaction(async (tx) => {
    await tx.execute(sql`LOCK TABLE users IN SHARE ROW EXCLUSIVE MODE`);
    await tx.execute(sql`
      DO $$
      BEGIN
        IF EXISTS (
          SELECT 1
          FROM users
          GROUP BY lower(trim(email))
          HAVING count(*) > 1
        ) THEN
          RAISE EXCEPTION 'Cannot enforce canonical user email uniqueness: duplicate accounts exist';
        END IF;
      END
      $$;
    `);
    await tx.execute(sql`
      UPDATE users
      SET email = lower(trim(email))
      WHERE email IS DISTINCT FROM lower(trim(email))
    `);
    await tx.execute(sql`
      DO $$
      BEGIN
        IF EXISTS (
          SELECT 1
          FROM users
          WHERE email !~ '^[^[:space:]@]+@[^[:space:]@]+[.][^[:space:]@]+$'
        ) THEN
          RAISE EXCEPTION 'Cannot enforce user email format: malformed legacy addresses exist';
        END IF;
      END
      $$;
    `);
    await tx.execute(sql`
      ALTER TABLE users
      DROP CONSTRAINT IF EXISTS users_email_canonical_check
    `);
    await tx.execute(sql`
      ALTER TABLE users
      ADD CONSTRAINT users_email_canonical_check
      CHECK (email = lower(trim(email)))
    `);
    await tx.execute(sql`
      ALTER TABLE users
      DROP CONSTRAINT IF EXISTS users_email_format_check
    `);
    await tx.execute(sql`
      ALTER TABLE users
      ADD CONSTRAINT users_email_format_check
      CHECK (email ~ '^[^[:space:]@]+@[^[:space:]@]+[.][^[:space:]@]+$')
    `);
    await tx.execute(sql`
      CREATE UNIQUE INDEX IF NOT EXISTS users_email_canonical_unique
      ON users (lower(trim(email)))
    `);
  });

  // Add bond_application_status (used by routes via raw SQL)
  await executor.execute(sql`
    ALTER TABLE cases ADD COLUMN IF NOT EXISTS bond_application_status TEXT NOT NULL DEFAULT 'not_started'
  `);

  // Add case health/deadline columns mirrored in lib/db/src/schema/transactions.ts
  await executor.execute(sql`
    ALTER TABLE cases ADD COLUMN IF NOT EXISTS health_status TEXT NOT NULL DEFAULT 'on_track'
  `);
  await executor.execute(sql`
    ALTER TABLE cases ADD COLUMN IF NOT EXISTS health_reset_grace_until TIMESTAMPTZ
  `);
  await executor.execute(sql`
    ALTER TABLE cases ADD COLUMN IF NOT EXISTS suspensive_deadline DATE
  `);
  await executor.execute(sql`
    ALTER TABLE cases ADD COLUMN IF NOT EXISTS clause_72_expires_at TIMESTAMPTZ
  `);
  await executor.execute(sql`
    ALTER TABLE cases ADD COLUMN IF NOT EXISTS competing_case_id TEXT
  `);
  await executor.execute(sql`
    ALTER TABLE cases ADD COLUMN IF NOT EXISTS clause_72_resolution TEXT
  `);
  await executor.execute(sql`
    ALTER TABLE cases ADD COLUMN IF NOT EXISTS clause_72_resolved_at TIMESTAMPTZ
  `);

  // Add target_days to case_tasks
  await executor.execute(sql`
    ALTER TABLE case_tasks ADD COLUMN IF NOT EXISTS target_days INTEGER
  `);
  await executor.execute(sql`
    ALTER TABLE case_tasks ADD COLUMN IF NOT EXISTS assigned_user_id TEXT
  `);
  await executor.execute(sql`
    ALTER TABLE notifications
    ADD COLUMN IF NOT EXISTS task_id TEXT REFERENCES case_tasks(id) ON DELETE CASCADE
  `);
  await executor.execute(sql`
    CREATE UNIQUE INDEX IF NOT EXISTS notifications_task_assignment_unique
    ON notifications (user_id, case_id, task_id)
    WHERE type = 'task_assigned' AND task_id IS NOT NULL
  `);

  await executor.execute(sql`
    ALTER TABLE bond_applications
      ADD COLUMN IF NOT EXISTS origination_mode TEXT NOT NULL DEFAULT 'app_led',
      ADD COLUMN IF NOT EXISTS escalation_status TEXT NOT NULL DEFAULT 'not_escalated',
      ADD COLUMN IF NOT EXISTS complexity_reasons JSONB NOT NULL DEFAULT '[]'::jsonb,
      ADD COLUMN IF NOT EXISTS document_assessment JSONB,
      ADD COLUMN IF NOT EXISTS escalation_initiated_by TEXT,
      ADD COLUMN IF NOT EXISTS escalated_at TIMESTAMPTZ,
      ADD COLUMN IF NOT EXISTS lender_retry_attempts INTEGER NOT NULL DEFAULT 0
  `);

  await executor.execute(sql`
    CREATE UNIQUE INDEX IF NOT EXISTS lender_offers_application_lender_unique
    ON lender_offers (application_id, lender_code)
  `);

  // Partial unique index on (case_id, title) for case_tasks — prevents duplicate
  // task rows if createStageTasks is called concurrently for the same case+stage,
  // while still allowing re-insertion of the same titles after a stage regression
  // (which marks the old rows as 'cancelled', removing them from the index).
  await executor.execute(sql`
    CREATE UNIQUE INDEX IF NOT EXISTS case_tasks_case_id_title_active_unique
    ON case_tasks (case_id, title)
    WHERE status != 'cancelled'
  `);

  const duplicateCasePartyRoles = await listDuplicateCasePartyRoles(executor);
  if (duplicateCasePartyRoles.length) {
    throw new DuplicateCasePartyRoleError(duplicateCasePartyRoles);
  }

  await executor.execute(sql`
    CREATE UNIQUE INDEX IF NOT EXISTS case_parties_case_id_role_active_unique
    ON case_parties (case_id, role)
    WHERE status != 'removed'
  `);
  await executor.execute(sql`
    CREATE INDEX IF NOT EXISTS cases_admin_active_order_idx
    ON cases (status, health_status, updated_at)
  `);
  await executor.execute(sql`
    CREATE INDEX IF NOT EXISTS case_parties_case_status_role_idx
    ON case_parties (case_id, status, role)
  `);
  await executor.execute(sql`
    CREATE INDEX IF NOT EXISTS case_tasks_open_case_due_idx
    ON case_tasks (case_id, due_date)
    WHERE status IN ('pending', 'in_progress')
  `);
  await executor.execute(sql`
    CREATE INDEX IF NOT EXISTS bond_applications_case_created_idx
    ON bond_applications (case_id, created_at)
  `);

  // Create case_archives table for buyer-specific archival of lapsed/cancelled cases
  await executor.execute(sql`
    CREATE TABLE IF NOT EXISTS case_archives (
      id TEXT PRIMARY KEY,
      case_id TEXT NOT NULL REFERENCES cases(id) ON DELETE CASCADE,
      user_id TEXT NOT NULL,
      archived_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      legal_hold BOOLEAN NOT NULL DEFAULT FALSE,
      retain_until TIMESTAMPTZ,
      retention_reason TEXT,
      UNIQUE (case_id, user_id)
    )
  `);

  // Retention exceptions are explicit: legal_hold is indefinite, while
  // retain_until supports a known audit/legal or user-visibility deadline.
  await executor.execute(sql`
    ALTER TABLE case_archives ADD COLUMN IF NOT EXISTS legal_hold BOOLEAN NOT NULL DEFAULT FALSE
  `);
  await executor.execute(sql`
    ALTER TABLE case_archives ADD COLUMN IF NOT EXISTS retain_until TIMESTAMPTZ
  `);
  await executor.execute(sql`
    ALTER TABLE case_archives ADD COLUMN IF NOT EXISTS retention_reason TEXT
  `);

  // GET /cases filters archived cases by user_id; keep that lookup fast as
  // archive rows accumulate over the lifetime of the platform.
  await executor.execute(sql`
    CREATE INDEX IF NOT EXISTS case_archives_user_id_idx
    ON case_archives (user_id)
  `);
  await executor.execute(sql`
    CREATE INDEX IF NOT EXISTS case_archives_archived_at_idx
    ON case_archives (archived_at)
  `);

  // Add these after every legacy table has been provisioned. NOT VALID permits
  // historical orphans to be audited deliberately while protecting new writes.
  await ensureUserReferenceConstraints(executor);
}
