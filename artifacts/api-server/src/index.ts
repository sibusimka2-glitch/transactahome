import app from "./app";
import { logger } from "./lib/logger";
import { ensureTables } from "./lib/ensure-tables";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { db } from "@workspace/db";
import {
  ESCALATION_CHASER_REPEATED_SKIP_THRESHOLD,
  ESCALATION_CHASER_SCHEDULE_INTERVAL_MS,
  INVALID_CHASER_TIMING_ENVIRONMENT_VARIABLES,
  createScheduledChaserContentionTracker,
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
// Production bootstrap: apply committed SQL migrations to a fresh database
// before ensureTables runs its incremental DDL. Dev environments use
// `drizzle-kit push` instead and leave MIGRATIONS_DIR unset.
const migrationsFolder = process.env["MIGRATIONS_DIR"];
const bootstrap = migrationsFolder
  ? migrate(db, { migrationsFolder }).then(() => ensureTables())
  : ensureTables();

bootstrap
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

      const scheduledChaserContention = createScheduledChaserContentionTracker();
      const runScheduledChaser = () => runGlobalEscalationChaserIfIdle()
        .then(run => {
          if (!run.ran) {
            logger.info(
              { reason: "process_lock_active" },
              "Scheduled escalation chaser skipped because another local run is active",
            );
            return;
          }

          const contention = scheduledChaserContention.record(run.result);
          if (!contention) return;

          const logContext = {
            ...contention,
            reason: "database_advisory_lock_active",
            repeatedSkipThreshold: ESCALATION_CHASER_REPEATED_SKIP_THRESHOLD,
          };
          if (contention.consecutiveSkips >= ESCALATION_CHASER_REPEATED_SKIP_THRESHOLD) {
            logger.warn(
              logContext,
              "Scheduled escalation chaser repeatedly skipped because another instance holds the database lock",
            );
          } else {
            logger.info(
              logContext,
              "Scheduled escalation chaser skipped because another instance holds the database lock",
            );
          }
        })
        .catch(err => logger.warn({ err }, "Escalation chaser error"));

      // Run global SLA escalation chaser every 5 minutes.
      setInterval(
        () => void runScheduledChaser(),
        ESCALATION_CHASER_SCHEDULE_INTERVAL_MS,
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
