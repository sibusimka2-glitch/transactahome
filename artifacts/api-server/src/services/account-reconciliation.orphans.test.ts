import { beforeEach, describe, expect, it, vi } from "vitest";

const database = vi.hoisted(() => {
  const execute = vi.fn();
  const transaction = vi.fn();
  return { execute, transaction, db: { execute, transaction } };
});

vi.mock("@workspace/db", () => ({ db: database.db }));

import {
  listOrphanedUserReferences,
  removeOrphanedUserReference,
  repairOrphanedUserReference,
  validateUserReferenceConstraints,
} from "./account-reconciliation";

function queryText(query: any): string {
  return query.toQuery({
    casing: { getColumnCasing: (column: { name: string }) => column.name },
    escapeName: (name: string) => `"${name}"`,
    escapeParam: (index: number) => `$${index + 1}`,
    escapeString: (value: string) => `'${value.replaceAll("'", "''")}'`,
  }).sql;
}

describe("legacy orphaned user references", () => {
  beforeEach(() => {
    database.execute.mockReset();
    database.transaction.mockReset();
  });

  it("reports the record and orphaned user for every soft-reference family", async () => {
    database.execute
      .mockResolvedValueOnce({ rows: [{ record_id: "party-1", orphaned_user_id: "missing-1" }] })
      .mockResolvedValue({ rows: [] });

    const reports = await listOrphanedUserReferences();

    expect(reports).toHaveLength(9);
    expect(reports[0]).toMatchObject({
      target: "case-party",
      table: "case_parties",
      column: "user_id",
      removal: "delete_record",
      orphans: [{ recordId: "party-1", orphanedUserId: "missing-1" }],
    });
    expect(reports.map(report => report.target)).toEqual([
      "case-party", "case-task", "case-document", "audit-event", "offer",
      "bond-application", "case-issue", "case-archive", "verification-record",
    ]);
    expect(reports.every(report => report.cleanupRule.length > 20)).toBe(true);
  });

  it("repairs only the unchanged orphan record to an existing replacement user", async () => {
    const execute = vi.fn()
      .mockResolvedValueOnce({ rows: [{ id: "replacement-1" }] })
      .mockResolvedValueOnce({ rows: [{ id: "task-1" }] });
    database.transaction.mockImplementation(async callback => callback({ execute }));

    await repairOrphanedUserReference({
      target: "case-task",
      recordId: "task-1",
      orphanedUserId: "missing-1",
      replacementUserId: "replacement-1",
    });

    expect(queryText(execute.mock.calls[1][0])).toContain(
      "WHERE id = 'task-1'\n        AND assigned_user_id = 'missing-1'",
    );
  });

  it("rejects a stale repair after another operator changed the orphan", async () => {
    const execute = vi.fn()
      .mockResolvedValueOnce({ rows: [{ id: "replacement-1" }] })
      .mockResolvedValueOnce({ rows: [] });
    database.transaction.mockImplementation(async callback => callback({ execute }));

    await expect(repairOrphanedUserReference({
      target: "case-task",
      recordId: "task-1",
      orphanedUserId: "stale-user",
      replacementUserId: "replacement-1",
    })).rejects.toThrow("not found or has changed");
  });

  it("clears optional attribution but deletes required ownership records", async () => {
    database.execute.mockResolvedValue({ rows: [{ id: "record-1" }] });

    await removeOrphanedUserReference({
      target: "offer",
      recordId: "record-1",
      orphanedUserId: "missing-1",
    });
    expect(queryText(database.execute.mock.calls[0][0])).toContain(
      "UPDATE offers SET proposed_by = NULL",
    );

    const execute = vi.fn()
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [{ id: "record-1" }] });
    database.transaction.mockImplementationOnce(async callback => callback({ execute }));
    const receipt = await removeOrphanedUserReference({
      target: "verification-record",
      recordId: "record-1",
      orphanedUserId: "missing-1",
    }, { deleteFile: vi.fn() });
    expect(queryText(execute.mock.calls[1][0])).toContain(
      "DELETE FROM verification_records",
    );
    expect(receipt.databaseObjectsRemoved).toEqual(["verification_records:record-1"]);
  });

  it("securely removes every verification file and its FICA aliases", async () => {
    database.execute.mockResolvedValueOnce({
      rows: [{ id_file_key: "enc_id.pdf", selfie_file_key: "enc_selfie.jpg", proof_file_key: null }],
    });
    const execute = vi.fn()
      .mockResolvedValueOnce({ rows: [{ id: "fica-copy" }] })
      .mockResolvedValueOnce({ rows: [{ id: "verification-1" }] });
    database.transaction.mockImplementationOnce(async callback => callback({ execute }));
    const deleteFile = vi.fn().mockResolvedValue("deleted");

    const receipt = await removeOrphanedUserReference({
      target: "verification-record",
      recordId: "verification-1",
      orphanedUserId: "missing-1",
    }, { deleteFile });

    expect(deleteFile).toHaveBeenCalledTimes(2);
    expect(deleteFile).toHaveBeenCalledWith("enc_id.pdf", { sensitive: true });
    expect(deleteFile).toHaveBeenCalledWith("enc_selfie.jpg", { sensitive: true });
    expect(queryText(execute.mock.calls[0][0])).toContain("DELETE FROM case_documents");
    expect(receipt.databaseObjectsRemoved).toEqual([
      "case_documents:fica-copy",
      "verification_records:verification-1",
    ]);
  });

  it("preserves the database record and reports a retry-safe storage failure", async () => {
    database.execute.mockResolvedValueOnce({
      rows: [{ storage_key: "document.pdf" }],
    });
    const deleteFile = vi.fn().mockRejectedValue(new Error("permission denied"));

    await expect(removeOrphanedUserReference({
      target: "case-document",
      recordId: "document-1",
      orphanedUserId: "missing-1",
    }, { deleteFile })).rejects.toMatchObject({
      details: {
        failedStorageKey: "document.pdf",
        databaseRecordPreserved: true,
      },
    });
    expect(database.transaction).not.toHaveBeenCalled();
  });

  it("refuses constraint validation while any orphan remains", async () => {
    database.execute.mockResolvedValue({ rows: [] });
    database.execute
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [{ record_id: "party-1", orphaned_user_id: "missing-1" }] });

    await expect(validateUserReferenceConstraints()).rejects.toThrow("1 orphan(s) remain");
    expect(database.execute.mock.calls.some(([query]) =>
      queryText(query).includes("VALIDATE CONSTRAINT"),
    )).toBe(false);
  });
});