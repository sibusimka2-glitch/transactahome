import { sql } from "drizzle-orm";
import { pgTable, text, timestamp, boolean, integer, jsonb, bigint, numeric, index, uniqueIndex } from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod/v4";
import { listingsTable, viewingRequestsTable } from "./listings";
import { usersTable } from "./users";
import { protectedUserReference } from "./user-reference-constraints";

export const offersTable = pgTable("offers", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  listingId: text("listing_id").notNull().references(() => listingsTable.id),
  buyerId: text("buyer_id").notNull().references(() => usersTable.id),
  sellerId: text("seller_id").notNull().references(() => usersTable.id),
  caseId: text("case_id"), // set after acceptance
  parentOfferId: text("parent_offer_id"), // for counter-offers
  version: integer("version").notNull().default(1),
  proposedBy: protectedUserReference("offer"), // userId of the party that proposed this version
  status: text("status", {
    enum: ["pending", "accepted", "declined", "countered", "signed_buyer", "signed_seller", "fully_signed", "lapsed"],
  }).notNull().default("pending"),

  // Financial terms (all in ZAR cents)
  offerPrice: integer("offer_price").notNull(),
  depositAmount: integer("deposit_amount").notNull(),
  financeType: text("finance_type", { enum: ["cash", "bond"] }).notNull(),
  bondAmount: integer("bond_amount"),

  // Terms
  occupationDate: text("occupation_date").notNull(), // YYYY-MM-DD
  occupationalRent: integer("occupational_rent"),
  suspensiveConditions: text("suspensive_conditions"),
  fixturesList: text("fixtures_list"),
  has72HourClause: boolean("has_72_hour_clause").notNull().default(false),
  message: text("message"),

  // Signing
  signedDocumentUrl: text("signed_document_url"),
  declineReason: text("decline_reason"),

  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow().$onUpdate(() => new Date()),
});

export const casesTable = pgTable("cases", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  listingId: text("listing_id").notNull().references(() => listingsTable.id),
  offerId: text("offer_id").notNull().references(() => offersTable.id),
  status: text("status", {
    enum: ["active", "closed", "cancelled"],
  }).notNull().default("active"),
  stage: text("stage", {
    enum: [
      "offer_submitted", "negotiating", "otp_signing", "signed",
      "suspensive_conditions", "bond_application", "attorneys_appointed",
      "compliance_clearances", "lodgement", "registration", "closed",
    ],
  }).notNull().default("offer_submitted"),
  // Extra columns added via ensure-tables.ts — included here so db.select() returns them
  bondApplicationStatus: text("bond_application_status").notNull().default("not_started"),
  healthStatus: text("health_status").notNull().default("on_track"),
  healthResetGraceUntil: timestamp("health_reset_grace_until", { withTimezone: true }),
  suspensiveDeadline: text("suspensive_deadline"),  // DATE stored as text (ISO string)
  clause72ExpiresAt: timestamp("clause_72_expires_at", { withTimezone: true }),
  competingCaseId: text("competing_case_id"),
  clause72Resolution: text("clause_72_resolution", {
    enum: ["pending", "conditions_removed", "expired"],
  }),
  clause72ResolvedAt: timestamp("clause_72_resolved_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow().$onUpdate(() => new Date()),
}, table => [
  index("cases_admin_active_order_idx")
    .on(table.status, table.healthStatus, table.updatedAt),
]);

