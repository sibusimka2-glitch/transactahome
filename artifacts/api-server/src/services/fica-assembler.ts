/**
 * FICA Pack Assembler — auto-compiles each party's FICA documents from
 * already-uploaded verification records and delivers the pack to the
 * case document vault (transfer attorney's lane).
 *
 * Documents included: ID/Passport scans, proof of address, proof of funds,
 * bank statements (if uploaded during verification).
 *
 * This removes the manual "re-collect FICA" task from the attorney's workload.
 */

import { db, verificationRecordsTable, casePartiesTable, caseDocumentsTable, auditEventsTable, notificationsTable } from "@workspace/db";
import { eq, and, inArray } from "drizzle-orm";
import { sql } from "drizzle-orm";

export interface FicaPackResult {
  partiesProcessed: number;
  documentsAssembled: number;
  skipped: string[];
}

/**
 * assembleAndDeliverFicaPacks — called when a case reaches attorneys_appointed stage.
 * Looks up each party's verification records and creates document vault entries
 * that link to the already-stored verification files.
 */
export async function assembleAndDeliverFicaPacks(caseId: string, triggeredBy: string): Promise<FicaPackResult> {
  const parties = await db.select().from(casePartiesTable).where(eq(casePartiesTable.caseId, caseId));
  const activeParties = parties.filter(p => p.userId && ["buyer", "seller"].includes(p.role));

  let documentsAssembled = 0;
  const skipped: string[] = [];

  for (const party of activeParties) {
    if (!party.userId) continue;

    // Get their verification records
    const verRecords = await db.select()
      .from(verificationRecordsTable)
      .where(and(
        eq(verificationRecordsTable.userId, party.userId),
        sql`${verificationRecordsTable.status} IN ('approved', 'under_review')`
      ))
      .orderBy(sql`${verificationRecordsTable.createdAt} DESC`)
      .limit(3);

    if (verRecords.length === 0) {
      skipped.push(`${party.name} (${party.role}) — no verification records`);
      continue;
    }

    for (const rec of verRecords) {
      const tierLabel = rec.tier === "2" ? "Proof of Funds" : "Identity Verification";
      const label = `FICA — ${party.name} — ${tierLabel} (Tier ${rec.tier})`;

      // Create a document vault entry pointing at the verification record.
      // Use the first available file key from the verification record columns.
      const fileKey = rec.tier === "2" ? rec.proofFileKey : rec.idFileKey;
      if (!fileKey) {
        skipped.push(`${party.name} (${party.role}) — verification record ${rec.id} has no stored file`);
        continue;
      }

      try {
        await db.execute(sql`
          INSERT INTO case_documents (
            id, case_id, label, document_type, storage_key, url, uploaded_by, visible_to_roles
          )
          VALUES (gen_random_uuid()::text, ${caseId}, ${label},
            ${rec.tier === "2" ? "proof_of_funds" : "fica_pack"},
            ${fileKey}, ${`/api/cases/${caseId}/documents/fica-auto-${party.userId}-tier${rec.tier}`},
            ${triggeredBy}, ARRAY['transfer_attorney', 'admin']::text[])
          ON CONFLICT DO NOTHING
        `);
        documentsAssembled++;
      } catch (error) {
        skipped.push(`${party.name} (${party.role}) — could not deliver verification record ${rec.id}: ${error instanceof Error ? error.message : "unknown error"}`);
      }
    }
  }

  // Write audit event
  await db.insert(auditEventsTable).values({
    caseId,
    eventType: "fica_assembled",
    description: `FICA packs auto-assembled for ${activeParties.length} parties. ${documentsAssembled} documents delivered to attorney vault.${skipped.length ? ` Skipped: ${skipped.join("; ")}` : ""}`,
    milestone: false,
    createdBy: triggeredBy,
  });

  // Notify transfer attorney if present
  const transferAtty = parties.find(p => p.role === "transfer_attorney" && p.userId);
  if (transferAtty?.userId) {
    await db.insert(notificationsTable).values({
      userId: transferAtty.userId,
      type: "milestone",
      title: "FICA packs assembled",
      message: `${documentsAssembled} FICA document(s) have been automatically compiled and added to the case vault for your review.`,
      caseId,
      actionUrl: `/cases/${caseId}`,
    });
  }

  return { partiesProcessed: activeParties.length, documentsAssembled, skipped };
}
