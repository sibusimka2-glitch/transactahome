import { Router, type IRouter } from "express";
import bcrypt from "bcryptjs";
import { db, usersTable, sessionsTable, otpCodesTable, casePartiesTable, caseTasksTable, notificationsTable, insertUserSchema } from "@workspace/db";
import { eq, and, gt, sql, inArray } from "drizzle-orm";
import { formatUser } from "../lib/format";
import { type AuthRequest, requireAuth } from "../middlewares/auth";

const router: IRouter = Router();

const PROFESSIONAL_CAPABILITIES = new Set(["transfer_attorney", "bond_attorney", "bond_originator"]);
const canonicalEmail = (email: string): string => email.trim().toLowerCase();

function isUniqueViolation(error: unknown): boolean {
  let current: unknown = error;
  while (current && typeof current === "object") {
    if ("code" in current && current.code === "23505") return true;
    current = "cause" in current ? current.cause : undefined;
  }
  return false;
}

/**
 * Derive initial capabilities from a role string (for backward compat and
 * professional registrations that still pass a role).
 */
function capabilitiesForRole(role: string): string[] {
  if (PROFESSIONAL_CAPABILITIES.has(role)) return ["buyer", role];
  // individual / buyer / seller all start with just buyer
  return ["buyer"];
}

// POST /auth/register
// Simplified: no role required. Everyone starts with capabilities = ["buyer"].
// Professional capabilities can be added later via POST /users/me/capabilities.
router.post("/auth/register", async (req, res): Promise<void> => {
  const { email, password, firstName, lastName, phone, popiaConsent } = req.body;

  if (!email || !password || !firstName || !lastName) {
    res.status(400).json({ error: "firstName, lastName, email, and password are required" });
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

  const parsedEmail = insertUserSchema.shape.email.safeParse(email);
  if (!parsedEmail.success) {
    res.status(400).json({ error: "A valid email address is required" });
    return;
  }
  const normalizedEmail = parsedEmail.data;
  const [existing] = await db
    .select({ id: usersTable.id })
    .from(usersTable)
    .where(sql`lower(trim(${usersTable.email})) = ${normalizedEmail}`);
  if (existing) {
    res.status(409).json({ error: "Email already registered" });
    return;
  }

  const passwordHash = await bcrypt.hash(password, 12);
  const token = crypto.randomUUID() + "-" + crypto.randomUUID();
  const expiresAt = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000);
  let registrationResult: { user: typeof usersTable.$inferSelect; linkedInvites: number };
  try {
    registrationResult = await db.transaction(async (tx) => {
      const [user] = await tx.insert(usersTable).values({
        email: normalizedEmail,
        passwordHash,
        firstName,
        lastName,
        phone: phone ?? null,
        role: "individual",
        capabilities: ["buyer"],
        popiaConsentAt: new Date(),
      }).returning();

      await tx.insert(sessionsTable).values({ userId: user.id, token, expiresAt });

      // Link pending invites and backfill notifications in the same transaction
      // as the account and session, so an interrupted signup can be retried.
      const pendingInvites = await tx
        .select()
        .from(casePartiesTable)
        .where(
          and(
            sql`lower(trim(${casePartiesTable.email})) = ${user.email}`,
            eq(casePartiesTable.status, "invited"),
          )
        );

      let linkedInvites = 0;
      for (const invite of pendingInvites) {
        const [activatedInvite] = await tx
          .update(casePartiesTable)
          .set({ userId: user.id, status: "active" })
          .where(
            and(
              eq(casePartiesTable.id, invite.id),
              eq(casePartiesTable.status, "invited"),
            ),
          )
          .returning({ id: casePartiesTable.id });

        if (!activatedInvite) continue;
        linkedInvites += 1;

        await tx.insert(notificationsTable).values({
          userId: user.id,
          type: "milestone" as const,
          title: "You have been added to a case",
          message: `You have been added as ${invite.role.replace(/_/g, " ")} to a property transaction case.`,
          caseId: invite.caseId,
          actionUrl: `/cases/${invite.caseId}`,
        });

        const pendingLaneTasks = await tx
          .select()
          .from(caseTasksTable)
          .where(
            and(
              eq(caseTasksTable.caseId, invite.caseId),
              eq(caseTasksTable.lane, invite.role as any),
              inArray(caseTasksTable.status, ["pending", "in_progress"]),
            )
          );

        for (const task of pendingLaneTasks) {
          await tx.insert(notificationsTable).values({
            userId: user.id,
            type: "task_assigned" as const,
            title: `Action required: ${task.title}`,
            message: task.description ?? `You have a task assigned to you on this case.`,
            caseId: invite.caseId,
            actionUrl: `/cases/${invite.caseId}`,
          });
        }
      }

      return { user, linkedInvites };
    });
  } catch (error) {
    // The pre-check is only an optimization; the unique constraint resolves
    // simultaneous registrations authoritatively.
    if (isUniqueViolation(error)) {
      res.status(409).json({ error: "Email already registered" });
      return;
    }
    req.log.error({ err: error }, "Registration transaction failed");
    res.status(503).json({
      code: "REGISTRATION_RETRYABLE",
      error: "Your account was not created. Please try signing up again.",
    });
    return;
  }

  const { user, linkedInvites } = registrationResult;
  req.log.info({ userId: user.id, linkedInvites }, "User registered");
  res.status(201).json({ user: formatUser(user), token });
});

// POST /auth/login
router.post("/auth/login", async (req, res): Promise<void> => {
  const { email, password } = req.body;
  if (!email || !password) {
    res.status(400).json({ error: "Email and password required" });
    return;
  }

  const normalizedEmail = canonicalEmail(email);
  const [user] = await db
    .select()
    .from(usersTable)
    .where(sql`lower(trim(${usersTable.email})) = ${normalizedEmail}`);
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
