# Reconciling duplicate-email accounts

The API deliberately refuses to start if multiple users have the same email
after trimming whitespace and ignoring case. Do not delete either row or update
foreign keys manually.

1. List collisions:
   `pnpm --filter @workspace/api-server reconcile-accounts --list`
2. Stop every API instance and background worker connected to the database.
   This is mandatory: a request which authenticated as the duplicate before the
   transaction began could otherwise create a new reference during the merge.
3. Review both account IDs, their roles, capabilities, creation dates, and the
   cases each account can access. Deliberately choose the account whose login
   credentials and profile should survive.
4. Reconcile one duplicate:
   `pnpm --filter @workspace/api-server reconcile-accounts --survivor <id> --duplicate <id> --confirm-email <email> --confirm-api-stopped`
5. If the command reports a conflict, resolve the named case-party or
   verification records first. Accounts on opposite sides of an offer must not
   be merged, and in-progress verification must finish or be cancelled.
6. Run `--list` again. When no collisions remain, restart the API. Startup will
   normalize safe email values and create the canonical unique index.

The command runs in one database transaction and locks every affected table. It
also enforces new writes against legacy user-reference foreign keys, preventing
a stale request from creating an orphan after the transaction commits. It
reassigns listing ownership, offers, case parties and tasks, notifications,
verification records, archives, saved searches, favorites, documents, audit
records, bond applications, and case issues. Equivalent favorite/archive rows
are deduplicated. The removed account's sessions and OTPs are revoked rather
than promoted to the survivor. Capabilities and completed verification state
are combined, while the chosen survivor's password and profile remain
authoritative. Phone verification transfers only when both rows contain the
same retained phone number. Any failure rolls the entire reconciliation back.