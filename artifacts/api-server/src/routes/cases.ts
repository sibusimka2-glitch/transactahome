import 
{
 Router, type IRouter, type NextFunction 
}
 from "express"
;
import multer from "multer";

import 
{
 db, casesTable, casePartiesTable, caseTasksTable, caseDocumentsTable, auditEventsTable, offersTable, listingsTable, mediaAssetsTable, usersTable, notificationsTable, clearanceRequestsTable, bondApplicationsTable, caseIssuesTable 
}
 from "@workspace/db"
;

import 
{
 eq, and, sql, inArray, ne, desc 
}
 from "drizzle-orm"
;

import 
{
 requireAuth, type AuthRequest 
}
 from "../middlewares/auth"
;
import { getBondDocumentRequirements, recheckBondApplicationDocuments } from "../services/bond-document-policy";

import path from "path"
;

import fs from "fs"
import { filePathFor, isPrivateUploadOwnedBy } from "../lib/upload-storage"
import { persistFileAt, ensureLocalFileAt, ensureLocalCopy } from "../lib/object-storage";
;

import 
{
 assembleAndDeliverFicaPacks 
}
 from "../services/fica-assembler"
;

import 
{
 checkAndChaseDeadlines 
}
 from "../services/deadline-chaser"
;

import 
{
 municipalityProvider 
}
 from "../services/municipality-provider"
;


const router: IRouter = Router()
;

const privateCaseDocumentDir = path.join(process.env.PRIVATE_OBJECT_DIR ?? process.cwd(), "case-documents");
fs.mkdirSync(privateCaseDocumentDir, { recursive: true });
const privateCaseDocumentUpload = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, callback) => callback(null, privateCaseDocumentDir),
    filename: (_req, file, callback) => callback(null, `${crypto.randomUUID()}${path.extname(file.originalname)}`),
  }),
  limits: { fileSize: 20 * 1024 * 1024 },
  fileFilter: (_req, file, callback) => {
    const allowed = ["image/jpeg", "image/png", "image/webp", "application/pdf"];
    if (allowed.includes(file.mimetype)) {
      callback(null, true);
    } else {
      callback(new Error("File type not allowed"));
    }
  },
});

/**
 * The case's own buyer and seller (via its accepted offer) are implicit
 * parties even when their case_parties rows are placeholders (userId null)
 * or absent entirely.
 */
async function getCasePrincipals(caseId: string): Promise<{ buyerId: string; sellerId: string } | null> {
  const [row] = await db
    .select({ buyerId: offersTable.buyerId, sellerId: offersTable.sellerId })
    .from(casesTable)
    .innerJoin(offersTable, eq(casesTable.offerId, offersTable.id))
    .where(eq(casesTable.id, caseId));
  return row ?? null;
}

function qrows(result: any): any[]
{
 return (result?.rows ?? []) as any[]
;
 
}


// ─── Helpers ──────────────────────────────────────────────────────────────────

function formatTask(t: typeof caseTasksTable.$inferSelect, allTasks?: (typeof caseTasksTable.$inferSelect)[]) 
{

  const deps = t.dependsOn ?? []
;

  const depTasks = allTasks?.filter(at => deps.includes(at.id)) ?? []
;

  const blockedBy = depTasks
    .filter(dt => dt.status !== "completed")
    .map(dt => (
{
 id: dt.id, title: dt.title, status: dt.status 
}
))
;

  let isBlocked = false
;

  if (deps.length > 0 && t.status === "pending" && allTasks) 
{

    // A task is blocked if any of its dependencies are not yet completed
    isBlocked = depTasks.some(dt => dt.status !== "completed")
;

  
}
 else 
{

    isBlocked = deps.length > 0 && t.status === "pending"
;

  
}

  return {

    id: t.id,
    caseId: t.caseId,
    title: t.title,
    description: t.description ?? null,
    assignedRole: t.assignedRole,
    assignedUserId: t.assignedUserId ?? null,
    status: t.status,
    lane: t.lane,
    notes: t.notes ?? null,
    dueDate: t.dueDate?.toISOString() ?? null,
    completedAt: t.completedAt?.toISOString() ?? null,
    dependsOn: deps,
    isBlocked,
    blockedBy: isBlocked ? blockedBy : [],
    blockedReason: isBlocked ? `Blocked by: ${blockedBy.map(dt => dt.title).join(", ")}` : null,
    createdAt: t.createdAt.toISOString(),
    targetDays: t.targetDays ?? null,
  
  };

}


const VALID_TASK_STATUSES = new Set(["pending", "in_progress", "waiting", "completed", "blocked", "cancelled", "rejected"])
;


type TaskAssignmentDb = Pick<typeof db, "select" | "update" | "insert">
;

async function assignPendingTasksToPartyWithDb(assignmentDb: TaskAssignmentDb, caseId: string, role: string, userId: string)
{

  const pendingLaneTasks = await assignmentDb.select().from(caseTasksTable).where(
    and(
      eq(caseTasksTable.caseId, caseId),
      eq(caseTasksTable.lane, role as any),
      inArray(caseTasksTable.status, ["pending", "in_progress"]),
    )
  )
;


  if (pendingLaneTasks.length > 0) 
{

    await assignmentDb.update(caseTasksTable)
      .set(
{
 assignedUserId: userId 
}
)
      .where(inArray(caseTasksTable.id, pendingLaneTasks.map(task => task.id)))
;

  
}


  const existingTaskNotifications = pendingLaneTasks.length > 0
    ? await assignmentDb.select(
{
 title: notificationsTable.title 
}
).from(notificationsTable).where(
        and(
          eq(notificationsTable.userId, userId),
          eq(notificationsTable.caseId, caseId),
          eq(notificationsTable.type, "task_assigned"),
          inArray(
            notificationsTable.title,
            pendingLaneTasks.map(task => `Action required: ${task.title}`),
          ),
        ),
      )
    : []
;

  const notifiedTitles = new Set(existingTaskNotifications.map(notification => notification.title))
;


  for (const task of pendingLaneTasks) 
{

    const title = `Action required: ${task.title}`
;

    if (notifiedTitles.has(title)) continue
;


    await assignmentDb.insert(notificationsTable).values(
{

      userId,
      type: "task_assigned" as const,
      title,
      message: task.description ?? "You have a task assigned to you on this case.",
      caseId,
      taskId: task.id,
      actionUrl: `/cases/${caseId}`,
    
}
).onConflictDoNothing()
;

    notifiedTitles.add(title)
;

  
}


  return pendingLaneTasks.length
;

}

export async function assignPendingTasksToParty(caseId: string, role: string, userId: string)
{
  return assignPendingTasksToPartyWithDb(db, caseId, role, userId)
;
}


// ─── GET /cases ───────────────────────────────────────────────────────────────

router.get("/cases", requireAuth, async (req: AuthRequest, res): Promise<void> => 
{

  const parties = await db.select(
{
 caseId: casePartiesTable.caseId 
}
).from(casePartiesTable).where(and(
    eq(casePartiesTable.userId, req.userId!),
    eq(casePartiesTable.status, "active"),
  ))
;

  const caseIds = parties.map(p => p.caseId)
;

  if (caseIds.length === 0) 
{
 res.json([])
;
 return
;
 
}


  const includeArchived = req.query.includeArchived === "true"
;


  // Fetch archived case IDs for this user
  const archivedRows = await db.execute(sql`
    SELECT case_id FROM case_archives WHERE user_id = ${req.userId!}
  `)
;

  const archivedCaseIds = new Set(qrows(archivedRows).map((r: any) => r.case_id as string))
;


  const cases = await db.select().from(casesTable).where(inArray(casesTable.id, caseIds)).orderBy(sql`${casesTable.updatedAt} DESC`)
;


  const result = await Promise.all(cases.map(async c => 
{

    const isArchived = archivedCaseIds.has(c.id)
;

    // Skip archived cases unless explicitly requested
    if (isArchived && !includeArchived) return null
;


    const [offer] = await db.select().from(offersTable).where(eq(offersTable.id, c.offerId))
;

    const [listing] = await db.select(
{
 suburb: listingsTable.suburb, coverPhotoUrl: listingsTable.coverPhotoUrl 
}
).from(listingsTable).where(eq(listingsTable.id, c.listingId))
;

    const myParty = await db.select(
{
 role: casePartiesTable.role 
}
).from(casePartiesTable).where(and(
      eq(casePartiesTable.caseId, c.id),
      eq(casePartiesTable.userId, req.userId!),
      eq(casePartiesTable.status, "active"),
    ))
;

    const myRole = myParty[0]?.role ?? req.userRole ?? ""
;

    // For pros, count only tasks in their lane; admins and sellers/buyers see their own lane tasks.
    const pendingTasks = req.userRole === "admin"
      ? await db.select(
{
 count: sql<number>`count(*)` 
}
).from(caseTasksTable).where(and(eq(caseTasksTable.caseId, c.id), sql`${caseTasksTable.status} IN ('pending', 'in_progress')`))
      : await db.select(
{
 count: sql<number>`count(*)` 
}
).from(caseTasksTable).where(and(eq(caseTasksTable.caseId, c.id), eq(caseTasksTable.lane, myRole as any), sql`${caseTasksTable.status} IN ('pending', 'in_progress')`))
;

    return {

      id: c.id,
      listingId: c.listingId,
      listingSuburb: listing?.suburb ?? "",
      listingCoverPhotoUrl: listing?.coverPhotoUrl ?? null,
      status: c.status,
      stage: c.stage,
      offerId: c.offerId,
      offerPrice: offer?.offerPrice ?? 0,
      myRole: myParty[0]?.role ?? req.userRole ?? "buyer",
      pendingTaskCount: Number(pendingTasks[0]?.count ?? 0),
      bondApplicationStatus: c.bondApplicationStatus,
      healthStatus: c.healthStatus,
      isArchived,
      createdAt: c.createdAt.toISOString(),
      updatedAt: c.updatedAt.toISOString(),
    
    };

  
}
))
;

  res.json(result.filter(Boolean))
;

}
)
;


// ─── GET /cases/:caseId ───────────────────────────────────────────────────────

