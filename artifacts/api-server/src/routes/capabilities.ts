import { Router, type IRouter } from "express";
import { db, usersTable } from "@workspace/db";
import { eq, sql } from "drizzle-orm";
import { type AuthRequest, requireAuth } from "../middlewares/auth";
import { formatUser } from "../lib/format";

const router: IRouter = Router();

const ADDABLE_CAPABILITIES = ["seller", "transfer_attorney", "bond_attorney", "bond_originator"] as const;
type AddableCapability = (typeof ADDABLE_CAPABILITIES)[number];
const PROFESSIONAL_CAPS = new Set<AddableCapability>(["transfer_attorney", "bond_attorney", "bond_originator"]);

/**
 * POST /users/me/capabilities
 * Add a capability to the current user's account.
 *
 * Body: { capability: AddableCapability, firmName?: string }
 *
 * - "seller" can always be added (no extra info required).
 * - Professional capabilities require firmName.
 * - Idempotent: adding an already-held capability is a no-op (200).
 */
router.post("/users/me/capabilities", requireAuth, async (req: AuthRequest, res): Promise<void> => {
  const { capability, firmName } = req.body as { capability?: string; firmName?: string };

  if (!capability || !(ADDABLE_CAPABILITIES as readonly string[]).includes(capability)) {
    res.status(400).json({ error: `capability must be one of: ${ADDABLE_CAPABILITIES.join(", ")}` });
    return;
  }

  const cap = capability as AddableCapability;

  if (PROFESSIONAL_CAPS.has(cap) && !firmName?.trim()) {
    res.status(400).json({ error: "firmName is required to add a professional capability" });
    return;
  }

  // Idempotent: already have it
  if (req.userCapabilities?.includes(cap)) {
    const [user] = await db.select().from(usersTable).where(eq(usersTable.id, req.userId!));
    res.json({ user: formatUser(user) });
    return;
  }

  // For professional capabilities, also update the display role if the account is still "individual"
  if (PROFESSIONAL_CAPS.has(cap)) {
    await db.execute(sql`
      UPDATE users
      SET
        capabilities = array_append(capabilities, ${cap}::text),
        role = CASE WHEN role = 'individual' THEN ${cap}::text ELSE role END,
        updated_at = NOW()
      WHERE id = ${req.userId!}::text
        AND NOT (${cap}::text = ANY(capabilities))
    `);
  } else {
    await db.execute(sql`
      UPDATE users
      SET
        capabilities = array_append(capabilities, ${cap}::text),
        updated_at = NOW()
      WHERE id = ${req.userId!}::text
        AND NOT (${cap}::text = ANY(capabilities))
    `);
  }

  const [user] = await db.select().from(usersTable).where(eq(usersTable.id, req.userId!));
  res.json({ user: formatUser(user) });
});

/**
 * GET /users/me/capabilities
 * Return the current user's capability set.
 */
router.get("/users/me/capabilities", requireAuth, async (req: AuthRequest, res): Promise<void> => {
  const [user] = await db.select({ capabilities: usersTable.capabilities }).from(usersTable).where(eq(usersTable.id, req.userId!));
  res.json({ capabilities: user?.capabilities ?? ["buyer"] });
});

export default router;
