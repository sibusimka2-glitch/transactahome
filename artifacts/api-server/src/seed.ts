/**
 * TransactaHome seed script
 * Run: pnpm --filter @workspace/api-server run seed
 * Exceptional production use: pnpm --filter @workspace/api-server run seed:production
 *
 * Seeds:
 * - 5 users (2 sellers, 2 buyers, 1 transfer attorney)
 * - 14 Gauteng listings with photos, features, compliance checklists
 * - 5 suburb market stats
 * - 1 active case progressed to compliance_clearances stage
 * - Viewing requests, offers, notifications, audit events
 */
import bcrypt from "bcryptjs";
import {
  db,
  usersTable,
  listingsTable,
  mediaAssetsTable,
  tourRoomsTable,
  tourHotspotsTable,
  complianceItemsTable,
  verificationRecordsTable,
  savedSearchesTable,
  favoritesTable,
  viewingRequestsTable,
  offersTable,
  casesTable,
  casePartiesTable,
  caseTasksTable,
  caseDocumentsTable,
  auditEventsTable,
  notificationsTable,
  suburbMarketStatsTable,
  lenderUsersTable,
  sessionsTable,
  otpCodesTable,
} from "@workspace/db";
import { eq, sql } from "drizzle-orm";
import { getComplianceItemsForListing } from "./lib/compliance-items";
import { ensureTables } from "./lib/ensure-tables";

const ZAR = (rands: number) => Math.round(rands * 100); // store as cents

type SeedExecutor = Parameters<Parameters<typeof db.transaction>[0]>[0];
type SeedPreparationExecutor = Pick<typeof db, "execute" | "transaction">;
const PRODUCTION_RESEED_CONFIRMATION = "--confirm-production-data-destruction";

export function assertExplicitReseedAllowed(
  environment = process.env.NODE_ENV,
  arguments_ = process.argv.slice(2),
): void {
  if (environment !== "production") {
    return;
  }

  if (!arguments_.includes(PRODUCTION_RESEED_CONFIRMATION)) {
    throw new Error(
      "Refusing to reseed a production database. This command truncates transaction data. " +
      "For an exceptional, deliberate production reseed, use the seed:production script.",
    );
  }
}

async function wipe(executor: Pick<typeof db, "execute"> = db) {
  console.log("🗑  Wiping existing data…");
  await executor.execute(sql`TRUNCATE
    audit_events, case_documents, case_tasks, case_parties, cases,
    offers, viewing_requests, favorites, saved_searches,
    verification_records, compliance_items, media_assets, listings,
    lender_users,
    suburb_market_stats, otp_codes, sessions, users
    CASCADE`);
}

export async function prepareExplicitReseed(executor: SeedPreparationExecutor = db): Promise<void> {
  assertExplicitReseedAllowed();
  await wipe(executor);
  await ensureTables(executor);
}

// ─── USERS ────────────────────────────────────────────────────────────────────
async function seedUsers(executor: SeedExecutor) {
  console.log("👤 Seeding users…");
  const pw = await bcrypt.hash("Password1!", 12);
  const now = new Date();

  // Thabo: multi-capability demo — buyer + seller + transfer_attorney on ONE account
  const [seller1] = await executor.insert(usersTable).values({
    email: "thabo.nkosi@transactahome.dev",
    passwordHash: pw,
    firstName: "Thabo",
    lastName: "Nkosi",
    phone: "+27831234001",
    role: "transfer_attorney",
    capabilities: ["buyer", "seller", "transfer_attorney"],
    verificationTier: 1,
    emailVerified: true,
    phoneVerified: true,
    popiaConsentAt: now,
  }).returning();

  // Priya: buyer + seller (active seller)
  const [seller2] = await executor.insert(usersTable).values({
    email: "priya.patel@transactahome.dev",
    passwordHash: pw,
    firstName: "Priya",
    lastName: "Patel",
    phone: "+27831234002",
    role: "individual",
    capabilities: ["buyer", "seller"],
    verificationTier: 1,
    emailVerified: true,
    popiaConsentAt: now,
  }).returning();

  // Michael: buyer only — can activate selling by creating a listing
  const [buyer1] = await executor.insert(usersTable).values({
    email: "michael.van.der.berg@transactahome.dev",
    passwordHash: pw,
    firstName: "Michael",
    lastName: "van der Berg",
    phone: "+27831234003",
    role: "individual",
    capabilities: ["buyer"],
    verificationTier: 1,
    emailVerified: true,
    phoneVerified: true,
    popiaConsentAt: now,
  }).returning();

  // Lindiwe: buyer only (unverified)
  const [buyer2] = await executor.insert(usersTable).values({
    email: "lindiwe.dube@transactahome.dev",
    passwordHash: pw,
    firstName: "Lindiwe",
    lastName: "Dube",
    phone: "+27831234004",
    role: "individual",
    capabilities: ["buyer"],
    verificationTier: 0,
    popiaConsentAt: now,
  }).returning();

  // Advocate Mokoena: buyer + transfer_attorney (professional with buying capability)
  const [attorney1] = await executor.insert(usersTable).values({
    email: "advocate.mokoena@transactahome.dev",
    passwordHash: pw,
    firstName: "Advocate",
    lastName: "Mokoena",
    phone: "+27831234005",
    role: "transfer_attorney",
    capabilities: ["buyer", "transfer_attorney"],
    verificationTier: 2,
    emailVerified: true,
    phoneVerified: true,
    popiaConsentAt: now,
  }).returning();

  // Admin user — used by E2E tests and the admin oversight UI
  const [adminUser] = await executor.insert(usersTable).values({
    email: "admin@transactahome.dev",
    passwordHash: pw,
    firstName: "Admin",
    lastName: "TransactaHome",
    phone: "+27831234099",
    role: "admin",
    capabilities: ["admin"],
    verificationTier: 2,
    emailVerified: true,
    phoneVerified: true,
    popiaConsentAt: now,
  }).returning();

  // Demo auth session for seller1 (so the UI can show a logged-in state immediately)
  await executor.insert(sessionsTable).values({
    userId: seller1.id,
    token: "dev-seller-session-token-thabo",
    expiresAt: new Date(Date.now() + 90 * 24 * 60 * 60 * 1000),
  });
  await executor.insert(sessionsTable).values({
    userId: buyer1.id,
    token: "dev-buyer-session-token-michael",
    expiresAt: new Date(Date.now() + 90 * 24 * 60 * 60 * 1000),
  });
  await executor.insert(sessionsTable).values({
    userId: adminUser.id,
    token: "dev-admin-session-token",
    expiresAt: new Date(Date.now() + 90 * 24 * 60 * 60 * 1000),
  });

  // Bank consultant for the portal-managed lender (Ubuntu Home Finance):
  // works the bank's application queue in the lender workspace.
  const [lenderUser] = await executor.insert(usersTable).values({
    email: "bank.consultant@transactahome.dev",
    passwordHash: pw,
    firstName: "Naledi",
    lastName: "Khumalo",
    phone: "+27831234006",
    role: "individual",
    capabilities: ["buyer"],
    verificationTier: 0,
    emailVerified: true,
    popiaConsentAt: now,
  }).returning();
  await executor.insert(lenderUsersTable).values({
    userId: lenderUser.id,
    lenderCode: "UHF",
    bankName: "Ubuntu Home Finance",
  });
  await executor.insert(sessionsTable).values({
    userId: lenderUser.id,
    token: "dev-lender-session-token-uhf",
    expiresAt: new Date(Date.now() + 90 * 24 * 60 * 60 * 1000),
  });

  console.log(`   ✔ ${[seller1, seller2, buyer1, buyer2, attorney1, adminUser, lenderUser].length} users`);
  console.log("  Bank consultant (UHF):    bank.consultant@transactahome.dev");
  console.log("  Lender token:  dev-lender-session-token-uhf");
  return { seller1, seller2, buyer1, buyer2, attorney1 };
}

