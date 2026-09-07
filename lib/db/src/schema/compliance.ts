import { pgTable, text, timestamp, boolean } from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod/v4";
import { listingsTable } from "./listings";
import { protectedUserReference } from "./user-reference-constraints";

export const complianceItemsTable = pgTable("compliance_items", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  listingId: text("listing_id").notNull().references(() => listingsTable.id, { onDelete: "cascade" }),
  key: text("key").notNull(), // e.g. "electrical_coc", "title_deed"
  label: text("label").notNull(),
  description: text("description"),
  required: boolean("required").notNull().default(true),
  status: text("status", {
    enum: ["not_started", "uploaded", "triage_pending", "triage_passed", "triage_flagged", "attorney_confirmed", "rejected"],
  }).notNull().default("not_started"),
  category: text("category", {
    enum: ["always_required", "conditional", "tour"],
  }).notNull().default("always_required"),
  condition: text("condition"), // human-readable condition
  why: text("why"),
  issuer: text("issuer"),
  typicalCost: text("typical_cost"),
  typicalTurnaround: text("typical_turnaround"),
  documentId: text("document_id"),
  documentUrl: text("document_url"),
  visionTriageResult: text("vision_triage_result"),
  visionTriageMessage: text("vision_triage_message"),
  notes: text("notes"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow().$onUpdate(() => new Date()),
});

export const verificationRecordsTable = pgTable("verification_records", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  userId: protectedUserReference("verification-record").notNull(),
  tier: text("tier").notNull(), // "1" or "2"
  status: text("status", {
    enum: ["not_started", "pending", "processing", "approved", "rejected"],
  }).notNull().default("pending"),
  provider: text("provider").notNull().default("mock"),
  sessionId: text("session_id"),
  documentType: text("document_type"),
  documentNumber: text("document_number"),
  idFileKey: text("id_file_key"), // encrypted storage key; sensitive cleanup must overwrite before unlink
  selfieFileKey: text("selfie_file_key"), // biometric identity file; always use sensitive cleanup
  proofDocumentType: text("proof_document_type"),
  proofFileKey: text("proof_file_key"),
  message: text("message"),
  submittedAt: timestamp("submitted_at", { withTimezone: true }),
  completedAt: timestamp("completed_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow().$onUpdate(() => new Date()),
});

export const insertComplianceItemSchema = createInsertSchema(complianceItemsTable).omit({ id: true, createdAt: true, updatedAt: true });
export type InsertComplianceItem = z.infer<typeof insertComplianceItemSchema>;
export type ComplianceItem = typeof complianceItemsTable.$inferSelect;
export type VerificationRecord = typeof verificationRecordsTable.$inferSelect;
