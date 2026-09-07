import { db } from "@workspace/db";
import { sql } from "drizzle-orm";
import { deleteUploadedFile } from "../lib/upload-storage";

export type AccountReferencePolicy =
  | "reassigned"
  | "revoked"
  | "conflict-checked"
  | "intentionally-untouched";

/**
 * Contract for every schema or legacy-soft reference to users.id.
 * Keep this registry exhaustive: the schema contract test fails with the
 * missing table/column whenever a new account reference is introduced.
 */
export const ACCOUNT_REFERENCE_POLICIES = [
  { table: "listings", column: "seller_id", policy: "reassigned" },
  { table: "saved_searches", column: "user_id", policy: "reassigned" },
  { table: "favorites", column: "user_id", policy: "reassigned" },
  { table: "viewing_requests", column: "buyer_id", policy: "reassigned" },
  { table: "offers", column: "buyer_id", policy: "conflict-checked" },
  { table: "offers", column: "seller_id", policy: "conflict-checked" },
  { table: "offers", column: "proposed_by", policy: "reassigned" },
  { table: "case_archives", column: "user_id", policy: "reassigned" },
  { table: "case_parties", column: "user_id", policy: "conflict-checked" },
  { table: "case_tasks", column: "assigned_user_id", policy: "reassigned" },
  { table: "case_documents", column: "uploaded_by", policy: "reassigned" },
  { table: "audit_events", column: "created_by", policy: "reassigned" },
  { table: "bond_applications", column: "buyer_id", policy: "reassigned" },
  {
    table: "bond_applications",
    column: "escalation_initiated_by",
    policy: "intentionally-untouched",
    legacySoftReference: true,
    reason: "Historical escalation attribution is retained as an immutable audit value.",
  },
  { table: "case_issues", column: "raised_by_user_id", policy: "reassigned" },
  { table: "verification_records", column: "user_id", policy: "conflict-checked" },
  { table: "notifications", column: "user_id", policy: "reassigned" },
  { table: "sessions", column: "user_id", policy: "revoked" },
  { table: "otp_codes", column: "user_id", policy: "revoked" },
] as const satisfies ReadonlyArray<{
  table: string;
  column: string;
  policy: AccountReferencePolicy;
  legacySoftReference?: boolean;
  reason?: string;
}>;

function rows(result: any): any[] {
  return (result?.rows ?? []) as any[];
}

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

export type UserReferenceTargetKey = (typeof USER_REFERENCE_TARGETS)[number]["key"];
type UserReferenceTarget = (typeof USER_REFERENCE_TARGETS)[number];

export interface OrphanedUserReferenceReport {
  target: UserReferenceTargetKey;
  table: string;
  column: string;
  constraint: string;
  removal: "clear_reference" | "delete_record";
  cleanupRule: string;
  orphans: Array<{ recordId: string; orphanedUserId: string }>;
}

function targetFor(key: UserReferenceTargetKey): UserReferenceTarget {
  const target = USER_REFERENCE_TARGETS.find(candidate => candidate.key === key);
  if (!target) throw new Error(`Unknown user reference target: ${key}`);
  return target;
}

function quoteLiteral(value: string): string {
  return `'${value.replaceAll("'", "''")}'`;
}