// ─── SUBURB MARKET STATS ──────────────────────────────────────────────────────
async function seedMarketStats(executor: SeedExecutor) {
  console.log("📊 Seeding suburb market stats…");
  const asOf = "2025-06-30";

  await executor.insert(suburbMarketStatsTable).values([
    {
      suburb: "Alberton",
      medianSalePrice: ZAR(1_250_000),
      pricePerSqm: ZAR(8_200),
      salesVolume: 143,
      avgDaysToSale: 62,
      asOf,
      priceHistory: [
        { year: 2020, medianPrice: ZAR(980_000), salesVolume: 112 },
        { year: 2021, medianPrice: ZAR(1_050_000), salesVolume: 128 },
        { year: 2022, medianPrice: ZAR(1_120_000), salesVolume: 119 },
        { year: 2023, medianPrice: ZAR(1_180_000), salesVolume: 135 },
        { year: 2024, medianPrice: ZAR(1_220_000), salesVolume: 141 },
      ],
    },
    {
      suburb: "Germiston",
      medianSalePrice: ZAR(1_080_000),
      pricePerSqm: ZAR(7_600),
      salesVolume: 98,
      avgDaysToSale: 74,
      asOf,
      priceHistory: [
        { year: 2020, medianPrice: ZAR(830_000), salesVolume: 79 },
        { year: 2021, medianPrice: ZAR(900_000), salesVolume: 91 },
        { year: 2022, medianPrice: ZAR(960_000), salesVolume: 85 },
        { year: 2023, medianPrice: ZAR(1_010_000), salesVolume: 93 },
        { year: 2024, medianPrice: ZAR(1_055_000), salesVolume: 96 },
      ],
    },
    {
      suburb: "Bedfordview",
      medianSalePrice: ZAR(2_850_000),
      pricePerSqm: ZAR(14_500),
      salesVolume: 57,
      avgDaysToSale: 88,
      asOf,
      priceHistory: [
        { year: 2020, medianPrice: ZAR(2_300_000), salesVolume: 44 },
        { year: 2021, medianPrice: ZAR(2_480_000), salesVolume: 51 },
        { year: 2022, medianPrice: ZAR(2_600_000), salesVolume: 48 },
        { year: 2023, medianPrice: ZAR(2_700_000), salesVolume: 53 },
        { year: 2024, medianPrice: ZAR(2_780_000), salesVolume: 56 },
      ],
    },
    {
      suburb: "Edenvale",
      medianSalePrice: ZAR(1_680_000),
      pricePerSqm: ZAR(10_900),
      salesVolume: 89,
      avgDaysToSale: 58,
      asOf,
      priceHistory: [
        { year: 2020, medianPrice: ZAR(1_320_000), salesVolume: 67 },
        { year: 2021, medianPrice: ZAR(1_430_000), salesVolume: 78 },
        { year: 2022, medianPrice: ZAR(1_530_000), salesVolume: 72 },
        { year: 2023, medianPrice: ZAR(1_610_000), salesVolume: 83 },
        { year: 2024, medianPrice: ZAR(1_660_000), salesVolume: 87 },
      ],
    },
    {
      suburb: "Katlehong",
      medianSalePrice: ZAR(580_000),
      pricePerSqm: ZAR(4_100),
      salesVolume: 201,
      avgDaysToSale: 45,
      asOf,
      priceHistory: [
        { year: 2020, medianPrice: ZAR(420_000), salesVolume: 168 },
        { year: 2021, medianPrice: ZAR(460_000), salesVolume: 182 },
        { year: 2022, medianPrice: ZAR(500_000), salesVolume: 195 },
        { year: 2023, medianPrice: ZAR(540_000), salesVolume: 198 },
        { year: 2024, medianPrice: ZAR(565_000), salesVolume: 200 },
      ],
    },
  ]);

  console.log("   ✔ 5 suburb market stats");
}

// ─── LISTINGS ─────────────────────────────────────────────────────────────────
const PHOTO_URLS = {
  exterior: [
    "https://images.unsplash.com/photo-1568605114967-8130f3a36994?w=1200&q=80",
    "https://images.unsplash.com/photo-1572120360610-d971b9d7767c?w=1200&q=80",
    "https://images.unsplash.com/photo-1580587771525-78b9dba3b914?w=1200&q=80",
    "https://images.unsplash.com/photo-1583608205776-bfd35f0d9f83?w=1200&q=80",
  ],
  lounge: [
    "https://images.unsplash.com/photo-1555041469-a586c61ea9bc?w=1200&q=80",
    "https://images.unsplash.com/photo-1586023492125-27b2c045efd7?w=1200&q=80",
  ],
  kitchen: [
    "https://images.unsplash.com/photo-1556909114-f6e7ad7d3136?w=1200&q=80",
    "https://images.unsplash.com/photo-1556909172-54557c7e4fb7?w=1200&q=80",
  ],
  bedroom: [
    "https://images.unsplash.com/photo-1540518614846-7eded433c457?w=1200&q=80",
    "https://images.unsplash.com/photo-1600585154340-be6161a56a0c?w=1200&q=80",
  ],
  bathroom: [
    "https://images.unsplash.com/photo-1552321554-5fefe8c9ef14?w=1200&q=80",
  ],
  garden: [
    "https://images.unsplash.com/photo-1416879595882-3373a0480b5b?w=1200&q=80",
  ],
};

