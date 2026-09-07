import { useMutation } from "@tanstack/react-query";
import type { UseMutationOptions, UseMutationResult } from "@tanstack/react-query";
import { customFetch } from "./custom-fetch";

export * from "./generated/api";
export * from "./generated/api.schemas";
export { setBaseUrl, setAuthTokenGetter } from "./custom-fetch";
export type { AuthTokenGetter } from "./custom-fetch";

// ─── Case archive hooks (not in generated client) ────────────────────────────

export const archiveCase = (caseId: string): Promise<{ caseId: string; archived: boolean }> =>
  customFetch(`/api/cases/${caseId}/archive`, { method: "POST" });

export const unarchiveCase = (caseId: string): Promise<{ caseId: string; archived: boolean }> =>
  customFetch(`/api/cases/${caseId}/archive`, { method: "DELETE" });

export function useArchiveCase(
  options?: UseMutationOptions<{ caseId: string; archived: boolean }, unknown, { caseId: string }>
): UseMutationResult<{ caseId: string; archived: boolean }, unknown, { caseId: string }> {
  return useMutation({ mutationFn: ({ caseId }) => archiveCase(caseId), ...options });
}

export function useUnarchiveCase(
  options?: UseMutationOptions<{ caseId: string; archived: boolean }, unknown, { caseId: string }>
): UseMutationResult<{ caseId: string; archived: boolean }, unknown, { caseId: string }> {
  return useMutation({ mutationFn: ({ caseId }) => unarchiveCase(caseId), ...options });
}
export * from './generated/api';
export * from './generated/api.schemas';
