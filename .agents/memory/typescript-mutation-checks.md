---
name: TypeScript mutation checks
description: Constraints for reliable regression checks that deliberately mutate TypeScript sources.
---

Run deliberate source-mutation checks in a unique temporary workspace rather than the shared checkout. Preserve relative workspace symlinks verbatim when copying packages, and make the mutation change file size or otherwise force a freshness change.

**Why:** In-place mutation can corrupt the checkout if a validation process is terminated or runs concurrently. Node's default recursive-copy behavior can resolve package symlinks back to the original workspace, defeating isolation. TypeScript incremental builds can also miss an immediate same-size replacement when copied timestamps are indistinguishable.

**How to apply:** For negative compile checks, copy only the required workspace packages and root configs, link the shared dependency store read-only, mutate inside the temporary root, and remove that root in cleanup. Verify shared source and declaration hashes remain unchanged.