export async function ensureUserReferenceConstraints(executor: Pick<typeof db, "execute"> = db): Promise<void> {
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

export async function listOrphanedUserReferences(
  executor: Pick<typeof db, "execute"> = db,
): Promise<OrphanedUserReferenceReport[]> {
  const reports: OrphanedUserReferenceReport[] = [];
  for (const target of USER_REFERENCE_TARGETS) {
    const result = await executor.execute(sql.raw(`
      SELECT source.id AS record_id, source.${target.column} AS orphaned_user_id
      FROM ${target.table} source
      LEFT JOIN users owner ON owner.id = source.${target.column}
      WHERE source.${target.column} IS NOT NULL AND owner.id IS NULL
      ORDER BY source.${target.column}, source.id
    `));
    reports.push({
      target: target.key,
      table: target.table,
      column: target.column,
      constraint: target.constraint,
      removal: target.removal,
      cleanupRule: target.cleanupRule,
      orphans: rows(result).map(row => ({ recordId: row.record_id, orphanedUserId: row.orphaned_user_id })),
    });
  }
  return reports;
}

export async function repairOrphanedUserReference(input: {
  target: UserReferenceTargetKey;
  recordId: string;
  orphanedUserId: string;
  replacementUserId: string;
}): Promise<void> {
  const target = targetFor(input.target);
  await db.transaction(async tx => {
    const replacement = rows(await tx.execute(sql`SELECT id FROM users WHERE id = ${input.replacementUserId}`));
    if (replacement.length !== 1) throw new Error("The replacement user does not exist");
    const result = await tx.execute(sql.raw(`
      UPDATE ${target.table}
      SET ${target.column} = ${quoteLiteral(input.replacementUserId)}
      WHERE id = ${quoteLiteral(input.recordId)}
        AND ${target.column} = ${quoteLiteral(input.orphanedUserId)}
      RETURNING id
    `));
    if (rows(result).length !== 1) throw new Error("The orphan record was not found or has changed");
  });
}

export interface OrphanRemovalReceipt {
  target: UserReferenceTargetKey;
  recordId: string;
  databaseObjectsRemoved: string[];
  storageObjects: Array<{ key: string; result: "deleted" | "already_missing"; sensitive: boolean }>;
}
export async function removeOrphanedUserReference(input: {
  target: UserReferenceTargetKey;
  recordId: string;
  orphanedUserId: string;
}, dependencies: {
  database?: typeof db;
  deleteFile?: typeof deleteUploadedFile;
} = {}): Promise<OrphanRemovalReceipt> {
  const database = dependencies.database ?? db;
  const deleteFile = dependencies.deleteFile ?? deleteUploadedFile;
  const target = targetFor(input.target);
  if (input.target === "case-document" || input.target === "verification-record") {
    const columns = input.target === "case-document"
      ? "storage_key"
      : "id_file_key, selfie_file_key, proof_file_key";
    const records = rows(await database.execute(sql.raw(`
      SELECT ${columns}
      FROM ${target.table}
      WHERE id = ${quoteLiteral(input.recordId)}
        AND ${target.column} = ${quoteLiteral(input.orphanedUserId)}
    `)));
    if (records.length !== 1) throw new Error("The orphan record was not found or has changed");

    const keys = [...new Set(Object.values(records[0]).filter((value): value is string => typeof value === "string" && value.length > 0))];
    const sensitive = input.target === "verification-record";
    const storageObjects: OrphanRemovalReceipt["storageObjects"] = [];
    for (const key of keys) {
      try {
        storageObjects.push({ key, result: await deleteFile(key, { sensitive }), sensitive });
      } catch (cause) {
        throw new OrphanStorageCleanupError({
          target: input.target,
          recordId: input.recordId,
          failedStorageKey: key,
          storageObjectsRemoved: storageObjects.filter(item => item.result === "deleted").map(item => item.key),
          databaseRecordPreserved: true,
        }, cause);
      }
    }

    const databaseObjectsRemoved = await database.transaction(async tx => {
      const removed: string[] = [];
      if (input.target === "verification-record" && keys.length) {
        const keyList = keys.map(quoteLiteral).join(", ");
        const aliases = rows(await tx.execute(sql.raw(`
          DELETE FROM case_documents
          WHERE storage_key IN (${keyList})
          RETURNING id
        `)));
        removed.push(...aliases.map(alias => `case_documents:${alias.id}`));
      }
      const result = await tx.execute(sql.raw(`
        DELETE FROM ${target.table}
        WHERE id = ${quoteLiteral(input.recordId)}
          AND ${target.column} = ${quoteLiteral(input.orphanedUserId)}
        RETURNING id
      `));
      if (rows(result).length !== 1) throw new Error("The orphan record was not found or has changed");
      removed.push(`${target.table}:${input.recordId}`);
      return removed;
    });
    return { target: input.target, recordId: input.recordId, databaseObjectsRemoved, storageObjects };
  }

  const action = target.removal === "clear_reference"
    ? `UPDATE ${target.table} SET ${target.column} = NULL`
    : `DELETE FROM ${target.table}`;
  const result = await database.execute(sql.raw(`
    ${action}
    WHERE id = ${quoteLiteral(input.recordId)}
      AND ${target.column} = ${quoteLiteral(input.orphanedUserId)}
    RETURNING id
  `));
  if (rows(result).length !== 1) throw new Error("The orphan record was not found or has changed");
  return {
    target: input.target,
    recordId: input.recordId,
    databaseObjectsRemoved: [`${target.table}:${input.recordId}`],
    storageObjects: [],
  };
}

export async function validateUserReferenceConstraints(): Promise<void> {
  await ensureUserReferenceConstraints();
  const reports = await listOrphanedUserReferences();
  const orphanCount = reports.reduce((sum, report) => sum + report.orphans.length, 0);
  if (orphanCount) throw new Error(`Cannot validate user references: ${orphanCount} orphan(s) remain`);
  for (const target of USER_REFERENCE_TARGETS) {
    await db.execute(sql.raw(`ALTER TABLE ${target.table} VALIDATE CONSTRAINT ${target.constraint}`));
  }
}

export interface EmailCollision {
  canonicalEmail: string;
  users: Array<{
    id: string;
    email: string;
    name: string;
    role: string;
    capabilities: string[];
    verificationTier: number;
    createdAt: string;
  }>;
}

export interface ReconciliationConflict {
  type: "case_party_role" | "offer_parties" | "verification_in_progress" | "verification_identity";
  message: string;
  records: unknown[];
}

export class AccountReconciliationConflictError extends Error {
  constructor(public readonly conflicts: ReconciliationConflict[]) {
    super("The accounts have conflicts that require operator resolution before reconciliation");
    this.name = "AccountReconciliationConflictError";
  }
}

export async function listCanonicalEmailCollisions(): Promise<EmailCollision[]> {
  const result = await db.execute(sql`
    SELECT lower(trim(email)) AS canonical_email,
           json_agg(
             json_build_object(
               'id', id,
               'email', email,
               'name', concat_ws(' ', first_name, last_name),
               'role', role,
               'capabilities', capabilities,
               'verificationTier', verification_tier,
               'createdAt', created_at
             )
             ORDER BY created_at, id
           ) AS users
    FROM users
    GROUP BY lower(trim(email))
    HAVING count(*) > 1
    ORDER BY lower(trim(email))
  `);

  return rows(result).map(row => ({
    canonicalEmail: row.canonical_email,
    users: row.users,
  }));
}

export async function reconcileCanonicalEmailAccounts(input: {
  survivorId: string;
  duplicateId: string;
  canonicalEmail: string;
}, database: typeof db = db): Promise<{ canonicalEmail: string; survivorId: string; removedUserId: string }> {
  const canonicalEmail = input.canonicalEmail.trim().toLowerCase();
  if (!canonicalEmail || input.survivorId === input.duplicateId) {
    throw new Error("A canonical email and two different user IDs are required");
  }

  return database.transaction(async tx => {
    // The CLI additionally requires confirmation that API instances are
    // stopped. These locks protect against accidental maintenance jobs and
    // ensure every reference set is stable for the duration of the merge.
    await tx.execute(sql`
      LOCK TABLE
        users, listings, saved_searches, favorites, viewing_requests, offers,
        case_parties, case_tasks, case_documents, audit_events,
        bond_applications, case_issues, case_archives, sessions, otp_codes,
        notifications, verification_records
      IN SHARE ROW EXCLUSIVE MODE
    `);
    // Legacy soft references did not all have foreign keys. NOT VALID keeps
    // unrelated historical rows from blocking this repair, while PostgreSQL
    // still enforces each constraint for every new insert/update. A request
    // holding a stale duplicate user ID therefore cannot create an orphan
    // after this transaction commits.
    await ensureUserReferenceConstraints(tx);

    const accounts = rows(await tx.execute(sql`
      SELECT id, email
      FROM users
      WHERE id IN (${input.survivorId}, ${input.duplicateId})
      FOR UPDATE
    `));
    if (accounts.length !== 2) {
      throw new Error("Both the survivor and duplicate user must exist");
    }
    if (accounts.some(account => account.email.trim().toLowerCase() !== canonicalEmail)) {
      throw new Error("Both accounts must match the confirmed canonical email");
    }

    const conflicts: ReconciliationConflict[] = [];
    const casePartyConflicts = rows(await tx.execute(sql`
      SELECT case_id, role, array_agg(id ORDER BY id) AS party_ids
      FROM case_parties
      WHERE user_id IN (${input.survivorId}, ${input.duplicateId})
      GROUP BY case_id, role
      HAVING count(DISTINCT user_id) > 1
    `));
    if (casePartyConflicts.length) {
      conflicts.push({
        type: "case_party_role",
        message: "Both accounts occupy the same role in a case; remove or consolidate that party assignment first.",
        records: casePartyConflicts,
      });
    }

    const offerConflicts = rows(await tx.execute(sql`
      SELECT id, buyer_id, seller_id
      FROM offers
      WHERE (buyer_id = ${input.survivorId} AND seller_id = ${input.duplicateId})
         OR (buyer_id = ${input.duplicateId} AND seller_id = ${input.survivorId})
    `));
    if (offerConflicts.length) {
      conflicts.push({
        type: "offer_parties",
        message: "The accounts are opposite parties on an offer and cannot be merged.",
        records: offerConflicts,
      });
    }

    const verificationRecords = rows(await tx.execute(sql`
      SELECT user_id, id, tier, status, created_at
      FROM verification_records
      WHERE user_id IN (${input.survivorId}, ${input.duplicateId})
      ORDER BY created_at, id
    `));
    const activeVerification = verificationRecords.filter(record =>
      record.status === "pending" || record.status === "processing",
    );
    if (activeVerification.length) {
      conflicts.push({
        type: "verification_in_progress",
        message: "At least one account has verification in progress; let it finish or cancel it before merging.",
        records: activeVerification,
      });
    }
    const verificationOwners = new Set(verificationRecords.map(record => record.user_id));
    if (verificationOwners.size > 1) {
      conflicts.push({
        type: "verification_identity",
        message: "Both accounts have identity or proof-of-funds records; an operator must decide which records belong to the survivor before merging.",
        records: verificationRecords,
      });
    }
    if (conflicts.length) throw new AccountReconciliationConflictError(conflicts);

    // These tables can contain equivalent rows for both accounts. Keep the
    // survivor's row and remove only the duplicate overlap before reassignment.
    await tx.execute(sql`
      DELETE FROM favorites duplicate
      USING favorites survivor
      WHERE duplicate.user_id = ${input.duplicateId}
        AND survivor.user_id = ${input.survivorId}
        AND duplicate.listing_id = survivor.listing_id
    `);
    await tx.execute(sql`
      DELETE FROM case_archives duplicate
      USING case_archives survivor
      WHERE duplicate.user_id = ${input.duplicateId}
        AND survivor.user_id = ${input.survivorId}
        AND duplicate.case_id = survivor.case_id
    `);

    await tx.execute(sql`UPDATE listings SET seller_id = ${input.survivorId} WHERE seller_id = ${input.duplicateId}`);
    await tx.execute(sql`UPDATE saved_searches SET user_id = ${input.survivorId} WHERE user_id = ${input.duplicateId}`);
    await tx.execute(sql`UPDATE favorites SET user_id = ${input.survivorId} WHERE user_id = ${input.duplicateId}`);
    await tx.execute(sql`UPDATE viewing_requests SET buyer_id = ${input.survivorId} WHERE buyer_id = ${input.duplicateId}`);
    await tx.execute(sql`UPDATE offers SET buyer_id = ${input.survivorId} WHERE buyer_id = ${input.duplicateId}`);
    await tx.execute(sql`UPDATE offers SET seller_id = ${input.survivorId} WHERE seller_id = ${input.duplicateId}`);
    await tx.execute(sql`UPDATE offers SET proposed_by = ${input.survivorId} WHERE proposed_by = ${input.duplicateId}`);
    await tx.execute(sql`UPDATE case_parties SET user_id = ${input.survivorId} WHERE user_id = ${input.duplicateId}`);
    await tx.execute(sql`UPDATE case_tasks SET assigned_user_id = ${input.survivorId} WHERE assigned_user_id = ${input.duplicateId}`);
    await tx.execute(sql`UPDATE case_documents SET uploaded_by = ${input.survivorId} WHERE uploaded_by = ${input.duplicateId}`);
    await tx.execute(sql`UPDATE audit_events SET created_by = ${input.survivorId} WHERE created_by = ${input.duplicateId}`);
    await tx.execute(sql`UPDATE bond_applications SET buyer_id = ${input.survivorId} WHERE buyer_id = ${input.duplicateId}`);
    await tx.execute(sql`UPDATE case_issues SET raised_by_user_id = ${input.survivorId} WHERE raised_by_user_id = ${input.duplicateId}`);
    await tx.execute(sql`UPDATE case_archives SET user_id = ${input.survivorId} WHERE user_id = ${input.duplicateId}`);
    // Authentication material belongs to credentials/contact methods, not to
    // account-owned data. Revoke it instead of promoting it to the survivor.
    await tx.execute(sql`DELETE FROM sessions WHERE user_id = ${input.duplicateId}`);
    await tx.execute(sql`DELETE FROM otp_codes WHERE user_id = ${input.duplicateId}`);
    await tx.execute(sql`UPDATE notifications SET user_id = ${input.survivorId} WHERE user_id = ${input.duplicateId}`);
    await tx.execute(sql`UPDATE verification_records SET user_id = ${input.survivorId} WHERE user_id = ${input.duplicateId}`);

    await tx.execute(sql`
      UPDATE users survivor
      SET capabilities = (
            SELECT array_agg(DISTINCT capability ORDER BY capability)
            FROM unnest(survivor.capabilities || duplicate.capabilities) capability
          ),
          verification_tier = greatest(survivor.verification_tier, duplicate.verification_tier),
          email_verified = survivor.email_verified OR duplicate.email_verified,
          phone_verified = survivor.phone_verified OR (
            survivor.phone IS NOT NULL
            AND survivor.phone = duplicate.phone
            AND duplicate.phone_verified
          ),
          popia_consent_at = CASE
            WHEN survivor.popia_consent_at IS NULL THEN duplicate.popia_consent_at
            WHEN duplicate.popia_consent_at IS NULL THEN survivor.popia_consent_at
            ELSE least(survivor.popia_consent_at, duplicate.popia_consent_at)
          END,
          role = CASE WHEN duplicate.role = 'admin' THEN 'admin' ELSE survivor.role END,
          updated_at = now()
      FROM users duplicate
      WHERE survivor.id = ${input.survivorId}
        AND duplicate.id = ${input.duplicateId}
    `);

    await tx.execute(sql`DELETE FROM users WHERE id = ${input.duplicateId}`);
    await tx.execute(sql`
      UPDATE users
      SET email = ${canonicalEmail}, updated_at = now()
      WHERE id = ${input.survivorId}
    `);

    return {
      canonicalEmail,
      survivorId: input.survivorId,
      removedUserId: input.duplicateId,
    };
  });
}

export class OrphanStorageCleanupError extends Error {
  constructor(
    public readonly details: {
      target: UserReferenceTargetKey;
      recordId: string;
      failedStorageKey: string;
      storageObjectsRemoved: string[];
      databaseRecordPreserved: true;
    },
    cause: unknown,
  ) {
    super(`Storage cleanup failed for ${details.failedStorageKey}; database record ${details.recordId} was preserved for retry`, { cause });
    this.name = "OrphanStorageCleanupError";
  }
}
