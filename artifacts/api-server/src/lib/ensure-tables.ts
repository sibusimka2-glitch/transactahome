/**
 * ensure-tables.ts
 * Creates any tables that are not part of the Drizzle schema but are used via
 * raw SQL in the API (bond marketplace, clearance requests).
 * Safe to run on every startup — uses CREATE TABLE IF NOT EXISTS.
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
  await db.execute(sql`
    CREATE TABLE IF NOT EXISTS bond_applications (
      id TEXT PRIMARY KEY,
      case_id TEXT NOT NULL REFERENCES cases(id) ON DELETE CASCADE,
      buyer_id TEXT NOT NULL,
      loan_amount BIGINT NOT NULL,
      deposit_amount BIGINT NOT NULL DEFAULT 0,
      property_value BIGINT NOT NULL,
      income_monthly BIGINT NOT NULL,
      expenses_monthly BIGINT NOT NULL,
      employment_type TEXT NOT NULL DEFAULT 'employed',
      employment_duration_months INT NOT NULL DEFAULT 12,
      term_months INT NOT NULL DEFAULT 240,
      status TEXT NOT NULL DEFAULT 'submitted',
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);

  await db.execute(sql`
    CREATE TABLE IF NOT EXISTS lender_offers (
      id TEXT PRIMARY KEY,
      application_id TEXT NOT NULL REFERENCES bond_applications(id) ON DELETE CASCADE,
      case_id TEXT NOT NULL,
      lender_code TEXT NOT NULL,
      lender_name TEXT NOT NULL,
      status TEXT NOT NULL,
      approved_amount BIGINT,
      interest_rate NUMERIC(6,4),
      term_months INT,
      monthly_payment BIGINT,
      conditions TEXT,
      decline_reason TEXT,
      buyer_accepted BOOLEAN NOT NULL DEFAULT FALSE,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);

  await db.execute(sql`
    CREATE TABLE IF NOT EXISTS clearance_requests (
      id TEXT PRIMARY KEY,
      case_id TEXT NOT NULL REFERENCES cases(id) ON DELETE CASCADE,
      clearance_type TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'requested',
      figures_amount BIGINT,
      figures_received_at TIMESTAMPTZ,
      payment_confirmed_at TIMESTAMPTZ,
      certificate_url TEXT,
      certificate_file_key TEXT,
      municipality_reference TEXT,
      notes TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);

  // Add certificate_file_key to any existing table that pre-dates this schema fix
  await db.execute(sql`
    ALTER TABLE clearance_requests
    ADD COLUMN IF NOT EXISTS certificate_file_key TEXT
  `);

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

  // Create case_issues table
  await db.execute(sql`
    CREATE TABLE IF NOT EXISTS case_issues (
      id TEXT PRIMARY KEY,
      case_id TEXT NOT NULL REFERENCES cases(id) ON DELETE CASCADE,
      raised_by_user_id TEXT NOT NULL,
      title TEXT NOT NULL,
      description TEXT,
      status TEXT NOT NULL DEFAULT 'open',
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);
}