async function seedListings(executor: SeedExecutor, seller1Id: string, seller2Id: string) {
  console.log("🏡 Seeding listings…");

  const listingData = [
    // ── Alberton ──
    {
      sellerId: seller1Id, suburb: "Alberton", latitude: -26.2672, longitude: 28.1219, city: "Ekurhuleni", propertyType: "freehold" as const,
      erfSize: 680, floorSize: 210, beds: 3, baths: 2, garages: 2,
      askingPrice: ZAR(1_295_000), monthlyRates: ZAR(1_850),
      description: "Beautifully maintained family home in a quiet Alberton cul-de-sac. Features an open-plan lounge and dining area, a well-equipped kitchen, a covered entertainment braai area, and a sparkling pool. Walking distance to primary schools and shopping centres.",
      features: { pool: true, electricFence: true, solar: false, braai: true, fibre: true },
      isSectionalTitle: false, status: "live" as const, complianceScore: 60,
    },
    {
      sellerId: seller1Id, suburb: "Alberton", latitude: -26.2609, longitude: 28.129, city: "Ekurhuleni", propertyType: "freehold" as const,
      erfSize: 450, floorSize: 145, beds: 3, baths: 2, garages: 1,
      askingPrice: ZAR(1_050_000), monthlyRates: ZAR(1_350),
      description: "Move-in ready 3-bedroom home with modern finishes throughout. The open-plan kitchen has granite countertops and a gas hob. Recently tiled living areas, electric fence, and a lock-up garage make this a safe, practical family home.",
      features: { electricFence: true, braai: false, fibre: true },
      isSectionalTitle: false, status: "live" as const, complianceScore: 40,
    },
    // ── Germiston ──
    {
      sellerId: seller2Id, suburb: "Germiston", latitude: -26.2178, longitude: 28.1672, city: "Ekurhuleni", propertyType: "freehold" as const,
      erfSize: 520, floorSize: 165, beds: 3, baths: 2, garages: 2,
      askingPrice: ZAR(1_150_000), monthlyRates: ZAR(1_500),
      description: "Solid brick family home in sought-after Germiston. Large stand with established garden, double garage, and a covered patio. The home has been freshly painted and has new carpets in the bedrooms. Rates and taxes verified. Two minutes from the Germiston Lake Nature Reserve.",
      features: { electricFence: true, braai: true, fibre: false, prepaidMeter: true },
      isSectionalTitle: false, status: "live" as const, complianceScore: 80,
    },
    {
      sellerId: seller2Id, suburb: "Germiston", latitude: -26.2115, longitude: 28.1743, city: "Ekurhuleni", propertyType: "sectional_title" as const,
      erfSize: 0, floorSize: 95, beds: 2, baths: 2, garages: 1,
      askingPrice: ZAR(860_000), monthlyLevy: ZAR(2_100), monthlyRates: ZAR(920),
      description: "Lock-up and go sectional title flat in a well-maintained complex in Germiston Central. This 2-bed, 2-bath unit has an enclosed balcony, a built-in braai, and a covered parking bay. The complex has 24-hour access control and a communal pool. Ideal for young professionals or investors.",
      features: { pool: true, braai: true, electricFence: true },
      isSectionalTitle: true, status: "live" as const, complianceScore: 20,
    },
    // ── Bedfordview ──
    {
      sellerId: seller1Id, suburb: "Bedfordview", latitude: -26.1794, longitude: 28.1361, city: "Ekurhuleni", propertyType: "estate" as const,
      erfSize: 950, floorSize: 380, beds: 5, baths: 4.5, garages: 3,
      askingPrice: ZAR(3_200_000), monthlyLevy: ZAR(4_200), monthlyRates: ZAR(5_800),
      description: "Exceptional 5-bed family residence in a prestigious Bedfordview security estate. The home features formal and informal lounge areas, a chef's kitchen with gas hob and scullery, a library study, a home gym, and a luxurious master suite with walk-in closet. The covered entertainment patio overlooks a heated pool and landscaped garden.",
      features: { pool: true, solar: true, electricFence: true, braai: true, fibre: true, studyRoom: true, jacuzzi: true },
      isSectionalTitle: false, status: "live" as const, complianceScore: 100,
    },
    {
      sellerId: seller2Id, suburb: "Bedfordview", latitude: -26.1731, longitude: 28.1432, city: "Ekurhuleni", propertyType: "cluster" as const,
      erfSize: 480, floorSize: 260, beds: 4, baths: 3, garages: 2,
      askingPrice: ZAR(2_495_000), monthlyLevy: ZAR(3_800), monthlyRates: ZAR(3_200),
      description: "Stunning cluster home in Bedfordview with seamless indoor-outdoor flow. Double-volume entrance hall, designer kitchen, and a large covered patio with built-in braai. Solar panels and battery backup ensure uninterrupted power. Within the excellent St Dominic's School catchment area.",
      features: { solar: true, electricFence: true, braai: true, fibre: true, studyRoom: true, domesticQuarters: true },
      isSectionalTitle: false, status: "live" as const, complianceScore: 60,
    },
    // ── Edenvale ──
    {
      sellerId: seller1Id, suburb: "Edenvale", latitude: -26.1411, longitude: 28.1528, city: "Ekurhuleni", propertyType: "freehold" as const,
      erfSize: 720, floorSize: 245, beds: 4, baths: 2.5, garages: 2,
      askingPrice: ZAR(1_750_000), monthlyRates: ZAR(2_400),
      description: "Spacious Edenvale family home with a separate cottage — perfect for rental income or extended family. The main house has 4 beds, a large kitchen and scullery, and a covered braai patio. The 1-bed cottage has its own entrance, kitchen, and bathroom. Solar geyser installed. Easy access to Modderfontein Reserve.",
      features: { solar: true, electricFence: true, braai: true, fibre: true, domesticQuarters: true },
      isSectionalTitle: false, status: "live" as const, complianceScore: 80,
    },
    {
      sellerId: seller2Id, suburb: "Edenvale", latitude: -26.1348, longitude: 28.1599, city: "Ekurhuleni", propertyType: "townhouse" as const,
      erfSize: 280, floorSize: 130, beds: 3, baths: 2, garages: 1,
      askingPrice: ZAR(1_380_000), monthlyLevy: ZAR(1_900), monthlyRates: ZAR(1_600),
      description: "Neat 3-bedroom townhouse in a small, managed complex. Features an open-plan lounge and kitchen, a private garden, and a single garage. The complex allows pets and has 24-hour access control. Ideally situated within walking distance of Greenstone Shopping Centre and Edenvale Hospital.",
      features: { electricFence: true, fibre: true, braai: true },
      isSectionalTitle: true, status: "live" as const, complianceScore: 40,
    },
    // ── Katlehong ──
    {
      sellerId: seller1Id, suburb: "Katlehong", latitude: -26.3333, longitude: 28.15, city: "Ekurhuleni", propertyType: "freehold" as const,
      erfSize: 300, floorSize: 90, beds: 3, baths: 1, garages: 0,
      askingPrice: ZAR(620_000), monthlyRates: ZAR(620),
      description: "Solid and well-kept 3-bedroom face-brick home in a developing Katlehong suburb. The open-plan lounge and dining area leads to a tidy yard. Prepaid electricity meter, tiled throughout, and recently painted. This is an excellent entry-level or buy-to-let property in a high-demand rental area.",
      features: { prepaidMeter: true },
      isSectionalTitle: false, status: "live" as const, complianceScore: 20,
    },
    {
      sellerId: seller2Id, suburb: "Katlehong", latitude: -26.327, longitude: 28.1571, city: "Ekurhuleni", propertyType: "freehold" as const,
      erfSize: 350, floorSize: 115, beds: 3, baths: 2, garages: 1,
      askingPrice: ZAR(795_000), monthlyRates: ZAR(780),
      description: "Attractive family home in a quiet Katlehong street, offering a tiled lounge, a modern kitchen with eye-level oven, and a spacious main bedroom with en-suite. The single lock-up garage is accessed off the main road. An established community of long-term residents makes this a safe and sought-after address.",
      features: { braai: true, electricFence: true, prepaidMeter: true },
      isSectionalTitle: false, status: "live" as const, complianceScore: 40,
    },
    // ── More Alberton / Edenvale for variety ──
    {
      sellerId: seller1Id, suburb: "Alberton", latitude: -26.2546, longitude: 28.1148, city: "Ekurhuleni", propertyType: "freehold" as const,
      erfSize: 800, floorSize: 280, beds: 4, baths: 3, garages: 2,
      askingPrice: ZAR(1_680_000), monthlyRates: ZAR(2_200),
      description: "Expansive family home with a swimming pool, built-in braai, and a separate cottage for rental income. Recently renovated throughout with new kitchen fittings, travertine tiles, and a modernised master en-suite. Solar geyser and prepaid electricity. Located in a sought-after part of Alberton with excellent schools nearby.",
      features: { pool: true, solar: true, electricFence: true, braai: true, fibre: true, domesticQuarters: true },
      isSectionalTitle: false, status: "live" as const, complianceScore: 60,
    },
    {
      sellerId: seller2Id, suburb: "Edenvale", latitude: -26.1285, longitude: 28.1457, city: "Ekurhuleni", propertyType: "freehold" as const,
      erfSize: 600, floorSize: 190, beds: 3, baths: 2, garages: 2,
      askingPrice: ZAR(1_590_000), monthlyRates: ZAR(2_100),
      description: "Light and airy 3-bedroom home with solid oak kitchen cupboards, an entertainer's patio overlooking a lush garden, and a double garage with direct access. Recently retiled and repainted. The suburb is known for wide tree-lined streets and proximity to Modderfontein Golf Club.",
      features: { electricFence: true, braai: true, fibre: true },
      isSectionalTitle: false, status: "live" as const, complianceScore: 80,
    },
    // ── One draft listing for the seller dashboard ──
    {
      sellerId: seller1Id, suburb: "Germiston", latitude: -26.2052, longitude: 28.1601, city: "Ekurhuleni", propertyType: "freehold" as const,
      erfSize: 550, floorSize: 175, beds: 3, baths: 2, garages: 2,
      askingPrice: ZAR(1_195_000), monthlyRates: ZAR(1_650),
      description: null,
      features: { electricFence: true, fibre: true },
      isSectionalTitle: false, status: "draft" as const, complianceScore: 0,
    },
    // ── One under_offer listing to support the active case ──
    {
      sellerId: seller1Id, suburb: "Bedfordview", latitude: -26.1668, longitude: 28.129, city: "Ekurhuleni", propertyType: "freehold" as const,
      erfSize: 750, floorSize: 290, beds: 4, baths: 3, garages: 2,
      askingPrice: ZAR(2_850_000), monthlyRates: ZAR(4_500),
      description: "Much-admired 4-bedroom home in a top Bedfordview street. Granite kitchen, formal dining room, lounge with fireplace, double-volume entrance, and a sparkling pool. Seller has already arranged attorneys and all COCs are in order.",
      features: { pool: true, electricFence: true, braai: true, fibre: true, solar: true },
      isSectionalTitle: false, status: "under_offer" as const, complianceScore: 100,
    },
  ];

  const insertedListings = [];
  for (const data of listingData) {
    const [listing] = await executor.insert(listingsTable).values(data).returning();
    insertedListings.push(listing);
  }

  // Add photos for each live listing
  const photoRooms = [
    { roomLabel: "Front exterior", key: "exterior" as keyof typeof PHOTO_URLS, isCover: true },
    { roomLabel: "Lounge", key: "lounge" as keyof typeof PHOTO_URLS, isCover: false },
    { roomLabel: "Kitchen", key: "kitchen" as keyof typeof PHOTO_URLS, isCover: false },
    { roomLabel: "Main bedroom", key: "bedroom" as keyof typeof PHOTO_URLS, isCover: false },
    { roomLabel: "Bathroom", key: "bathroom" as keyof typeof PHOTO_URLS, isCover: false },
    { roomLabel: "Garden / exterior", key: "garden" as keyof typeof PHOTO_URLS, isCover: false },
  ];

  for (const listing of insertedListings.filter(l => l.status !== "draft")) {
    const photos = [];
    for (let i = 0; i < photoRooms.length; i++) {
      const room = photoRooms[i];
      const urlPool = PHOTO_URLS[room.key];
      const url = urlPool[i % urlPool.length];
      photos.push({
        listingId: listing.id,
        url,
        roomLabel: room.roomLabel,
        sortOrder: i,
        isCover: room.isCover,
        visionTags: room.key === "exterior" ? ["exterior", "driveway"] : room.key === "lounge" ? ["lounge", "open-plan", "modern finishes"] : room.key === "kitchen" ? ["kitchen", "granite countertops"] : room.key === "bedroom" ? ["bedroom", "built-in cupboards"] : room.key === "bathroom" ? ["bathroom", "tiled"] : ["garden", "established"],
        visionRoomType: room.key,
        qualityFlag: "ok" as const,
      });
    }

    await executor.insert(mediaAssetsTable).values(photos);
    await executor.update(listingsTable).set({ coverPhotoUrl: PHOTO_URLS.exterior[0], photoCount: photos.length }).where(
      // @ts-ignore
      sql`${listingsTable.id} = ${listing.id}`
    );
  }

  // One public, linked multi-room 360° tour for the first live listing.
  const tourListing = insertedListings.find(listing => listing.status === "live");
  if (tourListing) {
    const [loungePanorama, kitchenPanorama, gardenPanorama] = await executor.insert(mediaAssetsTable).values([
      { listingId: tourListing.id, url: "https://images.unsplash.com/photo-1555041469-a586c61ea9bc?w=2400&q=85", assetType: "panorama", roomLabel: "Lounge panorama" },
      { listingId: tourListing.id, url: "https://images.unsplash.com/photo-1556909114-f6e7ad7d3136?w=2400&q=85", assetType: "panorama", roomLabel: "Kitchen panorama" },
      { listingId: tourListing.id, url: "https://images.unsplash.com/photo-1416879595882-3373a0480b5b?w=2400&q=85", assetType: "panorama", roomLabel: "Garden panorama" },
    ]).returning();
    const [lounge, kitchen, garden] = await executor.insert(tourRoomsTable).values([
      { listingId: tourListing.id, panoramaAssetId: loungePanorama.id, name: "Lounge", sortOrder: 0, isStart: true },
      { listingId: tourListing.id, panoramaAssetId: kitchenPanorama.id, name: "Kitchen", sortOrder: 1 },
      { listingId: tourListing.id, panoramaAssetId: gardenPanorama.id, name: "Garden patio", sortOrder: 2 },
    ]).returning();
    await executor.insert(tourHotspotsTable).values([
      { roomId: lounge.id, targetRoomId: kitchen.id, yaw: 72, pitch: -4, label: "Kitchen" },
      { roomId: kitchen.id, targetRoomId: lounge.id, yaw: -108, pitch: -3, label: "Lounge" },
      { roomId: lounge.id, targetRoomId: garden.id, yaw: 168, pitch: -6, label: "Garden patio" },
      { roomId: garden.id, targetRoomId: lounge.id, yaw: -12, pitch: 1, label: "Back inside" },
    ]);
    await executor.update(listingsTable).set({ hasTour: true }).where(eq(listingsTable.id, tourListing.id));
  }

  // Add compliance items for each listing
  for (const listing of insertedListings) {
    const feat = (listing.features ?? {}) as Record<string, boolean>;
    const templates = getComplianceItemsForListing({
      isSectionalTitle: listing.isSectionalTitle ?? false,
      hasGas: false,
      hasBorehole: feat.borehole ?? false,
      hasElectricFence: feat.electricFence ?? false,
      isCapeTown: false,
    });

    const statusMap: Record<string, "triage_passed" | "uploaded" | "not_started"> = {};
    const score = listing.complianceScore ?? 0;

    if (score >= 100) {
      templates.filter(t => t.category !== "tour").forEach(t => { statusMap[t.key] = "triage_passed"; });
    } else if (score >= 80) {
      templates.filter(t => t.required && t.category !== "tour").slice(0, 4).forEach(t => { statusMap[t.key] = "triage_passed"; });
    } else if (score >= 60) {
      templates.filter(t => t.required && t.category !== "tour").slice(0, 3).forEach(t => { statusMap[t.key] = "triage_passed"; });
    } else if (score >= 40) {
      templates.filter(t => t.required && t.category !== "tour").slice(0, 2).forEach(t => { statusMap[t.key] = "uploaded"; });
    } else if (score >= 20) {
      templates.filter(t => t.required && t.category !== "tour").slice(0, 1).forEach(t => { statusMap[t.key] = "uploaded"; });
    }

    await executor.insert(complianceItemsTable).values(
      templates.map(t => ({
        listingId: listing.id,
        key: t.key,
        label: t.label,
        description: t.description,
        required: t.required,
        category: t.category,
        condition: t.condition ?? null,
        why: t.why,
        issuer: t.issuer,
        typicalCost: t.typicalCost,
        typicalTurnaround: t.typicalTurnaround,
        status: (statusMap[t.key] ?? "not_started") as any,
        documentUrl: statusMap[t.key] ? `/mock-storage/seed-doc-${t.key}.pdf` : null,
        visionTriageResult: statusMap[t.key] === "triage_passed" ? "pass" : null,
        visionTriageMessage: statusMap[t.key] === "triage_passed" ? "Document consistent with expected type. Note: automated triage only." : null,
      }))
    );
  }

  console.log(`   ✔ ${insertedListings.length} listings with photos and compliance items`);
  return insertedListings;
}

