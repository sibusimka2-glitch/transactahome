import { readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";

const target = resolve(import.meta.dirname, "../api-zod/src/index.ts");

await writeFile(
  target,
  [
    'export * from "./generated/api";',
    "// Generated TypeScript models share some names with Zod schemas, so expose them as a namespace.",
    'export * as ApiTypes from "./generated/types";',
    "",
  ].join("\n"),
);

for (const generated of [
  resolve(import.meta.dirname, "../api-client-react/src/generated/api.schemas.ts"),
  resolve(import.meta.dirname, "../api-client-react/src/generated/api.ts"),
  resolve(import.meta.dirname, "../api-zod/src/generated/api.ts"),
]) {
  const contents = await readFile(generated, "utf8");
  await writeFile(generated, `${contents.trimEnd()}\n`);
}