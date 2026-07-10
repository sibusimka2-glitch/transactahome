import { Router, type IRouter } from "express";
import { db, suburbMarketStatsTable } from "@workspace/db";
import { ilike, sql } from "drizzle-orm";
import { optionalAuth } from "../middlewares/auth";

const router: IRouter = Router();

const DISCLAIMER = "Market data is indicative only and sourced from TransactaHome's mock data provider. It is not a formal property valuation and should not be relied upon as such. Consult a registered property valuator for an accurate market value opinion. A LightstoneProvider integration is available for production commercial deeds data.";

function formatStats(s: typeof suburbMarketStatsTable.$inferSelect) {
  return {
    suburb: s.suburb,
    medianSalePrice: s.medianSalePrice,
    pricePerSqm: s.pricePerSqm,
    salesVolume: s.salesVolume,
    avgDaysToSale: s.avgDaysToSale,
    priceHistory: s.priceHistory ?? [],
    disclaimer: DISCLAIMER,
    dataSource: s.dataSource,
    asOf: s.asOf,
  };
}

// GET /market/suburbs/:suburb
router.get("/market/suburbs/:suburb", optionalAuth, async (req, res): Promise<void> => {
  const suburb = Array.isArray(req.params.suburb) ? req.params.suburb[0] : req.params.suburb;
  const [stats] = await db.select().from(suburbMarketStatsTable).where(ilike(suburbMarketStatsTable.suburb, suburb));
  if (!stats) {
    res.status(404).json({ error: `No market data available for "${suburb}"` });
    return;
  }
  res.json(formatStats(stats));
});

// GET /market/insights
router.get("/market/insights", optionalAuth, async (_req, res): Promise<void> => {
  const suburbs = await db.select().from(suburbMarketStatsTable).orderBy(sql`${suburbMarketStatsTable.medianSalePrice} DESC`);
  res.json({
    suburbs: suburbs.map(formatStats),
    disclaimer: DISCLAIMER,
    asOf: suburbs[0]?.asOf ?? new Date().toISOString().slice(0, 10),
  });
});

export default router;