// ─── VERIFICATION RECORDS ─────────────────────────────────────────────────────
async function seedVerification(executor: SeedExecutor, buyer1Id: string) {
  console.log("🪪 Seeding verification records…");
  await executor.insert(verificationRecordsTable).values({
    userId: buyer1Id,
    tier: "1",
    status: "approved",
    provider: "MockIdentityProvider",
    documentType: "sa_id",
    documentNumber: "SEED_MOCK_ID",
    idFileKey: "enc_seed_id_doc.jpg",
    selfieFileKey: "enc_seed_selfie.jpg",
    submittedAt: new Date(Date.now() - 3 * 24 * 60 * 60 * 1000),
    completedAt: new Date(Date.now() - 3 * 24 * 60 * 60 * 1000 + 3000),
    message: "Identity verified successfully (mock seed data).",
  });
  console.log("   ✔ 1 verification record");
}

// ─── SAVED SEARCHES & FAVORITES ───────────────────────────────────────────────
async function seedActivity(executor: SeedExecutor, buyer1Id: string, listingIds: string[]) {
  console.log("🔖 Seeding saved searches and favorites…");

  await executor.insert(savedSearchesTable).values([
    { userId: buyer1Id, name: "Edenvale, 3+ beds under R1.8M", suburb: "Edenvale", priceMax: ZAR(1_800_000), bedsMin: 3, alertsEnabled: true },
    { userId: buyer1Id, name: "Bedfordview 4-bed estate", suburb: "Bedfordview", bedsMin: 4, priceMin: ZAR(2_000_000), propertyType: "estate", alertsEnabled: true },
  ]);

  // Favorite first 4 listings
  await executor.insert(favoritesTable).values(
    listingIds.slice(0, 4).map(id => ({ userId: buyer1Id, listingId: id }))
  );

  console.log("   ✔ 2 saved searches, 4 favorites");
}

