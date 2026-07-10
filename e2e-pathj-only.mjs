/**
 * Focused test for Path J — task backfill notifications on mid-flow invite.
 * Run directly: node e2e-pathj-only.mjs
 */
const BASE = "http://localhost:8080";
const SELLER_TOKEN = "dev-seller-session-token-thabo";

let passed = 0;
let failed = 0;
const errors = [];

async function api(method, path, body, token) {
  const headers = { "Content-Type": "application/json" };
  if (token) headers["Authorization"] = `Bearer ${token}`;
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers,
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let data;
  try { data = JSON.parse(text); } catch { data = { _raw: text }; }
  return { status: res.status, data };
}

function check(label, condition, detail = "") {
  if (condition) {
    console.log(`  ✅ ${label}`);
    passed++;
  } else {
    console.log(`  ❌ ${label}${detail ? ": " + detail : ""}`);
    failed++;
    errors.push(label + (detail ? ": " + detail : ""));
  }
}

async function pollUntil(fn, timeoutMs = 10000, intervalMs = 500) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await fn()) return true;
    await new Promise(r => setTimeout(r, intervalMs));
  }
  return false;
}

async function registerFreshBuyer(suffix = "") {
  const email = `fresh.buyer.${Date.now()}${suffix}@test.dev`;
  const res = await api("POST", "/api/auth/register", {
    email, password: "TestPass1!", firstName: "Fresh", lastName: "Buyer",
    phone: "+27821000001", popiaConsent: true,
  });
  if (res.status !== 201) return { token: null, email };
  const token = res.data.token;
  // Submit mock identity verification (auto-approves in ~3s)
  await api("POST", "/api/verification/submit-id", {
    documentType: "sa_id",
    documentNumber: `E2E-${Date.now()}`,
    idFileKey: "mock-id-doc.jpg",
    selfieFileKey: "mock-selfie.jpg",
  }, token);
  await pollUntil(async () => {
    const me = await api("GET", "/api/users/me", null, token);
    const tier = me.data?.verificationTier;
    return tier != null && tier !== "unverified" && tier !== 0;
  }, 10000, 500);
  return { token, userId: res.data.user?.id, email };
}

async function registerFreshPro(role, suffix) {
  const email = `fresh.${role.replace(/_/g, ".")}.${Date.now()}${suffix}@test.dev`;
  const regRes = await api("POST", "/api/auth/register", {
    email, password: "TestPass1!", firstName: "Fresh", lastName: role.replace(/_/g, " "),
    phone: "+27821000009", popiaConsent: true,
  });
  if (regRes.status !== 201) { console.log(`    register failed: ${JSON.stringify(regRes.data)}`); return { token: null, email }; }
  const token = regRes.data.token;
  const capRes = await api("POST", "/api/users/me/capabilities", {
    capability: role, firmName: `Test ${role} Firm`,
  }, token);
  if (capRes.status !== 200) { console.log(`    capability failed: ${JSON.stringify(capRes.data)}`); return { token: null, email }; }
  return { token, email, userId: regRes.data.user?.id };
}

