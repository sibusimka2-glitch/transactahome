import { pgTable, text, timestamp, boolean, integer, uniqueIndex, check } from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod/v4";

export const usersTable = pgTable("users", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  email: text("email").notNull(),
  passwordHash: text("password_hash").notNull(),
  firstName: text("first_name").notNull(),
  lastName: text("last_name").notNull(),
  phone: text("phone"),
  // `role` is kept for display and legacy compat — it reflects the primary/display account type.
  // Authorisation must use `capabilities` (the array below), not this column.
  role: text("role", {
    enum: ["individual", "seller", "buyer", "transfer_attorney", "bond_attorney", "bond_originator", "admin"],
  }).notNull().default("individual"),
  // `capabilities` is the authoritative capability set.
  // Every account gets ["buyer"] by default.
  // "seller" is added automatically on first listing creation or via /users/me/capabilities.
  // Professional capabilities ("transfer_attorney" etc.) are added via the add-capability flow.
  capabilities: text("capabilities").array().notNull().default(sql`ARRAY['buyer']::text[]`),
  verificationTier: integer("verification_tier").notNull().default(0),
  emailVerified: boolean("email_verified").notNull().default(false),
  phoneVerified: boolean("phone_verified").notNull().default(false),
  popiaConsentAt: timestamp("popia_consent_at", { withTimezone: true }),
  avatarUrl: text("avatar_url"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow().$onUpdate(() => new Date()),
}, (table) => [
  uniqueIndex("users_email_canonical_unique").on(sql`lower(trim(${table.email}))`),
  check("users_email_canonical_check", sql`${table.email} = lower(trim(${table.email}))`),
  check(
    "users_email_format_check",
    sql`${table.email} ~ '^[^[:space:]@]+@[^[:space:]@]+[.][^[:space:]@]+$'`,
  ),
]);

export const otpCodesTable = pgTable("otp_codes", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  userId: text("user_id").notNull().references(() => usersTable.id, { onDelete: "cascade" }),
  channel: text("channel", { enum: ["email", "phone"] }).notNull(),
  code: text("code").notNull(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  usedAt: timestamp("used_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const sessionsTable = pgTable("sessions", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  userId: text("user_id").notNull().references(() => usersTable.id, { onDelete: "cascade" }),
  token: text("token").notNull().unique(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const insertUserSchema = createInsertSchema(usersTable, {
  email: (schema) => schema.trim().toLowerCase().email(),
}).omit({ id: true, createdAt: true, updatedAt: true });
export type InsertUser = z.infer<typeof insertUserSchema>;
export type User = typeof usersTable.$inferSelect;
export type Session = typeof sessionsTable.$inferSelect;
