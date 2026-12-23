/**
 * Public contact form. Stores submissions in contact_messages for the
 * operations team to review — no email provider is wired up yet.
 */
import { Router, type IRouter } from "express";
import { db, contactMessagesTable } from "@workspace/db";
import { sql } from "drizzle-orm";

const router: IRouter = Router();

const MAX_NAME = 120;
const MAX_EMAIL = 254;
const MAX_SUBJECT = 200;
const MAX_MESSAGE = 5_000;
/** Cheap flood guard: cap submissions per email address per hour. */
const MAX_PER_EMAIL_PER_HOUR = 5;

router.post("/contact", async (req, res) => {
  const { name, email, subject, message } = (req.body ?? {}) as Record<string, unknown>;

  const trimmed = {
    name: typeof name === "string" ? name.trim() : "",
    email: typeof email === "string" ? email.trim().toLowerCase() : "",
    subject: typeof subject === "string" ? subject.trim() : "",
    message: typeof message === "string" ? message.trim() : "",
  };

  if (!trimmed.name || !trimmed.email || !trimmed.subject || !trimmed.message) {
    res.status(400).json({ error: "Please fill in your name, email, subject and message." });
    return;
  }
  if (
    trimmed.name.length > MAX_NAME ||
    trimmed.email.length > MAX_EMAIL ||
    trimmed.subject.length > MAX_SUBJECT ||
    trimmed.message.length > MAX_MESSAGE
  ) {
    res.status(400).json({ error: "One of the fields is too long." });
    return;
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed.email)) {
    res.status(400).json({ error: "Please enter a valid email address." });
    return;
  }

  const recent = await db.execute(sql`
    SELECT count(*)::int AS n FROM contact_messages
    WHERE email = ${trimmed.email} AND created_at > now() - interval '1 hour'
  `);
  if (((recent.rows[0] as { n: number } | undefined)?.n ?? 0) >= MAX_PER_EMAIL_PER_HOUR) {
    res.status(429).json({ error: "Too many messages from this address — please try again later." });
    return;
  }

  await db.insert(contactMessagesTable).values(trimmed);
  res.status(201).json({ ok: true });
});

export default router;