router.get("/cases/:caseId", requireAuth, async (req: AuthRequest, res): Promise<void> => 
{

  const caseId = Array.isArray(req.params.caseId) ? req.params.caseId[0] : req.params.caseId
;

  const [txCase] = await db.select().from(casesTable).where(eq(casesTable.id, caseId))
;

  if (!txCase) 
{
 res.status(404).json(
{
 error: "Case not found" 
}
)
;
 return
;
 
}


  const [party] = await db.select().from(casePartiesTable).where(and(eq(casePartiesTable.caseId, caseId), eq(casePartiesTable.userId, req.userId!), eq(casePartiesTable.status, "active")));

  let isPrincipal = false;
  if (!party) {
    const principals = await getCasePrincipals(caseId);
    isPrincipal = !!principals && (principals.buyerId === req.userId! || principals.sellerId === req.userId!);
  }

  if (!party && !isPrincipal && req.userRole !== "admin") {
    res.status(403).json({ error: "Access denied" });
    return;
  }

  // Check whether this user has archived the case
  const archivedRows = await db.execute(sql`
    SELECT 1 FROM case_archives WHERE case_id = ${caseId} AND user_id = ${req.userId!}
  `)
;

  const isArchived = qrows(archivedRows).length > 0
;


  const [offer] = await db.select().from(offersTable).where(eq(offersTable.id, txCase.offerId))
;

  const [listing] = await db.select().from(listingsTable).where(eq(listingsTable.id, txCase.listingId))
;

  const parties = await db.select().from(casePartiesTable).where(eq(casePartiesTable.caseId, caseId))
;

  const tasks = await db.select().from(caseTasksTable).where(eq(caseTasksTable.caseId, caseId)).orderBy(caseTasksTable.createdAt)
;

  const [bondApplication] = await db.select(
{

    originationMode: bondApplicationsTable.originationMode,
    escalationStatus: bondApplicationsTable.escalationStatus,
    complexityReasons: bondApplicationsTable.complexityReasons,
  
}
).from(bondApplicationsTable)
    .where(eq(bondApplicationsTable.caseId, caseId))
    .orderBy(sql`${bondApplicationsTable.createdAt} DESC`)
    .limit(1)
;


  const formatOfferFull = (o: typeof offersTable.$inferSelect) => (
{

    id: o.id, listingId: o.listingId, caseId: o.caseId ?? null,
    buyerId: o.buyerId, sellerId: o.sellerId, parentOfferId: o.parentOfferId ?? null,
    version: o.version, status: o.status, offerPrice: o.offerPrice, depositAmount: o.depositAmount,
    financeType: o.financeType, bondAmount: o.bondAmount ?? null, occupationDate: o.occupationDate,
    occupationalRent: o.occupationalRent ?? null, suspensiveConditions: o.suspensiveConditions ?? null,
    fixturesList: o.fixturesList ?? null, has72HourClause: o.has72HourClause,
    signedDocumentUrl: o.signedDocumentUrl ?? null, declineReason: o.declineReason ?? null,
    createdAt: o.createdAt.toISOString(), updatedAt: o.updatedAt.toISOString(),
  
}
)
;


  res.json(
{

    id: txCase.id,
    listingId: txCase.listingId,
    offerId: txCase.offerId,
    currentOffer: offer ? formatOfferFull(offer) : null,
    status: txCase.status,
    stage: txCase.stage,
    bondApplicationStatus: txCase.bondApplicationStatus,
    bondOrigination: bondApplication ?? 
{

      originationMode: "app_led",
      escalationStatus: "not_escalated",
      complexityReasons: [],
    
}
,
    healthStatus: txCase.healthStatus,
    suspensiveDeadline: txCase.suspensiveDeadline ?? null,
    clause72ExpiresAt: txCase.clause72ExpiresAt?.toISOString() ?? null,
    clause72Resolution: txCase.clause72Resolution ?? null,
    isArchived,
    parties: parties.map(p => (
{

      role: p.role, userId: p.userId ?? null, name: p.name,
      email: p.email ?? null, status: p.status,
    
}
)),
    tasks: tasks.map(t => formatTask(t, tasks)),
    listing: listing ? 
{

      id: listing.id, status: listing.status, suburb: listing.suburb, city: listing.city,
      propertyType: listing.propertyType, beds: listing.beds, baths: listing.baths,
      garages: listing.garages, askingPrice: listing.askingPrice,
      coverPhotoUrl: listing.coverPhotoUrl ?? null, hasTour: listing.hasTour,
      erfSize: listing.erfSize ?? null, floorSize: listing.floorSize ?? null,
    
}
 : null,
    createdAt: txCase.createdAt.toISOString(),
    updatedAt: txCase.updatedAt.toISOString(),
  
}
)
;

}
)
;


// ─── GET /cases/:caseId/timeline ──────────────────────────────────────────────

router.get("/cases/:caseId/timeline", requireAuth, async (req: AuthRequest, res): Promise<void> => 
{

  const caseId = Array.isArray(req.params.caseId) ? req.params.caseId[0] : req.params.caseId
;

  const [party] = await db.select().from(casePartiesTable).where(and(eq(casePartiesTable.caseId, caseId), eq(casePartiesTable.userId, req.userId!), eq(casePartiesTable.status, "active")))
;

  if (!party && req.userRole !== "admin") 
{
 res.status(403).json(
{
 error: "Access denied" 
}
)
;
 return
;
 
}


  const events = await db.select().from(auditEventsTable).where(eq(auditEventsTable.caseId, caseId)).orderBy(sql`${auditEventsTable.createdAt} ASC`)
;

  const result = await Promise.all(events.map(async e => 
{

    const [creator] = await db.select(
{
 firstName: usersTable.firstName, lastName: usersTable.lastName 
}
).from(usersTable).where(eq(usersTable.id, e.createdBy))
;

    return {

      id: e.id, caseId: e.caseId, eventType: e.eventType, description: e.description,
      milestone: e.milestone, stage: e.stage ?? null, createdBy: e.createdBy,
      createdByName: creator ? `${creator.firstName} ${creator.lastName}` : null,
      metadata: e.metadata ?? null,
      createdAt: e.createdAt.toISOString(),
    
    };

  
}
))
;

  res.json(result)
;

}
)
;


// ─── GET /cases/:caseId/tasks ─────────────────────────────────────────────────

router.get("/cases/:caseId/tasks", requireAuth, async (req: AuthRequest, res): Promise<void> => 
{

  const caseId = Array.isArray(req.params.caseId) ? req.params.caseId[0] : req.params.caseId
;

  const [party] = await db.select().from(casePartiesTable).where(and(eq(casePartiesTable.caseId, caseId), eq(casePartiesTable.userId, req.userId!), eq(casePartiesTable.status, "active")));

  // The case's own buyer and seller are implicit parties even when their
  // case_parties rows are placeholders (userId null) or absent.
  let isPrincipal = false;
  if (!party) {
    const principals = await getCasePrincipals(caseId);
    isPrincipal = !!principals && (principals.buyerId === req.userId! || principals.sellerId === req.userId!);
  }

  if (!party && !isPrincipal && req.userRole !== "admin") {
    res.status(403).json({ error: "Access denied" });
    return;
  }

  const tasks = await db.select().from(caseTasksTable).where(eq(caseTasksTable.caseId, caseId)).orderBy(caseTasksTable.createdAt);

  res.json(tasks.map(t => formatTask(t, tasks)))
;

}
)
;


// ─── PATCH /cases/:caseId/tasks/:taskId ───────────────────────────────────────

router.patch("/cases/:caseId/tasks/:taskId", requireAuth, async (req: AuthRequest, res): Promise<void> => 
{

  const caseId = Array.isArray(req.params.caseId) ? req.params.caseId[0] : req.params.caseId
;

  const taskId = Array.isArray(req.params.taskId) ? req.params.taskId[0] : req.params.taskId
;


  // Must be a case party
  const [party] = await db.select().from(casePartiesTable).where(and(eq(casePartiesTable.caseId, caseId), eq(casePartiesTable.userId, req.userId!), eq(casePartiesTable.status, "active")))
;

  if (!party && req.userRole !== "admin") 
{
 res.status(403).json(
{
 error: "Access denied" 
}
)
;
 return
;
 
}


  // Fetch the task
  const [task] = await db.select().from(caseTasksTable).where(and(eq(caseTasksTable.id, taskId), eq(caseTasksTable.caseId, caseId)))
;

  if (!task) 
{
 res.status(404).json(
{
 error: "Task not found" 
}
)
;
 return
;
 
}


  // Cross-lane authorization: only the party whose role matches the task lane may update it
  if (req.userRole !== "admin") 
{

    const myRole = party?.role ?? req.userRole ?? ""
;

    if (task.lane !== myRole) 
{

      res.status(403).json(
{

        error: `This task belongs to the ${task.lane.replace(/_/g, " ")} lane. You (${myRole.replace(/_/g, " ")}) do not have permission to update it.`,
        taskLane: task.lane,
        yourRole: myRole,
      
}
)
;

      return
;

    
}

  
}


  const 
{
 status, notes 
}
 = req.body
;


  // Validate status enum
  if (status !== undefined && !VALID_TASK_STATUSES.has(status)) 
{

    res.status(400).json(
{

      error: `Invalid status "${status}". Must be one of: ${[...VALID_TASK_STATUSES].join(", ")}`,
    
}
)
;

    return
;

  
}


  // Completed tasks are terminal. Re-opening one without also reconciling its
  // dependency chain would leave downstream tasks incorrectly unblocked.
  if (task.status === "completed" && status !== undefined && status !== "completed") 
{

    res.status(409).json(
{

      error: "Completed tasks cannot be re-opened",
      currentStatus: task.status,
      requestedStatus: status,
    
}
)
;

    return
;

  
}


  // Block completing a task whose dependencies are not yet all completed
  if (status === "completed") 
{

    const deps = task.dependsOn ?? []
;

    if (deps.length > 0) 
{

      const allTasks = await db.select().from(caseTasksTable).where(eq(caseTasksTable.caseId, caseId))
;

      const depTasks = allTasks.filter(at => deps.includes(at.id))
;

      const stillBlocked = depTasks.some(dt => dt.status !== "completed")
;

      if (stillBlocked) 
{

        res.status(409).json(
{

          error: "Cannot complete this task: prerequisite tasks are not yet completed",
          blockedReason: "Waiting for prerequisite tasks to be completed",
          blockedBy: depTasks.filter(dt => dt.status !== "completed").map(dt => (
{
 id: dt.id, title: dt.title, status: dt.status 
}
)),
        
}
)
;

        return
;

      
}

    
}

  
}


  const updates: Partial<typeof caseTasksTable.$inferInsert> = 
{
}
;

  if (status !== undefined) updates.status = status
;

  if (notes !== undefined) updates.notes = notes
;

  if (status === "completed") updates.completedAt = new Date()
;


  const [updated] = await db.update(caseTasksTable).set(updates)
    .where(and(eq(caseTasksTable.id, taskId), eq(caseTasksTable.caseId, caseId)))
    .returning()
;

  if (!updated) 
{
 res.status(404).json(
{
 error: "Task not found" 
}
)
;
 return
;
 
}


  if (status === "completed") 
{

    await db.insert(auditEventsTable).values(
{

      caseId, eventType: "task_completed",
      description: `Task completed: ${updated.title}`,
      milestone: false, createdBy: req.userId!,
    
}
)
;

  
}


  const allTasks = await db.select().from(caseTasksTable).where(eq(caseTasksTable.caseId, caseId))
;

  res.json(formatTask(updated, allTasks))
;

}
)
;


// ─── GET /cases/:caseId/documents ─────────────────────────────────────────────

router.get("/cases/:caseId/documents", requireAuth, async (req: AuthRequest, res): Promise<void> => 
{

  const caseId = Array.isArray(req.params.caseId) ? req.params.caseId[0] : req.params.caseId
;

  const [party] = await db.select().from(casePartiesTable).where(and(eq(casePartiesTable.caseId, caseId), eq(casePartiesTable.userId, req.userId!), eq(casePartiesTable.status, "active")))
;

  if (!party && req.userRole !== "admin") 
{
 res.status(403).json(
{
 error: "Access denied" 
}
)
;
 return
;
 
}


  const docs = await db.select().from(caseDocumentsTable).where(eq(caseDocumentsTable.caseId, caseId)).orderBy(sql`${caseDocumentsTable.createdAt} DESC`)
;

  const accessRole = party?.role ?? req.userRole!
;

  const filtered = docs.filter(d => !d.visibleToRoles || d.visibleToRoles.includes(accessRole))
;


  const result = await Promise.all(filtered.map(async d => 
{

    const [uploader] = await db.select(
{
 firstName: usersTable.firstName, lastName: usersTable.lastName 
}
).from(usersTable).where(eq(usersTable.id, d.uploadedBy))
;

    return {

      id: d.id, caseId: d.caseId, label: d.label, documentType: d.documentType,
      url: `/api/cases/${caseId}/documents/${d.id}/download`,
      uploadedBy: d.uploadedBy,
      uploadedByName: uploader ? `${uploader.firstName} ${uploader.lastName}` : null,
      visibleToRoles: d.visibleToRoles ?? [],
      createdAt: d.createdAt.toISOString(),
    
    };

  
}
))
;

  res.json(result)
;

}
)
;


// ─── GET /cases/:caseId/documents/:docId/download — auth-guarded file serve ───

