import { useState } from "react";
import { useAuth } from "./use-auth";

export type AddableCapability = "seller" | "transfer_attorney" | "bond_attorney" | "bond_originator";

/**
 * Hook for adding a capability to the current user's account.
 *
 * Usage:
 *   const { addCapability, isPending } = useAddCapability();
 *   await addCapability("seller");
 */
export function useAddCapability() {
  const { refetchUser } = useAuth();
  const [isPending, setIsPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function addCapability(
    capability: AddableCapability,
    opts?: { firmName?: string }
  ): Promise<{ ok: boolean; error?: string }> {
    setIsPending(true);
    setError(null);
    try {
      const token = localStorage.getItem("transactahome_token");
      const res = await fetch("/api/users/me/capabilities", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({ capability, ...opts }),
      });
      const data = await res.json();
      if (!res.ok) {
        const msg = data?.error ?? "Failed to add capability";
        setError(msg);
        return { ok: false, error: msg };
      }
      // Re-fetch user so capabilities are up to date in context
      refetchUser();
      return { ok: true };
    } catch (e: any) {
      const msg = e?.message ?? "Network error";
      setError(msg);
      return { ok: false, error: msg };
    } finally {
      setIsPending(false);
    }
  }

  return { addCapability, isPending, error };
}
