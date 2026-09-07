import { db } from "@workspace/db";
import { sql } from "drizzle-orm";

function rows(result: any): any[] {
  return (result?.rows ?? []) as any[];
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
    await tx.execute(sql`
      DO $$
      BEGIN
        IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'case_parties_user_id_users_id_fk' AND connamespace = current_schema()::regnamespace) THEN
          ALTER TABLE case_parties ADD CONSTRAINT case_parties_user_id_users_id_fk
            FOREIGN KEY (user_id) REFERENCES users(id) NOT VALID;
        END IF;
        IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'case_tasks_assigned_user_id_users_id_fk' AND connamespace = current_schema()::regnamespace) THEN
          ALTER TABLE case_tasks ADD CONSTRAINT case_tasks_assigned_user_id_users_id_fk
            FOREIGN KEY (assigned_user_id) REFERENCES users(id) NOT VALID;
        END IF;
        IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'offers_proposed_by_users_id_fk' AND connamespace = current_schema()::regnamespace) THEN
          ALTER TABLE offers ADD CONSTRAINT offers_proposed_by_users_id_fk
            FOREIGN KEY (proposed_by) REFERENCES users(id) NOT VALID;
        END IF;
        IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'case_documents_uploaded_by_users_id_fk' AND connamespace = current_schema()::regnamespace) THEN
          ALTER TABLE case_documents ADD CONSTRAINT case_documents_uploaded_by_users_id_fk
            FOREIGN KEY (uploaded_by) REFERENCES users(id) NOT VALID;
        END IF;
        IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'audit_events_created_by_users_id_fk' AND connamespace = current_schema()::regnamespace) THEN
          ALTER TABLE audit_events ADD CONSTRAINT audit_events_created_by_users_id_fk
            FOREIGN KEY (created_by) REFERENCES users(id) NOT VALID;
        END IF;
        IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'bond_applications_buyer_id_users_id_fk' AND connamespace = current_schema()::regnamespace) THEN
          ALTER TABLE bond_applications ADD CONSTRAINT bond_applications_buyer_id_users_id_fk
            FOREIGN KEY (buyer_id) REFERENCES users(id) NOT VALID;
        END IF;
        IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'case_issues_raised_by_user_id_users_id_fk' AND connamespace = current_schema()::regnamespace) THEN
          ALTER TABLE case_issues ADD CONSTRAINT case_issues_raised_by_user_id_users_id_fk
            FOREIGN KEY (raised_by_user_id) REFERENCES users(id) NOT VALID;
        END IF;
        IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'case_archives_user_id_users_id_fk' AND connamespace = current_schema()::regnamespace) THEN
          ALTER TABLE case_archives ADD CONSTRAINT case_archives_user_id_users_id_fk
            FOREIGN KEY (user_id) REFERENCES users(id) NOT VALID;
        END IF;
        IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'verification_records_user_id_users_id_fk' AND connamespace = current_schema()::regnamespace) THEN
          ALTER TABLE verification_records ADD CONSTRAINT verification_records_user_id_users_id_fk
            FOREIGN KEY (user_id) REFERENCES users(id) NOT VALID;
        END IF;
      END
      $$;
    `);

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