router.get("/cases/:caseId/documents/:docId/download", requireAuth, async (req: AuthRequest, res): Promise<void> => 
{

  const caseId = Array.isArray(req.params.caseId) ? req.params.caseId[0] : req.params.caseId
;

  const docId = Array.isArray(req.params.docId) ? req.params.docId[0] : req.params.docId
;


  // Verify access
  const [party] = await db.select().from(casePartiesTable).where(and(eq(casePartiesTable.caseId, caseId), eq(casePartiesTable.userId, req.userId!), eq(casePartiesTable.status, "active")))
;

  if (!party && req.userRole !== "admin") 
{
 res.status(403).json(
{
 error: "Access denied" 
}
)
;
 return
;
 
}


  const [doc] = await db.select().from(caseDocumentsTable).where(and(eq(caseDocumentsTable.id, docId), eq(caseDocumentsTable.caseId, caseId)))
;

  if (!doc) 
{
 res.status(404).json(
{
 error: "Document not found" 
}
)
;
 return
;
 
}


  // Check role-based visibility
  const accessRole = party?.role ?? req.userRole!
;
  if (doc.visibleToRoles && doc.visibleToRoles.length > 0 && !doc.visibleToRoles.includes(accessRole) && req.userRole !== "admin")
{

    res.status(403).json(
{
 error: "You do not have permission to view this document" 
}
)
;
 return
;

  
}


  // Serve the file from the upload directory
  const fileKey = doc.storageKey
;
  const privatePrefix = "case-documents/";
  const isPrivateCaseDocument = fileKey.startsWith(privatePrefix);
  const storedName = isPrivateCaseDocument ? fileKey.slice(privatePrefix.length) : fileKey;

  let filePath: string
;
  try
  {
    if (isPrivateCaseDocument)
    {
      const safeName = path.basename(storedName)
;
      if (!safeName || safeName !== storedName || storedName.includes(".."))
      {
        throw new Error("Invalid file key")
;
      }
      filePath = path.join(privateCaseDocumentDir, safeName)
;
    }
    else
    {
      filePath = filePathFor(fileKey)
;
    }
;
  }
  catch
  {
    res.status(400).json({ error: "Invalid file key" })
;
    return
;
  }

  const fileAvailable = isPrivateCaseDocument
    ? await ensureLocalFileAt(fileKey, filePath)
    : (await ensureLocalCopy(fileKey)) !== null;
  if (!fileAvailable) 
{

    // File not found on disk or in object storage — return a meaningful error (in dev, mock files may not exist)
    res.status(404).json(
{
 error: "File not found on storage. The document reference exists but the file was not uploaded to this server." 
}
)
;

    return
;

  
}

  res.sendFile(filePath)
;

}
)
;


// ─── POST /cases/:caseId/documents ────────────────────────────────────────────

router.post(
  "/cases/:caseId/documents/upload",
  requireAuth,
  async (req: AuthRequest, res, next: NextFunction): Promise<void> => {
    const caseId = Array.isArray(req.params.caseId) ? req.params.caseId[0] : req.params.caseId;
    const [party] = await db.select().from(casePartiesTable).where(and(
      eq(casePartiesTable.caseId, caseId),
      eq(casePartiesTable.userId, req.userId!),
      eq(casePartiesTable.status, "active"),
    ));
    if (!party && req.userRole !== "admin") {
      res.status(403).json({ error: "Access denied" });
      return;
    }
    next();
  },
  privateCaseDocumentUpload.single("file"),
  async (req: AuthRequest, res, next: NextFunction): Promise<void> => {
    const caseId = Array.isArray(req.params.caseId) ? req.params.caseId[0] : req.params.caseId;
    if (!req.file) {
      res.status(400).json({ error: "No file provided" });
      return;
    }

    try {
      const requirementKey = typeof req.body.requirementKey === "string" ? req.body.requirementKey : "";
      const documentType = typeof req.body.documentType === "string" ? req.body.documentType : "";
      const [application] = await db.select().from(bondApplicationsTable)
        .where(eq(bondApplicationsTable.caseId, caseId))
        .orderBy(desc(bondApplicationsTable.createdAt))
        .limit(1);
      const requirement = application
        ? getBondDocumentRequirements(application.employmentType).find(item => item.key === requirementKey)
        : null;

      if (!requirement || !requirement.acceptedTypes.includes(documentType)) {
        await fs.promises.unlink(req.file.path).catch(() => undefined);
        res.status(400).json({ error: "Choose a document type accepted for this bond requirement" });
        return;
      }

      const storageKey = `case-documents/${req.file.filename}`;
      await persistFileAt(storageKey, req.file.path);
      const [doc] = await db.insert(caseDocumentsTable).values({
        caseId,
        label: requirement.label,
        documentType,
        storageKey,
        url: `/api/cases/${caseId}/documents/PLACEHOLDER/download`,
        uploadedBy: req.userId!,
        visibleToRoles: ["seller", "buyer", "transfer_attorney", "bond_attorney", "admin"],
      }).returning();
      const [updated] = await db.update(caseDocumentsTable)
        .set({ url: `/api/cases/${caseId}/documents/${doc.id}/download` })
        .where(eq(caseDocumentsTable.id, doc.id))
        .returning();

      await db.insert(auditEventsTable).values({
        caseId,
        eventType: "document_uploaded",
        description: `Document uploaded: ${requirement.label} (${documentType})`,
        milestone: false,
        createdBy: req.userId!,
      });
      await recheckBondApplicationDocuments(caseId, req.userId!);

      res.status(201).json({
        id: updated.id,
        caseId: updated.caseId,
        label: updated.label,
        documentType: updated.documentType,
        url: updated.url,
        uploadedBy: updated.uploadedBy,
        visibleToRoles: updated.visibleToRoles ?? [],
        createdAt: updated.createdAt.toISOString(),
      });
    } catch (error) {
      await fs.promises.unlink(req.file.path).catch(() => undefined);
      next(error);
    }
  },
);

router.post("/cases/:caseId/documents", requireAuth, async (req: AuthRequest, res): Promise<void> => 
{

  const caseId = Array.isArray(req.params.caseId) ? req.params.caseId[0] : req.params.caseId
;

  const [party] = await db.select().from(casePartiesTable).where(and(eq(casePartiesTable.caseId, caseId), eq(casePartiesTable.userId, req.userId!), eq(casePartiesTable.status, "active")))
;

  if (!party && req.userRole !== "admin") 
{
 res.status(403).json(
{
 error: "Access denied" 
}
)
;
 return
;
 
}


  const 
{
 label, documentType, fileKey, visibleToRoles 
}
 = req.body
;

  if (!label || !documentType || !fileKey) 
{

    res.status(400).json(
{
 error: "label, documentType and fileKey are required" 
}
)
;

    return
;

  
}

  if (!isPrivateUploadOwnedBy(fileKey, req.userId!))
  {
    res.status(403).json({ error: "Uploaded file does not belong to this account" })
;
    return
;
  }


  const roles = visibleToRoles
    ? visibleToRoles.split(",").map((r: string) => r.trim())
    : ["seller", "buyer", "transfer_attorney", "bond_attorney", "admin"]
;


  const [doc] = await db.insert(caseDocumentsTable).values(
{

    caseId,
    label,
    documentType,
    storageKey: fileKey,
    url: `/api/cases/${caseId}/documents/PLACEHOLDER/download`, // overwritten below
    uploadedBy: req.userId!,
    visibleToRoles: roles,
  
}
).returning()
;


  // Update URL with the real document ID (auth-guarded download endpoint)
  const [updated] = await db.update(caseDocumentsTable)
    .set(
{
 url: `/api/cases/${caseId}/documents/${doc.id}/download` 
}
)
    .where(eq(caseDocumentsTable.id, doc.id))
    .returning()
;


  await db.insert(auditEventsTable).values(
{

    caseId, eventType: "document_uploaded",
    description: `Document uploaded: ${label} (${documentType})`,
    milestone: false, createdBy: req.userId!,
  
}
)
;

  await recheckBondApplicationDocuments(caseId, req.userId!);


  const [uploader] = await db.select(
{
 firstName: usersTable.firstName, lastName: usersTable.lastName 
}
).from(usersTable).where(eq(usersTable.id, req.userId!))
;


  res.status(201).json(
{

    id: updated.id, caseId: updated.caseId, label: updated.label, documentType: updated.documentType,
    url: updated.url, uploadedBy: updated.uploadedBy,
    uploadedByName: uploader ? `${uploader.firstName} ${uploader.lastName}` : null,
    visibleToRoles: updated.visibleToRoles ?? [], createdAt: updated.createdAt.toISOString(),
  
}
)
;

}
)
;


// ─── GET /cases/:caseId/offers ────────────────────────────────────────────────

router.get("/cases/:caseId/offers", requireAuth, async (req: AuthRequest, res): Promise<void> => 
{

  const caseId = Array.isArray(req.params.caseId) ? req.params.caseId[0] : req.params.caseId
;

  const [party] = await db.select().from(casePartiesTable).where(and(eq(casePartiesTable.caseId, caseId), eq(casePartiesTable.userId, req.userId!), eq(casePartiesTable.status, "active")))
;

  if (!party && req.userRole !== "admin") 
{
 res.status(403).json(
{
 error: "Access denied" 
}
)
;
 return
;
 
}


  const offers = await db.select().from(offersTable).where(eq(offersTable.caseId, caseId)).orderBy(offersTable.version)
;

  const formatO = (o: typeof offersTable.$inferSelect) => (
{

    id: o.id, listingId: o.listingId, caseId: o.caseId ?? null,
    buyerId: o.buyerId, sellerId: o.sellerId, parentOfferId: o.parentOfferId ?? null,
    version: o.version, status: o.status, offerPrice: o.offerPrice,
    depositAmount: o.depositAmount, financeType: o.financeType, bondAmount: o.bondAmount ?? null,
    occupationDate: o.occupationDate, occupationalRent: o.occupationalRent ?? null,
    suspensiveConditions: o.suspensiveConditions ?? null, fixturesList: o.fixturesList ?? null,
    has72HourClause: o.has72HourClause, signedDocumentUrl: o.signedDocumentUrl ?? null,
    declineReason: o.declineReason ?? null, createdAt: o.createdAt.toISOString(), updatedAt: o.updatedAt.toISOString(),
  
}
)
;

  res.json(offers.map(formatO))
;

}
)
;


// ─── POST /cases/:caseId/parties — invite a party ────────────────────────────

