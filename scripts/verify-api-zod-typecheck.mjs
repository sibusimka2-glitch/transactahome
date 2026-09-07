import { execFile } from "node:child_process";
import {
  copyFile,
  cp,
  mkdtemp,
  mkdir,
  readFile,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);
const workspaceRoot = fileURLToPath(new URL("../", import.meta.url));
const originalSchema = '"status": zod.string()';
const incompatibleSchema =
  '"status": zod.number().describe("intentional typecheck regression")';
const expectedDiagnostic = /Type 'number' is not assignable to type 'string'/;

async function runApiTypecheck(cwd) {
  return execFileAsync(
    "pnpm",
    ["--filter", "@workspace/api-server", "run", "typecheck"],
    { cwd, encoding: "utf8" },
  );
}

async function createIsolatedWorkspace() {
  const isolatedRoot = await mkdtemp(join(tmpdir(), "api-zod-typecheck-"));
  const directories = ["artifacts/api-server", "lib/api-zod", "lib/db"];
  const files = [
    "package.json",
    "pnpm-lock.yaml",
    "pnpm-workspace.yaml",
    "tsconfig.base.json",
  ];

  for (const relativePath of directories) {
    await cp(
      join(workspaceRoot, relativePath),
      join(isolatedRoot, relativePath),
      { recursive: true, verbatimSymlinks: true },
    );
  }
  for (const relativePath of files) {
    const destination = join(isolatedRoot, relativePath);
    await copyFile(join(workspaceRoot, relativePath), destination);
  }
  await symlink(join(workspaceRoot, "node_modules"), join(isolatedRoot, "node_modules"), "dir");

  const apiSourceRoot = join(isolatedRoot, "artifacts/api-server/src");
  await rm(apiSourceRoot, { recursive: true, force: true });
  await mkdir(apiSourceRoot, { recursive: true });
  await writeFile(
    join(apiSourceRoot, "schema-contract.ts"),
    [
      'import { HealthCheckResponse } from "@workspace/api-zod";',
      "",
      'const response: { status: string } = HealthCheckResponse.parse({ status: "ok" });',
      "void response;",
      "",
    ].join("\n"),
  );

  return isolatedRoot;
}

const isolatedRoot = await createIsolatedWorkspace();
const sourcePath = join(isolatedRoot, "lib/api-zod/src/generated/api.ts");
const declarationPath = join(isolatedRoot, "lib/api-zod/dist/generated/api.d.ts");

try {
  const originalSource = await readFile(sourcePath, "utf8");
  if (!originalSource.includes(originalSchema)) {
    throw new Error(`Expected health schema marker was not found: ${originalSchema}`);
  }

  await runApiTypecheck(isolatedRoot);

  const baselineDeclaration = await readFile(declarationPath, "utf8");
  if (!baselineDeclaration.includes("status: zod.ZodString")) {
    throw new Error("Clean api-zod declaration does not contain the expected string status");
  }

  await writeFile(
    sourcePath,
    originalSource.replace(originalSchema, incompatibleSchema),
  );

  const staleDeclaration = await readFile(declarationPath, "utf8");
  if (staleDeclaration !== baselineDeclaration) {
    throw new Error("api-zod declaration changed before the API typecheck ran");
  }

  try {
    await runApiTypecheck(isolatedRoot);
    throw new Error(
      "API typecheck unexpectedly passed after the generated health schema became incompatible",
    );
  } catch (error) {
    if (error.code === undefined) {
      throw error;
    }

    const output = `${error.stdout ?? ""}\n${error.stderr ?? ""}`;
    if (!expectedDiagnostic.test(output)) {
      throw new Error(
        `API typecheck failed without the expected schema diagnostic:\n${output}`,
      );
    }
  }

  console.log(
    "Verified: the API typecheck rebuilt stale api-zod declarations and caught the incompatible schema.",
  );
} finally {
  await rm(isolatedRoot, { recursive: true, force: true });
}