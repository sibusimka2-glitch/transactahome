import { Router, type IRouter } from "express";
import { db, usersTable, verificationRecordsTable } from "@workspace/db";
import { eq, and, sql } from "drizzle-orm";
import { requireAuth, type AuthRequest } from "../middlewares/auth";
import { isPrivateUploadOwnedBy } from "../lib/upload-storage";
import { identityVerificationProvider } from "../lib/identity-verification";
import { encryptUploadInPlace } from "../lib/secure-storage";

const router: IRouter = Router();

// GET /verification/status
router.get("/verification/status", requireAuth, async (req: AuthRequest, res): Promise<void> => {
  const [record] = await db
    .select()
    .from(verificationRecordsTable)
    .where(eq(verificationRecordsTable.userId, req.userId!))
    .orderBy(sql`${verificationRecordsTable.createdAt} DESC`); // most recent record first

  if (!record) {
    res.json({ tier: 0, status: "not_started", message: null, submittedAt: null, completedAt: null });
    return;
  }

  res.json({
    tier: parseInt(record.tier, 10),
    status: record.status,
    message: record.message ?? null,
    submittedAt: record.submittedAt?.toISOString() ?? null,
    completedAt: record.completedAt?.toISOString() ?? null,
  });
});

// POST /verification/initiate
router.post("/verification/initiate", requireAuth, async (req: AuthRequest, res): Promise<void> => {
  const { idType } = req.body;
  if (!idType || !["sa_id", "passport"].includes(idType)) {
    res.status(400).json({ error: "idType must be 'sa_id' or 'passport'" });
    return;
  }

  const sessionId = crypto.randomUUID();

  res.json({
    sessionId,
    provider: "MockIdentityProvider",
    redirectUrl: null,
    instructions: `Please have your ${idType === "sa_id" ? "South African ID document" : "passport"} and a clear selfie ready. In a well-lit environment, photograph your document flat on a surface, then take a front-facing selfie. Your identity documents are stored encrypted and handled in accordance with POPIA.`,
  });
});

// POST /verification/submit-id
router.post("/verification/submit-id", requireAuth, async (req: AuthRequest, res): Promise<void> => {
  const { documentType, documentNumber, idFileKey, selfieFileKey } = req.body;
  if (!documentType || !documentNumber || !idFileKey || !selfieFileKey) {
    res.status(400).json({ error: "documentType, documentNumber, idFileKey and selfieFileKey are required" });
    return;
  }
  if (
    !isPrivateUploadOwnedBy(idFileKey, req.userId!) ||
    !isPrivateUploadOwnedBy(selfieFileKey, req.userId!)
  ) {
    res.status(403).json({ error: "Uploaded files do not belong to this account" });
    return;
  }

  if (documentType !== "sa_id" && documentType !== "passport") {
    res.status(400).json({ error: "documentType must be 'sa_id' or 'passport'" });
    return;
  }

  // The verification check gates the tier upgrade: document number validity,
  // genuine distinct images, and (with a real provider) liveness + face match
  // of the selfie against the ID document. No pass, no Tier 1.
  const checkResult = await identityVerificationProvider.verify({
    userId: req.userId!,
    documentType,
    documentNumber: String(documentNumber),
    idFileKey,
    selfieFileKey,
  });

  if (!checkResult.passed) {
    await db.delete(verificationRecordsTable).where(and(eq(verificationRecordsTable.userId, req.userId!), eq(verificationRecordsTable.tier, "1")));
    await db.insert(verificationRecordsTable).values({
      userId: req.userId!,
      tier: "1",
      status: "rejected",
      provider: identityVerificationProvider.name,
      documentType,
      documentNumber,
      submittedAt: new Date(),
      completedAt: new Date(),
      message: checkResult.reason ?? "Verification failed.",
    });
    res.status(400).json({ error: checkResult.reason ?? "Verification failed." });
    return;
  }

  // Checks passed — encrypt the identity documents at rest (AES-256-GCM)
  // before anything else happens. POPIA: special personal information.
  await encryptUploadInPlace(idFileKey);
  await encryptUploadInPlace(selfieFileKey);

  // Remove any existing pending Tier 1 record
  await db.delete(verificationRecordsTable).where(and(eq(verificationRecordsTable.userId, req.userId!), eq(verificationRecordsTable.tier, "1")));

  const [record] = await db.insert(verificationRecordsTable).values({
    userId: req.userId!,
    tier: "1",
    status: "processing",
    provider: identityVerificationProvider.name,
    documentType,
    documentNumber,
    idFileKey: `enc_${idFileKey}`,   // content is AES-256-GCM encrypted at rest
    selfieFileKey: `enc_${selfieFileKey}`,
    submittedAt: new Date(),
    message: checkResult.faceMatchScore !== null
      ? `Document and selfie checks passed (face match ${(checkResult.faceMatchScore * 100).toFixed(0)}%). Finalising verification…`
      : "Your identity is being verified.",
  }).returning();

  // Finalise asynchronously (simulates the provider's webhook callback)
  setTimeout(async () => {
    try {
      await db.update(verificationRecordsTable).set({
        status: "approved",
        completedAt: new Date(),
        message: `Identity verified by ${identityVerificationProvider.name}${checkResult.faceMatchScore !== null ? ` (face match ${(checkResult.faceMatchScore * 100).toFixed(0)}%)` : ""}.`,
      }).where(eq(verificationRecordsTable.id, record.id));

      // Upgrade user to Tier 1
      await db.update(usersTable).set({ verificationTier: 1 }).where(eq(usersTable.id, req.userId!));
    } catch (_e) { /* background task */ }
  }, 3000);

  res.json({
    tier: 1,
    status: "processing",
    message: record.message,
    submittedAt: record.submittedAt?.toISOString() ?? null,
    completedAt: null,
  });
});

// POST /verification/submit-proof-of-funds
router.post("/verification/submit-proof-of-funds", requireAuth, async (req: AuthRequest, res): Promise<void> => {
  const { documentType, fileKey } = req.body;
  if (!documentType || !fileKey) {
    res.status(400).json({ error: "documentType and fileKey required" });
    return;
  }
  if (!isPrivateUploadOwnedBy(fileKey, req.userId!)) {
    res.status(403).json({ error: "Uploaded file does not belong to this account" });
    return;
  }

  // Proof of funds is financial personal information — encrypt at rest too.
  await encryptUploadInPlace(fileKey);

  await db.delete(verificationRecordsTable).where(and(eq(verificationRecordsTable.userId, req.userId!), eq(verificationRecordsTable.tier, "2")));

  const [record] = await db.insert(verificationRecordsTable).values({
    userId: req.userId!,
    tier: "2",
    status: "pending",
    provider: "manual_review",
    proofDocumentType: documentType,
    proofFileKey: `enc_${fileKey}`,
    submittedAt: new Date(),
    message: "Your proof of funds is under review. Our team will verify within 1 business day.",
  }).returning();

  // Mock: auto-approve after a delay
  setTimeout(async () => {
    try {
      await db.update(verificationRecordsTable).set({
        status: "approved",
        completedAt: new Date(),
        message: "Proof of funds verified. You are now a Tier 2 qualified buyer.",
      }).where(eq(verificationRecordsTable.id, record.id));
      await db.update(usersTable).set({ verificationTier: 2 }).where(eq(usersTable.id, req.userId!));
    } catch (_e) { /* background task */ }
  }, 5000);

  res.json({
    tier: 2,
    status: "pending",
    message: record.message,
    submittedAt: record.submittedAt?.toISOString() ?? null,
    completedAt: null,
  });
});

export default router;
