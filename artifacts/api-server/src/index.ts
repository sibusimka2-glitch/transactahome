import app from "./app";
import { logger } from "./lib/logger";
import { ensureTables } from "./lib/ensure-tables";
import { runGlobalEscalationChaser } from "./services/deadline-chaser";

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

// Ensure raw-SQL tables (bond marketplace, clearances) exist on every startup
ensureTables().catch(err => {
  logger.warn({ err }, "Could not ensure auxiliary tables (non-fatal)");
});

app.listen(port, (err) => {
  if (err) {
    logger.error({ err }, "Error listening on port");
    process.exit(1);
  }

  logger.info({ port }, "Server listening");

  // Run global SLA escalation chaser every 5 minutes
  setInterval(() => runGlobalEscalationChaser().catch(err => logger.warn({ err }, "Escalation chaser error")), 5 * 60 * 1000);
});
