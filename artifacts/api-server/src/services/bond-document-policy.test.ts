import { describe, expect, it } from "vitest";
import {
  assessBondDocuments,
  BOND_DOCUMENT_POLICY_VERSION,
  getBondDocumentRequirements,
} from "./bond-document-policy";

describe("bond document policy", () => {
  it("reports each required document that is missing", () => {
    const assessment = assessBondDocuments(["otp"], "employed", new Date("2026-09-07T00:00:00Z"));

    expect(assessment.policyVersion).toBe(BOND_DOCUMENT_POLICY_VERSION);
    expect(assessment.missing).toEqual([
      "identity",
      "proof_of_address",
      "bank_statements",
      "proof_of_income",
    ]);
    expect(assessment.requirements.find(item => item.key === "signed_otp")?.satisfied).toBe(true);
  });

  it("uses an explicit employment-specific income requirement", () => {
    const requirements = getBondDocumentRequirements("self_employed");

    expect(requirements.find(item => item.key === "proof_of_income")?.acceptedTypes)
      .toContain("financial_statements");
  });

  it("flags exceptional documents without treating ordinary extras as exceptions", () => {
    const assessment = assessBondDocuments([
      "fica",
      "bank_statement",
      "otp",
      "payslip",
      "general",
      "exceptional_foreign_income",
    ], "employed");

    expect(assessment.missing).toEqual([]);
    expect(assessment.exceptional).toEqual(["exceptional_foreign_income"]);
  });
});