// ─── VIEWING REQUESTS ─────────────────────────────────────────────────────────
async function seedViewings(executor: SeedExecutor, buyer1Id: string, listingIds: string[]) {
  console.log("📅 Seeding viewing requests…");
  await executor.insert(viewingRequestsTable).values([
    {
      listingId: listingIds[0], buyerId: buyer1Id, status: "pending",
      preferredDate: "2025-07-18", preferredTime: "10:00",
      message: "I would like to view this property on Saturday morning if possible.",
    },
    {
      listingId: listingIds[6], buyerId: buyer1Id, status: "accepted",
      preferredDate: "2025-07-20", preferredTime: "14:00",
      message: "Interested in the cottage income potential. Please confirm.",
      confirmedDate: "2025-07-20", confirmedTime: "14:00",
    },
  ]);
  console.log("   ✔ 2 viewing requests");
}

// ─── ACTIVE CASE (compliance_clearances stage) ────────────────────────────────
async function seedActiveCase(
  executor: SeedExecutor,
  buyer1Id: string,
  seller1Id: string,
  attorney1Id: string,
  listings: Awaited<ReturnType<typeof seedListings>>
) {
  console.log("⚖️  Seeding active transaction case…");

  // Use the under_offer listing (last one)
  const listing = listings[listings.length - 1];

  // Create the accepted offer
  const [offer] = await executor.insert(offersTable).values({
    listingId: listing.id,
    buyerId: buyer1Id,
    sellerId: seller1Id,
    version: 2,
    status: "signed_seller",
    offerPrice: ZAR(2_780_000),
    depositAmount: ZAR(278_000),
    financeType: "bond",
    bondAmount: ZAR(2_502_000),
    occupationDate: "2025-09-01",
    occupationalRent: ZAR(12_000),
    suspensiveConditions: "Sale is subject to the buyer obtaining a mortgage bond for R2 502 000 or more from a registered financial institution within 14 days of signature.",
    fixturesList: "All built-in cupboards, kitchen appliances (refrigerator and dishwasher excluded), curtain rails, pool pump and equipment, automated garage door motors and remotes.",
    has72HourClause: true,
    signedDocumentUrl: "/mock-storage/otp-signed-both-parties.pdf",
  }).returning();

  // Create the case
  const [txCase] = await executor.insert(casesTable).values({
    listingId: listing.id,
    offerId: offer.id,
    status: "active",
    stage: "compliance_clearances",
  }).returning();

  // Update offer with caseId
  await executor.update(offersTable).set({ caseId: txCase.id }).where(
    // @ts-ignore
    sql`${offersTable.id} = ${offer.id}`
  );

  // Add parties
  await executor.insert(casePartiesTable).values([
    { caseId: txCase.id, role: "seller", userId: seller1Id, name: "Thabo Nkosi", email: "thabo.nkosi@transactahome.dev", status: "active" },
    { caseId: txCase.id, role: "buyer", userId: buyer1Id, name: "Michael van der Berg", email: "michael.van.der.berg@transactahome.dev", status: "active" },
    { caseId: txCase.id, role: "transfer_attorney", userId: attorney1Id, name: "Adv. Mokoena", email: "advocate.mokoena@transactahome.dev", status: "active" },
  ]);

  // Create tasks per lane
  const now = new Date();
  const future = (days: number) => new Date(now.getTime() + days * 24 * 60 * 60 * 1000);

  await executor.insert(caseTasksTable).values([
    // Completed tasks (historical)
    { caseId: txCase.id, title: "Submit offer to purchase", assignedRole: "buyer", lane: "buyer", status: "completed", completedAt: new Date(now.getTime() - 21 * 24 * 60 * 60 * 1000), description: "Prepare and submit the Offer to Purchase." },
    { caseId: txCase.id, title: "Accept offer to purchase", assignedRole: "seller", lane: "seller", status: "completed", completedAt: new Date(now.getTime() - 19 * 24 * 60 * 60 * 1000), description: "Review and accept the Offer to Purchase." },
    { caseId: txCase.id, title: "Sign OTP (buyer)", assignedRole: "buyer", lane: "buyer", status: "completed", completedAt: new Date(now.getTime() - 18 * 24 * 60 * 60 * 1000), description: "Sign the accepted OTP." },
    { caseId: txCase.id, title: "Sign OTP (seller)", assignedRole: "seller", lane: "seller", status: "completed", completedAt: new Date(now.getTime() - 17 * 24 * 60 * 60 * 1000), description: "Countersign the OTP." },
    { caseId: txCase.id, title: "Apply for mortgage bond", assignedRole: "buyer", lane: "buyer", status: "completed", completedAt: new Date(now.getTime() - 14 * 24 * 60 * 60 * 1000), description: "Submit bond application to ooba/BetterBond within 14 days." },
    { caseId: txCase.id, title: "Appoint transfer attorney", assignedRole: "seller", lane: "seller", status: "completed", completedAt: new Date(now.getTime() - 12 * 24 * 60 * 60 * 1000), description: "Appoint transfer attorney to handle the Deeds Office registration." },
    { caseId: txCase.id, title: "Bond approval received", assignedRole: "buyer", lane: "buyer", status: "completed", completedAt: new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000), description: "Provide proof of bond approval to transfer attorney." },
    // Active tasks
    { caseId: txCase.id, title: "Provide electrical COC", assignedRole: "seller", lane: "seller", status: "completed", completedAt: new Date(now.getTime() - 5 * 24 * 60 * 60 * 1000), description: "Arrange electrical compliance certificate." },
    { caseId: txCase.id, title: "Provide electric fence COC", assignedRole: "seller", lane: "seller", status: "in_progress", dueDate: future(3), description: "Arrange electric fence compliance certificate." },
    { caseId: txCase.id, title: "Apply for rates clearance figures", assignedRole: "seller", lane: "seller", status: "in_progress", dueDate: future(7), description: "Apply to City of Ekurhuleni for municipal rates clearance figures." },
    { caseId: txCase.id, title: "Pay outstanding rates and obtain clearance certificate", assignedRole: "seller", lane: "seller", status: "pending", dueDate: future(21), description: "Pay rates arrears and obtain the official clearance certificate.", dependsOn: [] },
    { caseId: txCase.id, title: "Submit FICA documents to transfer attorney", assignedRole: "buyer", lane: "buyer", status: "completed", completedAt: new Date(now.getTime() - 3 * 24 * 60 * 60 * 1000), description: "Provide certified FICA documents (ID + proof of address) to the transfer attorney." },
    { caseId: txCase.id, title: "Pay transfer costs deposit", assignedRole: "buyer", lane: "buyer", status: "in_progress", dueDate: future(5), description: "Pay transfer costs and transfer duty deposit to the transfer attorney's trust account." },
    { caseId: txCase.id, title: "Lodge transfer deed", assignedRole: "transfer_attorney", lane: "transfer_attorney", status: "pending", dueDate: future(28), description: "Lodge transfer documents at the Deeds Office once all conditions are met." },
  ]);

  // Audit trail
  await executor.insert(auditEventsTable).values([
    { caseId: txCase.id, eventType: "offer_submitted", description: "Offer of R 2 780 000 submitted by buyer Michael van der Berg.", milestone: true, stage: "offer_submitted", createdBy: buyer1Id, createdAt: new Date(now.getTime() - 21 * 24 * 60 * 60 * 1000) },
    { caseId: txCase.id, eventType: "offer_accepted", description: "Seller Thabo Nkosi accepted the offer. Proceeding to OTP signing.", milestone: true, stage: "otp_signing", createdBy: seller1Id, createdAt: new Date(now.getTime() - 19 * 24 * 60 * 60 * 1000) },
    { caseId: txCase.id, eventType: "otp_signed_partial", description: "OTP signed by buyer via e-signature (DocuSign).", milestone: false, stage: "otp_signing", createdBy: buyer1Id, createdAt: new Date(now.getTime() - 18 * 24 * 60 * 60 * 1000) },
    { caseId: txCase.id, eventType: "otp_signed", description: "Offer to Purchase signed by all parties. Transaction is now legally binding.", milestone: true, stage: "signed", createdBy: seller1Id, createdAt: new Date(now.getTime() - 17 * 24 * 60 * 60 * 1000) },
    { caseId: txCase.id, eventType: "bond_approved", description: "Bond approval confirmed for R 2 502 000 from Nedbank Home Loans.", milestone: true, stage: "bond_application", createdBy: buyer1Id, createdAt: new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000) },
    { caseId: txCase.id, eventType: "attorneys_appointed", description: "Transfer attorney Adv. Mokoena appointed. Bond cancellation attorney appointed by bank.", milestone: true, stage: "attorneys_appointed", createdBy: seller1Id, createdAt: new Date(now.getTime() - 5 * 24 * 60 * 60 * 1000) },
    { caseId: txCase.id, eventType: "task_completed", description: "Task completed: Electrical COC obtained.", milestone: false, createdBy: seller1Id, createdAt: new Date(now.getTime() - 5 * 24 * 60 * 60 * 1000) },
    { caseId: txCase.id, eventType: "task_completed", description: "Task completed: Buyer FICA documents submitted to transfer attorney.", milestone: false, createdBy: buyer1Id, createdAt: new Date(now.getTime() - 3 * 24 * 60 * 60 * 1000) },
  ]);

  // Case documents
  await executor.insert(caseDocumentsTable).values([
    { caseId: txCase.id, label: "Signed Offer to Purchase", documentType: "otp", storageKey: "otp-signed-both-parties.pdf", url: "/mock-storage/otp-signed-both-parties.pdf", uploadedBy: seller1Id },
    { caseId: txCase.id, label: "Bond Approval Letter – Nedbank Home Loans", documentType: "bond_approval", storageKey: "bond-approval-nedbank.pdf", url: "/mock-storage/bond-approval-nedbank.pdf", uploadedBy: buyer1Id },
    { caseId: txCase.id, label: "Electrical Certificate of Compliance", documentType: "electrical_coc", storageKey: "electrical-coc-bedfordview.pdf", url: "/mock-storage/electrical-coc-bedfordview.pdf", uploadedBy: seller1Id },
    { caseId: txCase.id, label: "Buyer FICA – SA ID + Proof of Address", documentType: "fica", storageKey: "buyer-fica-documents.pdf", url: "/mock-storage/buyer-fica-documents.pdf", uploadedBy: buyer1Id, visibleToRoles: ["buyer", "transfer_attorney", "admin"] },
  ]);

  // Notifications
  await executor.insert(notificationsTable).values([
    { userId: seller1Id, type: "task_assigned", title: "Action required: Electric fence COC", message: "Please arrange your electric fence certificate of compliance within 3 days.", caseId: txCase.id, actionUrl: `/cases/${txCase.id}` },
    { userId: seller1Id, type: "task_assigned", title: "Action required: Rates clearance figures", message: "Submit your rates clearance application to the City of Ekurhuleni by 16 July.", caseId: txCase.id, actionUrl: `/cases/${txCase.id}` },
    { userId: buyer1Id, type: "task_assigned", title: "Action required: Pay transfer costs", message: "Your transfer costs deposit of approximately R 45 000 is due within 5 business days.", caseId: txCase.id, actionUrl: `/cases/${txCase.id}` },
    { userId: seller1Id, type: "milestone", title: "Bond approved!", message: "The buyer's mortgage bond of R 2 502 000 has been approved by Nedbank. The sale is now unconditional.", caseId: txCase.id, read: true, actionUrl: `/cases/${txCase.id}` },
    { userId: buyer1Id, type: "milestone", title: "Attorneys appointed", message: "Transfer attorney Adv. Mokoena has been appointed. The transfer is underway.", caseId: txCase.id, read: true, actionUrl: `/cases/${txCase.id}` },
  ]);

  console.log(`   ✔ Active case ${txCase.id} at compliance_clearances stage`);
  return txCase;
}

