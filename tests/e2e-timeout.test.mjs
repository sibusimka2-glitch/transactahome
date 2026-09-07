import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import test from "node:test";

test("E2E runner reports its overall timeout and exits unsuccessfully", () => {
  const configuredLimit = "1";
  const result = spawnSync(process.execPath, ["e2e-verify.mjs"], {
    cwd: new URL("..", import.meta.url),
    encoding: "utf8",
    env: {
      ...process.env,
      E2E_TIMEOUT_MS: configuredLimit,
    },
    timeout: 5000,
  });

  assert.equal(result.error, undefined, result.error?.message);
  assert.equal(result.signal, null, `runner was killed by ${result.signal}`);
  assert.equal(result.status, 1);

  const output = `${result.stdout}\n${result.stderr}`;
  assert.match(output, /E2E RUN TIMED OUT/);
  assert.match(output, new RegExp(`Limit: ${configuredLimit} ms`));
  assert.match(output, /Last step: creating the E2E log marker/);
});