async function createFreshCase(buyerSuffix) {
  const buyer = await registerFreshBuyer(buyerSuffix);
  if (!buyer.token) return null;

  // Create a dedicated listing so this script never depends on seeded listings being available.
  const newListRes = await api("POST", "/api/listings", {
    suburb: `Path J ${buyerSuffix}`,
    city: "Johannesburg",
    province: "Gauteng",
    postalCode: "2000",
    propertyType: "freehold",
    erfSize: 450,
    beds: 3,
    baths: 2,
    garages: 1,
    askingPrice: 280000000,   // R2.8m in cents
    maritalStatus: "single",
    isSectionalTitle: false,
  }, SELLER_TOKEN);
  if (newListRes.status !== 201) { console.log(`    Listing create failed: ${JSON.stringify(newListRes.data)}`); return null; }
  const listingId = newListRes.data?.id;
  if (!listingId) return null;

  // Retry offer submission in case verification auto-approval is still pending.
  const askingPrice = newListRes.data?.askingPrice ?? 280000000;
  let offerRes;
  for (let attempt = 1; attempt <= 10; attempt++) {
    offerRes = await api("POST", `/api/listings/${listingId}/offers`, {
      offerPrice: askingPrice,
      depositAmount: Math.round(askingPrice * 0.1),
      financeType: "bond", bondAmount: Math.round(askingPrice * 0.9),
      occupationDate: "2026-10-01", has72HourClause: false,
    }, buyer.token);
    if (offerRes.status === 201) break;
    const errMsg = offerRes.data?.error ?? "";
    if (!errMsg.includes("verification")) break;
    console.log(`    ⏳ verification pending, retrying offer in 5s (attempt ${attempt}/10)…`);
    await new Promise(r => setTimeout(r, 5000));
  }
  if (offerRes.status !== 201) { console.log(`    Offer failed: ${JSON.stringify(offerRes.data)}`); return null; }
  const offerId = offerRes.data?.id;

  await api("POST", `/api/offers/${offerId}/accept`, {}, SELLER_TOKEN);
  await api("POST", `/api/offers/${offerId}/sign`, { signedDocumentUrl: "https://mock/buyer.pdf" }, buyer.token);
  const signRes = await api("POST", `/api/offers/${offerId}/sign`, { signedDocumentUrl: "https://mock/seller.pdf" }, SELLER_TOKEN);
  const caseId = signRes.data?.caseId;
  if (!caseId) { console.log(`    Sign failed: ${JSON.stringify(signRes.data)}`); return null; }
  return { caseId, buyerToken: buyer.token, listingId };
}

console.log("═══════════════════════════════════════");
console.log("PATH J — Task Backfill Notifications on Mid-Flow Invite");
console.log("═══════════════════════════════════════");

// ══════════════════════════════════════════════════════════════════════
// Sub-test 1: Invite bond_attorney AFTER attorneys_appointed stage tasks exist
// bond_application creates 2 bond_attorney tasks; attorneys_appointed adds 1 more = 3 total
// Expected: 1 milestone + 3 task_assigned = 4 notifications
// ══════════════════════════════════════════════════════════════════════
console.log("\n📋 J-1: Invite bond_attorney mid-flow (tasks already exist)…");

const case1 = await createFreshCase("j1");
check("J-1: Created fresh case", !!case1);

if (case1) {
  const { caseId: caseId1, buyerToken: buyerToken1 } = case1;

  const pJ1a = await api("POST", `/api/cases/${caseId1}/progress-stage`, {}, buyerToken1);
  check("J-1: signed→suspensive_conditions", pJ1a.data?.stage === "suspensive_conditions",
    `got ${pJ1a.data?.stage}: ${JSON.stringify(pJ1a.data)}`);

  const pJ1b = await api("POST", `/api/cases/${caseId1}/progress-stage`, {}, buyerToken1);
  check("J-1: suspensive→bond_application", pJ1b.data?.stage === "bond_application",
    `got ${pJ1b.data?.stage}: ${JSON.stringify(pJ1b.data)}`);

  const pJ1c = await api("POST", `/api/cases/${caseId1}/progress-stage`, {}, SELLER_TOKEN);
  check("J-1: bond_application→attorneys_appointed", pJ1c.data?.stage === "attorneys_appointed",
    `got ${pJ1c.data?.stage}: ${JSON.stringify(pJ1c.data)}`);

  const tasksRes = await api("GET", `/api/cases/${caseId1}/tasks`, null, SELLER_TOKEN);
  const baTasksBefore = (tasksRes.data ?? []).filter(t => t.lane === "bond_attorney");
  check("J-1: bond_attorney tasks exist before invite", baTasksBefore.length > 0,
    `found ${baTasksBefore.length} bond_attorney tasks`);
  const baTaskCount = baTasksBefore.length;
  console.log(`   bond_attorney tasks (${baTaskCount}): ${baTasksBefore.map(t => t.title).join(" | ")}`);

  const ba1 = await registerFreshPro("bond_attorney", "j1");
  check("J-1: bond_attorney user registered", !!ba1.token);

  if (ba1.token) {
    const inviteRes = await api("POST", `/api/cases/${caseId1}/parties`, {
      email: ba1.email, role: "bond_attorney",
    }, SELLER_TOKEN);
    check("J-1: Invite bond_attorney 201", inviteRes.status === 201,
      `got ${inviteRes.status}: ${JSON.stringify(inviteRes.data)}`);

    const notifRes = await api("GET", "/api/notifications", null, ba1.token);
    check("J-1: GET /notifications 200", notifRes.status === 200);

    const notifs = notifRes.data ?? [];
    const milestoneNotifs = notifs.filter(n => n.type === "milestone");
    const taskNotifs = notifs.filter(n => n.type === "task_assigned");

    console.log(`   notifications received (${notifs.length}): ${notifs.map(n => n.type + ":" + n.title).join(" | ")}`);

    check("J-1: Welcome milestone notification present",
      milestoneNotifs.some(n =>
        n.title?.toLowerCase().includes("added to a case") ||
        n.message?.toLowerCase().includes("added as bond attorney")),
      `milestone titles: ${milestoneNotifs.map(n => n.title).join(" | ")}`);

    check(`J-1: task_assigned count = ${baTaskCount}`,
      taskNotifs.length === baTaskCount,
      `got ${taskNotifs.length}, expected ${baTaskCount}`);

    check(`J-1: Total notifications = ${1 + baTaskCount}`,
      notifs.length === 1 + baTaskCount,
      `got ${notifs.length}`);

    for (const task of baTasksBefore) {
      const hasNotif = taskNotifs.some(n => n.title?.includes(task.title));
      check(`J-1: task_assigned for "${task.title}"`, hasNotif,
        `task_assigned titles: ${taskNotifs.map(n => n.title).join(" | ")}`);
    }
  }
}