// ─── SECOND CASE (registration stage — near closing) ──────────────────────────
async function seedSecondCase(
  executor: SeedExecutor,
  buyer1Id: string,
  seller2Id: string,
  attorney1Id: string,
  listings: Awaited<ReturnType<typeof seedListings>>
) {
  console.log("⚖️  Seeding second transaction case (registration stage)…");

  // Use seller2's first listing that is live
  const listing = listings.find(l => l.sellerId === seller2Id && l.status === "live") ?? listings[5];

  const [offer] = await executor.insert(offersTable).values({
    listingId: listing.id,
    buyerId: buyer1Id,
    sellerId: seller2Id,
    version: 1,
    status: "signed_seller",
    offerPrice: ZAR(1_950_000),
    depositAmount: ZAR(195_000),
    financeType: "bond",
    bondAmount: ZAR(1_755_000),
    occupationDate: "2025-10-01",
    suspensiveConditions: "Sale subject to buyer obtaining bond approval within 14 days.",
    has72HourClause: false,
    signedDocumentUrl: "/mock-storage/otp-signed-case2.pdf",
  }).returning();

  const [txCase2] = await executor.insert(casesTable).values({
    listingId: listing.id,
    offerId: offer.id,
    status: "active",
    stage: "registration",
  }).returning();

  await executor.update(offersTable).set({ caseId: txCase2.id }).where(
    // @ts-ignore
    sql`${offersTable.id} = ${offer.id}`
  );

  // Set suspensive_deadline and health_status via raw SQL
  await executor.execute(sql`
    UPDATE cases SET
      suspensive_deadline = ${new Date(Date.now() + 21 * 86400000).toISOString().split("T")[0]}::date,
      health_status = 'at_risk',
      bond_application_status = 'final_grant'
    WHERE id = ${txCase2.id}
  `);

  // Update listing to under_offer
  await executor.execute(sql`UPDATE listings SET status = 'under_offer' WHERE id = ${listing.id}`);

  await executor.insert(casePartiesTable).values([
    { caseId: txCase2.id, role: "seller", userId: seller2Id, name: "Priya Patel", email: "priya.patel@transactahome.dev", status: "active" },
    { caseId: txCase2.id, role: "buyer", userId: buyer1Id, name: "Michael van der Berg", email: "michael.van.der.berg@transactahome.dev", status: "active" },
    { caseId: txCase2.id, role: "transfer_attorney", userId: attorney1Id, name: "Adv. Mokoena", email: "advocate.mokoena@transactahome.dev", status: "active" },
  ]);

  const now = new Date();
  const past = (d: number) => new Date(now.getTime() - d * 86400000);
  const future = (d: number) => new Date(now.getTime() + d * 86400000);

  // Tasks: registration stage — one overdue to trigger health escalation
  await executor.execute(sql`
    INSERT INTO case_tasks (id, case_id, title, assigned_role, lane, description, status, depends_on, due_date, target_days)
    VALUES
      (gen_random_uuid()::text, ${txCase2.id}, 'Confirm balance of purchase price transferred',
       'transfer_attorney', 'transfer_attorney',
       'Ensure guarantee or payment is in place for the balance.', 'completed', '{}',
       ${past(5).toISOString()}::timestamptz, 14),
      (gen_random_uuid()::text, ${txCase2.id}, 'Attend registration at Deeds Office',
       'transfer_attorney', 'transfer_attorney',
       'Transfer attorney to attend Deeds Office registration.', 'in_progress', '{}',
       ${future(3).toISOString()}::timestamptz, 21)
  `);

  await executor.insert(auditEventsTable).values([
    { caseId: txCase2.id, eventType: "otp_signed", description: "OTP signed by all parties.", milestone: true, stage: "signed", createdBy: seller2Id, createdAt: past(45) },
    { caseId: txCase2.id, eventType: "bond_granted", description: "Bond of R 1 755 000 granted by ABSA.", milestone: true, stage: "bond_application", createdBy: buyer1Id, createdAt: past(30) },
    { caseId: txCase2.id, eventType: "stage_advanced", description: "Case advanced to registration.", milestone: true, stage: "registration", createdBy: attorney1Id, createdAt: past(5) },
  ]);

  console.log(`   ✔ Second case ${txCase2.id} at registration stage (at_risk)`);
  return txCase2;
}

