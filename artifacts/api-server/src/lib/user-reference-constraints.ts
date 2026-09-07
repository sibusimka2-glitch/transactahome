import { db } from "@workspace/db";
import { sql } from "drizzle-orm";

export const USER_REFERENCE_TARGETS = [
  { key: "case-party", table: "case_parties", column: "user_id", constraint: "case_parties_user_id_users_id_fk", removal: "delete_record", cleanupRule: "Repair to the party's real account, or delete the party assignment if it is no longer valid." },
  { key: "case-task", table: "case_tasks", column: "assigned_user_id", constraint: "case_tasks_assigned_user_id_users_id_fk", removal: "clear_reference", cleanupRule: "Repair to the assignee's real account, or clear the optional assignment so the task can be reassigned." },
  { key: "case-document", table: "case_documents", column: "uploaded_by", constraint: "case_documents_uploaded_by_users_id_fk", removal: "delete_record", cleanupRule: "Repair uploader attribution to a verified account, or use the coordinated removal operation to delete the record and its stored object." },
  { key: "audit-event", table: "audit_events", column: "created_by", constraint: "audit_events_created_by_users_id_fk", removal: "delete_record", cleanupRule: "Repair actor attribution from authoritative logs, or deliberately delete the unverifiable audit event." },
  { key: "offer", table: "offers", column: "proposed_by", constraint: "offers_proposed_by_users_id_fk", removal: "clear_reference", cleanupRule: "Repair proposer attribution to the correct party, or clear the optional legacy attribution without deleting the offer." },
  { key: "bond-application", table: "bond_applications", column: "buyer_id", constraint: "bond_applications_buyer_id_users_id_fk", removal: "delete_record", cleanupRule: "Repair ownership to the verified buyer, or delete the invalid application; lender responses cascade." },
  { key: "case-issue", table: "case_issues", column: "raised_by_user_id", constraint: "case_issues_raised_by_user_id_users_id_fk", removal: "delete_record", cleanupRule: "Repair the reporter from case records, or delete the issue if its provenance cannot be established." },
  { key: "case-archive", table: "case_archives", column: "user_id", constraint: "case_archives_user_id_users_id_fk", removal: "delete_record", cleanupRule: "Repair to the user who archived the case, or delete the invalid per-user archive preference." },
  { key: "verification-record", table: "verification_records", column: "user_id", constraint: "verification_records_user_id_users_id_fk", removal: "delete_record", cleanupRule: "Repair only after confirming identity ownership, or use the coordinated sensitive-data removal operation to securely purge its files and record." },
] as const;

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