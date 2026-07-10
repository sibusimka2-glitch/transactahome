import { pgTable, text, timestamp, integer, jsonb } from "drizzle-orm/pg-core";

export const suburbMarketStatsTable = pgTable("suburb_market_stats", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  suburb: text("suburb").notNull().unique(),
  medianSalePrice: integer("median_sale_price").notNull(), // ZAR cents
  pricePerSqm: integer("price_per_sqm").notNull(), // ZAR cents per sqm
  salesVolume: integer("sales_volume").notNull(), // last 12 months
  avgDaysToSale: integer("avg_days_to_sale").notNull(),
  priceHistory: jsonb("price_history").$type<Array<{
    year: number;
    medianPrice: number;
    salesVolume: number;
  }>>().notNull().default([]),
  dataSource: text("data_source").notNull().default("mock"),
  asOf: text("as_of").notNull(), // YYYY-MM-DD
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow().$onUpdate(() => new Date()),
});

export type SuburbMarketStats = typeof suburbMarketStatsTable.$inferSelect;
