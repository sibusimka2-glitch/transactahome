import {
  AccountReconciliationConflictError,
  listCanonicalEmailCollisions,
  reconcileCanonicalEmailAccounts,
} from "./services/account-reconciliation";

function option(name: string): string | undefined {
  const index = process.argv.indexOf(`--${name}`);
  return index >= 0 ? process.argv[index + 1] : undefined;
}

async function main(): Promise<void> {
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
      "Usage: pnpm reconcile-accounts --list OR pnpm reconcile-accounts --survivor <id> --duplicate <id> --confirm-email <canonical-email> --confirm-api-stopped",
    );
  }

  const result = await reconcileCanonicalEmailAccounts({ survivorId, duplicateId, canonicalEmail });
  console.log(`Reconciled ${result.removedUserId} into ${result.survivorId} (${result.canonicalEmail}).`);
}

main().catch(error => {
  if (error instanceof AccountReconciliationConflictError) {
    console.error(JSON.stringify({ error: error.message, conflicts: error.conflicts }, null, 2));
  } else {
    console.error(error instanceof Error ? error.message : error);
  }
  process.exit(1);
});