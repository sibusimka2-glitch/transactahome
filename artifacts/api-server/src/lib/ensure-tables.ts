/**
 * ensure-tables.ts
 * Creates any tables that are not part of the Drizzle schema but are used via
 * raw SQL in the API (bond marketplace, clearance requests).
 * Safe to run on every startup — uses CREATE TABLE IF NOT EXISTS.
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
}
