---
name: Orval Zod barrel
description: Why API Zod generation needs to restore its package barrel after generation
---

Orval split-mode Zod generation rewrites the workspace-level package barrel and adds wildcard exports for both runtime schemas and generated TypeScript types. Keep the public package contract schema-only so duplicate schema/model names cannot collide.

**Why:** Runtime schemas and TypeScript models can legitimately share names such as `AddCapabilityBody`; wildcard-exporting both makes TypeScript reject the package before server routes can be checked.

**How to apply:** Preserve the inline post-generation hook whenever changing API generation. Verify changes by running the normal codegen command, not only by compiling an already-generated tree.