export const caseArchivesTable = pgTable(
  "case_archives",
  {
    id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
    caseId: text("case_id").notNull().references(() => casesTable.id, { onDelete: "cascade" }),
    userId: protectedUserReference("case-archive").notNull(),
    archivedAt: timestamp("archived_at", { withTimezone: true }).notNull().defaultNow(),
    legalHold: boolean("legal_hold").notNull().default(false),
    retainUntil: timestamp("retain_until", { withTimezone: true }),
    retentionReason: text("retention_reason"),
  },
  table => [
    uniqueIndex("case_archives_case_id_user_id_unique").on(table.caseId, table.userId),
    index("case_archives_user_id_idx").on(table.userId),
    index("case_archives_archived_at_idx").on(table.archivedAt),
  ],
);
export const casePartiesTable = pgTable(
  "case_parties",
  {
    id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
    caseId: text("case_id").notNull().references(() => casesTable.id, { onDelete: "cascade" }),
    role: text("role", {
      enum: ["seller", "buyer", "transfer_attorney", "bond_attorney", "bond_originator"],
    }).notNull(),
    userId: protectedUserReference("case-party"),
    name: text("name").notNull(),
    email: text("email"),
    status: text("status", {
      enum: ["invited", "accepted", "active", "removed"],
    }).notNull().default("active"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  table => [
    // Historical duplicates must be resolved explicitly before this partial
    // unique index can be created; removed assignments remain auditable.
    uniqueIndex("case_parties_case_id_role_active_unique")
      .on(table.caseId, table.role)
      .where(sql`${table.status} != 'removed'`),
    index("case_parties_case_status_role_idx").on(table.caseId, table.status, table.role),
  ],
);

export const caseTasksTable = pgTable("case_tasks", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  caseId: text("case_id").notNull().references(() => casesTable.id, { onDelete: "cascade" }),
  title: text("title").notNull(),
  description: text("description"),
  assignedRole: text("assigned_role").notNull(),
  assignedUserId: protectedUserReference("case-task"),
  status: text("status", {
    enum: ["pending", "in_progress", "waiting", "completed", "blocked", "cancelled"],
  }).notNull().default("pending"),
  lane: text("lane", {
    enum: ["seller", "buyer", "transfer_attorney", "bond_attorney", "bond_originator", "admin"],
  }).notNull(),
  dueDate: timestamp("due_date", { withTimezone: true }),
  completedAt: timestamp("completed_at", { withTimezone: true }),
  dependsOn: text("depends_on").array().default([]),
  notes: text("notes"),
  // Extra column added via ensure-tables.ts — included here so db.select() returns it
  targetDays: integer("target_days"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow().$onUpdate(() => new Date()),
}, table => [
  index("case_tasks_open_case_due_idx")
    .on(table.caseId, table.dueDate)
    .where(sql`${table.status} IN ('pending', 'in_progress')`),
]);

export const caseDocumentsTable = pgTable("case_documents", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  caseId: text("case_id").notNull().references(() => casesTable.id, { onDelete: "cascade" }),
  label: text("label").notNull(),
  documentType: text("document_type").notNull(),
  storageKey: text("storage_key").notNull(),
  url: text("url").notNull(),
  uploadedBy: protectedUserReference("case-document").notNull(),
  visibleToRoles: text("visible_to_roles").array().default([
    "seller", "buyer", "transfer_attorney", "bond_attorney", "admin",
  ]),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const auditEventsTable = pgTable("audit_events", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  caseId: text("case_id").notNull().references(() => casesTable.id, { onDelete: "cascade" }),
  eventType: text("event_type").notNull(),
  description: text("description").notNull(),
  milestone: boolean("milestone").notNull().default(false),
  stage: text("stage"),
  createdBy: protectedUserReference("audit-event").notNull(),
  metadata: jsonb("metadata"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const bondApplicationsTable = pgTable("bond_applications", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  caseId: text("case_id").notNull().references(() => casesTable.id, { onDelete: "cascade" }),
  buyerId: protectedUserReference("bond-application").notNull(),
  loanAmount: bigint("loan_amount", { mode: "number" }).notNull(),
  depositAmount: bigint("deposit_amount", { mode: "number" }).notNull().default(0),
  propertyValue: bigint("property_value", { mode: "number" }).notNull(),
  incomeMonthly: bigint("income_monthly", { mode: "number" }).notNull(),
  expensesMonthly: bigint("expenses_monthly", { mode: "number" }).notNull(),
  employmentType: text("employment_type").notNull().default("employed"),
  employmentDurationMonths: integer("employment_duration_months").notNull().default(12),
  termMonths: integer("term_months").notNull().default(240),
  status: text("status", {
    enum: ["submitted", "declined", "responses_received", "granted"],
  }).notNull().default("submitted"),
  originationMode: text("origination_mode", {
    enum: ["app_led", "human_assisted"],
  }).notNull().default("app_led"),
  escalationStatus: text("escalation_status", {
    enum: ["not_escalated", "requested", "assigned", "resolved"],
  }).notNull().default("not_escalated"),
  complexityReasons: jsonb("complexity_reasons").$type<string[]>().notNull().default([]),
  documentAssessment: jsonb("document_assessment").$type<{
    policyVersion: string;
    checkedAt: string;
    requirements: Array<{ key: string; label: string; acceptedTypes: string[]; satisfied: boolean }>;
    missing: string[];
    exceptional: string[];
  }>(),
  escalationInitiatedBy: text("escalation_initiated_by"),
  escalatedAt: timestamp("escalated_at", { withTimezone: true }),
  lenderRetryAttempts: integer("lender_retry_attempts").notNull().default(0),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow().$onUpdate(() => new Date()),
}, table => [
  index("bond_applications_case_created_idx").on(table.caseId, table.createdAt),
]);

export const lenderOffersTable = pgTable("lender_offers", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  applicationId: text("application_id").notNull().references(() => bondApplicationsTable.id, { onDelete: "cascade" }),
  caseId: text("case_id").notNull(),
  lenderCode: text("lender_code").notNull(),
  lenderName: text("lender_name").notNull(),
  status: text("status").notNull(),
  approvedAmount: bigint("approved_amount", { mode: "number" }),
  interestRate: numeric("interest_rate", { precision: 6, scale: 4 }),
  termMonths: integer("term_months"),
  monthlyPayment: bigint("monthly_payment", { mode: "number" }),
  conditions: text("conditions"),
  declineReason: text("decline_reason"),
  buyerAccepted: boolean("buyer_accepted").notNull().default(false),
  // Bank-side workflow stage while the application is pending with this lender:
  // received → in_assessment → credit_check → valuation → decision_issued.
  progressStage: text("progress_stage").notNull().default("received"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  uniqueIndex("lender_offers_application_lender_unique").on(table.applicationId, table.lenderCode),
]);

export const clearanceRequestsTable = pgTable("clearance_requests", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  caseId: text("case_id").notNull().references(() => casesTable.id, { onDelete: "cascade" }),
  clearanceType: text("clearance_type").notNull(),
  status: text("status").notNull().default("requested"),
  figuresAmount: bigint("figures_amount", { mode: "number" }),
  figuresReceivedAt: timestamp("figures_received_at", { withTimezone: true }),
  paymentConfirmedAt: timestamp("payment_confirmed_at", { withTimezone: true }),
  certificateUrl: text("certificate_url"),
  certificateFileKey: text("certificate_file_key"),
  municipalityReference: text("municipality_reference"),
  notes: text("notes"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow().$onUpdate(() => new Date()),
});

export const caseIssuesTable = pgTable("case_issues", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  caseId: text("case_id").notNull().references(() => casesTable.id, { onDelete: "cascade" }),
  raisedByUserId: protectedUserReference("case-issue").notNull(),
  title: text("title").notNull(),
  description: text("description"),
  status: text("status", { enum: ["open", "resolved", "closed"] }).notNull().default("open"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow().$onUpdate(() => new Date()),
});

export const insertOfferSchema = createInsertSchema(offersTable).omit({ id: true, createdAt: true, updatedAt: true });
export type InsertOffer = z.infer<typeof insertOfferSchema>;
export type Offer = typeof offersTable.$inferSelect;
export type Case = typeof casesTable.$inferSelect;

export type CaseArchive = typeof caseArchivesTable.$inferSelect;
export type CaseTask = typeof caseTasksTable.$inferSelect;
export type CaseDocument = typeof caseDocumentsTable.$inferSelect;
export type AuditEvent = typeof auditEventsTable.$inferSelect;
export type BondApplication = typeof bondApplicationsTable.$inferSelect;
export type LenderOffer = typeof lenderOffersTable.$inferSelect;
export type ClearanceRequest = typeof clearanceRequestsTable.$inferSelect;
export type CaseIssue = typeof caseIssuesTable.$inferSelect;

/**
 * Maps a platform user to the lender (bank) whose application queue they work.
 * This mapping IS the authorisation for the lender workspace — it is granted
 * by seed/admin, never self-service.
 */
export const lenderUsersTable = pgTable("lender_users", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  userId: text("user_id").notNull().references(() => usersTable.id, { onDelete: "cascade" }),
  lenderCode: text("lender_code").notNull(),
  bankName: text("bank_name").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  uniqueIndex("lender_users_user_lender_unique").on(table.userId, table.lenderCode),
]);
