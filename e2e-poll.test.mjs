import assert from "node:assert/strict";
import { afterEach, test } from "node:test";

import { pollUntil } from "./e2e-poll.mjs";

const originalConsoleLog = console.log;

afterEach(() => {
  console.log = originalConsoleLog;
});

test("reports elapsed time when a poll succeeds", async () => {
  const messages = [];
  console.log = message => messages.push(message);
  let attempts = 0;

  const result = await pollUntil(() => ++attempts === 2, 100, 10, "approval");

  assert.equal(result, true);
  assert.equal(messages.length, 1);
  assert.match(messages[0], /^\s+⏱ approval resolved in \d+(?:\.\d)? s$/);
});

test("warns with elapsed time and returns false when a poll times out", async () => {
  const messages = [];
  console.log = message => messages.push(message);

  const result = await pollUntil(() => false, 20, 5, "approval");

  assert.equal(result, false);
  assert.equal(messages.length, 1);
  assert.match(messages[0], /^\s+⚠️ approval timed out after \d+(?:\.\d)? s$/);
});

test("preserves the original error when a polling callback throws", async () => {
  const error = new Error("approval service unavailable");

  await assert.rejects(
    pollUntil(() => {
      throw error;
    }, 100, 10, "approval"),
    caught => caught === error,
  );
});