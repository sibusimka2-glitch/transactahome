import { Router, type IRouter } from "express";
import { db, notificationsTable } from "@workspace/db";
import { eq, and, sql } from "drizzle-orm";
import { requireAuth, type AuthRequest } from "../middlewares/auth";

const router: IRouter = Router();

// GET /notifications
router.get("/notifications", requireAuth, async (req: AuthRequest, res): Promise<void> => {
  const { unreadOnly } = req.query as Record<string, string>;
  const conditions = [eq(notificationsTable.userId, req.userId!)];
  if (unreadOnly === "true") conditions.push(eq(notificationsTable.read, false));

  const notes = await db.select().from(notificationsTable)
    .where(and(...conditions))
    .orderBy(sql`${notificationsTable.createdAt} DESC`)
    .limit(50);

  res.json(notes.map(n => ({
    id: n.id,
    type: n.type,
    title: n.title,
    message: n.message,
    read: n.read,
    caseId: n.caseId ?? null,
    listingId: n.listingId ?? null,
    actionUrl: n.actionUrl ?? null,
    createdAt: n.createdAt.toISOString(),
  })));
});

// PATCH /notifications/read-all
router.patch("/notifications/read-all", requireAuth, async (req: AuthRequest, res): Promise<void> => {
  await db.update(notificationsTable).set({ read: true }).where(eq(notificationsTable.userId, req.userId!));
  res.json({ success: true, message: "All notifications marked as read" });
});

// PATCH /notifications/:notificationId/read
router.patch("/notifications/:notificationId/read", requireAuth, async (req: AuthRequest, res): Promise<void> => {
  const notificationId = Array.isArray(req.params.notificationId) ? req.params.notificationId[0] : req.params.notificationId;
  await db.update(notificationsTable).set({ read: true })
    .where(and(eq(notificationsTable.id, notificationId), eq(notificationsTable.userId, req.userId!)));
  res.json({ success: true, message: "Notification marked as read" });
});

export default router;
