import app from "./app";
import { logger } from "./lib/logger";
import { ensureTables } from "./lib/ensure-tables";
import {
  INVALID_CHASER_TIMING_ENVIRONMENT_VARIABLES,
  runGlobalEscalationChaserIfIdle,
} from "./services/deadline-chaser";
import {
  ARCHIVE_CLEANUP_INTERVAL_MS,
  cleanupExpiredCaseArchives,
} from "./services/archive-retention";
import { createClause72RecoveryMonitor } from "./services/clause-72-resolver";
import { recoverInterruptedLenderRetries } from "./routes/bond";

const rawPort = process.env["PORT"];

if (!rawPort) {
  throw new Error(
    "PORT environment variable is required but was not provided.",
  );
}

const port = Number(rawPort);

if (Number.isNaN(port) || port <= 0) {
  throw new Error(`Invalid PORT value: "${rawPort}"`);
}

if (INVALID_CHASER_TIMING_ENVIRONMENT_VARIABLES.length > 0) {
  logger.warn(
    { environmentVariables: INVALID_CHASER_TIMING_ENVIRONMENT_VARIABLES },
    "Invalid chaser timing settings ignored; using default values",
  );
}

// Ensure DB schema additions exist before accepting requests.
// Awaited so that the partial unique index on case_tasks is guaranteed to be in
// place before any route that calls createStageTasks can be reached.
ensureTables()
  .then(() => {
    app.listen(port, (err) => {
      if (err) {
        logger.error({ err }, "Error listening on port");
        process.exit(1);
      }

      logger.info({ port }, "Server listening");

      recoverInterruptedLenderRetries()
        .then(recovered => logger.info({ recovered }, "Interrupted lender retries recovered"))
        .catch(err => logger.warn({ err }, "Interrupted lender retry recovery error"));

      // Run global SLA escalation chaser every 5 minutes
      setInterval(
        () => runGlobalEscalationChaserIfIdle()
          .then(result => {
            if (!result.ran) logger.info("Escalation chaser skipped because another run is active");
          })
          .catch(err => logger.warn({ err }, "Escalation chaser error")),
        5 * 60 * 1000,
      );

      const runArchiveCleanup = () => cleanupExpiredCaseArchives()
        .then(deleted => logger.info({ deleted }, "Case archive retention cleanup complete"))
        .catch(err => logger.warn({ err }, "Case archive retention cleanup error"));
      // Clean once after startup, then daily. The DELETE predicate is
      // idempotent, so restarts and overlapping schedules are safe.
      void runArchiveCleanup();
      setInterval(runArchiveCleanup, ARCHIVE_CLEANUP_INTERVAL_MS);
      const clause72RecoveryMonitor = createClause72RecoveryMonitor();
      setInterval(() => void clause72RecoveryMonitor.runTimer(), 60 * 1000);
      void clause72RecoveryMonitor.runStartup();
    });
  })
  .catch(err => {
    logger.error({ err }, "Fatal startup error: could not ensure DB schema. Exiting.");
    process.exit(1);
  });