router.post("/cases/:caseId/parties", requireAuth, async (req: AuthRequest, res): Promise<void> => 
{

  const caseId = Array.isArray(req.params.caseId) ? req.params.caseId[0] : req.params.caseId
;


  const [myParty] = await db.select().from(casePartiesTable).where(and(eq(casePartiesTable.caseId, caseId), eq(casePartiesTable.userId, req.userId!), eq(casePartiesTable.status, "active")))
;

  if (!myParty && req.userRole !== "admin") 
{
 res.status(403).json(
{
 error: "Access denied" 
}
)
;
 return
;
 
}


  const [txCase] = await db.select(
{

    status: casesTable.status,
    stage: casesTable.stage,
  
}
).from(casesTable).where(eq(casesTable.id, caseId))
;

  if (!txCase) 
{
 res.status(404).json(
{
 error: "Case not found" 
}
)
;
 return
;
 
}


  const terminalCaseStates = new Set(["closed", "cancelled", "lapsed"])
;

  if (terminalCaseStates.has(txCase.status) || terminalCaseStates.has(txCase.stage)) 
{

    res.status(409).json(
{

      error: `Cannot invite professionals to a ${txCase.status === "cancelled" ? "cancelled or lapsed" : "closed"} case`,
      caseStatus: txCase.status,
      caseStage: txCase.stage,
    
}
)
;

    return
;

  
}


  const 
{
 email, role 
}
 = req.body
;

  if (!email || !role) 
{
 res.status(400).json(
{
 error: "email and role are required" 
}
)
;
 return
;
 
}


  const INVITABLE_ROLES = ["transfer_attorney", "bond_attorney", "bond_originator"]
;

  if (!INVITABLE_ROLES.includes(role)) 
{

    res.status(400).json(
{
 error: `role must be one of: ${INVITABLE_ROLES.join(", ")}` 
}
)
;

    return
;

  
}


  // Role-based invite restrictions: seller invites attorney/bond atty, buyer invites bond originator
  const myRole = myParty?.role ?? req.userRole ?? ""
;

  const sellerRoles = ["transfer_attorney", "bond_attorney"]
;

  const buyerRoles = ["bond_originator"]
;

  if (req.userRole !== "admin") 
{

    if (myRole === "seller" && !sellerRoles.includes(role)) 
{

      res.status(403).json(
{
 error: `Sellers can invite: ${sellerRoles.join(", ")}` 
}
)
;
 return
;

    
}

    if (myRole === "buyer" && !buyerRoles.includes(role)) 
{

      res.status(403).json(
{
 error: `Buyers can invite: ${buyerRoles.join(", ")}` 
}
)
;
 return
;

    
}

    if (!["seller", "buyer"].includes(myRole)) 
{

      res.status(403).json(
{
 error: "Only sellers and buyers can invite parties" 
}
)
;
 return
;

    
}

  
}


  if (role === "bond_originator") 
{

    const [application] = await db.select(
{

      escalationStatus: bondApplicationsTable.escalationStatus,
    
}
).from(bondApplicationsTable)
      .where(eq(bondApplicationsTable.caseId, caseId))
      .orderBy(sql`${bondApplicationsTable.createdAt} DESC`)
      .limit(1)
;

    if (!application || !["requested", "assigned"].includes(application.escalationStatus)) 
{

      res.status(409).json(
{
 error: "A human bond originator can only be invited after assistance has been requested or the application has been classified as complex" 
}
)
;

      return
;

    
}

  
}


  // Check if this role is already filled
  const existing = await db.select().from(casePartiesTable).where(and(
    eq(casePartiesTable.caseId, caseId),
    eq(casePartiesTable.role, role as any),
    ne(casePartiesTable.status, "removed"),
  ))
;

  if (existing.length > 0) 
{

    res.status(409).json(
{
 error: `A ${role.replace(/_/g, " ")} has already been added to this case` 
}
)
;
 return
;

  
}


  // Look up user by email
  const [invitedUser] = await db.select().from(usersTable).where(eq(usersTable.email, email.toLowerCase().trim()))
;

  if (invitedUser && invitedUser.role !== role)
  {
    res.status(400).json(
{
 error: `User found but their role is ${invitedUser.role}, not ${role}`
}
)
;
 return
;
  }

  const inviteResult = await db.transaction(async tx =>
  {
  // Serialize invites with terminal case transitions. The row lock is held
  // through every party/task/notification write in this transaction.
  await tx.execute(sql`SELECT id FROM cases WHERE id = ${caseId} FOR UPDATE`)
  ;

  const [lockedCase] = await tx.select(
  {
    status: casesTable.status,
    stage: casesTable.stage,
  }
  ).from(casesTable).where(eq(casesTable.id, caseId))
  ;

  if (!lockedCase)
  {
    return { error: "not_found" as const }
  ;
  }

  if (terminalCaseStates.has(lockedCase.status) || terminalCaseStates.has(lockedCase.stage))
  {
    return {
      error: "terminal" as const,
      status: lockedCase.status,
      stage: lockedCase.stage,
    }
  ;
  }

  const [occupiedRole] = await tx.select({ id: casePartiesTable.id })
    .from(casePartiesTable)
    .where(and(
      eq(casePartiesTable.caseId, caseId),
      eq(casePartiesTable.role, role as any),
      ne(casePartiesTable.status, "removed"),
    ))
    .limit(1)
  ;

  if (occupiedRole)
  {
    return { error: "role_occupied" as const }
  ;
  }

  let newParty
;

  if (invitedUser) 
{

    // Add them as an active party
    const [p] = await tx.insert(casePartiesTable).values(
{

      caseId, role: role as any,
      userId: invitedUser.id,
      name: `${invitedUser.firstName} ${invitedUser.lastName}`,
      email: invitedUser.email,
      status: "active",
    
}
).returning()
;

    newParty = p
;


    // Notify the invited user
    await tx.insert(notificationsTable).values(
{

      userId: invitedUser.id,
      type: "milestone" as const,
      title: "You have been added to a case",
      message: `You have been added as ${role.replace(/_/g, " ")} to a property transaction case.`,
      caseId,
      actionUrl: `/cases/${caseId}`,
    
}
)
;


    // Assign and notify about any tasks already waiting in their lane.
    await assignPendingTasksToPartyWithDb(tx, caseId, role, invitedUser.id)
;

  
}
 else 
{

    // User not found — create pending invite record
    const [p] = await tx.insert(casePartiesTable).values(
{

      caseId, role: role as any,
      userId: null,
      name: email, // Use email as placeholder name until they register
      email: email.toLowerCase().trim(),
      status: "invited",
    
}
).returning()
;

    newParty = p
;

  
}


  if (role === "bond_originator") 
{

    const escalationStatus = newParty.userId ? "assigned" : "requested"
;

    await tx.execute(sql`
      UPDATE bond_applications SET
        origination_mode = 'human_assisted',
        escalation_status = ${escalationStatus},
        updated_at = NOW()
      WHERE id = (
        SELECT id FROM bond_applications
        WHERE case_id = ${caseId}
        ORDER BY created_at DESC LIMIT 1
      )
    `)
;

    await tx.insert(auditEventsTable).values(
{

      caseId,
      eventType: "bond_originator_assignment",
      description: newParty.userId
        ? `Human bond originator assigned: ${newParty.name}.`
        : `Human bond originator invited: ${email}.`,
      milestone: false,
      stage: "bond_application",
      createdBy: req.userId!,
      metadata: 
{
 partyId: newParty.id, status: escalationStatus 
}
,
    
}
)
;

    if (newParty.userId) 
{

      const title = "Review escalated bond application"
;

      await tx.insert(caseTasksTable).values(
{

        caseId,
        title,
        assignedRole: "bond_originator",
        assignedUserId: newParty.userId,
        lane: "bond_originator",
        description: "Review the application history and lender feedback, then assist the buyer with the unresolved complex issues.",
        dueDate: new Date(Date.now() + 3 * 86400000),
        targetDays: 3,
      
}
).onConflictDoNothing()
;

    
}

  
}


  await tx.insert(auditEventsTable).values(
{

    caseId, eventType: "party_invited",
    description: `${role.replace(/_/g, " ")} invited: ${email}`,
    milestone: false, createdBy: req.userId!,
  
}
)
;

  return { newParty }
  ;
  })
  ;

  if ("error" in inviteResult)
  {
    if (inviteResult.error === "not_found")
    {
      res.status(404).json({ error: "Case not found" })
    ;
    }
    else if (inviteResult.error === "role_occupied")
    {
      res.status(409).json({
        error: `A ${role.replace(/_/g, " ")} has already been added to this case`,
      })
    ;
    }
    else
    {
      res.status(409).json({
        error: `Cannot invite professionals to a ${inviteResult.status === "cancelled" ? "cancelled or lapsed" : "closed"} case`,
        caseStatus: inviteResult.status,
        caseStage: inviteResult.stage,
      })
    ;
    }
    return
  ;
  }

  const newParty = inviteResult.newParty
  ;

  res.status(201).json(
{

    role: newParty.role,
    userId: newParty.userId ?? null,
    name: newParty.name,
    email: newParty.email ?? null,
    status: newParty.status,
    message: invitedUser
      ? `${role.replace(/_/g, " ")} added to case and notified`
      : `Invitation created. ${email} will be linked when they log in.`,
  
}
)
;

}
)
;


// ─── Stage progression map ────────────────────────────────────────────────────

const STAGE_PROGRESSION: Record<string, string> = 
{

  signed:               "suspensive_conditions",
  suspensive_conditions:"bond_application",
  bond_application:     "attorneys_appointed",
  attorneys_appointed:  "compliance_clearances",
  compliance_clearances:"lodgement",
  lodgement:            "registration",
  registration:         "closed",
}
;


const STAGE_PERMITTED_ROLES: Record<string, string[]> = 
{

  signed:                ["seller", "buyer", "admin"],
  suspensive_conditions: ["buyer", "admin"],
  bond_application:      ["seller", "admin"],
  attorneys_appointed:   ["seller", "admin"],
  compliance_clearances: ["seller", "transfer_attorney", "admin"],
  lodgement:             ["seller", "transfer_attorney", "admin"],
  registration:          ["seller", "transfer_attorney", "admin"],
}
;


export async function advanceCaseStage(
  caseId: string,
  currentStage: string,
  nextStage: string,
) 
{

  const [advancedCase] = await db.update(casesTable)
    .set(
{
 stage: nextStage as any 
}
)
    .where(and(
      eq(casesTable.id, caseId),
      eq(casesTable.stage, currentStage as any),
    ))
    .returning(
{
 id: casesTable.id 
}
)
;

  return Boolean(advancedCase)
;

}


// Regression map: only lodgement can be regressed (Deeds Office rejection returns to compliance)
const STAGE_REGRESSION: Record<string, string> = 
{

  lodgement: "compliance_clearances",
}
;


type TaskLane = "seller" | "buyer" | "transfer_attorney" | "bond_attorney" | "bond_originator" | "admin"
;

type TaskTemplate = 
{

  title: string
;

  assignedRole: string
;

  lane: TaskLane
;

  description: string
;

  daysUntilDue?: number
;

  dependsOnTitles?: string[]
;
 // resolved to IDs after creation
}
;


