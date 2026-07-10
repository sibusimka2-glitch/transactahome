import { pgTable, text, timestamp, boolean, integer, jsonb } from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod/v4";
import { listingsTable, viewingRequestsTable } from "./listings";
import { usersTable } from "./users";

export const offersTable = pgTable("offers", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  listingId: text("listing_id").notNull().references(() => listingsTable.id),
  buyerId: text("buyer_id").notNull().references(() => usersTable.id),
  sellerId: text("seller_id").notNull().references(() => usersTable.id),
  caseId: text("case_id"), // set after acceptance
  parentOfferId: text("parent_offer_id"), // for counter-offers
  version: integer("version").notNull().default(1),
  status: text("status", {
    enum: ["pending", "accepted", "declined", "countered", "signed_buyer", "signed_seller", "lapsed"],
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
  suspensiveDeadline: text("suspensive_deadline"),  // DATE stored as text (ISO string)
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow().$onUpdate(() => new Date()),
});

export const casePartiesTable = pgTable("case_parties", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  caseId: text("case_id").notNull().references(() => casesTable.id, { onDelete: "cascade" }),
  role: text("role", {
    enum: ["seller", "buyer", "transfer_attorney", "bond_attorney", "bond_originator"],
  }).notNull(),
  userId: text("user_id"),
  name: text("name").notNull(),
  email: text("email"),
  status: text("status", {
    enum: ["invited", "accepted", "active", "removed"],
  }).notNull().default("active"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const caseTasksTable = pgTable("case_tasks", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  caseId: text("case_id").notNull().references(() => casesTable.id, { onDelete: "cascade" }),
  title: text("title").notNull(),
  description: text("description"),
  assignedRole: text("assigned_role").notNull(),
  status: text("status", {
    enum: ["pending", "in_progress", "waiting", "completed", "blocked", "cancelled"],
  }).notNull().default("pending"),
  lane: text("lane", {
    enum: ["seller", "buyer", "transfer_attorney", "bond_attorney", "admin"],
  }).notNull(),
  dueDate: timestamp("due_date", { withTimezone: true }),
  completedAt: timestamp("completed_at", { withTimezone: true }),
  dependsOn: text("depends_on").array().default([]),
  notes: text("notes"),
  // Extra column added via ensure-tables.ts — included here so db.select() returns it
  targetDays: integer("target_days"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow().$onUpdate(() => new Date()),
});

export const caseDocumentsTable = pgTable("case_documents", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  caseId: text("case_id").notNull().references(() => casesTable.id, { onDelete: "cascade" }),
  label: text("label").notNull(),
  documentType: text("document_type").notNull(),
  storageKey: text("storage_key").notNull(),
  url: text("url").notNull(),
  uploadedBy: text("uploaded_by").notNull(),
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
  createdBy: text("created_by").notNull(),
  metadata: jsonb("metadata"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const insertOfferSchema = createInsertSchema(offersTable).omit({ id: true, createdAt: true, updatedAt: true });
export type InsertOffer = z.infer<typeof insertOfferSchema>;
export type Offer = typeof offersTable.$inferSelect;
export type Case = typeof casesTable.$inferSelect;
export type CaseTask = typeof caseTasksTable.$inferSelect;
export type CaseDocument = typeof caseDocumentsTable.$inferSelect;
export type AuditEvent = typeof auditEventsTable.$inferSelect;
