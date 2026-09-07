export * from "./generated/api";
// Re-export orval-generated TypeScript types under a namespace to avoid
// name collisions with the Zod schemas above (both export e.g. AddCapabilityBody).
export * as ApiTypes from "./generated/types";