const STAGE_TASKS: Record<string, TaskTemplate[]> = 
{

  suspensive_conditions: [
    
{
 title: "Confirm bond approval status", assignedRole: "buyer", lane: "buyer", description: "Confirm whether the bond has been approved and provide the letter from the bank.", daysUntilDue: 14 
}
,
    
{
 title: "Confirm sale of property (if applicable)", assignedRole: "buyer", lane: "buyer", description: "If the offer was subject to sale of your property, confirm the status.", daysUntilDue: 21 
}
,
  ],
  bond_application: [
    
{
 title: "Submit formal bond application", assignedRole: "buyer", lane: "buyer", description: "Submit one application through TransactaHome for assessment by participating lenders.", daysUntilDue: 7 
}
,
    
{
 title: "Upload bond approval letter", assignedRole: "buyer", lane: "buyer", description: "Once approved, upload the bank's letter of acceptance to the case.", daysUntilDue: 30, dependsOnTitles: ["Submit formal bond application"] 
}
,
    
{
 title: "Verify bond approval with buyer", assignedRole: "seller", lane: "seller", description: "Confirm receipt and review of the buyer's bond approval letter.", daysUntilDue: 32, dependsOnTitles: ["Upload bond approval letter"] 
}
,
    
{
 title: "Review bond application documents", assignedRole: "bond_attorney", lane: "bond_attorney", description: "Review the buyer's bond application documentation and FICA compliance.", daysUntilDue: 10 
}
,
    
{
 title: "Confirm bond facility terms", assignedRole: "bond_attorney", lane: "bond_attorney", description: "Confirm the bond facility terms with the originating bank and advise the buyer.", daysUntilDue: 21, dependsOnTitles: ["Review bond application documents"] 
}
,
  ],
  attorneys_appointed: [
    
{
 title: "Provide FICA documents to transfer attorney", assignedRole: "seller", lane: "seller", description: "Submit your FICA documents (ID, proof of address) to the appointed transfer attorney.", daysUntilDue: 7 
}
,
    
{
 title: "Sign transfer attorney mandate", assignedRole: "seller", lane: "seller", description: "Sign the mandate authorising the transfer attorney to act on your behalf.", daysUntilDue: 10, dependsOnTitles: ["Provide FICA documents to transfer attorney"] 
}
,
    
{
 title: "Provide FICA documents to bond attorney", assignedRole: "buyer", lane: "buyer", description: "Submit your FICA documents to the bond attorney.", daysUntilDue: 7 
}
,
    
{
 title: "Sign bond attorney mandate", assignedRole: "buyer", lane: "buyer", description: "Sign the mandate with your bond attorney.", daysUntilDue: 10, dependsOnTitles: ["Provide FICA documents to bond attorney"] 
}
,
    
{
 title: "Conduct FICA verification for seller", assignedRole: "transfer_attorney", lane: "transfer_attorney", description: "Verify seller FICA documents and confirm compliance with FICA obligations.", daysUntilDue: 10 
}
,
    
{
 title: "Conduct FICA verification for buyer", assignedRole: "bond_attorney", lane: "bond_attorney", description: "Verify buyer FICA documents for the bond registration.", daysUntilDue: 10 
}
,
  ],
  compliance_clearances: [
    
{
 title: "Apply for rates clearance figures", assignedRole: "seller", lane: "seller", description: "Request rates clearance figures from the local municipality.", daysUntilDue: 21 
}
,
    
{
 title: "Pay outstanding rates and obtain clearance certificate", assignedRole: "seller", lane: "seller", description: "Pay all outstanding municipal rates and obtain the clearance certificate.", daysUntilDue: 30, dependsOnTitles: ["Apply for rates clearance figures"] 
}
,
    
{
 title: "Obtain electrical compliance certificate", assignedRole: "seller", lane: "seller", description: "Arrange for a qualified electrician to issue the certificate of compliance.", daysUntilDue: 21 
}
,
    
{
 title: "Obtain plumbing / beetle clearance", assignedRole: "seller", lane: "seller", description: "Arrange the relevant clearance certificates required in your municipality.", daysUntilDue: 21 
}
,
    
{
 title: "Submit all certificates to transfer attorney", assignedRole: "seller", lane: "seller", description: "Provide all clearance certificates to the transfer attorney.", daysUntilDue: 35, dependsOnTitles: ["Pay outstanding rates and obtain clearance certificate", "Obtain electrical compliance certificate", "Obtain plumbing / beetle clearance"] 
}
,
    
{
 title: "Verify all compliance certificates", assignedRole: "transfer_attorney", lane: "transfer_attorney", description: "Review all compliance certificates received from the seller and confirm completeness.", daysUntilDue: 38, dependsOnTitles: ["Submit all certificates to transfer attorney"] 
}
,
    
{
 title: "Issue bond guarantee", assignedRole: "bond_attorney", lane: "bond_attorney", description: "Issue the bank guarantee for the balance of the purchase price to the transfer attorney.", daysUntilDue: 28
}
,

{
 title: "Request bond cancellation figures from your bank", assignedRole: "seller", lane: "seller", description: "If the property is bonded, ask your bank for cancellation figures. The bank appoints a cancellation attorney to cancel your existing bond; penalty interest is reduced by giving the bank the required notice early.", daysUntilDue: 14
}
,

{
 title: "Coordinate bond cancellation attorney", assignedRole: "transfer_attorney", lane: "transfer_attorney", description: "Liaise with the cancellation attorney appointed by the seller's bank: obtain the title deed and cancellation figures, and arrange that the cancellation set is ready to lodge together with the transfer and new bond.", daysUntilDue: 28, dependsOnTitles: ["Request bond cancellation figures from your bank"]
}
,

{
 title: "Update utilities and municipal accounts", assignedRole: "buyer", lane: "buyer", description: "Transfer municipal account, electricity, and other utilities into your name.", daysUntilDue: 30
}
,
  ],
  lodgement: [
    
{
 title: "Lodge transfer documents at deeds office", assignedRole: "transfer_attorney", lane: "transfer_attorney", description: "The transfer attorney lodges the linked sets at the Deeds Office simultaneously: the transfer, the buyer's new bond, and (where applicable) the cancellation of the seller's existing bond.", daysUntilDue: 7
}
,
    
{
 title: "Confirm lodgement reference number", assignedRole: "transfer_attorney", lane: "transfer_attorney", description: "Provide the Deeds Office lodgement reference to all parties.", daysUntilDue: 8, dependsOnTitles: ["Lodge transfer documents at deeds office"] 
}
,
  ],
  registration: [
    
{
 title: "Confirm balance of purchase price transferred", assignedRole: "transfer_attorney", lane: "transfer_attorney", description: "Ensure the guarantee or payment is in place for the balance of the purchase price.", daysUntilDue: 14 
}
,
    
{
 title: "Attend registration at Deeds Office", assignedRole: "transfer_attorney", lane: "transfer_attorney", description: "The transfer attorney attends the Deeds Office for registration of transfer.", daysUntilDue: 21, dependsOnTitles: ["Confirm balance of purchase price transferred"] 
}
,
  ],
  closed: [
    
{
 title: "Hand over keys to buyer", assignedRole: "seller", lane: "seller", description: "Physically hand over the keys and security access codes to the buyer on occupation date.", daysUntilDue: 1 
}
,
    
{
 title: "Confirm occupation and handover", assignedRole: "buyer", lane: "buyer", description: "Confirm receipt of keys and that occupation is complete.", daysUntilDue: 3, dependsOnTitles: ["Hand over keys to buyer"] 
}
,
    
{
 title: "Update utilities and municipal accounts (final)", assignedRole: "buyer", lane: "buyer", description: "Confirm utilities and municipal accounts have been transferred.", daysUntilDue: 14 
}
,
  ],
}
;


export async function createStageTasks(caseId: string, nextStage: string) 
{

  const templates = STAGE_TASKS[nextStage] ?? []
;

  if (templates.length === 0) return 0
;


  // ON CONFLICT (case_id, title) DO NOTHING guards against duplicate inserts when
  // two concurrent progress-stage calls arrive at the same time (e.g. double-click
  // or race between admin and a party). The unique index on (case_id, title) is
  // created by ensure-tables.ts at startup.
  const insertedIds: { id: string; title: string; lane: TaskLane }[] = [];

  for (const t of templates) 
{

    const id = crypto.randomUUID()
;

    const dueDate = t.daysUntilDue ? new Date(Date.now() + t.daysUntilDue * 86400000) : null
;

    const [assignedParty] = t.lane === "admin"
      ? []
      : await db
        .select(
{
 userId: casePartiesTable.userId 
}
)
        .from(casePartiesTable)
        .where(and(
          eq(casePartiesTable.caseId, caseId),
          eq(casePartiesTable.role, t.lane),
          ne(casePartiesTable.status, "removed"),
        ))
        .orderBy(desc(casePartiesTable.createdAt))
        .limit(1)
;

    const result = await db
      .insert(caseTasksTable)
      .values(
{

        id,
        caseId,
        title: t.title,
        assignedRole: t.assignedRole,
        assignedUserId: assignedParty?.userId ?? null,
        lane: t.lane,
        description: t.description,
        status: "pending",
        dependsOn: [],
        dueDate,
        targetDays: t.daysUntilDue ?? null,
      
}
)
      .onConflictDoNothing(
{

        target: [caseTasksTable.caseId, caseTasksTable.title],
        where: ne(caseTasksTable.status, "cancelled"),
      
}
)
      .returning(
{
 id: caseTasksTable.id 
}
)
;

    // Only track this task if it was actually inserted; skip if a concurrent call
    // already inserted the same (case_id, title) and the conflict was swallowed.
    if (result.length > 0) 
{

      insertedIds.push(
{
 id, title: t.title, lane: t.lane 
}
)
;

    
}

  
}


  // If every task was already inserted by a concurrent call, bail out early —
  // no dependsOn wiring or notifications to send.
  if (insertedIds.length === 0) return 0
;


  // Second pass: wire dependsOn only for rows inserted by this call, but resolve
  // dependency IDs from the full DB state so cross-call splits are handled correctly.
  // (Under concurrent execution, call A may insert task X and call B may insert task Y
;

  // task Y may depend on task X, so call B needs X's DB id to wire correctly.)
  const insertedTitleSet = new Set(insertedIds.map(t => t.title));
  // Map title → id for rows inserted by THIS call (used as the UPDATE target so we
  // never accidentally update a cancelled row from a previous stage entry).
  const insertedTitleToId: Record<string, string> = Object.fromEntries(
    insertedIds.map(t => [t.title, t.id]),
  );
  // Query active (non-cancelled) rows for this stage's titles in this case.
  // Filtering to status != 'cancelled' ensures that when a stage is re-entered after
  // regression, the dependency IDs we resolve point to the newly-inserted active rows
  // and not to the old cancelled ones that share the same title.
  // This also covers rows inserted by a concurrent call (cross-call split scenario).
  const activeStageTitleRows = await db
    .select(
{
 id: caseTasksTable.id, title: caseTasksTable.title 
}
)
    .from(caseTasksTable)
    .where(and(
      eq(caseTasksTable.caseId, caseId),
      inArray(caseTasksTable.title, templates.map(t => t.title)),
      ne(caseTasksTable.status, "cancelled"),
    ))
;

  const activeTitleToId: Record<string, string> = Object.fromEntries(
    activeStageTitleRows.map(r => [r.title, r.id]),
  )
;


  for (const t of templates) 
{

    if (!insertedTitleSet.has(t.title)) continue
;
 // not inserted by this call
    const rowId = insertedTitleToId[t.title]
;
 // always this call's newly-inserted row
    const deps = (t.dependsOnTitles ?? [])
      .map(title => activeTitleToId[title]) // use active rows, never cancelled ones
      .filter(Boolean);
    if (deps.length === 0) continue;
    await db
      .update(caseTasksTable)
      .set({ dependsOn: deps })
      .where(eq(caseTasksTable.id, rowId));
  }

  // Third pass: send task_assigned notifications to filled party slots
  const caseParties = await db.select().from(casePartiesTable).where(eq(casePartiesTable.caseId, caseId));
  // Build lane → userId map (only for parties with a linked user)
  const laneUserMap: Record<string, string> = {};
  for (const p of caseParties) {
    if (p.userId) laneUserMap[p.role] = p.userId;
  }

  // Group tasks by lane so we send one notification per lane (covering all tasks assigned to them)
  const laneTaskGroups: Record<string, Array<{ id: string; title: string; lane: TaskLane }>> = {};
  for (const task of insertedIds) {
    if (!laneTaskGroups[task.lane]) laneTaskGroups[task.lane] = [];
    laneTaskGroups[task.lane].push(task);
  }

  for (const [lane, tasks] of Object.entries(laneTaskGroups)) {
    const userId = laneUserMap[lane];
    if (!userId) continue; // Unfilled party slot — skip; rely on invite-to-case flow

    for (const task of tasks) {
      const template = templates.find(t => t.title === task.title);
      await db.insert(notificationsTable).values({
        userId,
        type: "task_assigned" as const,
        title: `Action required: ${task.title}`,
        message: template?.description ?? `You have a new task assigned to you on this case.`,
        caseId,
        taskId: task.id,
        actionUrl: `/cases/${caseId}`,
      }).onConflictDoNothing();
    }
  }

  return insertedIds.length;
}

// ─── POST /cases/:caseId/progress-stage ───────────────────────────────────────