// ══════════════════════════════════════════════════════════════════════
// Sub-test 2: Invite bond_attorney BEFORE any tasks exist (signed stage)
// Expected: only 1 milestone notification (zero task backfill)
// ══════════════════════════════════════════════════════════════════════
console.log("\n📋 J-2: Invite bond_attorney before any tasks exist (signed stage)…");

const case2 = await createFreshCase("j2");
check("J-2: Created fresh case", !!case2);

if (case2) {
  const { caseId: caseId2 } = case2;

  // Note: tasks at signed-stage may exist from prior stage progression on the same case object;
  // the critical assertion is notification behaviour, not zero tasks at this moment.
  const ba2 = await registerFreshPro("bond_attorney", "j2");
  check("J-2: bond_attorney user registered", !!ba2.token);

  if (ba2.token) {
    const inviteRes2 = await api("POST", `/api/cases/${caseId2}/parties`, {
      email: ba2.email, role: "bond_attorney",
    }, SELLER_TOKEN);
    check("J-2: Invite bond_attorney 201", inviteRes2.status === 201,
      `got ${inviteRes2.status}: ${JSON.stringify(inviteRes2.data)}`);

    const notifRes2 = await api("GET", "/api/notifications", null, ba2.token);
    check("J-2: GET /notifications 200", notifRes2.status === 200);

    const notifs2 = notifRes2.data ?? [];
    const taskNotifs2 = notifs2.filter(n => n.type === "task_assigned");
    const milestoneNotifs2 = notifs2.filter(n => n.type === "milestone");

    console.log(`   notifications received (${notifs2.length}): ${notifs2.map(n => n.type + ":" + n.title).join(" | ")}`);

    check("J-2: Exactly 1 notification total", notifs2.length === 1,
      `got ${notifs2.length}: ${notifs2.map(n => n.type + ":" + n.title).join(" | ")}`);
    check("J-2: That notification is milestone", milestoneNotifs2.length === 1,
      `milestone count: ${milestoneNotifs2.length}`);
    check("J-2: No task_assigned notifications", taskNotifs2.length === 0,
      `got ${taskNotifs2.length}`);
  }
}

console.log("\n════════════════════════════════════════");
console.log(`RESULTS: ${passed} passed, ${failed} failed`);
if (errors.length > 0) {
  console.log("\nFailed checks:");
  errors.forEach(e => console.log(`  ❌ ${e}`));
}
console.log("════════════════════════════════════════");
process.exit(failed > 0 ? 1 : 0);
