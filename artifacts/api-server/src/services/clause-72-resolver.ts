import {
  auditEventsTable,
  caseTasksTable,
  casesTable,
  db,
  notificationsTable,
  offersTable,
} from "@workspace/db";
import { and, eq, isNotNull, lte } from "drizzle-orm";
import { logger } from "../lib/logger";

export const CLAUSE_72_RECOVERY_SIGNAL = "clause_72_startup_recovery";

type Clause72Resolver = () => Promise<number>;

export function createClause72RecoveryMonitor(
  resolver: Clause72Resolver = resolveExpired72HourClauses,
) {
  let startupFailureActive = false;

  return {
    async runStartup(): Promise<void> {
      try {
        const resolved = await resolver();
        logger.info(
          { resolved, source: "startup" },
          "Initial 72-hour clause resolution complete",
        );
      } catch (err) {
        startupFailureActive = true;
        logger.error(
          {
            err,
            operationalSignal: CLAUSE_72_RECOVERY_SIGNAL,
            source: "startup",
            status: "active",
          },
          "Initial 72-hour clause recovery failed; expired transactions may remain pending",
        );
      }
    },

    async runTimer(): Promise<void> {
      try {
        const resolved = await resolver();
        if (startupFailureActive) {
          startupFailureActive = false;
          logger.info(
            {
              operationalSignal: CLAUSE_72_RECOVERY_SIGNAL,
              resolved,
              source: "startup_recovery",
              status: "resolved",
            },
            "72-hour clause startup recovery signal resolved",
          );
        }
      } catch (err) {
        logger.warn(
          {
            err,
            operationalSignal: "clause_72_timer_failure",
            source: "minute_timer",
            status: "active",
          },
          "72-hour clause resolver timer error",
        );
      }
    },
  };
}

export async function resolveExpired72HourClauses(): Promise<number> {
  const now = new Date();
  const expiredCases = await db.select().from(casesTable).where(and(
    eq(casesTable.clause72Resolution, "pending"),
    isNotNull(casesTable.clause72ExpiresAt),
    lte(casesTable.clause72ExpiresAt, now),
  ));

  let resolved = 0;
  for (const originalCase of expiredCases) {
    const didResolve = await db.transaction(async trx => {
      const [claimed] = await trx.update(casesTable).set({
        clause72Resolution: "expired",
        clause72ResolvedAt: now,
        status: "cancelled",
      }).where(and(
        eq(casesTable.id, originalCase.id),
        eq(casesTable.clause72Resolution, "pending"),
        lte(casesTable.clause72ExpiresAt, now),
      )).returning();
      if (!claimed) return false;

      await trx.update(offersTable).set({ status: "lapsed" })
        .where(eq(offersTable.id, originalCase.offerId));

      const [originalOffer] = await trx.select().from(offersTable)
        .where(eq(offersTable.id, originalCase.offerId));
      let competingOffer: typeof offersTable.$inferSelect | undefined;
      if (originalCase.competingCaseId) {
        const [competingCase] = await trx.select().from(casesTable)
          .where(eq(casesTable.id, originalCase.competingCaseId));
        if (competingCase) {
          [competingOffer] = await trx.update(offersTable).set({ status: "accepted" })
            .where(and(eq(offersTable.id, competingCase.offerId), eq(offersTable.status, "pending")))
            .returning();
          await trx.update(casesTable).set({ stage: "otp_signing" })
            .where(and(eq(casesTable.id, competingCase.id), eq(casesTable.status, "active")));
          if (competingOffer) {
            await trx.insert(caseTasksTable).values([
              {
                caseId: competingCase.id,
                title: "Sign Offer to Purchase (buyer)",
                assignedRole: "buyer",
                status: "pending",
                lane: "buyer",
                dueDate: new Date(now.getTime() + 3 * 86400000),
                description: "Review and sign the accepted Offer to Purchase via e-signature or print-sign-scan.",
              },
              {
                caseId: competingCase.id,
                title: "Sign Offer to Purchase (seller)",
                assignedRole: "seller",
                status: "pending",
                lane: "seller",
                dueDate: new Date(now.getTime() + 3 * 86400000),
                description: "Sign the Offer to Purchase to complete the OTP.",
              },
            ]).onConflictDoNothing();
            await trx.insert(auditEventsTable).values({
              caseId: competingCase.id,
              eventType: "competing_offer_accepted_after_clause_expiry",
              description: "The original buyer's 72-hour response window expired. This competing offer was accepted and may proceed to signing.",
              milestone: true,
              stage: "otp_signing",
              createdBy: originalOffer?.sellerId ?? competingOffer.sellerId,
              metadata: { originalCaseId: originalCase.id, expiredAt: now.toISOString() },
            });
          }
        }
      }

      await trx.insert(auditEventsTable).values({
        caseId: originalCase.id,
        eventType: "72_hour_clause_expired",
        description: "The original buyer did not remove their suspensive conditions before the 72-hour deadline. The original transaction lapsed and the competing offer may proceed.",
        milestone: true,
        stage: originalCase.stage,
        createdBy: originalOffer?.sellerId ?? originalCase.offerId,
        metadata: { expiredAt: now.toISOString(), competingCaseId: originalCase.competingCaseId },
      });

      if (originalOffer) {
        const notifications: (typeof notificationsTable.$inferInsert)[] = [
          {
            userId: originalOffer.buyerId,
            type: "offer",
            title: "72-hour clause expired",
            message: "The response window expired before your suspensive conditions were removed. Your transaction has lapsed.",
            caseId: originalCase.id,
            actionUrl: `/cases/${originalCase.id}`,
          },
          {
            userId: originalOffer.sellerId,
            type: "offer",
            title: "Competing offer may proceed",
            message: "The original buyer's 72-hour response window expired. The competing offer is now ready to proceed.",
            caseId: originalCase.competingCaseId ?? originalCase.id,
            actionUrl: `/cases/${originalCase.competingCaseId ?? originalCase.id}`,
          },
        ];
        if (competingOffer && originalCase.competingCaseId) {
          notifications.push({
            userId: competingOffer.buyerId,
            type: "offer",
            title: "Your offer may proceed",
            message: "The earlier buyer's 72-hour response window expired. Your offer has been accepted and is ready for signing.",
            caseId: originalCase.competingCaseId,
            actionUrl: `/cases/${originalCase.competingCaseId}`,
          });
        }
        await trx.insert(notificationsTable).values(notifications);
      }
      return true;
    });
    if (didResolve) resolved++;
  }
  return resolved;
}