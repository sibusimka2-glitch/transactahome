import { usersTable } from "@workspace/db";

// Format a user object for API response (strip sensitive fields)
export function formatUser(user: typeof usersTable.$inferSelect) {
  return {
    id: user.id,
    email: user.email,
    firstName: user.firstName,
    lastName: user.lastName,
    phone: user.phone ?? null,
    role: user.role,
    /** Authoritative capability set — the frontend should use this for mode/access checks */
    capabilities: user.capabilities ?? ["buyer"],
    verificationTier: user.verificationTier,
    emailVerified: user.emailVerified,
    phoneVerified: user.phoneVerified,
    popiaConsentAt: user.popiaConsentAt?.toISOString() ?? null,
    avatarUrl: user.avatarUrl ?? null,
    createdAt: user.createdAt.toISOString(),
  };
}
