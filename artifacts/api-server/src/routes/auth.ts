import { Router, type IRouter } from "express";
import bcrypt from "bcryptjs";
import { db, usersTable, sessionsTable, otpCodesTable } from "@workspace/db";
import { eq, and, gt, sql } from "drizzle-orm";
import { formatUser } from "../lib/format";
import { type AuthRequest, requireAuth } from "../middlewares/auth";

const router: IRouter = Router();

// Roles that can self-register
const SELF_REGISTER_ROLES = new Set([
  "individual",
  // Legacy values accepted for backward compatibility but normalised to "individual" below
  "seller",
  "buyer",
  "transfer_attorney",
  "bond_attorney",
  "bond_originator",
]);

// Professional roles that require a firm name
const PROFESSIONAL_ROLES = new Set(["transfer_attorney", "bond_attorney", "bond_originator"]);

// Normalise legacy buyer/seller registrations to the unified "individual" role
function normaliseRole(role: string): string {
  if (role === "buyer" || role === "seller") return "individual";
  return role;
}

// POST /auth/register
router.post("/auth/register", async (req, res): Promise<void> => {
  const { email, password, firstName, lastName, role, phone, firmName, popiaConsent } = req.body;

  if (!email || !password || !firstName || !lastName || !role) {
    res.status(400).json({ error: "Missing required fields" });
    return;
  }
  if (!SELF_REGISTER_ROLES.has(role)) {
    res.status(400).json({ error: `Invalid role. Must be one of: ${[...SELF_REGISTER_ROLES].join(", ")}` });
    return;
  }
  if (PROFESSIONAL_ROLES.has(role) && !firmName?.trim()) {
    res.status(400).json({ error: "firmName is required for professional accounts" });
    return;
  }
  if (!popiaConsent) {
    res.status(400).json({ error: "POPIA consent is required" });
    return;
  }
  if (password.length < 8) {
    res.status(400).json({ error: "Password must be at least 8 characters" });
    return;
  }

  const [existing] = await db.select({ id: usersTable.id }).from(usersTable).where(eq(usersTable.email, email.toLowerCase().trim()));
  if (existing) {
    res.status(409).json({ error: "Email already registered" });
    return;
  }

  const passwordHash = await bcrypt.hash(password, 12);
  const [user] = await db.insert(usersTable).values({
    email: email.toLowerCase().trim(),
    passwordHash,
    firstName,
    lastName,
    phone: phone ?? null,
    role: normaliseRole(role) as any,
    popiaConsentAt: new Date(),
  }).returning();

  const token = crypto.randomUUID() + "-" + crypto.randomUUID();
  const expiresAt = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000);
  await db.insert(sessionsTable).values({ userId: user.id, token, expiresAt });

  req.log.info({ userId: user.id, role }, "User registered");
  res.status(201).json({ user: formatUser(user), token });
});

// POST /auth/login
router.post("/auth/login", async (req, res): Promise<void> => {
  const { email, password } = req.body;
  if (!email || !password) {
    res.status(400).json({ error: "Email and password required" });
    return;
  }

  const [user] = await db.select().from(usersTable).where(eq(usersTable.email, email.toLowerCase().trim()));
  if (!user) {
    res.status(401).json({ error: "Invalid credentials" });
    return;
  }

  const valid = await bcrypt.compare(password, user.passwordHash);
  if (!valid) {
    res.status(401).json({ error: "Invalid credentials" });
    return;
  }

  const token = crypto.randomUUID() + "-" + crypto.randomUUID();
  const expiresAt = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000);
  await db.insert(sessionsTable).values({ userId: user.id, token, expiresAt });

  req.log.info({ userId: user.id }, "User logged in");
  res.json({ user: formatUser(user), token });
});

// POST /auth/logout
router.post("/auth/logout", requireAuth, async (req: AuthRequest, res): Promise<void> => {
  const authHeader = req.headers.authorization;
  if (authHeader?.startsWith("Bearer ")) {
    const token = authHeader.slice(7);
    await db.delete(sessionsTable).where(eq(sessionsTable.token, token));
  }
  res.json({ success: true, message: "Logged out" });
});

// GET /auth/me
router.get("/auth/me", requireAuth, async (req: AuthRequest, res): Promise<void> => {
  const [user] = await db.select().from(usersTable).where(eq(usersTable.id, req.userId!));
  if (!user) { res.status(401).json({ error: "User not found" }); return; }
  res.json(formatUser(user));
});

// POST /auth/request-otp
router.post("/auth/request-otp", requireAuth, async (req: AuthRequest, res): Promise<void> => {
  const { channel } = req.body;
  if (!channel || !["email", "phone"].includes(channel)) {
    res.status(400).json({ error: "channel must be 'email' or 'phone'" });
    return;
  }
  const code = Math.floor(100000 + Math.random() * 900000).toString();
  const expiresAt = new Date(Date.now() + 10 * 60 * 1000);
  await db.insert(otpCodesTable).values({ userId: req.userId!, channel, code, expiresAt });
  req.log.info({ channel, userId: req.userId }, "OTP requested (mock: code logged for dev)");
  req.log.debug({ code }, "Mock OTP code");
  res.json({ success: true, message: `OTP sent to your ${channel}` });
});

// POST /auth/verify-otp
router.post("/auth/verify-otp", requireAuth, async (req: AuthRequest, res): Promise<void> => {
  const { channel, code } = req.body;
  if (!channel || !code) {
    res.status(400).json({ error: "channel and code required" });
    return;
  }
  const [otp] = await db
    .select()
    .from(otpCodesTable)
    .where(
      and(
        eq(otpCodesTable.userId, req.userId!),
        eq(otpCodesTable.channel, channel),
        eq(otpCodesTable.code, code),
        gt(otpCodesTable.expiresAt, new Date()),
      )
    )
    .orderBy(sql`${otpCodesTable.createdAt} DESC`);

  if (!otp || otp.usedAt) {
    res.status(400).json({ error: "Invalid or expired OTP code" });
    return;
  }

  await db.update(otpCodesTable).set({ usedAt: new Date() }).where(eq(otpCodesTable.id, otp.id));

  if (channel === "email") {
    await db.update(usersTable).set({ emailVerified: true }).where(eq(usersTable.id, req.userId!));
  } else {
    await db.update(usersTable).set({ phoneVerified: true }).where(eq(usersTable.id, req.userId!));
  }

  res.json({ success: true, message: `${channel} verified successfully` });
});

// POST /auth/accept-popia
router.post("/auth/accept-popia", requireAuth, async (req: AuthRequest, res): Promise<void> => {
  const { consent } = req.body;
  if (!consent) { res.status(400).json({ error: "Consent required" }); return; }
  await db.update(usersTable).set({ popiaConsentAt: new Date() }).where(eq(usersTable.id, req.userId!));
  res.json({ success: true, message: "POPIA consent recorded" });
});

// PATCH /users/me
router.patch("/users/me", requireAuth, async (req: AuthRequest, res): Promise<void> => {
  const { firstName, lastName, phone } = req.body;
  const updates: Partial<typeof usersTable.$inferInsert> = {};
  if (firstName) updates.firstName = firstName;
  if (lastName) updates.lastName = lastName;
  if (phone !== undefined) updates.phone = phone;

  const [user] = await db.update(usersTable).set(updates).where(eq(usersTable.id, req.userId!)).returning();
  if (!user) { res.status(404).json({ error: "User not found" }); return; }
  res.json(formatUser(user));
});

export default router;
