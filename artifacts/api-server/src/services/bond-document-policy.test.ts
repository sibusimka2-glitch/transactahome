import { describe, expect, it } from "vitest";
import {
  assessBondDocuments,
  BOND_DOCUMENT_POLICY_VERSION,
  compareBondDocumentAssessments,
  getBondDocumentChangeNotifications,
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

  it("distinguishes cleared requirements from newly introduced problems", () => {
    const prior = assessBondDocuments(
      ["id", "bank_statement", "otp", "payslip", "exceptional_foreign_income"],
      "employed",
    );
    const next = assessBondDocuments(
      ["id", "proof_of_address", "bank_statement", "otp", "exceptional_foreign_income", "exceptional_unsigned_income"],
      "employed",
    );

    expect(compareBondDocumentAssessments(prior, next)).toEqual({
      cleared: ["missing:proof_of_address"],
      newProblems: ["exceptional:exceptional_unsigned_income", "missing:proof_of_income"],
    });
  });

  it("reports no change when a repeated check has the same material result", () => {
    const prior = assessBondDocuments(["id", "otp"], "employed", new Date("2026-09-07T00:00:00Z"));
    const next = assessBondDocuments(["otp", "id"], "employed", new Date("2026-09-08T00:00:00Z"));

    expect(compareBondDocumentAssessments(prior, next)).toEqual({
      cleared: [],
      newProblems: [],
    });
  });

  it("targets the buyer with distinct notification types linked to the bond marketplace", () => {
    const prior = assessBondDocuments(["id", "bank_statement", "otp", "payslip"], "employed");
    const next = assessBondDocuments(["id", "proof_of_address", "bank_statement", "otp"], "employed");

    expect(getBondDocumentChangeNotifications("case-1", "buyer-1", prior, next)).toEqual([
      expect.objectContaining({
        userId: "buyer-1",
        type: "milestone",
        title: "Bond document requirement cleared",
        actionUrl: "/cases/case-1?tab=bond",
      }),
      expect.objectContaining({
        userId: "buyer-1",
        type: "alert",
        title: "Bond document checklist needs attention",
        actionUrl: "/cases/case-1?tab=bond",
      }),
    ]);
  });
});