router.post("/cases/:caseId/progress-stage", requireAuth, async (req: AuthRequest, res): Promise<void> => {
  const caseId = Array.isArray(req.params.caseId) ? req.params.caseId[0] : req.params.caseId;
  const [txCase] = await db.select().from(casesTable).where(eq(casesTable.id, caseId));
  if (!txCase) { res.status(404).json({ error: "Case not found" }); return; }

  const [party] = await db.select().from(casePartiesTable).where(and(eq(casePartiesTable.caseId, caseId), eq(casePartiesTable.userId, req.userId!), eq(casePartiesTable.status, "active")));
  if (!party && req.userRole !== "admin") { res.status(403).json({ error: "Access denied" }); return; }

  const currentStage = txCase.stage;
  const nextStage = STAGE_PROGRESSION[currentStage];
  if (!nextStage) {
    res.status(400).json({ error: `Cannot advance from stage "${currentStage}". Either this stage does not support manual progression or the case is already complete.` });
    return;
  }

  const myRole = party?.role ?? req.userRole ?? "";
  const permittedRoles = STAGE_PERMITTED_ROLES[currentStage] ?? ["admin"];
  if (req.userRole !== "admin" && !permittedRoles.includes(myRole)) {
    res.status(403).json({
      error: `Only ${permittedRoles.filter(r => r !== "admin").join(" or ")} can advance from the "${currentStage.replace(/_/g, " ")}" stage.`,
      permittedRoles, yourRole: myRole,
    });
    return;
  }

  const stageAdvanced = await advanceCaseStage(caseId, currentStage, nextStage);
  if (!stageAdvanced) {
    const [latestCase] = await db.select({ stage: casesTable.stage })
      .from(casesTable)
      .where(eq(casesTable.id, caseId));
    res.status(409).json({
      error: "The case stage changed while this request was being processed. Refresh and try again.",
      previousStage: currentStage,
      currentStage: latestCase?.stage ?? currentStage,
    });
    return;
  }

  // ─── Stage-specific side effects ─────────────────────────────────────────────

  if (nextStage === "signed") {
    // Set suspensive deadline: 14 days from today
    const suspDeadline = new Date(Date.now() + 14 * 86400000).toISOString().split("T")[0];
    await db
      .update(casesTable)
      .set({ suspensiveDeadline: suspDeadline })
      .where(eq(casesTable.id, caseId));
  }

  if (nextStage === "compliance_clearances") {
    // Auto-trigger rates clearance from municipality
    const [listing] = await db.select().from(listingsTable).where(eq(listingsTable.id, txCase.listingId));
    const [reqUser] = await db.select().from(usersTable).where(eq(usersTable.id, req.userId!));
    const providerResp = await municipalityProvider.requestFigures({
      caseId,
      clearanceType: "rates",
      propertyAddress: (listing as any)?.streetAddress ?? listing?.suburb ?? "Property",
      municipality: listing?.city ?? "Municipality",
      ownerName: reqUser ? `${reqUser.firstName} ${reqUser.lastName}` : "Owner",
    });
    const ratesReqId = `cr-${Date.now()}-rates`;
    await db.insert(clearanceRequestsTable).values({
      id: ratesReqId,
      caseId,
      clearanceType: "rates",
      status: "requested",
      municipalityReference: providerResp.reference,
      notes: providerResp.message,
    }).onConflictDoNothing();
    // Schedule mock figures arrival
    setTimeout(async () => {
      try {
        const figures = providerResp.estimatedFigures ?? 600000;
        await db.update(clearanceRequestsTable).set({
          status: "figures_received",
          figuresAmount: figures,
          figuresReceivedAt: new Date(),
          updatedAt: new Date(),
        }).where(eq(clearanceRequestsTable.id, ratesReqId));
        // Create attorney review task
        const reviewTaskId = crypto.randomUUID();
        await db.insert(caseTasksTable).values({
          id: reviewTaskId,
          caseId,
          title: "Review rates clearance figures from municipality",
          assignedRole: "transfer_attorney",
          lane: "transfer_attorney",
          description: `Rates figures of R ${Math.round(figures / 100).toLocaleString("en-ZA")} received. Review and confirm payment.`,
          status: "pending",
          dependsOn: [],
          targetDays: 3,
        }).onConflictDoNothing();
        // Notify transfer attorney
        const [taParty] = await db.select()
          .from(casePartiesTable)
          .where(and(
            eq(casePartiesTable.caseId, caseId),
            eq(casePartiesTable.role, "transfer_attorney" as any),
            sql`${casePartiesTable.userId} IS NOT NULL`,
          ));
        if (taParty?.userId) {
          await db.insert(notificationsTable).values({
            userId: taParty.userId,
            type: "milestone",
            title: "Rates clearance figures received",
            message: `Figures of R ${Math.round(figures / 100).toLocaleString("en-ZA")} received. Please review and proceed.`,
            caseId,
            actionUrl: `/cases/${caseId}`,
          });
        }
      } catch (e) { console.error("Auto-clearance routing error:", e); }
    }, providerResp.responseDelayMs);
  }

  if (nextStage === "attorneys_appointed") {
    // Notify seller to invite transfer attorney if slot is empty
    const [existingTA] = await db.select({ id: casePartiesTable.id })
      .from(casePartiesTable)
      .where(and(eq(casePartiesTable.caseId, caseId), eq(casePartiesTable.role, "transfer_attorney" as any)));
    if (!existingTA) {
      const [sellerParty] = await db.select().from(casePartiesTable).where(
        and(eq(casePartiesTable.caseId, caseId), eq(casePartiesTable.role, "seller" as any))
      );
      if (sellerParty?.userId) {
        await db.insert(notificationsTable).values({
          userId: sellerParty.userId,
          type: "milestone",
          title: "Invite your transfer attorney",
          message: "The OTP has been signed. Please invite your transfer attorney to the case to begin the transfer process.",
          caseId, actionUrl: `/cases/${caseId}`,
        });
      }
    }
  }

  if (nextStage === "closed") {
    // Mark listing as sold
    await db.update(listingsTable).set({ status: "sold" as any }).where(eq(listingsTable.id, txCase.listingId));
    // Mark case as closed
    await db.update(casesTable).set({ status: "closed" }).where(eq(casesTable.id, caseId));
  }

  // ─── End stage-specific side effects ─────────────────────────────────────────

  await db.insert(auditEventsTable).values({
    caseId, eventType: "stage_advanced",
    description: `Case advanced to stage: ${nextStage.replace(/_/g, " ")}.`,
    milestone: true, stage: nextStage, createdBy: req.userId!,
  });

  const tasksCreated = await createStageTasks(caseId, nextStage);

  // Notify all parties
  const parties = await db.select().from(casePartiesTable).where(eq(casePartiesTable.caseId, caseId));
  const toNotify = parties.filter(p => p.userId && p.userId !== req.userId);
  if (toNotify.length > 0) {
    await db.insert(notificationsTable).values(
      toNotify.map(p => ({
        userId: p.userId!,
        type: "milestone" as const,
        title: "Case stage updated",
        message: `The case has advanced to: ${nextStage.replace(/_/g, " ").replace(/\b\w/g, c => c.toUpperCase())}`,
        caseId,
        actionUrl: `/cases/${caseId}`,
      }))
    );
  }

  // Auto-trigger FICA assembly when advancing to attorneys_appointed
  if (nextStage === "attorneys_appointed") {
    setImmediate(() => assembleAndDeliverFicaPacks(caseId, req.userId!).catch(console.error));
  }

  res.json({ caseId, previousStage: currentStage, stage: nextStage, tasksCreated });
});

// ─── POST /cases/:caseId/regress-stage — Deeds Office rejection ───────────────

router.post("/cases/:caseId/regress-stage", requireAuth, async (req: AuthRequest, res): Promise<void> => {
  const caseId = Array.isArray(req.params.caseId) ? req.params.caseId[0] : req.params.caseId;
  const [txCase] = await db.select().from(casesTable).where(eq(casesTable.id, caseId));
  if (!txCase) { res.status(404).json({ error: "Case not found" }); return; }

  const [party] = await db.select().from(casePartiesTable).where(and(eq(casePartiesTable.caseId, caseId), eq(casePartiesTable.userId, req.userId!), eq(casePartiesTable.status, "active")));
  if (!party && req.userRole !== "admin") { res.status(403).json({ error: "Access denied" }); return; }

  // Only transfer_attorney or admin may regress a stage
  const myRole = party?.role ?? req.userRole ?? "";
  if (myRole !== "transfer_attorney" && req.userRole !== "admin") {
    res.status(403).json({ error: "Only the transfer attorney or admin can record a Deeds Office rejection" }); return;
  }

  const { reason, rejectionNote } = req.body;
  const note = rejectionNote ?? reason ?? "Deeds Office rejection recorded";
  if (!note?.trim()) {
    res.status(400).json({ error: "rejectionNote or reason is required" }); return;
  }

  const regression = await db.transaction(async trx => {
    const lockedRows = qrows(await trx.execute(
      sql`SELECT stage FROM cases WHERE id = ${caseId} FOR UPDATE`
    ));
    if (lockedRows.length === 0) return { kind: "not_found" as const };

    if (req.userRole !== "admin") {
      const [lockedParty] = await trx.select({ role: casePartiesTable.role })
        .from(casePartiesTable)
        .where(and(
          eq(casePartiesTable.caseId, caseId),
          eq(casePartiesTable.userId, req.userId!),
          eq(casePartiesTable.status, "active"),
        ));
      if (lockedParty?.role !== "transfer_attorney") {
        return { kind: "forbidden" as const };
      }
    }

    const currentStage = lockedRows[0].stage as string;
    const previousStage = STAGE_REGRESSION[currentStage];
    if (!previousStage) {
      return { kind: "conflict" as const, currentStage };
    }

    await trx.update(casesTable).set({ stage: previousStage as any }).where(eq(casesTable.id, caseId));

    // Tasks from the stage being left are no longer actionable. Cancel them so
    // professionals do not continue to see stale work after the regression.
    const regressedStageTitles = (STAGE_TASKS[currentStage] ?? []).map(t => t.title);
    if (regressedStageTitles.length > 0) {
      await trx.update(caseTasksTable)
        .set({ status: "cancelled", completedAt: null })
        .where(and(
          eq(caseTasksTable.caseId, caseId),
          inArray(caseTasksTable.title, regressedStageTitles),
          ne(caseTasksTable.status, "cancelled")
        ));
    }

    // Reopen only work belonging to the destination stage.
    const destinationStageTitles = (STAGE_TASKS[previousStage] ?? []).map(t => t.title);
    if (destinationStageTitles.length > 0) {
      await trx.update(caseTasksTable)
        .set({ status: "pending", completedAt: null })
        .where(and(
          eq(caseTasksTable.caseId, caseId),
          inArray(caseTasksTable.title, destinationStageTitles),
          ne(caseTasksTable.status, "cancelled")
        ));
    }

    await trx.insert(auditEventsTable).values({
      caseId, eventType: "stage_regressed",
      description: `Deeds Office rejection: case regressed from ${currentStage.replace(/_/g, " ")} to ${previousStage.replace(/_/g, " ")}. Note: ${note}`,
      milestone: true, stage: previousStage, createdBy: req.userId!,
      metadata: { reason: note, regressedFrom: currentStage, regressedTo: previousStage },
    });

    const toNotify = await trx
      .selectDistinct({ userId: casePartiesTable.userId })
      .from(casePartiesTable)
      .where(and(
        eq(casePartiesTable.caseId, caseId),
        eq(casePartiesTable.status, "active"),
        ne(casePartiesTable.userId, req.userId!),
      ));
    if (toNotify.length > 0) {
      await trx.insert(notificationsTable).values(
        toNotify.map(p => ({
          userId: p.userId!,
          type: "milestone" as const,
          title: "Deeds Office rejection",
          message: `The case has been returned to ${previousStage.replace(/_/g, " ")} following a Deeds Office rejection. Reason: ${note}`,
          caseId,
          actionUrl: `/cases/${caseId}`,
        }))
      );
    }

    return { kind: "regressed" as const, currentStage, previousStage };
  });

  if (regression.kind === "not_found") {
    res.status(404).json({ error: "Case not found" });
    return;
  }
  if (regression.kind === "forbidden") {
    res.status(403).json({ error: "Only the transfer attorney or admin can record a Deeds Office rejection" });
    return;
  }
  if (regression.kind === "conflict") {
    res.status(409).json({
      error: `Stage "${regression.currentStage}" cannot be regressed. Regression is only supported from: ${Object.keys(STAGE_REGRESSION).join(", ")}`,
    });
    return;
  }

  const { currentStage, previousStage } = regression;

  res.json({
    caseId,
    previousStage: currentStage,
    stage: previousStage,
    rejectionNote: note,
    message: `Case regressed to ${previousStage.replace(/_/g, " ")}. Tasks from the previous stage were cancelled and destination-stage tasks were reopened.`,
  });
});

// ─── POST /cases/:caseId/lapse — OTP lapse on suspensive condition failure ─────

// Stages in which an OTP lapse is legally and logically valid (suspensive condition failure window)
const LAPSE_ELIGIBLE_STAGES = new Set(["signed", "suspensive_conditions", "bond_application"]);

