/**
 * Polls fn() every intervalMs until it returns truthy or timeoutMs elapses.
 * Returns true if fn() succeeded within the timeout, false otherwise.
 */
export async function pollUntil(fn, timeoutMs = 10000, intervalMs = 500, label = "poll") {
  const startedAt = Date.now();
  const deadline = startedAt + timeoutMs;
  while (Date.now() < deadline) {
    if (await fn()) {
      const elapsedSeconds = ((Date.now() - startedAt) / 1000).toFixed(1).replace(/\.0$/, "");
      console.log(`   ⏱ ${label} resolved in ${elapsedSeconds} s`);
      return true;
    }
    await new Promise(r => setTimeout(r, intervalMs));
  }
  const elapsedSeconds = ((Date.now() - startedAt) / 1000).toFixed(1).replace(/\.0$/, "");
  console.log(`   ⚠️ ${label} timed out after ${elapsedSeconds} s`);
  return false;
}