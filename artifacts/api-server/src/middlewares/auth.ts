import { type Request, type Response, type NextFunction } from "express";
import { db, sessionsTable, usersTable } from "@workspace/db";
import { eq, and, gt } from "drizzle-orm";

export interface AuthRequest extends Request {
  userId?: string;
  userRole?: string;
  /** Authoritative capability set — use this for access control, not userRole */
  userCapabilities?: string[];
  userTier?: number;
}

async function resolveUser(token: string) {
  const [session] = await db
    .select({ userId: sessionsTable.userId, expiresAt: sessionsTable.expiresAt })
    .from(sessionsTable)
    .where(and(eq(sessionsTable.token, token), gt(sessionsTable.expiresAt, new Date())));
  if (!session) return null;

  const [user] = await db
    .select({
      id: usersTable.id,
      role: usersTable.role,
      capabilities: usersTable.capabilities,
      verificationTier: usersTable.verificationTier,
    })
    .from(usersTable)
    .where(eq(usersTable.id, session.userId));
  return user ?? null;
}

export async function requireAuth(req: AuthRequest, res: Response, next: NextFunction): Promise<void> {
  const authHeader = req.headers.authorization;
  if (!authHeader?.startsWith("Bearer ")) {
    res.status(401).json({ error: "Authentication required" });
    return;
  }
  const user = await resolveUser(authHeader.slice(7));
  if (!user) {
    res.status(401).json({ error: "Invalid or expired session" });
    return;
  }
  req.userId = user.id;
  req.userRole = user.role;
  req.userCapabilities = user.capabilities ?? ["buyer"];
  req.userTier = user.verificationTier;
  next();
}

export async function optionalAuth(req: AuthRequest, _res: Response, next: NextFunction): Promise<void> {
  const authHeader = req.headers.authorization;
  if (authHeader?.startsWith("Bearer ")) {
    const user = await resolveUser(authHeader.slice(7));
    if (user) {
      req.userId = user.id;
      req.userRole = user.role;
      req.userCapabilities = user.capabilities ?? ["buyer"];
      req.userTier = user.verificationTier;
    }
  }
  next();
}