router.post("/cases/:caseId/lapse", requireAuth, async (req: AuthRequest, res): Promise<void> => {
  const caseId = Array.isArray(req.params.caseId) ? req.params.caseId[0] : req.params.caseId;
  const [txCase] = await db.select().from(casesTable).where(eq(casesTable.id, caseId));
  if (!txCase) { res.status(404).json({ error: "Case not found" }); return; }

  const [party] = await db.select().from(casePartiesTable).where(and(eq(casePartiesTable.caseId, caseId), eq(casePartiesTable.userId, req.userId!), eq(casePartiesTable.status, "active")));
  if (!party && req.userRole !== "admin") { res.status(403).json({ error: "Access denied" }); return; }

  const myRole = party?.role ?? req.userRole ?? "";
  if (!["buyer", "seller", "admin"].includes(myRole)) {
    res.status(403).json({ error: "Only the buyer or seller can lapse a case" }); return;
  }

  // Idempotency: already cancelled → return success without re-mutating
  if (txCase.status === "cancelled") {
    res.json({ caseId, status: "cancelled", message: "Case was already lapsed.", alreadyCancelled: true });
    return;
  }

  // Guard: case must be active
  if (txCase.status !== "active") {
    res.status(409).json({
      error: `Case cannot be lapsed because its status is '$
{
txCase.status
}
'.`,
      allowedStatuses: ["active"],
    });
    return;
  }

  // Guard: stage must be within the suspensive-condition failure window
  if (!LAPSE_ELIGIBLE_STAGES.has(txCase.stage)) {
    res.status(409).json({
      error: `Case cannot be lapsed at stage '$
{
txCase.stage
}
'. Lapse is only permitted during the suspensive condition window (signed, suspensive_conditions, bond_application).`,
      eligibleStages: [...LAPSE_ELIGIBLE_STAGES],
      currentStage: txCase.stage,
    });
    return;
  }

  const lapseResult = await db.transaction(async tx => {
    // Lock the listing first, matching offer creation's lock order.
    await tx.execute(sql`SELECT id FROM listings WHERE id = ${txCase.listingId} FOR UPDATE`)
;

    await tx.execute(sql`SELECT id FROM cases WHERE id = ${caseId} FOR UPDATE`)
;

    const [lockedCase] = await tx.select().from(casesTable).where(eq(casesTable.id, caseId))
;

    if (!lockedCase) return { error: "not_found" as const };

    if (lockedCase.status === "cancelled") return { alreadyCancelled: true as const };

    if (lockedCase.status !== "active") return { error: "not_active" as const, status: lockedCase.status };

    if (!LAPSE_ELIGIBLE_STAGES.has(lockedCase.stage)) 
{

      return { error: "ineligible_stage" as const, stage: lockedCase.stage };

    
}


    await tx.update(casesTable).set(
{

      status: "cancelled", healthStatus: "stalled", updatedAt: new Date(),
    
}
).where(eq(casesTable.id, caseId))
;

    await tx.update(listingsTable).set(
{
 status: "live" as any 
}
).where(eq(listingsTable.id, lockedCase.listingId))
;

    await tx.insert(caseTasksTable).values(
{

      id: crypto.randomUUID(), caseId, title: "Process deposit refund to buyer",
      assignedRole: "seller", lane: "seller",
      description: "The OTP has lapsed due to suspensive condition failure. Arrange refund of buyer deposit held in trust.",
      status: "pending", dependsOn: [], targetDays: 7,
    
}
)
;

    await tx.insert(auditEventsTable).values(
{

      caseId, eventType: "case_lapsed",
      description: "Case lapsed: suspensive condition not met. OTP cancelled. Listing returned to live market.",
      milestone: true, stage: lockedCase.stage, createdBy: req.userId!,
    
}
)
;

    const parties = await tx.select().from(casePartiesTable).where(eq(casePartiesTable.caseId, caseId))
;

    const toNotify = parties.filter(p => p.userId)
;

    if (toNotify.length > 0) 
{

      await tx.insert(notificationsTable).values(toNotify.map(p => (
{

        userId: p.userId!, type: "milestone" as const, title: "Transaction lapsed",
        message: "The Offer to Purchase has lapsed. The suspensive condition was not met. The deposit will be refunded and the listing returns to the live market.",
        caseId, actionUrl: `/cases/${caseId}`,
      
}
)))
;

    
}

    return { alreadyCancelled: false as const };

  
}
)
;


  if ("error" in lapseResult) 
{

    if (lapseResult.error === "not_found") res.status(404).json(
{
 error: "Case not found" 
}
)
;

    else if (lapseResult.error === "not_active") res.status(409).json(
{
 error: `Case cannot be lapsed because its status is '${lapseResult.status}'.`, allowedStatuses: ["active"] 
}
)
;

    else res.status(409).json(
{

      error: `Case cannot be lapsed at stage '${lapseResult.stage}'. Lapse is only permitted during the suspensive condition window (signed, suspensive_conditions, bond_application).`,
      eligibleStages: [...LAPSE_ELIGIBLE_STAGES], currentStage: lapseResult.stage,
    
}
)
;

    return
;

  
}

  if (lapseResult.alreadyCancelled) 
{

    res.json(
{
 caseId, status: "cancelled", message: "Case was already lapsed.", alreadyCancelled: true 
}
)
;

    return
;

  
}


  res.json(
{

    caseId, status: "cancelled",
    message: "Case lapsed. Listing returned to market. Deposit refund task created.",
  
}
)
;

}
)
;


// ─── GET /cases/:caseId/issues ────────────────────────────────────────────────

router.get("/cases/:caseId/issues", requireAuth, async (req: AuthRequest, res): Promise<void> => 
{

  const caseId = Array.isArray(req.params.caseId) ? req.params.caseId[0] : req.params.caseId
;

  const [party] = await db.select().from(casePartiesTable).where(and(eq(casePartiesTable.caseId, caseId), eq(casePartiesTable.userId, req.userId!), eq(casePartiesTable.status, "active")))
;

  if (!party && req.userRole !== "admin") 
{
 res.status(403).json(
{
 error: "Access denied" 
}
)
;
 return
;
 
}


  const issues = await db.select(
{

    issue: caseIssuesTable,
    raisedByFirstName: usersTable.firstName,
    raisedByLastName: usersTable.lastName,
  
}
)
    .from(caseIssuesTable)
    .leftJoin(usersTable, eq(caseIssuesTable.raisedByUserId, usersTable.id))
    .where(eq(caseIssuesTable.caseId, caseId))
    .orderBy(desc(caseIssuesTable.createdAt))
;


  res.json(issues.map((
{
 issue, raisedByFirstName, raisedByLastName 
}
) => (
{

    ...issue,
    raisedByName: raisedByFirstName ? `${raisedByFirstName} ${raisedByLastName}` : null,
  
}
)))
;

}
)
;


// ─── POST /cases/:caseId/issues ───────────────────────────────────────────────

router.post("/cases/:caseId/issues", requireAuth, async (req: AuthRequest, res): Promise<void> => 
{

  const caseId = Array.isArray(req.params.caseId) ? req.params.caseId[0] : req.params.caseId
;

  const [party] = await db.select().from(casePartiesTable).where(and(eq(casePartiesTable.caseId, caseId), eq(casePartiesTable.userId, req.userId!), eq(casePartiesTable.status, "active")))
;

  if (!party && req.userRole !== "admin") 
{
 res.status(403).json(
{
 error: "Access denied" 
}
)
;
 return
;
 
}


  const 
{
 title, description 
}
 = req.body
;

  if (!title?.trim()) 
{
 res.status(400).json(
{
 error: "title is required" 
}
)
;
 return
;
 
}


  const issueId = `issue-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`
;

  await db.insert(caseIssuesTable).values(
{

    id: issueId,
    caseId,
    raisedByUserId: req.userId!,
    title: title.trim(),
    description: description ?? null,
    status: "open",
  
}
)
;


  await db.insert(auditEventsTable).values(
{

    caseId, eventType: "issue_raised",
    description: `Issue raised: ${title.trim()}`,
    milestone: false, createdBy: req.userId!,
  
}
)
;


  // Notify all other parties
  const parties = await db.select().from(casePartiesTable).where(eq(casePartiesTable.caseId, caseId))
;

  const toNotify = parties.filter(p => p.userId && p.userId !== req.userId)
;

  if (toNotify.length > 0) 
{

    await db.insert(notificationsTable).values(
      toNotify.map(p => (
{

        userId: p.userId!,
        type: "milestone" as const,
        title: `Issue raised: ${title.trim()}`,
        message: description ?? "A new issue has been flagged on this transaction. Please review.",
        caseId,
        actionUrl: `/cases/${caseId}`,
      
}
))
    )
;

  
}


  res.status(201).json(
{

    id: issueId, caseId, title: title.trim(),
    description: description ?? null, status: "open",
  
}
)
;

}
)
;


// ─── PATCH /cases/:caseId/bond-application — track bond status ────────────────

const BOND_APP_STATUSES = ["not_started", "submitted", "assessed", "granted_in_principle", "final_grant", "bond_attorney_instructed"]
;


router.patch("/cases/:caseId/bond-application", requireAuth, async (req: AuthRequest, res): Promise<void> => 
{

  const caseId = Array.isArray(req.params.caseId) ? req.params.caseId[0] : req.params.caseId
;

  const [txCase] = await db.select().from(casesTable).where(eq(casesTable.id, caseId))
;

  if (!txCase) 
{
 res.status(404).json(
{
 error: "Case not found" 
}
)
;
 return
;
 
}


  const [party] = await db.select().from(casePartiesTable).where(and(eq(casePartiesTable.caseId, caseId), eq(casePartiesTable.userId, req.userId!), eq(casePartiesTable.status, "active")))
;

  if (!party && req.userRole !== "admin") 
{
 res.status(403).json(
{
 error: "Access denied" 
}
)
;
 return
;
 
}


  // Only buyer or bond_originator may update bond status
  const myRole = party?.role ?? req.userRole ?? ""
;

  if (!["buyer", "bond_originator", "admin"].includes(myRole)) 
{

    res.status(403).json(
{
 error: "Only the buyer or bond originator can update bond application status" 
}
)
;
 return
;

  
}


  const 
{
 status, note 
}
 = req.body
;

  if (!status || !BOND_APP_STATUSES.includes(status)) 
{

    res.status(400).json(
{

      error: `status is required. Must be one of: ${BOND_APP_STATUSES.join(", ")}`,
    
}
)
;

    return
;

  
}


  // Admin access bypasses party-role checks, but never the cancelled-case
  // invariant: bond tooling must not re-open a lapsed transaction.
  if (txCase.status === "cancelled") 
{

    res.status(409).json(
{
 error: "Cannot update bond application status on a cancelled case" 
}
)
;

    return
;

  
}


  await db
    .update(casesTable)
    .set(
{
 bondApplicationStatus: status 
}
)
    .where(eq(casesTable.id, caseId))
;


  await db.insert(auditEventsTable).values(
{

    caseId, eventType: "bond_status_updated",
    description: `Bond application status updated to: ${status.replace(/_/g, " ")}${note ? `. Note: $
{
note
}
` : ""}`,
    milestone: ["granted_in_principle", "final_grant", "bond_attorney_instructed"].includes(status),
    stage: txCase.stage, createdBy: req.userId!,
    metadata: 
{
 bondStatus: status, note: note ?? null 
}
,
  
}
)
;


  // Notify relevant parties
  const parties = await db.select().from(casePartiesTable).where(eq(casePartiesTable.caseId, caseId))
;

  const toNotify = parties.filter(p => p.userId && p.userId !== req.userId)
;

  if (toNotify.length > 0) 
{

    await db.insert(notificationsTable).values(
      toNotify.map(p => (
{

        userId: p.userId!,
        type: "milestone" as const,
        title: "Bond application update",
        message: `Bond application status: ${status.replace(/_/g, " ").replace(/\b\w/g, (c: string) => c.toUpperCase())}`,
        caseId,
        actionUrl: `/cases/${caseId}`,
      
}
))
    )
;

  
}


  res.json(
{

    caseId,
    bondApplicationStatus: status,
    validStatuses: BOND_APP_STATUSES,
    message: `Bond application status updated to: ${status.replace(/_/g, " ")}`,
  
}
)
;

}
)
;


// ─── GET /cases/:caseId/check-deadlines ──────────────────────────────────────

router.get("/cases/:caseId/check-deadlines", requireAuth, async (req: AuthRequest, res): Promise<void> => 
{

  const caseId = Array.isArray(req.params.caseId) ? req.params.caseId[0] : req.params.caseId
;

  const [party] = await db.select().from(casePartiesTable).where(and(eq(casePartiesTable.caseId, caseId), eq(casePartiesTable.userId, req.userId!), eq(casePartiesTable.status, "active")))
;

  if (!party && req.userRole !== "admin") 
{
 res.status(403).json(
{
 error: "Access denied" 
}
)
;
 return
;
 
}

  const result = await checkAndChaseDeadlines(caseId)
;

  res.json(result)
;

}
)
;


