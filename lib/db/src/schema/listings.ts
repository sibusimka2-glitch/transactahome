import { pgTable, text, timestamp, boolean, integer, real, jsonb } from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod/v4";
import { usersTable } from "./users";

export const listingsTable = pgTable("listings", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  sellerId: text("seller_id").notNull().references(() => usersTable.id),
  status: text("status", {
    enum: ["draft", "pending_compliance", "live", "under_offer", "sold", "archived"],
  }).notNull().default("draft"),

  // Location
  streetAddress: text("street_address"), // stored, not returned to public
  suburb: text("suburb").notNull(),
  city: text("city").notNull(),
  province: text("province").notNull().default("Gauteng"),
  postalCode: text("postal_code"),
  latitude: real("latitude"),
  longitude: real("longitude"),

  // Property details
  propertyType: text("property_type", {
    enum: ["freehold", "sectional_title", "estate", "smallholding", "cluster", "townhouse"],
  }).notNull(),
  erfSize: integer("erf_size").notNull(), // sqm
  floorSize: integer("floor_size"), // sqm
  beds: integer("beds").notNull(),
  baths: real("baths").notNull(),
  garages: integer("garages").notNull().default(0),
  isSectionalTitle: boolean("is_sectional_title").notNull().default(false),

  // Financials (in ZAR cents)
  askingPrice: integer("asking_price").notNull(),
  monthlyLevy: integer("monthly_levy"),
  monthlyRates: integer("monthly_rates"),

  // Content
  description: text("description"),
  features: jsonb("features").$type<{
    pool?: boolean;
    solar?: boolean;
    borehole?: boolean;
    prepaidMeter?: boolean;
    fibre?: boolean;
    electricFence?: boolean;
    braai?: boolean;
    studyRoom?: boolean;
    domesticQuarters?: boolean;
    jacuzzi?: boolean;
  }>().default({}),

  maritalStatus: text("marital_status", {
    enum: ["single", "married_anc", "married_cop", "married_accrual", "divorced", "widowed"],
  }),

  // Media
  coverPhotoUrl: text("cover_photo_url"),
  photoCount: integer("photo_count").notNull().default(0),
  hasTour: boolean("has_tour").notNull().default(false),

  complianceScore: integer("compliance_score").default(0),

  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow().$onUpdate(() => new Date()),
});

export const mediaAssetsTable = pgTable("media_assets", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  listingId: text("listing_id").notNull().references(() => listingsTable.id, { onDelete: "cascade" }),
  url: text("url").notNull(),
  storageKey: text("storage_key"),
  assetType: text("asset_type", { enum: ["photo", "panorama"] }).notNull().default("photo"),
  roomLabel: text("room_label"),
  sortOrder: integer("sort_order").notNull().default(0),
  isCover: boolean("is_cover").notNull().default(false),
  visionTags: text("vision_tags").array().default([]),
  visionRoomType: text("vision_room_type"),
  qualityFlag: text("quality_flag", { enum: ["ok", "low_quality", "duplicate"] }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const tourRoomsTable = pgTable("tour_rooms", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  listingId: text("listing_id").notNull().references(() => listingsTable.id, { onDelete: "cascade" }),
  panoramaAssetId: text("panorama_asset_id").notNull().references(() => mediaAssetsTable.id, { onDelete: "restrict" }),
  name: text("name").notNull(),
  sortOrder: integer("sort_order").notNull().default(0),
  isStart: boolean("is_start").notNull().default(false),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow().$onUpdate(() => new Date()),
});

export const tourHotspotsTable = pgTable("tour_hotspots", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  roomId: text("room_id").notNull().references(() => tourRoomsTable.id, { onDelete: "cascade" }),
  targetRoomId: text("target_room_id").notNull().references(() => tourRoomsTable.id, { onDelete: "cascade" }),
  yaw: real("yaw").notNull(),
  pitch: real("pitch").notNull(),
  label: text("label"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

/**
 * Video-sourced 3D tour scenes (Gaussian splat pipeline).
 * A seller uploads one walkthrough video per room; an asynchronous
 * TourProcessingProvider turns it into a navigable .splat scene.
 */
export const tourScenesTable = pgTable("tour_scenes", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  listingId: text("listing_id").notNull().references(() => listingsTable.id, { onDelete: "cascade" }),
  roomName: text("room_name").notNull(),
  sortOrder: integer("sort_order").notNull().default(0),
  isStart: boolean("is_start").notNull().default(false),
  status: text("status", { enum: ["queued", "processing", "ready", "failed"] }).notNull().default("queued"),
  sourceVideoKey: text("source_video_key").notNull(),
  splatFileKey: text("splat_file_key"),
  // Compass heading (degrees clockwise from true north) that the scene's
  // initial camera faces — lets the viewer open aligned with the map view.
  northHeading: real("north_heading"),
  // Sampled filming-camera poses in splat-file coordinates, from the worker:
  // [{p:[x,y,z], f:[fx,fy,fz]}, ...] (position + unit forward vector). The
  // viewer starts the buyer on this path — a splat only looks right from
  // viewpoints near where the camera actually walked.
  cameraPath: jsonb("camera_path").$type<{ p: [number, number, number]; f: [number, number, number] }[]>(),
  errorMessage: text("error_message"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow().$onUpdate(() => new Date()),
});

/**
 * Every view of a listing's 3D tour by a non-owner — the seller sees who has
 * walked through their home (verified buyers only can), and screen-capture is
 * deterred by the viewer-identity watermark in the player.
 */
export const tourViewsTable = pgTable("tour_views", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  listingId: text("listing_id").notNull().references(() => listingsTable.id, { onDelete: "cascade" }),
  viewerId: text("viewer_id").notNull().references(() => usersTable.id, { onDelete: "cascade" }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const savedSearchesTable = pgTable("saved_searches", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  userId: text("user_id").notNull().references(() => usersTable.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  suburb: text("suburb"),
  priceMin: integer("price_min"),
  priceMax: integer("price_max"),
  bedsMin: integer("beds_min"),
  propertyType: text("property_type"),
  features: text("features"),
  alertsEnabled: boolean("alerts_enabled").notNull().default(true),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const favoritesTable = pgTable("favorites", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  userId: text("user_id").notNull().references(() => usersTable.id, { onDelete: "cascade" }),
  listingId: text("listing_id").notNull().references(() => listingsTable.id, { onDelete: "cascade" }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const viewingRequestsTable = pgTable("viewing_requests", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  listingId: text("listing_id").notNull().references(() => listingsTable.id, { onDelete: "cascade" }),
  buyerId: text("buyer_id").notNull().references(() => usersTable.id),
  status: text("status", {
    enum: ["pending", "accepted", "declined", "completed"],
  }).notNull().default("pending"),
  preferredDate: text("preferred_date").notNull(), // YYYY-MM-DD
  preferredTime: text("preferred_time").notNull(),
  message: text("message"),
  confirmedDate: text("confirmed_date"),
  confirmedTime: text("confirmed_time"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow().$onUpdate(() => new Date()),
});

export const insertListingSchema = createInsertSchema(listingsTable).omit({ id: true, createdAt: true, updatedAt: true });
export type InsertListing = z.infer<typeof insertListingSchema>;
export type Listing = typeof listingsTable.$inferSelect;
export type MediaAsset = typeof mediaAssetsTable.$inferSelect;
export type TourRoom = typeof tourRoomsTable.$inferSelect;
export type TourHotspot = typeof tourHotspotsTable.$inferSelect;
export type ViewingRequest = typeof viewingRequestsTable.$inferSelect;
