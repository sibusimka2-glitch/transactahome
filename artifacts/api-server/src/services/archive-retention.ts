import { db } from "@workspace/db";
import { sql } from "drizzle-orm";

/**
 * Archive markers are retained for at least two years. They are only eligible
 * for deletion when the case remains cancelled, is not under legal hold, and
 * has no future retain-until date.
 */
export const CASE_ARCHIVE_RETENTION_DAYS = 2 * 365;
export const ARCHIVE_CLEANUP_INTERVAL_MS = 24 * 60 * 60 * 1000;

function qrows(result: any): any[] {
  return (result?.rows ?? []) as any[];
}

export interface ArchiveRetentionSafeguard {
  id: string;
  caseId: string;
  legalHold: boolean;
  retainUntil: Date | null;
  retentionReason: string;
}

export async function updateArchiveRetentionSafeguard(input: {
  archiveId: string;
  legalHold: boolean;
  retainUntil: Date | null;
  reason: string;
}, executor: Pick<typeof db, "execute"> = db): Promise<ArchiveRetentionSafeguard | null> {
  const updated = await executor.execute(sql`
    UPDATE case_archives
    SET legal_hold = ${input.legalHold},
        retain_until = ${input.retainUntil},
        retention_reason = ${input.reason}
    WHERE id = ${input.archiveId}
    RETURNING id,
              case_id AS "caseId",
              legal_hold AS "legalHold",
              retain_until AS "retainUntil",
              retention_reason AS "retentionReason"
  `);

  return (qrows(updated)[0] as ArchiveRetentionSafeguard | undefined) ?? null;
}

export async function cleanupExpiredCaseArchives(now = new Date()): Promise<number> {
  const cutoff = new Date(now.getTime() - CASE_ARCHIVE_RETENTION_DAYS * 24 * 60 * 60 * 1000);
  const deleted = await db.execute(sql`
    DELETE FROM case_archives ca
    USING cases c
    WHERE ca.case_id = c.id
      AND ca.archived_at < ${cutoff}
      AND c.status = 'cancelled'
      AND ca.legal_hold = FALSE
      AND (ca.retain_until IS NULL OR ca.retain_until <= ${now})
    RETURNING ca.id
  `);

  return qrows(deleted).length;
}