// ─── THIRD CASE (bond_application stage — for buyer journey testing) ──────────
async function seedBondApplicationCase(
  executor: SeedExecutor,
  buyer1Id: string,
  seller2Id: string,
  listings: Awaited<ReturnType<typeof seedListings>>
) {
  console.log("⚖️  Seeding third transaction case (bond_application stage)…");

  // Pick a different live listing from seller2
  const liveSeller2Listings = listings.filter(l => l.sellerId === seller2Id && l.status === "live");
  const listing = liveSeller2Listings[1] ?? liveSeller2Listings[0] ?? listings[3];

  const [offer] = await executor.insert(offersTable).values({
    listingId: listing.id,
    buyerId: buyer1Id,
    sellerId: seller2Id,
    version: 1,
    status: "signed_seller",
    offerPrice: ZAR(1_150_000),
    depositAmount: ZAR(115_000),
    financeType: "bond",
    bondAmount: ZAR(1_035_000),
    occupationDate: "2026-01-15",
    suspensiveConditions: "Sale subject to buyer obtaining bond approval within 14 days of signature.",
    has72HourClause: false,
    signedDocumentUrl: "/mock-storage/otp-signed-bond-test.pdf",
  }).returning();

  const [txCase3] = await executor.insert(casesTable).values({
    listingId: listing.id,
    offerId: offer.id,
    status: "active",
    stage: "bond_application",
  }).returning();

  await executor.update(offersTable).set({ caseId: txCase3.id }).where(
    // @ts-ignore
    sql`${offersTable.id} = ${offer.id}`
  );

  await executor.execute(sql`UPDATE listings SET status = 'under_offer' WHERE id = ${listing.id}`);
  await executor.execute(sql`UPDATE cases SET bond_application_status = 'submitted', suspensive_deadline = ${new Date(Date.now() + 14 * 86400000).toISOString().split("T")[0]}::date WHERE id = ${txCase3.id}`);

  await executor.insert(casePartiesTable).values([
    { caseId: txCase3.id, role: "buyer", userId: buyer1Id, name: "Michael van der Berg", email: "michael.van.der.berg@transactahome.dev", status: "active" },
    { caseId: txCase3.id, role: "seller", userId: seller2Id, name: "Priya Patel", email: "priya.patel@transactahome.dev", status: "active" },
  ]);

  await executor.insert(auditEventsTable).values([
    { caseId: txCase3.id, eventType: "otp_signed", description: "OTP signed by all parties.", milestone: true, stage: "signed", createdBy: seller2Id, createdAt: new Date(Date.now() - 5 * 86400000) },
    { caseId: txCase3.id, eventType: "stage_advanced", description: "Case advanced to bond application.", milestone: true, stage: "bond_application", createdBy: buyer1Id, createdAt: new Date(Date.now() - 3 * 86400000) },
  ]);

  console.log(`   ✔ Third case ${txCase3.id} at bond_application stage (for buyer journey testing)`);
  return txCase3;
}

