import {
  auditEventsTable,
  bondApplicationsTable,
  caseDocumentsTable,
  db,
} from "@workspace/db";
import { and, desc, eq } from "drizzle-orm";

export interface BondDocumentRequirement {
  key: string;
  label: string;
  acceptedTypes: string[];
}

export interface BondDocumentAssessment {
  policyVersion: string;
  checkedAt: string;
  requirements: Array<BondDocumentRequirement & { satisfied: boolean }>;
  missing: string[];
  exceptional: string[];
}

export const BOND_DOCUMENT_POLICY_VERSION = "2026-09";

const COMMON_REQUIREMENTS: BondDocumentRequirement[] = [
  { key: "identity", label: "Identity document", acceptedTypes: ["sa_id", "id", "identity", "fica"] },
  { key: "proof_of_address", label: "Proof of address", acceptedTypes: ["proof_of_address", "address_proof", "fica"] },
  { key: "bank_statements", label: "Recent bank statements", acceptedTypes: ["bank_statement", "bank_statements", "proof_of_funds"] },
  { key: "signed_otp", label: "Signed offer to purchase", acceptedTypes: ["otp", "signed_otp", "offer_to_purchase"] },
];

const EMPLOYMENT_REQUIREMENTS: Record<string, BondDocumentRequirement[]> = {
  employed: [
    { key: "proof_of_income", label: "Recent payslip or proof of income", acceptedTypes: ["payslip", "salary_slip", "proof_of_income"] },
  ],
  contract: [
    { key: "proof_of_income", label: "Contract and proof of income", acceptedTypes: ["employment_contract", "contract", "proof_of_income"] },
  ],
  self_employed: [
    { key: "proof_of_income", label: "Business financial statements", acceptedTypes: ["financial_statements", "business_financials", "proof_of_income"] },
  ],
};

export function getBondDocumentRequirements(employmentType: string): BondDocumentRequirement[] {
  return [...COMMON_REQUIREMENTS, ...(EMPLOYMENT_REQUIREMENTS[employmentType] ?? EMPLOYMENT_REQUIREMENTS.employed)];
}

export function assessBondDocuments(
  documentTypes: string[],
  employmentType: string,
  checkedAt = new Date(),
): BondDocumentAssessment {
  const normalizedTypes = new Set(documentTypes.map(type => type.trim().toLowerCase()));
  const requirements = getBondDocumentRequirements(employmentType).map(requirement => ({
    ...requirement,
    satisfied: requirement.acceptedTypes.some(type => normalizedTypes.has(type)),
  }));
  const acceptedTypes = new Set(requirements.flatMap(requirement => requirement.acceptedTypes));
  const exceptional = [...normalizedTypes]
    .filter(type => type.startsWith("exceptional_") || type.startsWith("exception_") || type === "exceptional")
    .filter(type => !acceptedTypes.has(type))
    .sort();

  return {
    policyVersion: BOND_DOCUMENT_POLICY_VERSION,
    checkedAt: checkedAt.toISOString(),
    requirements,
    missing: requirements.filter(requirement => !requirement.satisfied).map(requirement => requirement.key),
    exceptional,
  };
}

export async function recheckBondApplicationDocuments(caseId: string, createdBy: string) {
  const [application] = await db
    .select()
    .from(bondApplicationsTable)
    .where(eq(bondApplicationsTable.caseId, caseId))
    .orderBy(desc(bondApplicationsTable.createdAt))
    .limit(1);
  if (!application) return null;

  const documents = await db
    .select({ documentType: caseDocumentsTable.documentType })
    .from(caseDocumentsTable)
    .where(eq(caseDocumentsTable.caseId, caseId));
  const assessment = assessBondDocuments(documents.map(document => document.documentType), application.employmentType);
  const priorAssessment = application.documentAssessment as BondDocumentAssessment | null;
  const priorSignature = JSON.stringify({
    missing: priorAssessment?.missing ?? [],
    exceptional: priorAssessment?.exceptional ?? [],
  });
  const nextSignature = JSON.stringify({ missing: assessment.missing, exceptional: assessment.exceptional });
  const documentReasons = [
    ...(assessment.missing.length ? ["missing_documents"] : []),
    ...(assessment.exceptional.length ? ["exceptional_documents"] : []),
  ];
  const existingReasons = application.complexityReasons ?? [];
  const nonDocumentReasons = existingReasons.filter(reason => reason !== "missing_documents" && reason !== "exceptional_documents");
  const complexityReasons = [...new Set([...nonDocumentReasons, ...documentReasons])];
  const requiresAssistance = complexityReasons.length > 0;

  await db.update(bondApplicationsTable).set({
    documentAssessment: assessment,
    complexityReasons,
    originationMode: requiresAssistance
      ? "human_assisted"
      : nonDocumentReasons.length === 0 ? "app_led" : application.originationMode,
    escalationStatus: requiresAssistance && application.escalationStatus === "not_escalated"
      ? "requested"
      : application.escalationStatus,
    escalationInitiatedBy: requiresAssistance ? application.escalationInitiatedBy ?? createdBy : application.escalationInitiatedBy,
    escalatedAt: requiresAssistance ? application.escalatedAt ?? new Date() : application.escalatedAt,
    updatedAt: new Date(),
  }).where(and(
    eq(bondApplicationsTable.id, application.id),
    eq(bondApplicationsTable.caseId, caseId),
  ));

  if (priorSignature !== nextSignature) {
    await db.insert(auditEventsTable).values({
      caseId,
      eventType: "bond_document_check",
      description: assessment.missing.length || assessment.exceptional.length
        ? `Bond document check found ${assessment.missing.length} missing and ${assessment.exceptional.length} exceptional document item(s).`
        : "Bond document check passed with all required documents present.",
      milestone: false,
      stage: "bond_application",
      createdBy,
      metadata: { applicationId: application.id, assessment },
    });
  }

  return assessment;
}