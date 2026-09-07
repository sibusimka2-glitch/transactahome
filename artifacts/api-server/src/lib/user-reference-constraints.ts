import { db, USER_REFERENCE_TARGETS } from "@workspace/db";
import { sql } from "drizzle-orm";

export { USER_REFERENCE_TARGETS };

export async function ensureUserReferenceConstraints(
  executor: Pick<typeof db, "execute"> = db,
): Promise<void> {
  for (const target of USER_REFERENCE_TARGETS) {
    await executor.execute(sql.raw(`
      DO $$
      BEGIN
        IF NOT EXISTS (
          SELECT 1 FROM pg_constraint
          WHERE conname = '${target.constraint}'
            AND connamespace = current_schema()::regnamespace
        ) THEN
          ALTER TABLE ${target.table} ADD CONSTRAINT ${target.constraint}
            FOREIGN KEY (${target.column}) REFERENCES users(id) NOT VALID;
        END IF;
      END
      $$;
    `));
  }
}