// ─── GET /cases/:caseId/clearances ────────────────────────────────────────────

router.get("/cases/:caseId/clearances", requireAuth, async (req: AuthRequest, res): Promise<void> => 
{

  const caseId = Array.isArray(req.params.caseId) ? req.params.caseId[0] : req.params.caseId
;

  const [party] = await db.select().from(casePartiesTable).where(and(eq(casePartiesTable.caseId, caseId), eq(casePartiesTable.userId, req.userId!), eq(casePartiesTable.status, "active")))
;

  if (!party && req.userRole !== "admin") 
{
 res.status(403).json(
{
 error: "Access denied" 
}
)
;
 return
;
 
}


  const rows = await db.select().from(clearanceRequestsTable)
    .where(eq(clearanceRequestsTable.caseId, caseId))
    .orderBy(clearanceRequestsTable.createdAt)
;

  res.json(rows.map(r => (
{

    id: r.id, caseId: r.caseId, clearanceType: r.clearanceType,
    status: r.status, figuresAmount: r.figuresAmount,
    figuresReceivedAt: r.figuresReceivedAt, paymentConfirmedAt: r.paymentConfirmedAt,
    certificateUrl: r.certificateUrl, certificateFileKey: r.certificateFileKey,
    municipalityReference: r.municipalityReference,
    notes: r.notes, createdAt: r.createdAt, updatedAt: r.updatedAt,
  
}
)))
;

}
)
;


// ─── POST /cases/:caseId/clearances ───────────────────────────────────────────

router.post("/cases/:caseId/clearances", requireAuth, async (req: AuthRequest, res): Promise<void> => 
{

  const caseId = Array.isArray(req.params.caseId) ? req.params.caseId[0] : req.params.caseId
;

  const [party] = await db.select().from(casePartiesTable).where(and(eq(casePartiesTable.caseId, caseId), eq(casePartiesTable.userId, req.userId!), eq(casePartiesTable.status, "active")))
;

  if (!party && req.userRole !== "admin") 
{
 res.status(403).json(
{
 error: "Access denied" 
}
)
;
 return
;
 
}


  const 
{
 clearanceType, propertyAddress, municipality 
}
 = req.body
;

  if (!clearanceType || !["rates", "levy"].includes(clearanceType)) 
{

    res.status(400).json(
{
 error: "clearanceType must be 'rates' or 'levy'" 
}
)
;
 return
;

  
}


  // Check not already requested
  const [existingReq] = await db.select(
{
 id: clearanceRequestsTable.id 
}
)
    .from(clearanceRequestsTable)
    .where(and(
      eq(clearanceRequestsTable.caseId, caseId),
      eq(clearanceRequestsTable.clearanceType, clearanceType),
      ne(clearanceRequestsTable.status, "cancelled"),
    ))
;

  if (existingReq) 
{

    res.status(409).json(
{
 error: `A ${clearanceType} clearance request already exists`, requestId: existingReq.id 
}
)
;
 return
;

  
}


  // Get listing info for municipality provider
  const [txCase] = await db.select().from(casesTable).where(eq(casesTable.id, caseId))
;

  const [listing] = txCase ? await db.select().from(listingsTable).where(eq(listingsTable.id, txCase.listingId)) : []
;

  const [user] = await db.select().from(usersTable).where(eq(usersTable.id, req.userId!))
;


  // Call municipality provider
  const providerResponse = await municipalityProvider.requestFigures(
{

    caseId,
    clearanceType: clearanceType as "rates" | "levy",
    propertyAddress: propertyAddress ?? listing?.streetAddress ?? "Property",
    municipality: municipality ?? listing?.city ?? "Municipality",
    ownerName: user ? `${user.firstName} ${user.lastName}` : "Owner",
  
}
)
;


  const requestId = `cr-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`
;

  await db.insert(clearanceRequestsTable).values(
{

    id: requestId,
    caseId,
    clearanceType,
    status: "requested",
    municipalityReference: providerResponse.reference,
    notes: providerResponse.message,
  
}
)
;


  // Write audit event
  await db.insert(auditEventsTable).values(
{

    caseId, eventType: "clearance_requested",
    description: `${clearanceType.charAt(0).toUpperCase() + clearanceType.slice(1)} clearance figures requested. Reference: ${providerResponse.reference}`,
    milestone: false, stage: txCase?.stage ?? "compliance_clearances", createdBy: req.userId!,
  
}
)
;


  // Simulate async municipality response — figures arrive after a delay
  const delayMs = providerResponse.responseDelayMs
;

  setTimeout(async () => 
{

    try 
{

      const figures = providerResponse.estimatedFigures ?? 5000_00
;

      await db.update(clearanceRequestsTable).set(
{

        status: "figures_received",
        figuresAmount: figures,
        figuresReceivedAt: new Date(),
        updatedAt: new Date(),
      
}
).where(eq(clearanceRequestsTable.id, requestId))
;

      // Notify seller
      if (party.userId) 
{

        await db.insert(notificationsTable).values(
{

          userId: party.userId!,
          type: "milestone",
          title: `${clearanceType.charAt(0).toUpperCase() + clearanceType.slice(1)} clearance figures received`,
          message: `Clearance figures of R ${Math.round(figures / 100).toLocaleString("en-ZA")} received from the municipality. Please confirm payment.`,
          caseId, actionUrl: `/cases/${caseId}`,
        
}
)
;

      
}

    
}
 catch (e) 
{
 console.error("Clearance figures simulation error:", e)
;
 
}

  
}
, delayMs)
;


  res.status(201).json(
{

    requestId, clearanceType, status: "requested",
    municipalityReference: providerResponse.reference,
    message: providerResponse.message,
    estimatedFigures: providerResponse.estimatedFigures,
    dueByDate: providerResponse.dueByDate,
  
}
)
;

}
)
;


// ─── PATCH /cases/:caseId/clearances/:requestId ───────────────────────────────

router.patch("/cases/:caseId/clearances/:requestId", requireAuth, async (req: AuthRequest, res): Promise<void> => 
{

  const caseId = Array.isArray(req.params.caseId) ? req.params.caseId[0] : req.params.caseId
;

  const requestId = Array.isArray(req.params.requestId) ? req.params.requestId[0] : req.params.requestId
;


  const [party] = await db.select().from(casePartiesTable).where(and(eq(casePartiesTable.caseId, caseId), eq(casePartiesTable.userId, req.userId!), eq(casePartiesTable.status, "active")))
;

  if (!party && req.userRole !== "admin") 
{
 res.status(403).json(
{
 error: "Access denied" 
}
)
;
 return
;
 
}


  const [existing] = await db.select().from(clearanceRequestsTable)
    .where(and(eq(clearanceRequestsTable.id, requestId), eq(clearanceRequestsTable.caseId, caseId)))
;

  if (!existing) 
{
 res.status(404).json(
{
 error: "Clearance request not found" 
}
)
;
 return
;
 
}


  const 
{
 action, certificateUrl, certificateFileKey, figuresAmount, notes 
}
 = req.body
;


  if (action === "confirm_payment") 
{

    await db.update(clearanceRequestsTable).set(
{

      status: "payment_confirmed",
      paymentConfirmedAt: new Date(),
      updatedAt: new Date(),
    
}
).where(eq(clearanceRequestsTable.id, requestId))
;

  
}
 else if (action === "upload_certificate") 
{

    // certificateUrl is optional here — a stub marks intent; a real upload flow can provide it.
    const urlToStore = certificateUrl ?? `/clearances/${requestId}/certificate-pending`
;

    await db.update(clearanceRequestsTable).set(
{

      status: "certificate_uploaded",
      certificateUrl: urlToStore,
      certificateFileKey: certificateFileKey ?? null,
      updatedAt: new Date(),
    
}
).where(eq(clearanceRequestsTable.id, requestId))
;

  
}
 else if (action === "update_figures") 
{

    await db.update(clearanceRequestsTable).set(
{

      figuresAmount: Number(figuresAmount),
      notes: notes ?? existing.notes,
      figuresReceivedAt: new Date(),
      status: "figures_received",
      updatedAt: new Date(),
    
}
).where(eq(clearanceRequestsTable.id, requestId))
;

  
}
 else 
{

    res.status(400).json(
{
 error: "action must be 'confirm_payment', 'upload_certificate', or 'update_figures'" 
}
)
;

    return
;

  
}


  const [updated] = await db.select().from(clearanceRequestsTable)
    .where(eq(clearanceRequestsTable.id, requestId))
;


  await db.insert(auditEventsTable).values(
{

    caseId, eventType: "clearance_updated",
    description: `${existing.clearanceType} clearance: ${action.replace(/_/g, " ")}`,
    milestone: action === "upload_certificate", stage: "compliance_clearances", createdBy: req.userId!,
  
}
)
;


  res.json(
{

    id: updated.id, caseId: updated.caseId, clearanceType: updated.clearanceType,
    status: updated.status, figuresAmount: updated.figuresAmount,
    figuresReceivedAt: updated.figuresReceivedAt, paymentConfirmedAt: updated.paymentConfirmedAt,
    certificateUrl: updated.certificateUrl, certificateFileKey: updated.certificateFileKey,
    municipalityReference: updated.municipalityReference,
    notes: updated.notes, createdAt: updated.createdAt, updatedAt: updated.updatedAt,
  
}
)
;

}
)
;


// ─── POST /cases/:caseId/archive ──────────────────────────────────────────────

router.post("/cases/:caseId/archive", requireAuth, async (req: AuthRequest, res): Promise<void> => 
{

  const caseId = Array.isArray(req.params.caseId) ? req.params.caseId[0] : req.params.caseId
;

  const [txCase] = await db.select().from(casesTable).where(eq(casesTable.id, caseId))
;

  if (!txCase) 
{
 res.status(404).json(
{
 error: "Case not found" 
}
)
;
 return
;
 
}


  // Verify access
  const [party] = await db.select().from(casePartiesTable).where(and(eq(casePartiesTable.caseId, caseId), eq(casePartiesTable.userId, req.userId!), eq(casePartiesTable.status, "active")))
;

  if (!party && req.userRole !== "admin") 
{
 res.status(403).json(
{
 error: "Access denied" 
}
)
;
 return
;
 
}


  // Only cancelled cases can be archived
  if (txCase.status !== "cancelled") 
{

    res.status(400).json(
{
 error: "Only cancelled/lapsed cases can be archived" 
}
)
;

    return
;

  
}


  const archiveId = crypto.randomUUID()
;

  try 
{

    await db.execute(sql`
      INSERT INTO case_archives (id, case_id, user_id)
      VALUES (${archiveId}, ${caseId}, ${req.userId!})
      ON CONFLICT (case_id, user_id) DO NOTHING
    `)
;

  
}
 catch 
{

    res.status(500).json(
{
 error: "Failed to archive case" 
}
)
;
 return
;

  
}


  res.json(
{
 caseId, archived: true 
}
)
;

}
)
;


// ─── DELETE /cases/:caseId/archive ────────────────────────────────────────────

router.delete("/cases/:caseId/archive", requireAuth, async (req: AuthRequest, res): Promise<void> => 
{

  const caseId = Array.isArray(req.params.caseId) ? req.params.caseId[0] : req.params.caseId
;


  // Verify access
  const [party] = await db.select().from(casePartiesTable).where(and(eq(casePartiesTable.caseId, caseId), eq(casePartiesTable.userId, req.userId!), eq(casePartiesTable.status, "active")))
;

  if (!party && req.userRole !== "admin") 
{
 res.status(403).json(
{
 error: "Access denied" 
}
)
;
 return
;
 
}


  await db.execute(sql`
    DELETE FROM case_archives WHERE case_id = ${caseId} AND user_id = ${req.userId!}
  `)
;


  res.json(
{
 caseId, archived: false 
}
)
;

}
)
;


export default router
;