export async function runExplicitReseed(
  database: Pick<typeof db, "transaction"> = db,
  afterUsersSeeded: () => void | Promise<void> = () => {},
): Promise<void> {
  // PostgreSQL TRUNCATE and the DDL used by ensureTables are transactional.
  // Keeping preparation and every fixture insert in one transaction means any
  // failure restores the exact pre-reseed state instead of exposing partial data.
  await database.transaction(async executor => {
    await prepareExplicitReseed(executor);
    const { seller1, seller2, buyer1, buyer2, attorney1 } = await seedUsers(executor);
    await afterUsersSeeded();
    await seedMarketStats(executor);
    const listings = await seedListings(executor, seller1.id, seller2.id);
    await seedVerification(executor, buyer1.id);
    await seedActivity(executor, buyer1.id, listings.map(l => l.id));
    await seedViewings(executor, buyer1.id, listings.map(l => l.id));
    await seedActiveCase(executor, buyer1.id, seller1.id, attorney1.id, listings);
    await seedSecondCase(executor, buyer1.id, seller2.id, attorney1.id, listings);
    await seedBondApplicationCase(executor, buyer1.id, seller2.id, listings);
  });
}
async function main() {
  console.log("\n🌱 TransactaHome seed starting…\n");
  await runExplicitReseed();

  console.log("\n✅ Seed complete!\n");
  console.log("Demo accounts (password: Password1!):");
  console.log(`  Seller (Tier 1):         thabo.nkosi@transactahome.dev`);
  console.log(`  Seller 2:                priya.patel@transactahome.dev`);
  console.log(`  Buyer (Tier 1):          michael.van.der.berg@transactahome.dev`);
  console.log(`  Buyer (unverified):      lindiwe.dube@transactahome.dev`);
  console.log(`  Transfer attorney:       advocate.mokoena@transactahome.dev`);
  console.log("\nDev session tokens:");
  console.log(`  Seller token:  dev-seller-session-token-thabo`);
  console.log(`  Buyer token:   dev-buyer-session-token-michael`);
  console.log(`  Admin token:   dev-admin-session-token`);

  process.exit(0);
}

// Run main() only when this file is the script that was invoked. The bundler
// inlines this module into other entry points (e.g. seed-if-empty), where
// import.meta.url also equals process.argv[1] — so additionally require the
// invoked script to actually be the seed bundle.
const invokedScript = process.argv[1] ?? "";
if (
  import.meta.url === `file://${invokedScript}` &&
  /seed(\.mjs|\.ts|\.js)?$/.test(invokedScript)
) {
  main().catch(err => { console.error("Seed failed:", err); process.exit(1); });
}
