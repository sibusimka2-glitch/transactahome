import {
  AccountReconciliationConflictError,
  OrphanStorageCleanupError,
  listCanonicalEmailCollisions,
  listOrphanedUserReferences,
  removeOrphanedUserReference,
  repairOrphanedUserReference,
  reconcileCanonicalEmailAccounts,
  validateUserReferenceConstraints,
  type UserReferenceTargetKey,
} from "./services/account-reconciliation";

function option(name: string): string | undefined {
  const index = process.argv.indexOf(`--${name}`);
  return index >= 0 ? process.argv[index + 1] : undefined;
}

async function main(): Promise<void> {
  if (process.argv.includes("--list-orphans")) {
    const reports = await listOrphanedUserReferences();
    console.log(JSON.stringify(reports, null, 2));
    if (!reports.some(report => report.orphans.length)) console.log("No orphaned user references found.");
    return;
  }

  const target = option("target") as UserReferenceTargetKey | undefined;
  const recordId = option("record");
  const orphanedUserId = option("orphaned-user");
  const replacementUserId = option("replacement-user");
  if (process.argv.includes("--repair-orphan")) {
    if (!target || !recordId || !orphanedUserId || !replacementUserId) {
      throw new Error("Usage: pnpm reconcile-accounts --repair-orphan --target <target> --record <id> --orphaned-user <id> --replacement-user <id>");
    }
    await repairOrphanedUserReference({ target, recordId, orphanedUserId, replacementUserId });
    console.log(`Repaired ${target} record ${recordId}.`);
    return;
  }
  if (process.argv.includes("--remove-orphan")) {
    if (!target || !recordId || !orphanedUserId || !process.argv.includes("--confirm-remove")) {
      throw new Error("Usage: pnpm reconcile-accounts --remove-orphan --target <target> --record <id> --orphaned-user <id> --confirm-remove");
    }
    const receipt = await removeOrphanedUserReference({ target, recordId, orphanedUserId });
    console.log(JSON.stringify({ operation: "remove_orphan", status: "completed", ...receipt }, null, 2));
    return;
  }
  if (process.argv.includes("--validate-user-links")) {
    await validateUserReferenceConstraints();
    console.log("All user-reference constraints validated successfully.");
    return;
  }

  if (process.argv.includes("--list")) {
    const collisions = await listCanonicalEmailCollisions();
    if (!collisions.length) {
      console.log("No canonical email collisions found.");
      return;
    }
    console.table(collisions.flatMap(collision =>
      collision.users.map(user => ({
        canonicalEmail: collision.canonicalEmail,
        userId: user.id,
        name: user.name,
        role: user.role,
        capabilities: user.capabilities.join(","),
        createdAt: user.createdAt,
      })),
    ));
    return;
  }

  const survivorId = option("survivor");
  const duplicateId = option("duplicate");
  const canonicalEmail = option("confirm-email");
  const apiStopped = process.argv.includes("--confirm-api-stopped");
  if (!survivorId || !duplicateId || !canonicalEmail || !apiStopped) {
    throw new Error(
      "Usage: pnpm reconcile-accounts --list|--list-orphans|--validate-user-links OR use --repair-orphan/--remove-orphan OR reconcile two accounts",
    );
  }

  const result = await reconcileCanonicalEmailAccounts({ survivorId, duplicateId, canonicalEmail });
  console.log(`Reconciled ${result.removedUserId} into ${result.survivorId} (${result.canonicalEmail}).`);
}

main().catch(error => {
  if (error instanceof AccountReconciliationConflictError) {
    console.error(JSON.stringify({ error: error.message, conflicts: error.conflicts }, null, 2));
  } else if (error instanceof OrphanStorageCleanupError) {
    console.error(JSON.stringify({
      operation: "remove_orphan",
      status: "failed",
      error: error.message,
      ...error.details,
    }, null, 2));
  } else {
    console.error(error instanceof Error ? error.message : error);
  }
  process.exit(1);
});