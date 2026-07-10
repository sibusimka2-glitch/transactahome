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
    verificationTier: user.verificationTier,
    emailVerified: user.emailVerified,
    phoneVerified: user.phoneVerified,
    popiaConsentAt: user.popiaConsentAt?.toISOString() ?? null,
    avatarUrl: user.avatarUrl ?? null,
    createdAt: user.createdAt.toISOString(),
  };
}
