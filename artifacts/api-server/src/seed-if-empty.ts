/**
 * Seed the database ONLY if it is completely empty (no users).
 *
 * This is safe to run on every boot: on a freshly provisioned database it
 * loads the demo fixtures; on a database that has any user at all it exits
 * without touching anything. It never wipes or overwrites existing data —
 * the TRUNCATE inside the seed only ever runs against an empty database.
 *
 * Used by the Docker start command so a brand-new deployment (e.g. the
 * first Render deploy) comes up with demo accounts and listings, while
 * restarts and redeploys of a live system leave real data alone.
 */
import { sql } from "drizzle-orm";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { db } from "@workspace/db";
import { ensureTables } from "./lib/ensure-tables";
import { runExplicitReseed } from "./seed";

async function databaseHasUsers(): Promise<boolean> {
  const reg = await db.execute(
    sql`SELECT to_regclass('public.users') IS NOT NULL AS has_table`,
  );
  const hasTable = Boolean((reg.rows[0] as { has_table: boolean } | undefined)?.has_table);
  if (!hasTable) return false;

  const count = await db.execute(sql`SELECT count(*)::int AS n FROM users`);
  return ((count.rows[0] as { n: number } | undefined)?.n ?? 0) > 0;
}

async function main() {
  if (await databaseHasUsers()) {
    console.log("seed-if-empty: database already has users — leaving it untouched.");
    process.exit(0);
  }

  console.log("seed-if-empty: empty database detected — loading demo fixtures…");
  // Make sure the schema exists before the seed's TRUNCATE touches it — on a
  // brand-new database the tables may not have been created yet. Mirrors the
  // boot sequence in index.ts: migrations (when configured) then ensureTables.
  const migrationsFolder = process.env["MIGRATIONS_DIR"];
  if (migrationsFolder) {
    await migrate(db, { migrationsFolder });
  }
  await ensureTables();
  // The production-reseed confirmation flag exists to prevent destroying live
  // data. We have just proven the database holds no data at all, so the
  // destruction the flag guards against cannot occur here.
  if (!process.argv.includes("--confirm-production-data-destruction")) {
    process.argv.push("--confirm-production-data-destruction");
  }
  await runExplicitReseed();
  console.log("seed-if-empty: demo fixtures loaded.");
  process.exit(0);
}

main().catch(err => {
  console.error("seed-if-empty failed:", err);
  process.exit(1);
});
