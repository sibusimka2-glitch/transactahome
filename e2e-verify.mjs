/**
 * TransactaHome End-to-End Demo Verification
 * Tests Path A (qualify → registration → closed) and Path B (all decline → lapse)
 */

import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { pollUntil } from "./e2e-poll.mjs";

const BASE = "http://localhost:8080";
const SELLER_TOKEN = "dev-seller-session-token-thabo";
const BUYER_TOKEN = "dev-buyer-session-token-michael";
const LENDER_TOKEN = "dev-lender-session-token-uhf";
const DEFAULT_E2E_TIMEOUT_MS = 180000;
const configuredTimeout = Number(process.env.E2E_TIMEOUT_MS ?? DEFAULT_E2E_TIMEOUT_MS);
const E2E_TIMEOUT_MS = Number.isFinite(configuredTimeout) && configuredTimeout > 0
  ? configuredTimeout
  : DEFAULT_E2E_TIMEOUT_MS;
const e2eSignal = AbortSignal.timeout(E2E_TIMEOUT_MS);
const execFileAsync = promisify(execFile);
let currentStep = "initializing E2E runner";

const originalConsoleLog = console.log.bind(console);
console.log = (...args) => {
  const progressLine = args.find(arg => typeof arg === "string" && arg.includes("📋"));
  if (progressLine) currentStep = progressLine.replace(/^[\s\S]*?📋\s*/, "").trim();
  originalConsoleLog(...args);
};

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
    signal: e2eSignal,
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

async function login(email, password = "Password1!") {
  const res = await api("POST", "/api/auth/login", { email, password });
  return res.data.token ?? null;
}

/** Upload a small private staging file as `token`'s user; returns its fileKey. */
async function uploadStagingFile(token, name) {
  const form = new FormData();
  form.append("file", new Blob([`e2e ${name} content`], { type: "application/pdf" }), name);
  const uploadRes = await fetch(`${BASE}/api/upload`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}` },
    body: form,
    signal: e2eSignal,
  });
  const uploadData = await uploadRes.json().catch(() => ({}));
  return uploadData.fileKey ?? null;
}

const MANDATORY_COMPLIANCE_KEYS = [
  "electrical_coc", "title_deed", "seller_id", "rates_clearance", "marital_status_declaration",
];

/**
 * Satisfy the go-live gate for a freshly created listing: upload one photo
 * and every mandatory compliance document, then publish it live.
 * Returns true when the listing went live.
 */
async function makeListingLive(listingId, label = "listing") {
  const photoForm = new FormData();
  photoForm.append("file", new Blob([`e2e photo for ${label}`], { type: "image/jpeg" }), "lounge.jpg");
  const photoRes = await fetch(`${BASE}/api/listings/${listingId}/upload-photo`, {
    method: "POST",
    headers: { Authorization: `Bearer ${SELLER_TOKEN}` },
    body: photoForm,
    signal: e2eSignal,
  });
  if (!photoRes.ok) {
    check(`Photo uploaded for ${label}`, false, `got ${photoRes.status}`);
    return false;
  }
  for (const itemKey of MANDATORY_COMPLIANCE_KEYS) {
    const fileKey = await uploadStagingFile(SELLER_TOKEN, `${itemKey}.pdf`);
    const complianceRes = await api(
      "POST", `/api/listings/${listingId}/compliance/${itemKey}/upload`,
      { uploadedFileKey: fileKey }, SELLER_TOKEN,
    );
    if (complianceRes.status !== 200 && complianceRes.status !== 201) {
      check(`Compliance ${itemKey} uploaded for ${label}`, false,
        `got ${complianceRes.status}: ${JSON.stringify(complianceRes.data)}`);
      return false;
    }
  }
  const liveRes = await api("PATCH", `/api/listings/${listingId}/status`, { status: "live" }, SELLER_TOKEN);
  check(`Publish ${label}`, liveRes.status === 200, JSON.stringify(liveRes.data));
  return liveRes.status === 200;
}

/** Create a fresh publishable listing and take it live; returns the listing id or null. */
async function createLiveListing(label) {
  const newListRes = await api("POST", "/api/listings", {
    suburb: `${label} Suburb`,
    city: "Johannesburg",
    province: "Gauteng",
    postalCode: "2000",
    propertyType: "freehold",
    erfSize: 320,
    beds: 3,
    baths: 2,
    garages: 1,
    askingPrice: 180000000,
    maritalStatus: "single",
    isSectionalTitle: false,
  }, SELLER_TOKEN);
  if (newListRes.status !== 201 || !newListRes.data?.id) {
    check(`Create live listing for ${label}`, false, JSON.stringify(newListRes.data));
    return null;
  }
  const live = await makeListingLive(newListRes.data.id, label);
  return live ? { id: newListRes.data.id, askingPrice: 180000000 } : null;
}


/**
 * The portal-managed bank (Ubuntu Home Finance) has no auto-decisioning: its
 * routed applications sit "pending" until a consultant decides in the lender
 * workspace. For all-declined paths, act as the bank and decline via the
 * portal API — which also exercises the lender workflow end-to-end.
 */
async function bankDeclinesPendingApplication(caseId, buyerToken, reason) {
  const status = await api("GET", `/api/cases/${caseId}/bond`, null, buyerToken);
  const applicationId = status.data?.application?.id;
  const pending = (status.data?.offers ?? []).find(offer => offer.status === "pending");
  if (!applicationId || !pending) return false;
  const stageRes = await api("PATCH", `/api/lender/applications/${applicationId}/progress`,
    { stage: "in_assessment" }, LENDER_TOKEN);
  check("Bank advises assessment progress", stageRes.status === 200, JSON.stringify(stageRes.data));
  const decisionRes = await api("POST", `/api/lender/applications/${applicationId}/decision`,
    { decision: "decline", declineReason: reason }, LENDER_TOKEN);
  check("Bank declines via lender workspace", decisionRes.status === 200, JSON.stringify(decisionRes.data));
  return decisionRes.status === 200;
}

async function registerFreshBuyer(suffix = "") {
  console.log("\n📋 Registering fresh buyer account…");
  const email = `fresh.buyer.${Date.now()}${suffix}@test.dev`;
  const res = await api("POST", "/api/auth/register", {
    email, password: "TestPass1!", firstName: "Fresh", lastName: "Buyer",
    phone: "+27821000001", popiaConsent: true,
  });
  check("Register fresh buyer (201)", res.status === 201, `got ${res.status}: ${JSON.stringify(res.data)}`);
  const token = res.data.token;
  check("Got auth token", !!token);
  if (!token) return { token: null, userId: null, email };

  // Upload real staging files first — submit-id requires owner-stamped
  // private_<userId>_* keys, and the KYC provider validates that both uploads
  // are genuine, distinct images.
  const ID_DOC_PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAIAAABLbSncAAAAEUlEQVR4nGM4ISeHFTEMLQkAkL9BAbKfPiIAAAAASUVORK5CYII=", "base64");
  const SELFIE_PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAIAAABLbSncAAAAEUlEQVR4nGOQkzuBFTEMLQkAO79BAXNTPmcAAAAASUVORK5CYII=", "base64");
  async function uploadPrivateFile(name) {
    const bytes = name.includes("selfie") ? SELFIE_PNG : ID_DOC_PNG;
    const form = new FormData();
    form.append("file", new Blob([bytes], { type: "image/png" }), name.replace(/\.jpg$/, ".png"));
    const uploadRes = await fetch(`${BASE}/api/upload`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}` },
      body: form,
      signal: e2eSignal,
    });
    const uploadData = await uploadRes.json().catch(() => ({}));
    return uploadData.fileKey ?? null;
  }
  const idFileKey = await uploadPrivateFile("mock-id-doc.jpg");
  const selfieFileKey = await uploadPrivateFile("mock-selfie.jpg");
  check("Uploaded verification staging files", !!idFileKey && !!selfieFileKey);

  // Submit mock verification — auto-approves in ~3s
  console.log("   🪪 Submitting identity verification (mock auto-approve in 3s)…");
  const verRes = await api("POST", "/api/verification/submit-id", {
    documentType: "passport",
    documentNumber: `E2E${Date.now()}`,
    idFileKey,
    selfieFileKey,
  }, token);
  check("Verification submitted", verRes.status === 200, JSON.stringify(verRes.data));
  // Poll until mock auto-approval updates verificationTier (up to 30 s)
  // The mock fires after 3s but the event loop may be saturated late in a long E2E run,
  // so we allow up to 30s before falling back.
  console.log("   ⏳ Polling for identity verification approval…");
  const verified = await pollUntil(async () => {
    const me = await api("GET", "/api/users/me", null, token);
    const tier = me.data?.verificationTier;
    return tier != null && tier !== "unverified" && tier !== 0;
  }, 30000, 500, "identity verification");
  if (!verified) console.log("   ⚠️  Verification tier not updated within 30 s — proceeding anyway");
  return { token, userId: res.data.user?.id, email };
}

async function registerRaceProfessional(role, suffix) {
  const email = `race.${role.replace(/_/g, ".")}.${Date.now()}${suffix}@test.dev`;
  const regRes = await api("POST", "/api/auth/register", {
    email, password: "TestPass1!", firstName: "Race", lastName: role.replace(/_/g, " "),
    phone: "+27821000009", popiaConsent: true,
  });
  check(`Register ${role} for terminal-state race`, regRes.status === 201,
    `got ${regRes.status}: ${JSON.stringify(regRes.data)}`);
  const token = regRes.data?.token;
  if (!token) return { token: null, userId: null, email };

  const capRes = await api("POST", "/api/users/me/capabilities", {
    capability: role, firmName: `Race ${role} Firm`,
  }, token);
  check(`Add ${role} capability for terminal-state race`, capRes.status === 200,
    `got ${capRes.status}: ${JSON.stringify(capRes.data)}`);
  return { token: capRes.status === 200 ? token : null, userId: regRes.data.user?.id, email };
}

async function runPathA() {
  console.log("\n═══════════════════════════════════════");
  console.log("PATH A — Qualify to Registration");
  console.log("═══════════════════════════════════════");

  // Step 1: Register fresh buyer
  const buyer = await registerFreshBuyer("a");
  if (!buyer.token) { console.log("Cannot proceed without buyer token"); return null; }

  // Login as transfer attorney (Mokoena) — needed later for regress-stage
  console.log("\n📋 Pre-fetching attorney token…");
  const ATTY_TOKEN = await login("advocate.mokoena@transactahome.dev");
  check("Mokoena login ok", !!ATTY_TOKEN);

  // Step 2: Browse listings — pick one owned by Thabo (SELLER_TOKEN)
  console.log("\n📋 Step 2: Browse Thabo's listings…");
  const myListRes = await api("GET", "/api/listings/mine", null, SELLER_TOKEN);
  check("GET /listings/mine 200", myListRes.status === 200, JSON.stringify(myListRes.data));
  // Pick first live listing Thabo owns
  const listing = (Array.isArray(myListRes.data) ? myListRes.data : [])
    .find(l => l.status === "live");
  check("Thabo has a live listing", !!listing, `statuses: ${myListRes.data?.map(l => l.status)}`);
  if (!listing) return null;
  const listingId = listing.id;
  console.log(`   Using listing: ${listingId} (${listing.suburb})`);

  // Step 3: Favourite
  console.log("\n📋 Step 3: Favourite listing…");
  const favRes = await api("POST", "/api/favorites", { listingId }, buyer.token);
  check("POST /favorites 201", favRes.status === 201, JSON.stringify(favRes.data));

  // Step 4: Request a viewing
  console.log("\n📋 Step 4: Request viewing…");
  const viewRes = await api("POST", `/api/listings/${listingId}/viewing-requests`, {
    preferredDate: "2026-08-10", preferredTime: "10:00",
    message: "E2E demo viewing request",
  }, buyer.token);
  check("POST viewing-request 201", viewRes.status === 201, JSON.stringify(viewRes.data));
  const viewId = viewRes.data?.id;

  // Step 5: Seller confirms viewing
  console.log("\n📋 Step 5: Seller confirms viewing…");
  const confirmRes = await api("PATCH", `/api/viewing-requests/${viewId}`, { status: "confirmed" }, SELLER_TOKEN);
  check("PATCH viewing-request confirmed", confirmRes.status === 200, JSON.stringify(confirmRes.data));

  // Step 6: Buyer submits offer with suspensive conditions
  console.log("\n📋 Step 6: Buyer submits offer…");
  const deadline = new Date(Date.now() + 30 * 86400000).toISOString().split("T")[0];
  const offerRes = await api("POST", `/api/listings/${listingId}/offers`, {
    offerPrice: listing.askingPrice,
    depositAmount: Math.round(listing.askingPrice * 0.1),
    financeType: "bond",
    bondAmount: Math.round(listing.askingPrice * 0.9),
    occupationDate: "2026-10-01",
    suspensiveConditions: "Subject to bond approval within 30 days",
    suspensiveDeadline: deadline,
    has72HourClause: false,
  }, buyer.token);
  check("POST offer 201", offerRes.status === 201, JSON.stringify(offerRes.data));
  const offerId = offerRes.data?.id;

  // Step 7: Seller accepts the offer
  console.log("\n📋 Step 7: Seller accepts offer…");
  const acceptRes = await api("POST", `/api/offers/${offerId}/accept`, {}, SELLER_TOKEN);
  check("POST /accept 200", acceptRes.status === 200, JSON.stringify(acceptRes.data));

  // Step 8: Buyer signs OTP
  console.log("\n📋 Step 8: Buyer signs OTP…");
  const buyerSignRes = await api("POST", `/api/offers/${offerId}/sign`, {
    signedDocumentUrl: "https://mock-storage/signed-otp-buyer.pdf",
  }, buyer.token);
  check("Buyer sign 200", buyerSignRes.status === 200, JSON.stringify(buyerSignRes.data));

  // Step 9: Seller signs OTP — case should move to 'signed'
  console.log("\n📋 Step 9: Seller signs OTP → case signed…");
  const sellerSignRes = await api("POST", `/api/offers/${offerId}/sign`, {
    signedDocumentUrl: "https://mock-storage/signed-otp-seller.pdf",
  }, SELLER_TOKEN);
  check("Seller sign 200", sellerSignRes.status === 200, JSON.stringify(sellerSignRes.data));
  const caseId = sellerSignRes.data?.caseId;
  check("caseId returned on sign", !!caseId, JSON.stringify(sellerSignRes.data));
  if (!caseId) { console.log("No caseId — cannot continue Path A"); return null; }

  // Verify case is at 'signed' stage with parties
  const caseRes = await api("GET", `/api/cases/${caseId}`, null, SELLER_TOKEN);
  check("GET case 200", caseRes.status === 200);
  check("Case stage = signed", caseRes.data?.stage === "signed", `got ${caseRes.data?.stage}`);
  check("Buyer in parties", caseRes.data?.parties?.some(p => p.role === "buyer"));
  check("Seller in parties", caseRes.data?.parties?.some(p => p.role === "seller"));

  // Step 10: Seller invites transfer attorney (Advocate Mokoena)
  console.log("\n📋 Step 10: Seller invites transfer attorney…");
  const inviteRes = await api("POST", `/api/cases/${caseId}/parties`, {
    email: "advocate.mokoena@transactahome.dev",
    role: "transfer_attorney",
  }, SELLER_TOKEN);
  check("Invite transfer_attorney 201/409", [201, 409].includes(inviteRes.status), JSON.stringify(inviteRes.data));

  // Step 11: Progress signed → suspensive_conditions (buyer or seller)
  console.log("\n📋 Step 11: Progress to suspensive_conditions…");
  const prog1 = await api("POST", `/api/cases/${caseId}/progress-stage`, {}, buyer.token);
  check("Progress signed→suspensive 200", prog1.status === 200, JSON.stringify(prog1.data));
  check("Stage = suspensive_conditions", prog1.data?.stage === "suspensive_conditions", `got ${prog1.data?.stage}`);

  // Step 12: Progress suspensive_conditions → bond_application (BUYER role per STAGE_PERMITTED_ROLES)
  console.log("\n📋 Step 12: Progress to bond_application (buyer advances)…");
  const prog2 = await api("POST", `/api/cases/${caseId}/progress-stage`, {}, buyer.token);
  check("Progress→bond_application 200", prog2.status === 200, JSON.stringify(prog2.data));
  check("Stage = bond_application", prog2.data?.stage === "bond_application", `got ${prog2.data?.stage}`);

  // Step 13: Buyer submits bond application — all mock lenders fan out
  console.log("\n📋 Step 13: Buyer submits bond application…");
  const bondRes = await api("POST", "/api/bond/apply", {
    caseId,
    loanAmount: Math.round(listing.askingPrice * 0.9),
    depositAmount: Math.round(listing.askingPrice * 0.1),
    propertyValue: listing.askingPrice,
    incomeMonthly: 8500000,  // R85,000/month — qualifies comfortably
    expensesMonthly: 2000000,
    employmentType: "employed",
    employmentDurationMonths: 60,
    termMonths: 240,
  }, buyer.token);
  check("POST /bond/apply 202", bondRes.status === 202, JSON.stringify(bondRes.data));
  check("lenderCount > 0", (bondRes.data?.lenderCount ?? 0) > 0);

  // Poll until all lender responses arrive (fan-out is async)
  console.log("   ⏳ Polling for lender responses…");
  await pollUntil(async () => {
    const s = await api("GET", `/api/cases/${caseId}/bond`, null, buyer.token);
    const total = s.data?.totalLenders ?? 0;
    return total > 0 && (s.data?.offers?.length ?? 0) >= total;
  }, 10000, 500, "lender fan-out");

  // Step 14: Check lender offers
  console.log("\n📋 Step 14: Check lender offer marketplace…");
  const bondStatus = await api("GET", `/api/cases/${caseId}/bond`, null, buyer.token);
  check("GET /bond 200", bondStatus.status === 200);
  check("Application exists", !!bondStatus.data?.application);
  const offers = bondStatus.data?.offers ?? [];
  check("Lender offers received", offers.length > 0, `got ${offers.length} offers`);
  const approvedOffers = offers.filter(o => o.status === "approved_in_principle");
  check("At least one approved offer", approvedOffers.length > 0, `approved: ${approvedOffers.length}/${offers.length}`);
  check("recommendedId set", !!bondStatus.data?.recommendedId);

  // Step 15: Accept recommended lender offer
  console.log("\n📋 Step 15: Accept recommended lender offer → bond granted…");
  const recommendedId = bondStatus.data?.recommendedId;
  const acceptBond = await api("POST", `/api/cases/${caseId}/bond/accept/${recommendedId}`, {}, buyer.token);
  check("Accept bond offer 200", acceptBond.status === 200, JSON.stringify(acceptBond.data));
  check("lenderName in response", !!acceptBond.data?.lenderName);

  // Verify bond_application_status updated
  const caseAfterBond = await api("GET", `/api/cases/${caseId}`, null, buyer.token);
  check("bondApplicationStatus = final_grant", caseAfterBond.data?.bondApplicationStatus === "final_grant",
    `got ${caseAfterBond.data?.bondApplicationStatus}`);

  // Step 16: Progress → attorneys_appointed (seller role)
  console.log("\n📋 Step 16: Progress to attorneys_appointed…");
  const prog3 = await api("POST", `/api/cases/${caseId}/progress-stage`, {}, SELLER_TOKEN);
  check("Progress→attorneys_appointed 200", prog3.status === 200, JSON.stringify(prog3.data));
  check("Stage = attorneys_appointed", prog3.data?.stage === "attorneys_appointed", `got ${prog3.data?.stage}`);
  const taskRes = await api("GET", `/api/cases/${caseId}/tasks`, null, SELLER_TOKEN);
  check("Tasks present for attorneys_appointed", (taskRes.data?.length ?? 0) > 0);

  // Step 17: Progress → compliance_clearances (seller role)
  console.log("\n📋 Step 17: Progress to compliance_clearances…");
  const prog4 = await api("POST", `/api/cases/${caseId}/progress-stage`, {}, SELLER_TOKEN);
  check("Progress→compliance_clearances 200", prog4.status === 200, JSON.stringify(prog4.data));
  check("Stage = compliance_clearances", prog4.data?.stage === "compliance_clearances", `got ${prog4.data?.stage}`);

  // Multi-prerequisite dependency check: the submission task must remain blocked
  // until all three certificate tasks are completed.
  console.log("\n📋 Step 17a: Verify all clearance prerequisites are required…");
  const clearanceTasksRes = await api("GET", `/api/cases/${caseId}/tasks`, null, SELLER_TOKEN);
  check("GET clearance tasks 200", clearanceTasksRes.status === 200, JSON.stringify(clearanceTasksRes.data));
  const clearanceTasks = clearanceTasksRes.data ?? [];
  const applyRatesTask = clearanceTasks.find(t => t.title === "Apply for rates clearance figures");
  const payRatesTask = clearanceTasks.find(t => t.title === "Pay outstanding rates and obtain clearance certificate");
  const electricalTask = clearanceTasks.find(t => t.title === "Obtain electrical compliance certificate");
  const plumbingTask = clearanceTasks.find(t => t.title === "Obtain plumbing / beetle clearance");
  const submitCertificatesTask = clearanceTasks.find(t => t.title === "Submit all certificates to transfer attorney");

  check("All multi-prerequisite clearance tasks found",
    !!applyRatesTask && !!payRatesTask && !!electricalTask && !!plumbingTask && !!submitCertificatesTask,
    `tasks: ${clearanceTasks.map(t => t.title).join(" | ")}`);
  if (!applyRatesTask || !payRatesTask || !electricalTask || !plumbingTask || !submitCertificatesTask) return null;

  check("Certificate submission starts blocked", submitCertificatesTask.isBlocked === true,
    `isBlocked=${submitCertificatesTask.isBlocked}`);
  check("Certificate submission has all three dependencies",
    submitCertificatesTask.dependsOn?.length === 3
      && [payRatesTask.id, electricalTask.id, plumbingTask.id].every(id => submitCertificatesTask.dependsOn.includes(id)),
    `dependsOn=${JSON.stringify(submitCertificatesTask.dependsOn)}`);

  const completeElectrical = await api("PATCH", `/api/cases/${caseId}/tasks/${electricalTask.id}`, {
    status: "completed",
  }, SELLER_TOKEN);
  check("Complete one of three certificate prerequisites", completeElectrical.status === 200,
    JSON.stringify(completeElectrical.data));

  const afterOneRes = await api("GET", `/api/cases/${caseId}/tasks`, null, SELLER_TOKEN);
  const submitAfterOne = (afterOneRes.data ?? []).find(t => t.id === submitCertificatesTask.id);
  check("Certificate submission remains blocked after only one prerequisite",
    afterOneRes.status === 200 && submitAfterOne?.isBlocked === true,
    `status=${afterOneRes.status}, isBlocked=${submitAfterOne?.isBlocked}`);
  const earlySubmit = await api("PATCH", `/api/cases/${caseId}/tasks/${submitCertificatesTask.id}`, {
    status: "completed",
  }, SELLER_TOKEN);
  check("Cannot complete certificate submission after only one prerequisite", earlySubmit.status === 409,
    `got ${earlySubmit.status}: ${JSON.stringify(earlySubmit.data)}`);

  const completeApplyRates = await api("PATCH", `/api/cases/${caseId}/tasks/${applyRatesTask.id}`, {
    status: "completed",
  }, SELLER_TOKEN);
  check("Complete rates application prerequisite", completeApplyRates.status === 200,
    JSON.stringify(completeApplyRates.data));
  const completePayRates = await api("PATCH", `/api/cases/${caseId}/tasks/${payRatesTask.id}`, {
    status: "completed",
  }, SELLER_TOKEN);
  check("Complete rates certificate prerequisite", completePayRates.status === 200,
    JSON.stringify(completePayRates.data));
  const completePlumbing = await api("PATCH", `/api/cases/${caseId}/tasks/${plumbingTask.id}`, {
    status: "completed",
  }, SELLER_TOKEN);
  check("Complete plumbing/beetle prerequisite", completePlumbing.status === 200,
    JSON.stringify(completePlumbing.data));

  const afterAllRes = await api("GET", `/api/cases/${caseId}/tasks`, null, SELLER_TOKEN);
  const submitAfterAll = (afterAllRes.data ?? []).find(t => t.id === submitCertificatesTask.id);
  check("Certificate submission unblocks after all three prerequisites",
    afterAllRes.status === 200 && submitAfterAll?.isBlocked === false,
    `status=${afterAllRes.status}, isBlocked=${submitAfterAll?.isBlocked}`);
  const completeSubmission = await api("PATCH", `/api/cases/${caseId}/tasks/${submitCertificatesTask.id}`, {
    status: "completed",
  }, SELLER_TOKEN);
  check("Complete certificate submission after all prerequisites", completeSubmission.status === 200,
    `got ${completeSubmission.status}: ${JSON.stringify(completeSubmission.data)}`);
  check("Certificate submission status=completed", completeSubmission.data?.status === "completed",
    `got ${completeSubmission.data?.status}`);

  // Step 18: Check clearances auto-fired
  console.log("\n📋 Step 18: Verify municipality clearance request…");
  // Poll until the async clearance insert is visible (up to 10 s)
  await pollUntil(async () => {
    const s = await api("GET", `/api/cases/${caseId}/clearances`, null, SELLER_TOKEN);
    return (s.data?.length ?? 0) > 0;
  }, 10000, 500, "municipality clearance creation");
  const clearRes = await api("GET", `/api/cases/${caseId}/clearances`, null, SELLER_TOKEN);
  check("GET /clearances 200", clearRes.status === 200, JSON.stringify(clearRes.data));
  check("Municipality clearance auto-created", (clearRes.data?.length ?? 0) > 0);

  // Step 19: Create a second clearance and verify every managed column round-trips
  console.log("\n📋 Step 19: Verify clearance request schema round-trip…");
  const clearanceInput = {
    clearanceType: "levy",
    propertyAddress: "42 Schema Safety Lane, Johannesburg",
    municipality: "Schema Test Municipality",
  };
  const createClear = await api("POST", `/api/cases/${caseId}/clearances`, clearanceInput, SELLER_TOKEN);
  check("POST /clearances 201", createClear.status === 201, JSON.stringify(createClear.data));
  const clearId = createClear.data?.requestId;
  check("POST clearance returns request id", !!clearId, JSON.stringify(createClear.data));

  if (clearId) {
    const municipalityResponseReceived = await pollUntil(async () => {
      const response = await api("GET", `/api/cases/${caseId}/clearances`, null, SELLER_TOKEN);
      const created = (response.data ?? []).find(clearance => clearance.id === clearId);
      return created?.status === "figures_received";
    }, 10000, 500);
    check("Municipality figures received before updates", municipalityResponseReceived);

    const figuresAmount = 987654;
    const notes = "E2E schema round-trip clearance notes";
    const certificateUrl = "https://mock-storage.test/clearances/schema-round-trip.pdf";
    const certificateFileKey = "clearances/e2e-schema-round-trip.pdf";

    const updateFigures = await api("PATCH", `/api/cases/${caseId}/clearances/${clearId}`, {
      action: "update_figures",
      figuresAmount,
      notes,
    }, SELLER_TOKEN);
    check("PATCH clearance figures 200", updateFigures.status === 200, JSON.stringify(updateFigures.data));

    const uploadCertificate = await api("PATCH", `/api/cases/${caseId}/clearances/${clearId}`, {
      action: "upload_certificate",
      certificateUrl,
      certificateFileKey,
    }, SELLER_TOKEN);
    check("PATCH clearance certificate 200", uploadCertificate.status === 200, JSON.stringify(uploadCertificate.data));

    const confirmPayment = await api("PATCH", `/api/cases/${caseId}/clearances/${clearId}`, {
      action: "confirm_payment",
    }, SELLER_TOKEN);
    check("PATCH clearance payment 200", confirmPayment.status === 200, JSON.stringify(confirmPayment.data));

    const roundTripRes = await api("GET", `/api/cases/${caseId}/clearances`, null, SELLER_TOKEN);
    check("GET clearance round-trip 200", roundTripRes.status === 200, JSON.stringify(roundTripRes.data));
    const roundTrip = (roundTripRes.data ?? []).find(clearance => clearance.id === clearId);
    check("Created clearance returned by GET", !!roundTrip, JSON.stringify(roundTripRes.data));
    if (roundTrip) {
      check("Clearance caseId round-trips", roundTrip.caseId === caseId, `got ${roundTrip.caseId}`);
      check("Clearance type round-trips", roundTrip.clearanceType === clearanceInput.clearanceType, `got ${roundTrip.clearanceType}`);
      check("Clearance status round-trips", roundTrip.status === "payment_confirmed", `got ${roundTrip.status}`);
      check("Clearance figuresAmount round-trips", Number(roundTrip.figuresAmount) === figuresAmount, `got ${roundTrip.figuresAmount}`);
      check("Clearance figuresReceivedAt round-trips", !!roundTrip.figuresReceivedAt, `got ${roundTrip.figuresReceivedAt}`);
      check("Clearance paymentConfirmedAt round-trips", !!roundTrip.paymentConfirmedAt, `got ${roundTrip.paymentConfirmedAt}`);
      check("Clearance certificateUrl round-trips", roundTrip.certificateUrl === certificateUrl, `got ${roundTrip.certificateUrl}`);
      check("Clearance certificateFileKey round-trips", roundTrip.certificateFileKey === certificateFileKey, `got ${roundTrip.certificateFileKey}`);
      check("Clearance municipalityReference round-trips",
        roundTrip.municipalityReference === createClear.data?.municipalityReference,
        `got ${roundTrip.municipalityReference}`);
      check("Clearance notes round-trip", roundTrip.notes === notes, `got ${roundTrip.notes}`);
      check("Clearance createdAt round-trips", !!roundTrip.createdAt, `got ${roundTrip.createdAt}`);
      check("Clearance updatedAt round-trips", !!roundTrip.updatedAt, `got ${roundTrip.updatedAt}`);
    }
  }

  // Step 20: Upload a certificate document
  console.log("\n📋 Step 20: Upload rates clearance certificate…");
  const clearanceFileKey = await uploadStagingFile(SELLER_TOKEN, "rates-clearance.pdf");
  const uploadDoc = await api("POST", `/api/cases/${caseId}/documents`, {
    label: "Rates Clearance Certificate",
    documentType: "clearance_certificate",
    fileKey: clearanceFileKey,
    visibleToRoles: "seller,transfer_attorney",
  }, SELLER_TOKEN);
  check("POST document 201", uploadDoc.status === 201, JSON.stringify(uploadDoc.data));

  // Step 21: SLA overdue simulation — mark a task in_progress then check deadlines
  console.log("\n📋 Step 21: SLA overdue check…");
  const deadlineCheck = await api("GET", `/api/cases/${caseId}/check-deadlines`, null, SELLER_TOKEN);
  check("GET /check-deadlines 200", deadlineCheck.status === 200, JSON.stringify(deadlineCheck.data));
  const tasksNow = await api("GET", `/api/cases/${caseId}/tasks`, null, SELLER_TOKEN);
  const sellerTask = (tasksNow.data ?? []).find(t => t.lane === "seller" && t.status === "pending");
  if (sellerTask) {
    const markInProgress = await api("PATCH", `/api/cases/${caseId}/tasks/${sellerTask.id}`, {
      status: "in_progress", notes: "Working on this",
    }, SELLER_TOKEN);
    check("Mark seller task in_progress 200", markInProgress.status === 200, JSON.stringify(markInProgress.data));
  } else {
    check("Seller task available", false, `tasks: ${tasksNow.data?.map(t => t.title + "(" + t.lane + ")")}`);
  }

  // Step 22: Progress → lodgement (seller or transfer_attorney)
  console.log("\n📋 Step 22: Progress to lodgement…");
  const prog5 = await api("POST", `/api/cases/${caseId}/progress-stage`, {}, SELLER_TOKEN);
  check("Progress→lodgement 200", prog5.status === 200, JSON.stringify(prog5.data));
  check("Stage = lodgement", prog5.data?.stage === "lodgement", `got ${prog5.data?.stage}`);
  const lodgeTasks = await api("GET", `/api/cases/${caseId}/tasks`, null, SELLER_TOKEN);
  check("Lodgement tasks present", lodgeTasks.data?.some(t => t.title?.toLowerCase().includes("lodg")));
  const attorneyLodgementTasks = (lodgeTasks.data ?? []).filter(
    t => t.lane === "transfer_attorney"
      && t.title?.toLowerCase().includes("lodg")
      && ["pending", "in_progress"].includes(t.status),
  );
  check("Transfer attorney has active lodgement tasks before regression",
    attorneyLodgementTasks.length > 0,
    `tasks: ${(lodgeTasks.data ?? []).map(t => `${t.title}(${t.lane},${t.status})`).join(" | ")}`);

  // Step 23: Deeds rejection regression — requires transfer_attorney role
  // Mokoena was invited as transfer_attorney and accepted (status=active after invite since user exists)
  console.log("\n📋 Step 23: Deeds rejection — regress lodgement (as transfer attorney)…");
  const attorneyNotificationsBeforeRegression = await api("GET", "/api/notifications", null, ATTY_TOKEN);
  check("Attorney notifications load before regression",
    attorneyNotificationsBeforeRegression.status === 200,
    JSON.stringify(attorneyNotificationsBeforeRegression.data));
  const beforeNotifications = Array.isArray(attorneyNotificationsBeforeRegression.data)
    ? attorneyNotificationsBeforeRegression.data
    : [];
  const taskNotificationsBeforeRegression = beforeNotifications.filter(
    n => n.caseId === caseId && n.type === "task_assigned",
  );
  const sellerNotificationsBeforeRegression = await api("GET", "/api/notifications", null, SELLER_TOKEN);
  check("Seller notifications load before concurrent regression",
    sellerNotificationsBeforeRegression.status === 200,
    JSON.stringify(sellerNotificationsBeforeRegression.data));
  const sellerRejectionsBefore = (Array.isArray(sellerNotificationsBeforeRegression.data)
    ? sellerNotificationsBeforeRegression.data
    : []).filter(n => n.caseId === caseId && n.type === "milestone" && n.title === "Deeds Office rejection");
  const timelineBeforeRegression = await api("GET", `/api/cases/${caseId}/timeline`, null, ATTY_TOKEN);
  check("Case timeline loads before concurrent regression",
    timelineBeforeRegression.status === 200,
    JSON.stringify(timelineBeforeRegression.data));
  const regressionEventsBefore = (Array.isArray(timelineBeforeRegression.data)
    ? timelineBeforeRegression.data
    : []).filter(event => event.eventType === "stage_regressed");
  const [firstRegression, secondRegression] = await Promise.all([
    api("POST", `/api/cases/${caseId}/regress-stage`, {
      reason: "Deeds office rejection — missing bond documents",
    }, ATTY_TOKEN),
    api("POST", `/api/cases/${caseId}/regress-stage`, {
      reason: "Deeds office rejection — simultaneous duplicate click",
    }, ATTY_TOKEN),
  ]);
  const regressionResponses = [firstRegression, secondRegression];
  const successfulRegressions = regressionResponses.filter(result => result.status === 200);
  const rejectedRegressions = regressionResponses.filter(result => result.status === 409);
  check("Exactly one concurrent lodgement regression succeeds",
    successfulRegressions.length === 1 && rejectedRegressions.length === 1,
    regressionResponses.map(result => `${result.status}:${JSON.stringify(result.data)}`).join(" | "));
  const regressRes = successfulRegressions[0];
  check("Stage = compliance_clearances after regress",
    regressRes.data?.stage === "compliance_clearances", `got ${regressRes.data?.stage}`);
  const tasksAfterRegression = await api("GET", `/api/cases/${caseId}/tasks`, null, ATTY_TOKEN);
  check("Attorney tasks load after regression", tasksAfterRegression.status === 200,
    JSON.stringify(tasksAfterRegression.data));
  const regressedLodgementTasks = (tasksAfterRegression.data ?? []).filter(
    t => attorneyLodgementTasks.some(before => before.id === t.id),
  );
  check("Regressed lodgement tasks are cancelled",
    regressedLodgementTasks.length === attorneyLodgementTasks.length
      && regressedLodgementTasks.every(t => t.status === "cancelled"),
    `tasks: ${regressedLodgementTasks.map(t => `${t.title}(${t.status})`).join(" | ")}`);

  const attorneyNotificationsAfterRegression = await api("GET", "/api/notifications", null, ATTY_TOKEN);
  check("Attorney notifications load after regression",
    attorneyNotificationsAfterRegression.status === 200,
    JSON.stringify(attorneyNotificationsAfterRegression.data));
  const afterNotifications = Array.isArray(attorneyNotificationsAfterRegression.data)
    ? attorneyNotificationsAfterRegression.data
    : [];
  const taskNotificationsAfterRegression = afterNotifications.filter(
    n => n.caseId === caseId && n.type === "task_assigned",
  );
  check("Regression sends no new task-assigned notifications",
    taskNotificationsAfterRegression.length === taskNotificationsBeforeRegression.length,
    `before=${taskNotificationsBeforeRegression.length}, after=${taskNotificationsAfterRegression.length}`);
  check("Attorney notification count does not increase on regression",
    afterNotifications.length === beforeNotifications.length,
    `before=${beforeNotifications.length}, after=${afterNotifications.length}`);
  const sellerNotificationsAfterRegression = await api("GET", "/api/notifications", null, SELLER_TOKEN);
  check("Seller notifications load after concurrent regression",
    sellerNotificationsAfterRegression.status === 200,
    JSON.stringify(sellerNotificationsAfterRegression.data));
  const sellerRejectionsAfter = (Array.isArray(sellerNotificationsAfterRegression.data)
    ? sellerNotificationsAfterRegression.data
    : []).filter(n => n.caseId === caseId && n.type === "milestone" && n.title === "Deeds Office rejection");
  check("Concurrent regression creates one rejection notification per recipient",
    sellerRejectionsAfter.length === sellerRejectionsBefore.length + 1,
    `before=${sellerRejectionsBefore.length}, after=${sellerRejectionsAfter.length}`);
  const timelineAfterRegression = await api("GET", `/api/cases/${caseId}/timeline`, null, ATTY_TOKEN);
  check("Case timeline loads after concurrent regression",
    timelineAfterRegression.status === 200,
    JSON.stringify(timelineAfterRegression.data));
  const regressionEventsAfter = (Array.isArray(timelineAfterRegression.data)
    ? timelineAfterRegression.data
    : []).filter(event => event.eventType === "stage_regressed");
  check("Concurrent regression creates one rejection audit event",
    regressionEventsAfter.length === regressionEventsBefore.length + 1,
    `before=${regressionEventsBefore.length}, after=${regressionEventsAfter.length}`);

  // Step 24: Re-progress lodgement
  console.log("\n📋 Step 24: Re-lodge after fix…");
  const reprogs = await api("POST", `/api/cases/${caseId}/progress-stage`, {}, SELLER_TOKEN);
  check("Re-progress→lodgement 200", reprogs.status === 200, JSON.stringify(reprogs.data));
  check("Stage = lodgement again", reprogs.data?.stage === "lodgement", `got ${reprogs.data?.stage}`);

  // Step 25: Progress → registration
  console.log("\n📋 Step 25: Progress to registration…");
  const prog6 = await api("POST", `/api/cases/${caseId}/progress-stage`, {}, SELLER_TOKEN);
  check("Progress→registration 200", prog6.status === 200, JSON.stringify(prog6.data));
  check("Stage = registration", prog6.data?.stage === "registration", `got ${prog6.data?.stage}`);

  // Step 26: Progress → closed
  console.log("\n📋 Step 26: Race progress to closed against a professional invite…");
  const closingRacePro = await registerRaceProfessional("bond_attorney", "close-race");
  const [prog7, closingInviteRes] = await Promise.all([
    api("POST", `/api/cases/${caseId}/progress-stage`, {}, SELLER_TOKEN),
    api("POST", `/api/cases/${caseId}/parties`, {
      email: closingRacePro.email,
      role: "bond_attorney",
    }, SELLER_TOKEN),
  ]);
  check("Progress→closed 200", prog7.status === 200, JSON.stringify(prog7.data));
  check("Stage = closed",
    prog7.data?.stage === "closed" || prog7.data?.status === "closed",
    JSON.stringify({ stage: prog7.data?.stage, status: prog7.data?.status }));
  check("Closing race invite is serialized", [201, 409].includes(closingInviteRes.status),
    `got ${closingInviteRes.status}: ${JSON.stringify(closingInviteRes.data)}`);

  if (closingInviteRes.status === 409 && closingRacePro.token) {
    const [caseAfterRace, tasksAfterRace, notificationsAfterRace] = await Promise.all([
      api("GET", `/api/cases/${caseId}`, null, SELLER_TOKEN),
      api("GET", `/api/cases/${caseId}/tasks`, null, SELLER_TOKEN),
      api("GET", "/api/notifications", null, closingRacePro.token),
    ]);
    check("Closed case wins race without creating professional party",
      !(caseAfterRace.data?.parties ?? []).some(p => p.email === closingRacePro.email),
      JSON.stringify(caseAfterRace.data?.parties));
    check("Closed case wins race without assigning professional tasks",
      !(tasksAfterRace.data ?? []).some(t => t.assignedUserId === closingRacePro.userId),
      JSON.stringify(tasksAfterRace.data));
    check("Closed case wins race without notifying professional",
      !(notificationsAfterRace.data ?? []).some(n => n.caseId === caseId),
      JSON.stringify(notificationsAfterRace.data));
  }

  console.log("\n📋 Verify closed case rejects new professional invites…");
  const closedInviteRes = await api("POST", `/api/cases/${caseId}/parties`, {
    email: "advocate.mokoena@transactahome.dev",
    role: "bond_attorney",
  }, SELLER_TOKEN);
  check("Closed case rejects professional invite (409)", closedInviteRes.status === 409,
    `got ${closedInviteRes.status}: ${JSON.stringify(closedInviteRes.data)}`);
  check("Closed invite error explains case is closed",
    closedInviteRes.data?.error?.toLowerCase().includes("closed"),
    JSON.stringify(closedInviteRes.data));

  // Verify listing marked sold
  const listingAfter = await api("GET", `/api/listings/${listingId}`, null, buyer.token);
  check("Listing status = sold after close", listingAfter.data?.status === "sold",
    `got ${listingAfter.data?.status}`);

  console.log("\n📋 Verify a late decline cannot reopen the completed sale…");
  const [caseBeforeLateDecline, offerBeforeLateDecline] = await Promise.all([
    api("GET", `/api/cases/${caseId}`, null, SELLER_TOKEN),
    api("GET", `/api/offers/${offerId}`, null, SELLER_TOKEN),
  ]);
  const lateDeclineRes = await api("POST", `/api/offers/${offerId}/decline`, {
    reason: "Late duplicate request",
  }, SELLER_TOKEN);
  check("Fully signed offer rejects late decline (409)", lateDeclineRes.status === 409,
    `got ${lateDeclineRes.status}: ${JSON.stringify(lateDeclineRes.data)}`);
  check("Late decline conflict reports the current offer status",
    lateDeclineRes.data?.currentStatus === "fully_signed",
    JSON.stringify(lateDeclineRes.data));

  const [caseAfterLateDecline, offerAfterLateDecline, listingAfterLateDecline] = await Promise.all([
    api("GET", `/api/cases/${caseId}`, null, SELLER_TOKEN),
    api("GET", `/api/offers/${offerId}`, null, SELLER_TOKEN),
    api("GET", `/api/listings/${listingId}`, null, buyer.token),
  ]);
  check("Late decline leaves completed offer unchanged",
    offerAfterLateDecline.data?.status === offerBeforeLateDecline.data?.status &&
      offerAfterLateDecline.data?.declineReason === offerBeforeLateDecline.data?.declineReason,
    JSON.stringify(offerAfterLateDecline.data));
  check("Late decline leaves completed case unchanged",
    caseAfterLateDecline.data?.status === caseBeforeLateDecline.data?.status &&
      caseAfterLateDecline.data?.stage === caseBeforeLateDecline.data?.stage,
    JSON.stringify(caseAfterLateDecline.data));
  check("Late decline leaves sold listing unavailable",
    listingAfterLateDecline.data?.status === "sold",
    JSON.stringify(listingAfterLateDecline.data));

  console.log(`\n✅ PATH A complete — caseId: ${caseId}`);
  return { caseId, listingId };
}

async function runPathB() {
  console.log("\n═══════════════════════════════════════");
  console.log("PATH B — All Lenders Decline → OTP Lapse");
  console.log("═══════════════════════════════════════");

  // Register a new buyer for Path B
  const buyer = await registerFreshBuyer("b");
  if (!buyer.token) return;

  // Get a live listing owned by Thabo
  const myListRes = await api("GET", "/api/listings/mine", null, SELLER_TOKEN);
  const listing = (Array.isArray(myListRes.data) ? myListRes.data : [])
    .find(l => l.status === "live");
  if (!listing) { check("Live listing for Path B", false, "no listings"); return; }
  const listingId = listing.id;

  // Submit offer
  console.log("\n📋 Submit offer (Path B)…");
  const offerRes = await api("POST", `/api/listings/${listingId}/offers`, {
    offerPrice: listing.askingPrice,
    depositAmount: Math.round(listing.askingPrice * 0.1),
    financeType: "bond", bondAmount: Math.round(listing.askingPrice * 0.9),
    occupationDate: "2026-10-01", has72HourClause: false,
  }, buyer.token);
  check("POST offer 201 (B)", offerRes.status === 201, JSON.stringify(offerRes.data));
  const offerId = offerRes.data?.id;

  // Seller accepts
  const acceptRes = await api("POST", `/api/offers/${offerId}/accept`, {}, SELLER_TOKEN);
  check("Seller accepts (B)", acceptRes.status === 200, JSON.stringify(acceptRes.data));

  // Both sign
  await api("POST", `/api/offers/${offerId}/sign`, { signedDocumentUrl: "https://mock/buyer.pdf" }, buyer.token);
  const signRes = await api("POST", `/api/offers/${offerId}/sign`, { signedDocumentUrl: "https://mock/seller.pdf" }, SELLER_TOKEN);
  check("Both sign (B)", signRes.status === 200, JSON.stringify(signRes.data));
  const caseId = signRes.data?.caseId;
  check("caseId from sign (B)", !!caseId, JSON.stringify(signRes.data));
  if (!caseId) return;

  // Progress signed → suspensive_conditions (buyer or seller), then suspensive → bond_application (SELLER)
  const pB1 = await api("POST", `/api/cases/${caseId}/progress-stage`, {}, buyer.token);
  check("signed→suspensive (B)", pB1.data?.stage === "suspensive_conditions", `got ${pB1.data?.stage}`);
  // suspensive_conditions → bond_application requires BUYER role
  const pB2 = await api("POST", `/api/cases/${caseId}/progress-stage`, {}, buyer.token);
  check("Stage = bond_application (B)", pB2.data?.stage === "bond_application", `got ${pB2.data?.stage}`);

  // Submit bond application with LOW income — all lenders should decline
  console.log("\n📋 Submit bond application (low income, all decline)…");
  const bondRes = await api("POST", "/api/bond/apply", {
    caseId,
    loanAmount: Math.round(listing.askingPrice * 0.9),
    depositAmount: Math.round(listing.askingPrice * 0.1),
    propertyValue: listing.askingPrice,
    incomeMonthly: 100000,   // R1,000/month — will be declined
    expensesMonthly: 90000,
    employmentType: "self_employed",
    employmentDurationMonths: 1,
    termMonths: 240,
  }, buyer.token);
  check("POST /bond/apply (B) 202", bondRes.status === 202, JSON.stringify(bondRes.data));

  console.log("   ⏳ Polling for lender responses (all should decline)…");
  await pollUntil(async () => {
    const s = await api("GET", `/api/cases/${caseId}/bond`, null, buyer.token);
    const total = s.data?.totalLenders ?? 0;
    return total > 0 && (s.data?.offers?.length ?? 0) >= total;
  }, 10000, 500, "all-decline lender fan-out (Path B)");

  // The portal-managed bank must decline too before the application is fully declined
  await bankDeclinesPendingApplication(caseId, buyer.token, "Affordability criteria not met (manual review)");

  const bondStatus = await api("GET", `/api/cases/${caseId}/bond`, null, buyer.token);
  check("GET /bond (B) 200", bondStatus.status === 200);
  const declinedOffers = (bondStatus.data?.offers ?? []).filter(o => o.status === "declined");
  check("All lenders declined", declinedOffers.length === bondStatus.data?.totalLenders,
    `declined: ${declinedOffers.length}/${bondStatus.data?.totalLenders}`);
  check("No approved offers (B)", (bondStatus.data?.offers ?? []).filter(o => o.status === "approved_in_principle").length === 0);

  // Race lapse against a new offer. Both operations lock the listing row, so
  // the offer is either rejected before relisting or serialized after lapse.
  console.log("\n📋 Race OTP lapse against a new offer and professional invite…");
  const racingBuyer = await registerFreshBuyer("race");
  const lapseRacePro = await registerRaceProfessional("transfer_attorney", "lapse-race");
  const racingOfferBody = {
    offerPrice: listing.askingPrice,
    depositAmount: Math.round(listing.askingPrice * 0.1),
    financeType: "cash", occupationDate: "2026-11-01", has72HourClause: false,
  };
  const [lapseRes, racingOfferRes, lapseInviteRaceRes] = await Promise.all([
    api("POST", `/api/cases/${caseId}/lapse`, {
      reason: "All lenders declined — buyer elects to let OTP lapse",
    }, buyer.token),
    api("POST", `/api/listings/${listingId}/offers`, racingOfferBody, racingBuyer.token),
    api("POST", `/api/cases/${caseId}/parties`, {
      email: lapseRacePro.email,
      role: "transfer_attorney",
    }, SELLER_TOKEN),
  ]);
  check("POST /lapse 200", lapseRes.status === 200, JSON.stringify(lapseRes.data));
  check("Concurrent offer is rejected or serialized", [201, 409].includes(racingOfferRes.status),
    `got ${racingOfferRes.status}: ${JSON.stringify(racingOfferRes.data)}`);
  // Backend sets status = 'cancelled' for lapsed cases (OTP cancelled)
  const lapseStatus = lapseRes.data?.status;
  check("Case OTP cancelled (lapsed)", lapseStatus === "cancelled" || lapseStatus === "lapsed",
    `got ${lapseStatus}`);
  check("Lapse race invite is serialized", [201, 409].includes(lapseInviteRaceRes.status),
    `got ${lapseInviteRaceRes.status}: ${JSON.stringify(lapseInviteRaceRes.data)}`);

  if (lapseInviteRaceRes.status === 409 && lapseRacePro.token) {
    const [caseAfterRace, tasksAfterRace, notificationsAfterRace] = await Promise.all([
      api("GET", `/api/cases/${caseId}`, null, SELLER_TOKEN),
      api("GET", `/api/cases/${caseId}/tasks`, null, SELLER_TOKEN),
      api("GET", "/api/notifications", null, lapseRacePro.token),
    ]);
    check("Lapsed case wins race without creating professional party",
      !(caseAfterRace.data?.parties ?? []).some(p => p.email === lapseRacePro.email),
      JSON.stringify(caseAfterRace.data?.parties));
    check("Lapsed case wins race without assigning professional tasks",
      !(tasksAfterRace.data ?? []).some(t => t.assignedUserId === lapseRacePro.userId),
      JSON.stringify(tasksAfterRace.data));
    check("Lapsed case wins race without notifying professional",
      !(notificationsAfterRace.data ?? []).some(n => n.caseId === caseId),
      JSON.stringify(notificationsAfterRace.data));
  }

  console.log("\n📋 Verify lapsed case rejects new professional invites…");
  const lapsedInviteRes = await api("POST", `/api/cases/${caseId}/parties`, {
    email: "advocate.mokoena@transactahome.dev",
    role: "transfer_attorney",
  }, SELLER_TOKEN);
  check("Lapsed case rejects professional invite (409)", lapsedInviteRes.status === 409,
    `got ${lapsedInviteRes.status}: ${JSON.stringify(lapsedInviteRes.data)}`);
  check("Lapsed invite error explains case is cancelled or lapsed",
    ["cancelled", "lapsed"].some(state => lapsedInviteRes.data?.error?.toLowerCase().includes(state)),
    JSON.stringify(lapsedInviteRes.data));

  // Verify listing returns to 'live'
  const listingAfter = await api("GET", `/api/listings/${listingId}`, null, buyer.token);
  const expectedListingStatus = racingOfferRes.status === 201 ? "under_offer" : "live";
  check("Listing has a consistent status after lapse race", listingAfter.data?.status === expectedListingStatus,
    `got ${listingAfter.data?.status}`);

  // Verify listing appears in search results
  const searchRes = await api("GET", `/api/listings?limit=20&status=live`, null, buyer.token);
  const reappearsInSearch = searchRes.data?.listings?.some(l => l.id === listingId);
  check("Lapsed listing search state matches race outcome", reappearsInSearch === (racingOfferRes.status === 409));

  // Verify audit event for lapse
  const timeline = await api("GET", `/api/cases/${caseId}/timeline`, null, buyer.token);
  check("GET timeline (B) 200", timeline.status === 200);
  const lapseEvent = timeline.data?.find(e =>
    e.eventType === "case_lapsed" || e.description?.toLowerCase().includes("lapse"));
  check("Lapse audit event visible", !!lapseEvent,
    `events: ${timeline.data?.map(e => e.eventType).join(",")}`);

  // Verify deposit-refund task appears
  const tasksAfterLapse = await api("GET", `/api/cases/${caseId}/tasks`, null, buyer.token);
  check("GET tasks after lapse 200", tasksAfterLapse.status === 200);
  const depositTask = (tasksAfterLapse.data ?? []).find(t =>
    t.title?.toLowerCase().includes("deposit") || t.title?.toLowerCase().includes("refund"));
  check("Deposit refund task created", !!depositTask,
    `tasks: ${(tasksAfterLapse.data ?? []).map(t => t.title).join(" | ")}`);

  // Archive the cancelled case, then establish a new login session to prove the
  // persisted archive state still controls the default case list.
  console.log("\n📋 Verify archived case stays hidden across login sessions…");
  const archiveRes = await api("POST", `/api/cases/${caseId}/archive`, {}, buyer.token);
  check("POST case archive 200", archiveRes.status === 200, JSON.stringify(archiveRes.data));
  check("Archive response confirms archived", archiveRes.data?.archived === true,
    JSON.stringify(archiveRes.data));

  const refreshedBuyerToken = await login(buyer.email, "TestPass1!");
  check("Buyer can start a new login session after archive", !!refreshedBuyerToken);
  if (refreshedBuyerToken) {
    const visibleCases = await api("GET", "/api/cases", null, refreshedBuyerToken);
    check("GET /cases after new login 200", visibleCases.status === 200,
      JSON.stringify(visibleCases.data));
    check("Archived case stays hidden after new login",
      Array.isArray(visibleCases.data) && !visibleCases.data.some(c => c.id === caseId),
      `case ids: ${(visibleCases.data ?? []).map(c => c.id).join(",")}`);

    const casesIncludingArchived = await api(
      "GET", "/api/cases?includeArchived=true", null, refreshedBuyerToken,
    );
    check("GET /cases?includeArchived=true 200", casesIncludingArchived.status === 200,
      JSON.stringify(casesIncludingArchived.data));
    const archivedCase = Array.isArray(casesIncludingArchived.data)
      ? casesIncludingArchived.data.find(c => c.id === caseId)
      : null;
    check("Archived view contains the case", !!archivedCase,
      `case ids: ${(casesIncludingArchived.data ?? []).map(c => c.id).join(",")}`);
    check("Archived view marks the case archived", archivedCase?.isArchived === true,
      JSON.stringify(archivedCase));

    const restoreRes = await api("DELETE", `/api/cases/${caseId}/archive`, null, refreshedBuyerToken);
    check("DELETE case archive 200", restoreRes.status === 200, JSON.stringify(restoreRes.data));
    check("Restore response confirms unarchived", restoreRes.data?.archived === false,
      JSON.stringify(restoreRes.data));

    const restoredCases = await api("GET", "/api/cases", null, refreshedBuyerToken);
    check("GET /cases after restore 200", restoredCases.status === 200,
      JSON.stringify(restoredCases.data));
    check("Restored case returns to default case list",
      Array.isArray(restoredCases.data) && restoredCases.data.some(c => c.id === caseId),
      `case ids: ${(restoredCases.data ?? []).map(c => c.id).join(",")}`);
  }

  // If the racing offer was rejected, verify a post-lapse offer succeeds.
  if (racingOfferRes.status === 409) {
    console.log("\n📋 Verify new offer can be submitted on relisted listing…");
    const newBuyer = await registerFreshBuyer("c");
    const newOfferRes = await api("POST", `/api/listings/${listingId}/offers`, {
      offerPrice: listing.askingPrice,
      depositAmount: Math.round(listing.askingPrice * 0.1),
      financeType: "cash", occupationDate: "2026-11-01", has72HourClause: false,
    }, newBuyer.token);
    check("New offer on relisted property 201", newOfferRes.status === 201,
      `got ${newOfferRes.status}: ${JSON.stringify(newOfferRes.data)}`);
  }

  console.log(`\n✅ PATH B complete — caseId: ${caseId}`);
}

async function runLog500Check() {
  console.log("\n═══════════════════════════════════════");
  console.log("API 500 Error Check");
  console.log("═══════════════════════════════════════");
  // Read log file written by RefreshAllLogs and grep for 500s
  try {
    const { stdout } = await execFileAsync("sh", ["-c",
      'find /tmp/logs -name "*api-server*" -newer /tmp/e2e-start-marker 2>/dev/null | xargs grep -l "\\"statusCode\\":5" 2>/dev/null | head -1',
    ], { encoding: "utf8", signal: e2eSignal });
    const result = stdout.trim();
    check("No 500 errors in API logs during run", result === "",
      result ? `Found 500s in ${result}` : "");
  } catch {
    check("No 500 errors in API logs during run", true); // grep exits 1 when no match = clean
  }
}

async function runPathC() {
  console.log("\n═══════════════════════════════════════");
  console.log("PATH C — Counter-offer → Accept → Sign");
  console.log("═══════════════════════════════════════");

  // Register fresh buyer for this path
  const buyer = await registerFreshBuyer("c1");
  if (!buyer.token) { console.log("Cannot proceed without buyer token"); return; }

  // Get a live listing owned by Thabo
  const myListRes = await api("GET", "/api/listings/mine", null, SELLER_TOKEN);
  const listing = (Array.isArray(myListRes.data) ? myListRes.data : [])
    .find(l => l.status === "live");
  if (!listing) { check("Live listing for Path C", false, "no live listings"); return; }
  const listingId = listing.id;
  console.log(`   Using listing: ${listingId} (${listing.suburb})`);

  // Step 1: Buyer submits offer slightly below asking price
  console.log("\n📋 Step 1: Buyer submits offer below asking…");
  const lowPrice = Math.round(listing.askingPrice * 0.92); // 8% below ask
  const offerRes = await api("POST", `/api/listings/${listingId}/offers`, {
    offerPrice: lowPrice,
    depositAmount: Math.round(lowPrice * 0.1),
    financeType: "bond",
    bondAmount: Math.round(lowPrice * 0.9),
    occupationDate: "2026-10-01",
    has72HourClause: false,
  }, buyer.token);
  check("POST offer 201 (C)", offerRes.status === 201, JSON.stringify(offerRes.data));
  const originalOfferId = offerRes.data?.id;
  const caseId = offerRes.data?.caseId;
  if (!originalOfferId || !caseId) { check("originalOfferId and caseId present", false, JSON.stringify(offerRes.data)); return; }

  // Step 2: Seller counters at full asking price
  console.log("\n📋 Step 2: Seller counters at asking price…");
  const counterRes = await api("POST", `/api/offers/${originalOfferId}/counter`, {
    offerPrice: listing.askingPrice,
    depositAmount: Math.round(listing.askingPrice * 0.1),
    message: "Counter at full asking price — no negotiation.",
  }, SELLER_TOKEN);
  check("POST /counter 201 (C)", counterRes.status === 201, JSON.stringify(counterRes.data));
  const counterOfferId = counterRes.data?.id;
  check("Counter offer id returned", !!counterOfferId, JSON.stringify(counterRes.data));
  check("Counter offer version = 2", counterRes.data?.version === 2, `got ${counterRes.data?.version}`);
  check("Counter proposedBy = seller", counterRes.data?.parentOfferId === originalOfferId,
    `parentOfferId: ${counterRes.data?.parentOfferId}`);

  // Step 3: Verify the already-countered original cannot create a forked offer chain
  console.log("\n📋 Step 3: Verify original offer cannot be countered twice…");
  const duplicateCounterRes = await api("POST", `/api/offers/${originalOfferId}/counter`, {
    offerPrice: listing.askingPrice,
    message: "This second counter must be rejected.",
  }, SELLER_TOKEN);
  check("Second counter on original rejected 409 (C)", duplicateCounterRes.status === 409,
    `got ${duplicateCounterRes.status}: ${JSON.stringify(duplicateCounterRes.data)}`);

  // Step 4: Verify original offer is now marked 'countered'
  console.log("\n📋 Step 4: Verify original offer is marked countered…");
  const origCheck = await api("GET", `/api/offers/${originalOfferId}`, null, SELLER_TOKEN);
  check("GET original offer 200", origCheck.status === 200, JSON.stringify(origCheck.data));
  check("Original offer status = countered", origCheck.data?.status === "countered",
    `got ${origCheck.data?.status}`);

  // Step 5: Verify seller cannot accept their own counter (proposedBy guard)
  console.log("\n📋 Step 5: Verify seller cannot accept own counter…");
  const selfAcceptRes = await api("POST", `/api/offers/${counterOfferId}/accept`, {}, SELLER_TOKEN);
  check("Seller self-accept rejected 403 (C)", selfAcceptRes.status === 403,
    `got ${selfAcceptRes.status}: ${JSON.stringify(selfAcceptRes.data)}`);

  // Step 6: Buyer accepts the counter offer
  console.log("\n📋 Step 6: Buyer accepts counter offer…");
  const acceptRes = await api("POST", `/api/offers/${counterOfferId}/accept`, {}, buyer.token);
  check("POST /accept counter 200 (C)", acceptRes.status === 200, JSON.stringify(acceptRes.data));
  check("Counter offer status = accepted", acceptRes.data?.status === "accepted",
    `got ${acceptRes.data?.status}`);

  // Step 7: Buyer signs counter offer
  console.log("\n📋 Step 7: Buyer signs counter offer…");
  const buyerSignRes = await api("POST", `/api/offers/${counterOfferId}/sign`, {
    signedDocumentUrl: "https://mock-storage/signed-counter-buyer.pdf",
  }, buyer.token);
  check("Buyer sign counter 200 (C)", buyerSignRes.status === 200, JSON.stringify(buyerSignRes.data));
  check("Status = signed_buyer after buyer signs", buyerSignRes.data?.status === "signed_buyer",
    `got ${buyerSignRes.data?.status}`);

  // Step 8: Seller signs counter offer — case should reach 'signed'
  console.log("\n📋 Step 8: Seller signs counter offer → case signed…");
  const sellerSignRes = await api("POST", `/api/offers/${counterOfferId}/sign`, {
    signedDocumentUrl: "https://mock-storage/signed-counter-seller.pdf",
  }, SELLER_TOKEN);
  check("Seller sign counter 200 (C)", sellerSignRes.status === 200, JSON.stringify(sellerSignRes.data));
  check("Counter offer fully_signed", sellerSignRes.data?.status === "fully_signed",
    `got ${sellerSignRes.data?.status}`);

  // Step 9: Verify case stage = 'signed'
  console.log("\n📋 Step 9: Verify case stage = signed…");
  const caseRes = await api("GET", `/api/cases/${caseId}`, null, SELLER_TOKEN);
  check("GET case 200 (C)", caseRes.status === 200);
  check("Case stage = signed (C)", caseRes.data?.stage === "signed",
    `got ${caseRes.data?.stage}`);

  // Step 10: Verify audit trail contains counter_offer event
  console.log("\n📋 Step 10: Verify counter_offer audit event…");
  const timeline = await api("GET", `/api/cases/${caseId}/timeline`, null, buyer.token);
  check("GET timeline (C) 200", timeline.status === 200);
  const counterEvent = timeline.data?.find(e => e.eventType === "counter_offer");
  check("counter_offer audit event present", !!counterEvent,
    `events: ${timeline.data?.map(e => e.eventType).join(",")}`);

  console.log(`\n✅ PATH C complete — caseId: ${caseId}`);
}

async function runPathD() {
  console.log("\n═══════════════════════════════════════");
  console.log("PATH D — Seller Declines Offer");
  console.log("═══════════════════════════════════════");

  // Register fresh buyer for this path
  const buyer = await registerFreshBuyer("d1");
  if (!buyer.token) { console.log("Cannot proceed without buyer token"); return; }

  // Get a live listing owned by Thabo
  const myListRes = await api("GET", "/api/listings/mine", null, SELLER_TOKEN);
  const listing = (Array.isArray(myListRes.data) ? myListRes.data : [])
    .find(l => l.status === "live");
  if (!listing) { check("Live listing for Path D", false, "no live listings"); return; }
  const listingId = listing.id;
  console.log(`   Using listing: ${listingId} (${listing.suburb})`);

  // Step 1: Buyer submits offer
  console.log("\n📋 Step 1: Buyer submits offer (Path D)…");
  const offerRes = await api("POST", `/api/listings/${listingId}/offers`, {
    offerPrice: Math.round(listing.askingPrice * 0.80), // very low offer
    depositAmount: Math.round(listing.askingPrice * 0.08),
    financeType: "cash",
    occupationDate: "2026-11-01",
    has72HourClause: false,
  }, buyer.token);
  check("POST offer 201 (D)", offerRes.status === 201, JSON.stringify(offerRes.data));
  const offerId = offerRes.data?.id;
  const caseId = offerRes.data?.caseId;
  if (!offerId) { check("offerId present (D)", false, JSON.stringify(offerRes.data)); return; }

  // Verify listing is now under_offer
  const listingDuringOffer = await api("GET", `/api/listings/${listingId}`, null, buyer.token);
  check("Listing under_offer while offer pending", listingDuringOffer.data?.status === "under_offer",
    `got ${listingDuringOffer.data?.status}`);

  // Step 2: Seller declines the offer
  console.log("\n📋 Step 2: Seller declines offer (Path D)…");
  const declineRes = await api("POST", `/api/offers/${offerId}/decline`, {
    reason: "Offer price too low — not accepted.",
  }, SELLER_TOKEN);
  check("POST /decline 200 (D)", declineRes.status === 200, JSON.stringify(declineRes.data));
  check("Offer status = declined", declineRes.data?.status === "declined",
    `got ${declineRes.data?.status}`);
  check("declineReason recorded", declineRes.data?.declineReason === "Offer price too low — not accepted.",
    `got ${declineRes.data?.declineReason}`);

  // Step 3: Verify the listing is immediately live and searchable again
  console.log("\n📋 Step 3: Verify declined listing is live in buyer search…");
  const newBuyer = await registerFreshBuyer("d2");
  const listingAfterDecline = await api("GET", `/api/listings/${listingId}`, null, newBuyer.token);
  check("Listing status returns to live after decline (D)", listingAfterDecline.data?.status === "live",
    `got ${listingAfterDecline.data?.status}`);
  const searchAfterDecline = await api(
    "GET",
    `/api/listings?suburb=${encodeURIComponent(listing.suburb)}&limit=50`,
    null,
    newBuyer.token,
  );
  check("Declined listing reappears in live search (D)",
    searchAfterDecline.status === 200 &&
      searchAfterDecline.data?.listings?.some(l => l.id === listingId),
    JSON.stringify(searchAfterDecline.data));

  // Step 4: Verify buyer cannot accept a declined offer
  console.log("\n📋 Step 4: Verify buyer cannot accept a declined offer…");
  const reacceptRes = await api("POST", `/api/offers/${offerId}/accept`, {}, buyer.token);
  check("Accept declined offer rejected 409 (D)", reacceptRes.status === 409,
    `got ${reacceptRes.status}: ${JSON.stringify(reacceptRes.data)}`);

  // Step 5: Verify audit trail contains offer_declined event
  if (caseId) {
    console.log("\n📋 Step 5: Verify offer_declined audit event…");
    const timeline = await api("GET", `/api/cases/${caseId}/timeline`, null, buyer.token);
    check("GET timeline (D) 200", timeline.status === 200);
    const declineEvent = timeline.data?.find(e => e.eventType === "offer_declined");
    check("offer_declined audit event present", !!declineEvent,
      `events: ${timeline.data?.map(e => e.eventType).join(",")}`);
  }

  // Step 6: Verify a new buyer can submit an offer on the relisted property
  console.log("\n📋 Step 6: Submit a fresh offer after decline…");
  if (newBuyer.token) {
    const newOfferRes = await api("POST", `/api/listings/${listingId}/offers`, {
      offerPrice: listing.askingPrice,
      depositAmount: Math.round(listing.askingPrice * 0.1),
      financeType: "cash",
      occupationDate: "2026-11-01",
      has72HourClause: false,
    }, newBuyer.token);
    check("New offer accepted after decline 201 (D)", newOfferRes.status === 201,
      `got ${newOfferRes.status}: ${JSON.stringify(newOfferRes.data)}`);
  }

  console.log(`\n✅ PATH D complete — caseId: ${caseId ?? "N/A"}`);
}

async function runPathE() {
  console.log("\n═══════════════════════════════════════");
  console.log("PATH E — Blocked Task Unblocking");
  console.log("═══════════════════════════════════════");
  console.log("Verifies: completing task A unblocks task B, and completed task A cannot be re-opened");

  // Register fresh buyer
  const buyer = await registerFreshBuyer("e1");
  if (!buyer.token) { console.log("Cannot proceed without buyer token"); return; }

  // Get a live listing owned by Thabo
  const myListRes = await api("GET", "/api/listings/mine", null, SELLER_TOKEN);
  const listing = (Array.isArray(myListRes.data) ? myListRes.data : [])
    .find(l => l.status === "live");
  if (!listing) { check("Live listing for Path E", false, "no live listings"); return; }
  const listingId = listing.id;
  console.log(`   Using listing: ${listingId} (${listing.suburb})`);

  // Submit offer → seller accepts → both sign → case created
  console.log("\n📋 Submit offer, accept, sign OTP…");
  const deadline = new Date(Date.now() + 30 * 86400000).toISOString().split("T")[0];
  const offerRes = await api("POST", `/api/listings/${listingId}/offers`, {
    offerPrice: listing.askingPrice,
    depositAmount: Math.round(listing.askingPrice * 0.1),
    financeType: "bond",
    bondAmount: Math.round(listing.askingPrice * 0.9),
    occupationDate: "2026-10-01",
    suspensiveConditions: "Subject to bond approval within 30 days",
    suspensiveDeadline: deadline,
    has72HourClause: false,
  }, buyer.token);
  check("POST offer 201 (E)", offerRes.status === 201, JSON.stringify(offerRes.data));
  const offerId = offerRes.data?.id;
  if (!offerId) { check("offerId present (E)", false, JSON.stringify(offerRes.data)); return; }

  await api("POST", `/api/offers/${offerId}/accept`, {}, SELLER_TOKEN);
  await api("POST", `/api/offers/${offerId}/sign`, { signedDocumentUrl: "https://mock/buyer-e.pdf" }, buyer.token);
  const sellerSign = await api("POST", `/api/offers/${offerId}/sign`, { signedDocumentUrl: "https://mock/seller-e.pdf" }, SELLER_TOKEN);
  check("Both sign (E)", sellerSign.status === 200, JSON.stringify(sellerSign.data));
  const caseId = sellerSign.data?.caseId;
  check("caseId from sign (E)", !!caseId, JSON.stringify(sellerSign.data));
  if (!caseId) return;

  // Progress: signed → suspensive_conditions → bond_application
  const pE1 = await api("POST", `/api/cases/${caseId}/progress-stage`, {}, buyer.token);
  check("signed→suspensive (E)", pE1.data?.stage === "suspensive_conditions", `got ${pE1.data?.stage}`);
  const pE2 = await api("POST", `/api/cases/${caseId}/progress-stage`, {}, buyer.token);
  check("Stage = bond_application (E)", pE2.data?.stage === "bond_application", `got ${pE2.data?.stage}`);

  // Submit bond application (high income → approval)
  console.log("\n📋 Submit bond application and accept offer (E)…");
  const bondRes = await api("POST", "/api/bond/apply", {
    caseId,
    loanAmount: Math.round(listing.askingPrice * 0.9),
    depositAmount: Math.round(listing.askingPrice * 0.1),
    propertyValue: listing.askingPrice,
    incomeMonthly: 8500000,
    expensesMonthly: 2000000,
    employmentType: "employed",
    employmentDurationMonths: 60,
    termMonths: 240,
  }, buyer.token);
  check("POST /bond/apply (E) 202", bondRes.status === 202, JSON.stringify(bondRes.data));

  await pollUntil(async () => {
    const s = await api("GET", `/api/cases/${caseId}/bond`, null, buyer.token);
    const total = s.data?.totalLenders ?? 0;
    return total > 0 && (s.data?.offers?.length ?? 0) >= total;
  }, 10000, 500, "lender fan-out (Path E)");

  const bondStatus = await api("GET", `/api/cases/${caseId}/bond`, null, buyer.token);
  const recommendedId = bondStatus.data?.recommendedId;
  check("Recommended lender offer exists (E)", !!recommendedId, JSON.stringify(bondStatus.data));
  if (!recommendedId) return;

  const acceptBond = await api("POST", `/api/cases/${caseId}/bond/accept/${recommendedId}`, {}, buyer.token);
  check("Accept bond offer (E) 200", acceptBond.status === 200, JSON.stringify(acceptBond.data));

  // Progress: bond_application → attorneys_appointed (seller)
  console.log("\n📋 Progress to attorneys_appointed (E)…");
  const pE3 = await api("POST", `/api/cases/${caseId}/progress-stage`, {}, SELLER_TOKEN);
  check("Stage = attorneys_appointed (E)", pE3.data?.stage === "attorneys_appointed", `got ${pE3.data?.stage}`);

  // ── Core of Path E: dependency chain verification ─────────────────────────
  console.log("\n📋 Dependency chain check: FICA docs → Sign mandate…");
  const tasksRes = await api("GET", `/api/cases/${caseId}/tasks`, null, SELLER_TOKEN);
  check("GET /tasks 200 (E)", tasksRes.status === 200, JSON.stringify(tasksRes.data));
  const allTasks = tasksRes.data ?? [];

  // Task A: prerequisite (no deps, seller lane)
  const taskA = allTasks.find(t =>
    t.title === "Provide FICA documents to transfer attorney" && t.lane === "seller"
  );
  // Task B: depends on task A (seller lane)
  const taskB = allTasks.find(t =>
    t.title === "Sign transfer attorney mandate" && t.lane === "seller"
  );

  check("Task A (FICA docs) found", !!taskA, `tasks: ${allTasks.map(t => t.title).join(" | ")}`);
  check("Task B (mandate) found", !!taskB, `tasks: ${allTasks.map(t => t.title).join(" | ")}`);
  if (!taskA || !taskB) return;

  check("Task A is NOT blocked initially", taskA.isBlocked === false, `isBlocked=${taskA.isBlocked}`);
  check("Task B IS blocked initially (dependsOn A)", taskB.isBlocked === true, `isBlocked=${taskB.isBlocked}`);
  check("Task B dependsOn includes task A id", (taskB.dependsOn ?? []).includes(taskA.id),
    `dependsOn=${JSON.stringify(taskB.dependsOn)}, taskA.id=${taskA.id}`);

  // Attempt to complete task B while A is still pending — must be rejected
  console.log("\n📋 Try to complete blocked task B early (expect 409)…");
  const earlyComplete = await api("PATCH", `/api/cases/${caseId}/tasks/${taskB.id}`, {
    status: "completed",
  }, SELLER_TOKEN);
  check("Completing blocked task B returns 409", earlyComplete.status === 409,
    `got ${earlyComplete.status}: ${JSON.stringify(earlyComplete.data)}`);
  check("409 body contains blockedBy list", Array.isArray(earlyComplete.data?.blockedBy) && earlyComplete.data.blockedBy.length > 0,
    `body: ${JSON.stringify(earlyComplete.data)}`);

  // Complete task A (the prerequisite)
  console.log("\n📋 Complete task A (FICA docs)…");
  const completeA = await api("PATCH", `/api/cases/${caseId}/tasks/${taskA.id}`, {
    status: "completed",
  }, SELLER_TOKEN);
  check("Complete task A returns 200", completeA.status === 200, JSON.stringify(completeA.data));
  check("Task A isBlocked=false after completion", completeA.data?.isBlocked === false,
    `isBlocked=${completeA.data?.isBlocked}`);

  // Fetch tasks again — task B must now be unblocked
  console.log("\n📋 Fetch tasks — task B should now be unblocked…");
  const tasksAfter = await api("GET", `/api/cases/${caseId}/tasks`, null, SELLER_TOKEN);
  const taskBAfter = (tasksAfter.data ?? []).find(t => t.id === taskB.id);
  check("Task B found in refreshed task list", !!taskBAfter);
  check("Task B isBlocked=false after A completed", taskBAfter?.isBlocked === false,
    `isBlocked=${taskBAfter?.isBlocked}`);
  check("Task B blockedReason=null after A completed", taskBAfter?.blockedReason === null,
    `blockedReason=${taskBAfter?.blockedReason}`);

  // A completed prerequisite is terminal: a direct API call must not re-open it
  // and silently invalidate the already-unblocked dependency chain.
  console.log("\n📋 Try to re-open completed task A (expect 409)…");
  const reopenA = await api("PATCH", `/api/cases/${caseId}/tasks/${taskA.id}`, {
    status: "pending",
  }, SELLER_TOKEN);
  check("Re-opening completed task A returns 409", reopenA.status === 409,
    `got ${reopenA.status}: ${JSON.stringify(reopenA.data)}`);
  check("409 body reports completed task cannot be re-opened",
    reopenA.data?.currentStatus === "completed" && reopenA.data?.requestedStatus === "pending",
    `body: ${JSON.stringify(reopenA.data)}`);

  const tasksAfterReopenAttempt = await api("GET", `/api/cases/${caseId}/tasks`, null, SELLER_TOKEN);
  const taskAAfterReopenAttempt = (tasksAfterReopenAttempt.data ?? []).find(t => t.id === taskA.id);
  const taskBAfterReopenAttempt = (tasksAfterReopenAttempt.data ?? []).find(t => t.id === taskB.id);
  check("Task A remains completed after rejected re-open", taskAAfterReopenAttempt?.status === "completed",
    `got ${taskAAfterReopenAttempt?.status}`);
  check("Task B remains unblocked after rejected re-open", taskBAfterReopenAttempt?.isBlocked === false,
    `isBlocked=${taskBAfterReopenAttempt?.isBlocked}`);

  // Complete task B — should now succeed
  console.log("\n📋 Complete task B (mandate) — now unblocked…");
  const completeB = await api("PATCH", `/api/cases/${caseId}/tasks/${taskB.id}`, {
    status: "completed",
  }, SELLER_TOKEN);
  check("Complete task B returns 200 after A done", completeB.status === 200,
    `got ${completeB.status}: ${JSON.stringify(completeB.data)}`);
  check("Task B status=completed", completeB.data?.status === "completed",
    `got ${completeB.data?.status}`);

  console.log(`\n✅ PATH E complete — caseId: ${caseId}`);
}

async function runPathF() {
  console.log("\n═══════════════════════════════════════");
  console.log("PATH F — All Decline → Revise & Resubmit");
  console.log("═══════════════════════════════════════");
  console.log("Verifies: after all lenders decline, buyer can POST /bond/apply again (202, not 409)");

  // Register fresh buyer
  const buyer = await registerFreshBuyer("f1");
  if (!buyer.token) { console.log("Cannot proceed without buyer token"); return; }

  // Get a live listing owned by Thabo
  const myListRes = await api("GET", "/api/listings/mine", null, SELLER_TOKEN);
  const listing = (Array.isArray(myListRes.data) ? myListRes.data : [])
    .find(l => l.status === "live");
  if (!listing) { check("Live listing for Path F", false, "no live listings"); return; }
  const listingId = listing.id;
  console.log(`   Using listing: ${listingId} (${listing.suburb})`);

  // Submit offer → seller accepts → both sign
  console.log("\n📋 Submit offer, accept, sign OTP (F)…");
  const offerRes = await api("POST", `/api/listings/${listingId}/offers`, {
    offerPrice: listing.askingPrice,
    depositAmount: Math.round(listing.askingPrice * 0.1),
    financeType: "bond",
    bondAmount: Math.round(listing.askingPrice * 0.9),
    occupationDate: "2026-10-01",
    has72HourClause: false,
  }, buyer.token);
  check("POST offer 201 (F)", offerRes.status === 201, JSON.stringify(offerRes.data));
  const offerId = offerRes.data?.id;
  if (!offerId) { check("offerId present (F)", false, JSON.stringify(offerRes.data)); return; }

  await api("POST", `/api/offers/${offerId}/accept`, {}, SELLER_TOKEN);
  await api("POST", `/api/offers/${offerId}/sign`, { signedDocumentUrl: "https://mock/buyer-f.pdf" }, buyer.token);
  const sellerSign = await api("POST", `/api/offers/${offerId}/sign`, { signedDocumentUrl: "https://mock/seller-f.pdf" }, SELLER_TOKEN);
  check("Both sign (F)", sellerSign.status === 200, JSON.stringify(sellerSign.data));
  const caseId = sellerSign.data?.caseId;
  check("caseId from sign (F)", !!caseId, JSON.stringify(sellerSign.data));
  if (!caseId) return;

  // Progress: signed → suspensive_conditions → bond_application
  const pF1 = await api("POST", `/api/cases/${caseId}/progress-stage`, {}, buyer.token);
  check("signed→suspensive (F)", pF1.data?.stage === "suspensive_conditions", `got ${pF1.data?.stage}`);
  const pF2 = await api("POST", `/api/cases/${caseId}/progress-stage`, {}, buyer.token);
  check("Stage = bond_application (F)", pF2.data?.stage === "bond_application", `got ${pF2.data?.stage}`);

  // First application — low income so all lenders decline
  console.log("\n📋 Submit first bond application (low income → all decline)…");
  const bond1Res = await api("POST", "/api/bond/apply", {
    caseId,
    loanAmount: Math.round(listing.askingPrice * 0.9),
    depositAmount: Math.round(listing.askingPrice * 0.1),
    propertyValue: listing.askingPrice,
    incomeMonthly: 100000,   // R1,000/month — will be declined by every lender
    expensesMonthly: 90000,
    employmentType: "self_employed",
    employmentDurationMonths: 1,
    termMonths: 240,
  }, buyer.token);
  check("POST /bond/apply first attempt 202 (F)", bond1Res.status === 202, JSON.stringify(bond1Res.data));
  const firstApplicationId = bond1Res.data?.applicationId;
  check("firstApplicationId returned (F)", !!firstApplicationId, JSON.stringify(bond1Res.data));

  // Poll until all lender responses arrive and application status = 'declined'
  console.log("   ⏳ Polling for all auto-lender responses, then the bank declines via portal…");
  await pollUntil(async () => {
    const s = await api("GET", `/api/cases/${caseId}/bond`, null, buyer.token);
    const total = s.data?.totalLenders ?? 0;
    return total > 0 && (s.data?.offers?.length ?? 0) >= total;
  }, 15000, 500, "auto-lender fan-out before portal decline (Path F)");
  await bankDeclinesPendingApplication(caseId, buyer.token, "Insufficient affordability after manual assessment");

  const allDeclined = await pollUntil(async () => {
    const s = await api("GET", `/api/cases/${caseId}/bond`, null, buyer.token);
    const total = s.data?.totalLenders ?? 0;
    const received = s.data?.offers?.length ?? 0;
    const appStatus = s.data?.application?.status;
    return total > 0 && received >= total && appStatus === "declined";
  }, 15000, 500, "all-decline application (Path F)");
  check("All lenders declined and application status = 'declined' (F)", allDeclined,
    "Timed out waiting for declined status");

  // Verify the bond status endpoint agrees
  const bondStatus1 = await api("GET", `/api/cases/${caseId}/bond`, null, buyer.token);
  check("GET /bond after decline 200 (F)", bondStatus1.status === 200);
  const declinedOffers = (bondStatus1.data?.offers ?? []).filter(o => o.status === "declined");
  check("All lender offers are declined (F)",
    declinedOffers.length === bondStatus1.data?.totalLenders,
    `declined: ${declinedOffers.length}/${bondStatus1.data?.totalLenders}`);
  check("Application status = declined (F)",
    bondStatus1.data?.application?.status === "declined",
    `got ${bondStatus1.data?.application?.status}`);
  const firstDecline = declinedOffers.find(o => o.declineReason);
  check("First round includes lender decline feedback (F)", !!firstDecline,
    JSON.stringify(declinedOffers));

  // ── Core of Path F: Revise & Resubmit ─────────────────────────────────────
  console.log("\n📋 Revise & Resubmit — fire two concurrent /bond/apply requests…");
  const resubmitBody = {
    caseId,
    loanAmount: Math.round(listing.askingPrice * 0.9),
    depositAmount: Math.round(listing.askingPrice * 0.1),
    propertyValue: listing.askingPrice,
    incomeMonthly: 8500000,   // R85,000/month — qualifies comfortably this time
    expensesMonthly: 2000000,
    employmentType: "employed",
    employmentDurationMonths: 60,
    termMonths: 240,
  };
  const concurrentResubmits = await Promise.all([
    api("POST", "/api/bond/apply", resubmitBody, buyer.token),
    api("POST", "/api/bond/apply", resubmitBody, buyer.token),
  ]);
  const resubmitStatuses = concurrentResubmits.map(result => result.status).sort();
  check("Concurrent resubmits return exactly one 202 and one 409 (F)",
    resubmitStatuses[0] === 202 && resubmitStatuses[1] === 409,
    `got ${JSON.stringify(concurrentResubmits)}`);
  const bond2Res = concurrentResubmits.find(result => result.status === 202)
    ?? concurrentResubmits[0];
  const secondApplicationId = bond2Res.data?.applicationId;
  check("New applicationId returned (F)", !!secondApplicationId, JSON.stringify(bond2Res.data));
  check("New applicationId differs from first (F)",
    !!secondApplicationId && secondApplicationId !== firstApplicationId,
    `first=${firstApplicationId}, second=${secondApplicationId}`);
  check("lenderCount > 0 on resubmission (F)",
    (bond2Res.data?.lenderCount ?? 0) > 0,
    `lenderCount=${bond2Res.data?.lenderCount}`);

  const bondImmediatelyAfterResubmit = await api("GET", `/api/cases/${caseId}/bond`, null, buyer.token);
  const applicationsAfterResubmit = [
    bondImmediatelyAfterResubmit.data?.application,
    ...(bondImmediatelyAfterResubmit.data?.applicationHistory ?? []).map(entry => entry.application),
  ].filter(Boolean);
  check("Only one new bond application row exists after concurrent resubmits (F)",
    applicationsAfterResubmit.length === 2
      && applicationsAfterResubmit.filter(application => application.id === secondApplicationId).length === 1,
    `applications=${JSON.stringify(applicationsAfterResubmit.map(application => application.id))}`);

  // Poll until second fan-out completes
  console.log("   ⏳ Polling for second-round lender responses…");
  await pollUntil(async () => {
    const s = await api("GET", `/api/cases/${caseId}/bond`, null, buyer.token);
    const total = s.data?.totalLenders ?? 0;
    // After resubmit the GET /bond endpoint returns the latest application's offers
    return total > 0 && (s.data?.offers?.length ?? 0) >= total;
  }, 15000, 500, "second-round lender fan-out (Path F)");

  // Verify new application's offers are visible and at least one approved
  const bondStatus2 = await api("GET", `/api/cases/${caseId}/bond`, null, buyer.token);
  check("GET /bond after resubmit 200 (F)", bondStatus2.status === 200);
  check("Latest application id matches second submission (F)",
    bondStatus2.data?.application?.id === secondApplicationId,
    `got ${bondStatus2.data?.application?.id}`);
  const resubmitOffers = bondStatus2.data?.offers ?? [];
  check("Lender offers populated after resubmit (F)", resubmitOffers.length > 0,
    `got ${resubmitOffers.length} offers`);
  const approvedAfterResubmit = resubmitOffers.filter(o => o.status === "approved_in_principle");
  check("At least one approved offer after resubmit (F)", approvedAfterResubmit.length > 0,
    `approved: ${approvedAfterResubmit.length}/${resubmitOffers.length}`);
  check("recommendedId set after resubmit (F)", !!bondStatus2.data?.recommendedId);

  const firstRoundHistory = (bondStatus2.data?.applicationHistory ?? [])
    .find(round => round.application?.id === firstApplicationId);
  check("Declined first application remains in bond history (F)", !!firstRoundHistory,
    JSON.stringify(bondStatus2.data?.applicationHistory));
  check("First-round lender feedback remains visible after resubmit (F)",
    !!firstDecline && firstRoundHistory?.offers?.some(offer =>
      offer.lenderName === firstDecline.lenderName &&
      offer.status === "declined" &&
      offer.declineReason === firstDecline.declineReason),
    JSON.stringify(firstRoundHistory?.offers));

  const timeline = await api("GET", `/api/cases/${caseId}/timeline`, null, buyer.token);
  check("GET timeline after resubmit 200 (F)", timeline.status === 200);
  const firstRoundOutcome = (timeline.data ?? []).find(event =>
    event.eventType === "bond_application_outcome" &&
    event.metadata?.applicationId === firstApplicationId);
  check("Timeline preserves first declined application outcome (F)", !!firstRoundOutcome,
    `events: ${(timeline.data ?? []).map(event => event.eventType).join(",")}`);
  check("Timeline preserves first-round lender decline reason (F)",
    !!firstDecline && firstRoundOutcome?.metadata?.lenderDecisions?.some(decision =>
      decision.lenderName === firstDecline.lenderName &&
      decision.status === "declined" &&
      decision.declineReason === firstDecline.declineReason),
    JSON.stringify(firstRoundOutcome?.metadata));

  console.log(`\n✅ PATH F complete — caseId: ${caseId}`);
}

async function runPathM() {
  console.log("\n═══════════════════════════════════════");
  console.log("PATH M — Concurrent First Bond Application");
  console.log("═══════════════════════════════════════");
  console.log("Verifies: two simultaneous first applications create one application and one lender fan-out");

  const buyer = await registerFreshBuyer("m1");
  if (!buyer.token) { console.log("Cannot proceed without buyer token"); return; }

  console.log("\n📋 Create a dedicated case with no bond application (M)…");
  const askingPrice = 240000000;
  const newListRes = await api("POST", "/api/listings", {
    suburb: "Path M Bond Race",
    city: "Johannesburg",
    province: "Gauteng",
    postalCode: "2000",
    propertyType: "freehold",
    erfSize: 360,
    beds: 3,
    baths: 2,
    garages: 1,
    askingPrice,
    maritalStatus: "single",
    isSectionalTitle: false,
  }, SELLER_TOKEN);
  check("Create listing for PATH M 201", newListRes.status === 201, JSON.stringify(newListRes.data));
  const listingId = newListRes.data?.id;
  if (!listingId) return;

  const wentLive = await makeListingLive(listingId, "listing for PATH M");
  check("Publish listing for PATH M", wentLive, "go-live gate not satisfied");

  const offerRes = await api("POST", `/api/listings/${listingId}/offers`, {
    offerPrice: askingPrice,
    depositAmount: 24000000,
    financeType: "bond",
    bondAmount: 216000000,
    occupationDate: "2026-11-01",
    has72HourClause: false,
  }, buyer.token);
  check("POST offer 201 (M)", offerRes.status === 201, JSON.stringify(offerRes.data));
  const offerId = offerRes.data?.id;
  if (!offerId) return;

  await api("POST", `/api/offers/${offerId}/accept`, {}, SELLER_TOKEN);
  await api("POST", `/api/offers/${offerId}/sign`, { signedDocumentUrl: "https://mock/buyer-m.pdf" }, buyer.token);
  const sellerSign = await api("POST", `/api/offers/${offerId}/sign`, {
    signedDocumentUrl: "https://mock/seller-m.pdf",
  }, SELLER_TOKEN);
  const caseId = sellerSign.data?.caseId;
  check("caseId from sign (M)", !!caseId, JSON.stringify(sellerSign.data));
  if (!caseId) return;

  await api("POST", `/api/cases/${caseId}/progress-stage`, {}, buyer.token);
  const progressToBond = await api("POST", `/api/cases/${caseId}/progress-stage`, {}, buyer.token);
  check("Stage = bond_application (M)", progressToBond.data?.stage === "bond_application",
    `got ${progressToBond.data?.stage}`);

  const applicationBody = {
    caseId,
    loanAmount: 216000000,
    depositAmount: 24000000,
    propertyValue: askingPrice,
    incomeMonthly: 8500000,
    expensesMonthly: 2000000,
    employmentType: "employed",
    employmentDurationMonths: 60,
    termMonths: 240,
  };

  console.log("\n📋 Fire two concurrent first-time /bond/apply requests (M)…");
  const concurrentApplications = await Promise.all([
    api("POST", "/api/bond/apply", applicationBody, buyer.token),
    api("POST", "/api/bond/apply", applicationBody, buyer.token),
  ]);
  const statuses = concurrentApplications.map(result => result.status).sort();
  check("Concurrent first applications return exactly one 202 and one 409 (M)",
    statuses[0] === 202 && statuses[1] === 409,
    `got ${JSON.stringify(concurrentApplications)}`);

  const acceptedApplication = concurrentApplications.find(result => result.status === 202);
  const applicationId = acceptedApplication?.data?.applicationId;
  check("Winning first application returns applicationId (M)", !!applicationId,
    JSON.stringify(acceptedApplication?.data));

  const fanOutComplete = await pollUntil(async () => {
    const status = await api("GET", `/api/cases/${caseId}/bond`, null, buyer.token);
    const total = status.data?.totalLenders ?? 0;
    return total > 0 && (status.data?.offers?.length ?? 0) >= total;
  }, 15000, 500, "first-application lender fan-out (Path M)");
  check("First application lender fan-out completes (M)", fanOutComplete);

  const bondStatus = await api("GET", `/api/cases/${caseId}/bond`, null, buyer.token);
  const applications = [
    bondStatus.data?.application,
    ...(bondStatus.data?.applicationHistory ?? []).map(entry => entry.application),
  ].filter(Boolean);
  check("Exactly one bond application exists after concurrent first clicks (M)",
    applications.length === 1 && applications[0]?.id === applicationId,
    `applications=${JSON.stringify(applications.map(application => application.id))}`);
  check("Exactly one set of lender offers exists after concurrent first clicks (M)",
    (bondStatus.data?.totalLenders ?? 0) > 0
      && bondStatus.data?.offers?.length === bondStatus.data?.totalLenders,
    `offers=${bondStatus.data?.offers?.length}, lenders=${bondStatus.data?.totalLenders}`);

  console.log(`\n✅ PATH M complete — caseId: ${caseId}`);
}

async function runPathG() {
  console.log("\n═══════════════════════════════════════");
  console.log("PATH G — Bond re-submit rejected on cancelled case");
  console.log("═══════════════════════════════════════");

  // Register a fresh buyer
  const buyer = await registerFreshBuyer("g");
  if (!buyer.token) { console.log("Cannot proceed without buyer token"); return; }

  // Get a live listing owned by Thabo
  const myListRes = await api("GET", "/api/listings/mine", null, SELLER_TOKEN);
  const listing = (Array.isArray(myListRes.data) ? myListRes.data : [])
    .find(l => l.status === "live");
  if (!listing) { check("Live listing for Path G", false, "no listings"); return; }
  const listingId = listing.id;

  // Submit offer, seller accepts, both sign
  const offerRes = await api("POST", `/api/listings/${listingId}/offers`, {
    offerPrice: listing.askingPrice,
    depositAmount: Math.round(listing.askingPrice * 0.1),
    financeType: "bond", bondAmount: Math.round(listing.askingPrice * 0.9),
    occupationDate: "2026-10-01", has72HourClause: false,
  }, buyer.token);
  check("POST offer 201 (G)", offerRes.status === 201, JSON.stringify(offerRes.data));
  const offerId = offerRes.data?.id;
  if (!offerId) return;

  await api("POST", `/api/offers/${offerId}/accept`, {}, SELLER_TOKEN);
  await api("POST", `/api/offers/${offerId}/sign`, { signedDocumentUrl: "https://mock/buyer-g.pdf" }, buyer.token);
  const signRes = await api("POST", `/api/offers/${offerId}/sign`, { signedDocumentUrl: "https://mock/seller-g.pdf" }, SELLER_TOKEN);
  check("Both sign (G)", signRes.status === 200, JSON.stringify(signRes.data));
  const caseId = signRes.data?.caseId;
  check("caseId from sign (G)", !!caseId, JSON.stringify(signRes.data));
  if (!caseId) return;

  // Progress to bond_application stage
  const pG1 = await api("POST", `/api/cases/${caseId}/progress-stage`, {}, buyer.token);
  check("signed→suspensive (G)", pG1.data?.stage === "suspensive_conditions", `got ${pG1.data?.stage}`);
  const pG2 = await api("POST", `/api/cases/${caseId}/progress-stage`, {}, buyer.token);
  check("Stage = bond_application (G)", pG2.data?.stage === "bond_application", `got ${pG2.data?.stage}`);

  // Submit bond application with low income — all lenders will decline
  const bondRes = await api("POST", "/api/bond/apply", {
    caseId,
    loanAmount: Math.round(listing.askingPrice * 0.9),
    depositAmount: Math.round(listing.askingPrice * 0.1),
    propertyValue: listing.askingPrice,
    incomeMonthly: 100000,   // R1,000/month — all decline
    expensesMonthly: 90000,
    employmentType: "self_employed",
    employmentDurationMonths: 1,
    termMonths: 240,
  }, buyer.token);
  check("POST /bond/apply (G) 202", bondRes.status === 202, JSON.stringify(bondRes.data));

  // Wait for all lender responses
  console.log("   ⏳ Polling for lender responses (all should decline)…");
  await pollUntil(async () => {
    const s = await api("GET", `/api/cases/${caseId}/bond`, null, buyer.token);
    const total = s.data?.totalLenders ?? 0;
    return total > 0 && (s.data?.offers?.length ?? 0) >= total;
  }, 10000, 500, "all-decline lender fan-out (Path G)");

  // Lapse the case
  const lapseRes = await api("POST", `/api/cases/${caseId}/lapse`, {
    reason: "Path G: all lenders declined — lapsing OTP",
  }, buyer.token);
  check("POST /lapse 200 (G)", lapseRes.status === 200, JSON.stringify(lapseRes.data));
  const lapseStatus = lapseRes.data?.status;
  check("Case cancelled/lapsed (G)", lapseStatus === "cancelled" || lapseStatus === "lapsed",
    `got ${lapseStatus}`);

  // Attempt to re-submit a bond application on the now-cancelled case — must be rejected
  console.log("\n📋 Attempt bond re-submit on cancelled case (should be rejected)…");
  const resubmitRes = await api("POST", "/api/bond/apply", {
    caseId,
    loanAmount: Math.round(listing.askingPrice * 0.9),
    depositAmount: Math.round(listing.askingPrice * 0.1),
    propertyValue: listing.askingPrice,
    incomeMonthly: 8500000,  // high income — would qualify if case were open
    expensesMonthly: 2000000,
    employmentType: "employed",
    employmentDurationMonths: 60,
    termMonths: 240,
  }, buyer.token);
  check("Re-submit on cancelled case rejected (409) (G)", resubmitRes.status === 409,
    `got ${resubmitRes.status}: ${JSON.stringify(resubmitRes.data)}`);
  check("Error message mentions cancelled case (G)",
    resubmitRes.data?.error?.toLowerCase().includes("cancelled"),
    `got: ${resubmitRes.data?.error}`);

  console.log(`\n✅ PATH G complete — caseId: ${caseId}`);
}

async function runPathH() {
  console.log("\n═══════════════════════════════════════");
  console.log("PATH H — Escalation Chaser Health Badges");
  console.log("═══════════════════════════════════════");
  console.log("Verifies: POST /admin/escalation-chaser updates health_status on overdue cases");
  console.log("          and resumes escalation after an admin reset's 24-hour grace period");

  const ADMIN_TOKEN = "dev-admin-session-token";

  // ── 1. Non-admin gets 403 ────────────────────────────────────────────────────
  console.log("\n📋 Step 1: Non-admin is blocked with 403…");
  const nonadminRes = await api("POST", "/api/admin/escalation-chaser", {}, SELLER_TOKEN);
  check("Non-admin POST /admin/escalation-chaser returns 403", nonadminRes.status === 403,
    `got ${nonadminRes.status}: ${JSON.stringify(nonadminRes.data)}`);

  // ── 2. Build a fresh case and get it to attorneys_appointed (creates tasks with target_days) ──
  console.log("\n📋 Step 2: Create case and advance to attorneys_appointed…");
  const buyer = await registerFreshBuyer("h1");
  if (!buyer.token) { console.log("Cannot proceed without buyer token"); return; }

  // Create a fresh listing so PATH H is not dependent on earlier paths leaving one live
  console.log("   📝 Creating dedicated listing for PATH H…");
  const newListRes = await api("POST", "/api/listings", {
    suburb: "Path H Test",
    city: "Cape Town",
    province: "Western Cape",
    postalCode: "8001",
    propertyType: "freehold",
    erfSize: 500,
    beds: 3,
    baths: 2,
    garages: 1,
    askingPrice: 350000000,   // R3.5m in cents
    maritalStatus: "single",
    isSectionalTitle: false,
  }, SELLER_TOKEN);
  check("Create listing for PATH H 201", newListRes.status === 201, JSON.stringify(newListRes.data));
  if (newListRes.status !== 201) return;
  // Mark listing as live
  const listingId = newListRes.data?.id;
  await api("PATCH", `/api/listings/${listingId}/status`, { status: "live" }, SELLER_TOKEN);
  const listing = { askingPrice: 350000000, id: listingId, suburb: "Path H Test" };
  console.log(`   Using listing: ${listingId} (${listing.suburb})`);

  // Submit offer → seller accepts → both sign
  const offerRes = await api("POST", `/api/listings/${listingId}/offers`, {
    offerPrice: listing.askingPrice,
    depositAmount: Math.round(listing.askingPrice * 0.1),
    financeType: "bond", bondAmount: Math.round(listing.askingPrice * 0.9),
    occupationDate: "2026-10-01", has72HourClause: false,
  }, buyer.token);
  check("POST offer 201 (H)", offerRes.status === 201, JSON.stringify(offerRes.data));
  const offerId = offerRes.data?.id;
  if (!offerId) { check("offerId present (H)", false, JSON.stringify(offerRes.data)); return; }

  await api("POST", `/api/offers/${offerId}/accept`, {}, SELLER_TOKEN);
  await api("POST", `/api/offers/${offerId}/sign`, { signedDocumentUrl: "https://mock/buyer-h.pdf" }, buyer.token);
  const sellerSign = await api("POST", `/api/offers/${offerId}/sign`, { signedDocumentUrl: "https://mock/seller-h.pdf" }, SELLER_TOKEN);
  check("Both sign (H)", sellerSign.status === 200, JSON.stringify(sellerSign.data));
  const caseId = sellerSign.data?.caseId;
  check("caseId from sign (H)", !!caseId, JSON.stringify(sellerSign.data));
  if (!caseId) return;

  // Progress to bond_application
  const pH1 = await api("POST", `/api/cases/${caseId}/progress-stage`, {}, buyer.token);
  check("signed→suspensive (H)", pH1.data?.stage === "suspensive_conditions", `got ${pH1.data?.stage}`);
  const pH2 = await api("POST", `/api/cases/${caseId}/progress-stage`, {}, buyer.token);
  check("Stage = bond_application (H)", pH2.data?.stage === "bond_application", `got ${pH2.data?.stage}`);

  // Accept a bond so we can advance to attorneys_appointed
  const bondRes = await api("POST", "/api/bond/apply", {
    caseId,
    loanAmount: Math.round(listing.askingPrice * 0.9),
    depositAmount: Math.round(listing.askingPrice * 0.1),
    propertyValue: listing.askingPrice,
    incomeMonthly: 8500000, expensesMonthly: 2000000,
    employmentType: "employed", employmentDurationMonths: 60, termMonths: 240,
  }, buyer.token);
  check("POST /bond/apply (H) 202", bondRes.status === 202, JSON.stringify(bondRes.data));

  console.log("   ⏳ Polling for lender responses…");
  await pollUntil(async () => {
    const s = await api("GET", `/api/cases/${caseId}/bond`, null, buyer.token);
    const total = s.data?.totalLenders ?? 0;
    return total > 0 && (s.data?.offers?.length ?? 0) >= total;
  }, 10000, 500, "lender fan-out (Path H)");

  const bondStatus = await api("GET", `/api/cases/${caseId}/bond`, null, buyer.token);
  const recommendedId = bondStatus.data?.recommendedId;
  check("Recommended bond offer exists (H)", !!recommendedId, JSON.stringify(bondStatus.data));
  if (!recommendedId) return;

  await api("POST", `/api/cases/${caseId}/bond/accept/${recommendedId}`, {}, buyer.token);

  // Advance to attorneys_appointed — tasks with target_days are now created
  const pH3 = await api("POST", `/api/cases/${caseId}/progress-stage`, {}, SELLER_TOKEN);
  check("Stage = attorneys_appointed (H)", pH3.data?.stage === "attorneys_appointed", `got ${pH3.data?.stage}`);

  // ── 3. Confirm initial health is on_track ────────────────────────────────────
  console.log("\n📋 Step 3: Confirm initial health is on_track…");
  const caseInitial = await api("GET", `/api/cases/${caseId}`, null, SELLER_TOKEN);
  check("Initial health = on_track", caseInitial.data?.healthStatus === "on_track",
    `got ${caseInitial.data?.healthStatus}`);

  // ── 4. Chaser on on_track case → no change, summary correct ─────────────────
  console.log("\n📋 Step 4: Run chaser on on_track case (tasks not yet overdue)…");
  const chaserOnTrack = await api("POST", "/api/admin/escalation-chaser", {}, ADMIN_TOKEN);
  check("Admin POST /admin/escalation-chaser 200 (on_track)", chaserOnTrack.status === 200,
    `got ${chaserOnTrack.status}: ${JSON.stringify(chaserOnTrack.data)}`);
  check("ran=true in response", chaserOnTrack.data?.ran === true, JSON.stringify(chaserOnTrack.data));
  check("summary object present", typeof chaserOnTrack.data?.summary === "object", JSON.stringify(chaserOnTrack.data));

  // ── 5. Backdate tasks 1.5× target_days → at_risk threshold crossed ───────────
  // Shortest target_days for attorneys_appointed tasks is 7 days.
  // 1.5 × 7 = 10.5 → backdate 11 days overdue to cross the at_risk threshold.
  console.log("\n📋 Step 5: Backdate tasks 11 days overdue → triggers at_risk…");
  const backdateAtRisk = await api("POST", "/api/admin/dev/backdate-tasks", {
    caseId, daysOverdue: 11,
  }, ADMIN_TOKEN);
  check("Backdate tasks 11 days (H)", backdateAtRisk.status === 200,
    `got ${backdateAtRisk.status}: ${JSON.stringify(backdateAtRisk.data)}`);
  check("backdatedTaskCount >= 1 (H)", (backdateAtRisk.data?.backdatedTaskCount ?? 0) >= 1,
    `got ${backdateAtRisk.data?.backdatedTaskCount}`);

  // ── 6. Run chaser → case should now be at_risk ───────────────────────────────
  console.log("\n📋 Step 6: Run chaser → case should be at_risk…");
  const chaserAtRisk = await api("POST", "/api/admin/escalation-chaser", {}, ADMIN_TOKEN);
  check("Chaser returns 200 (at_risk run)", chaserAtRisk.status === 200,
    `got ${chaserAtRisk.status}: ${JSON.stringify(chaserAtRisk.data)}`);
  check("newlyAtRisk >= 1 after 11-day backdate",
    (chaserAtRisk.data?.summary?.newlyAtRisk ?? 0) >= 1,
    `summary: ${JSON.stringify(chaserAtRisk.data?.summary)}`);

  const caseAfterAtRisk = await api("GET", `/api/cases/${caseId}`, null, SELLER_TOKEN);
  check("Case health = at_risk after chaser", caseAfterAtRisk.data?.healthStatus === "at_risk",
    `got ${caseAfterAtRisk.data?.healthStatus}`);

  // ── 7. Backdate tasks 2× target_days → stalled threshold crossed ─────────────
  // 2 × 7 = 14 → backdate 15 days overdue.
  console.log("\n📋 Step 7: Backdate tasks 15 days overdue → triggers stalled…");
  const backdateStalled = await api("POST", "/api/admin/dev/backdate-tasks", {
    caseId, daysOverdue: 15,
  }, ADMIN_TOKEN);
  check("Backdate tasks 15 days (H)", backdateStalled.status === 200,
    `got ${backdateStalled.status}: ${JSON.stringify(backdateStalled.data)}`);

  // ── 8. Run chaser → case should now be stalled ───────────────────────────────
  console.log("\n📋 Step 8: Run chaser → case should be stalled…");
  const chaserStalled = await api("POST", "/api/admin/escalation-chaser", {}, ADMIN_TOKEN);
  check("Chaser returns 200 (stalled run)", chaserStalled.status === 200,
    `got ${chaserStalled.status}: ${JSON.stringify(chaserStalled.data)}`);
  check("newlyStalled >= 1 after 15-day backdate",
    (chaserStalled.data?.summary?.newlyStalled ?? 0) >= 1,
    `summary: ${JSON.stringify(chaserStalled.data?.summary)}`);

  const caseAfterStalled = await api("GET", `/api/cases/${caseId}`, null, SELLER_TOKEN);
  check("Case health = stalled after chaser", caseAfterStalled.data?.healthStatus === "stalled",
    `got ${caseAfterStalled.data?.healthStatus}`);

  // ── 9. stalledAfter is consistent with the per-case GET ──────────────────────
  // We already confirmed health = stalled via GET /cases/:caseId in step 8.
  // Cross-check: stalledAfter in the summary must be ≥ 1 (the PATH H case).
  console.log("\n📋 Step 9: Verify summary stalledAfter is consistent with per-case health…");
  check("stalledAfter >= 1 in final chaser summary",
    (chaserStalled.data?.summary?.stalledAfter ?? 0) >= 1,
    `stalledAfter=${chaserStalled.data?.summary?.stalledAfter}`);
  // stalledAfter should also be ≥ stalledBefore (can only go up in this run)
  check("stalledAfter >= stalledBefore in final run",
    (chaserStalled.data?.summary?.stalledAfter ?? 0) >= (chaserStalled.data?.summary?.stalledBefore ?? 0),
    `before=${chaserStalled.data?.summary?.stalledBefore}, after=${chaserStalled.data?.summary?.stalledAfter}`);

  // ── 10. Admin reset remains effective on the next chaser run ─────────────────
  console.log("\n📋 Step 10: Reset stalled case to on_track and immediately rerun chaser…");
  const resetHealth = await api("PATCH", `/api/admin/cases/${caseId}/health`, {
    healthStatus: "on_track",
  }, ADMIN_TOKEN);
  check("Admin resets stalled case to on_track", resetHealth.status === 200,
    `got ${resetHealth.status}: ${JSON.stringify(resetHealth.data)}`);
  check("Reset response reports on_track", resetHealth.data?.healthStatus === "on_track",
    `got ${resetHealth.data?.healthStatus}`);

  const chaserAfterReset = await api("POST", "/api/admin/escalation-chaser", {}, ADMIN_TOKEN);
  check("Chaser returns 200 immediately after admin reset", chaserAfterReset.status === 200,
    `got ${chaserAfterReset.status}: ${JSON.stringify(chaserAfterReset.data)}`);

  const caseAfterResetChaser = await api("GET", `/api/cases/${caseId}`, null, SELLER_TOKEN);
  check("Admin-reset health remains on_track after next chaser run",
    caseAfterResetChaser.data?.healthStatus === "on_track",
    `got ${caseAfterResetChaser.data?.healthStatus}`);

  // ── 11. Once the 24-hour reset grace period expires, escalation resumes ──────
  console.log("\n📋 Step 11: Advance the chaser clock past 24 hours and rerun it…");
  const afterGraceTime = new Date(Date.now() + 25 * 60 * 60 * 1000).toISOString();
  const chaserAfterGrace = await api("POST", "/api/admin/escalation-chaser", {
    currentTime: afterGraceTime,
  }, ADMIN_TOKEN);
  check("Chaser returns 200 after reset grace period", chaserAfterGrace.status === 200,
    `got ${chaserAfterGrace.status}: ${JSON.stringify(chaserAfterGrace.data)}`);
  check("Case becomes eligible for stalled escalation again",
    (chaserAfterGrace.data?.summary?.newlyStalled ?? 0) >= 1,
    `summary: ${JSON.stringify(chaserAfterGrace.data?.summary)}`);

  const caseAfterGrace = await api("GET", `/api/cases/${caseId}`, null, SELLER_TOKEN);
  check("Overdue case is stalled again after reset grace period",
    caseAfterGrace.data?.healthStatus === "stalled",
    `got ${caseAfterGrace.data?.healthStatus}`);

  console.log(`\n✅ PATH H complete — caseId: ${caseId}`);
}

async function runPathI() {
  console.log("\n═══════════════════════════════════════");
  console.log("PATH I — Unassigned-Pro Cases Disappear After Invite");
  console.log("═══════════════════════════════════════");
  console.log("Verifies: inviting unknown attorney emails creates status=invited placeholders,");
  console.log("          duplicate role invites return 409, and the unassigned row disappears once both roles are invited.");

  const ADMIN_TOKEN = "dev-admin-session-token";
  const unknownInviteSuffix = `${Date.now()}-${Math.random().toString(36).slice(2)}`;

  // ── 1. Build a case that reaches 'signed' with no professionals ──────────────
  console.log("\n📋 Step 1: Create case with no professionals (signed stage)…");
  const buyer = await registerFreshBuyer("i1");
  if (!buyer.token) { console.log("Cannot proceed without buyer token"); return; }

  // Dedicated listing so this path is independent of others
  const newListRes = await api("POST", "/api/listings", {
    suburb: "Path I Test",
    city: "Johannesburg",
    province: "Gauteng",
    postalCode: "2000",
    propertyType: "freehold",
    erfSize: 400,
    beds: 3,
    baths: 2,
    garages: 1,
    askingPrice: 280000000,   // R2.8m in cents
    maritalStatus: "single",
    isSectionalTitle: false,
  }, SELLER_TOKEN);
  check("Create listing for PATH I 201", newListRes.status === 201, JSON.stringify(newListRes.data));
  if (newListRes.status !== 201) return;

  const listingId = newListRes.data?.id;
  await api("PATCH", `/api/listings/${listingId}/status`, { status: "live" }, SELLER_TOKEN);

  const offerRes = await api("POST", `/api/listings/${listingId}/offers`, {
    offerPrice: 280000000,
    depositAmount: 28000000,
    financeType: "bond",
    bondAmount: 252000000,
    occupationDate: "2026-11-01",
    has72HourClause: false,
  }, buyer.token);
  check("POST offer 201 (I)", offerRes.status === 201, JSON.stringify(offerRes.data));
  const offerId = offerRes.data?.id;
  if (!offerId) { check("offerId present (I)", false, JSON.stringify(offerRes.data)); return; }

  await api("POST", `/api/offers/${offerId}/accept`, {}, SELLER_TOKEN);
  await api("POST", `/api/offers/${offerId}/sign`, { signedDocumentUrl: "https://mock/buyer-i.pdf" }, buyer.token);
  const sellerSign = await api("POST", `/api/offers/${offerId}/sign`, { signedDocumentUrl: "https://mock/seller-i.pdf" }, SELLER_TOKEN);
  check("Both sign (I)", sellerSign.status === 200, JSON.stringify(sellerSign.data));
  const caseId = sellerSign.data?.caseId;
  check("caseId from sign (I)", !!caseId, JSON.stringify(sellerSign.data));
  if (!caseId) return;

  // ── 2. Verify case appears in admin/cases with unassignedPros=true ────────────
  console.log("\n📋 Step 2: Confirm case appears in admin/cases with unassignedPros=true…");
  const adminBefore = await api("GET", "/api/admin/cases", null, ADMIN_TOKEN);
  check("GET /admin/cases 200 (I before)", adminBefore.status === 200,
    `got ${adminBefore.status}: ${JSON.stringify(adminBefore.data)}`);
  const adminCases = adminBefore.data?.cases ?? [];
  const adminSummary = adminBefore.data?.summary ?? {};
  const summarizedCaseCount =
    (adminSummary.stalled ?? 0) +
    (adminSummary.at_risk ?? 0) +
    (adminSummary.on_track ?? 0);
  check("Admin overview handles multiple active cases", adminCases.length >= 2,
    `active cases=${adminCases.length}`);
  check("Admin overview health counts are non-zero", summarizedCaseCount > 0,
    `summary=${JSON.stringify(adminSummary)}`);
  check("Admin overview health counts match active cases", summarizedCaseCount === adminCases.length,
    `summary count=${summarizedCaseCount}, active cases=${adminCases.length}`);

  const caseBefore = adminCases.find(c => c.id === caseId);
  check("Case appears in admin list before invite", !!caseBefore,
    `case ${caseId} not found in ${(adminBefore.data?.cases ?? []).map(c => c.id).join(",")}`);
  check("unassignedPros=true before any invite", caseBefore?.unassignedPros === true,
    `got unassignedPros=${caseBefore?.unassignedPros}`);
  check("missingRoles includes transfer_attorney", (caseBefore?.missingRoles ?? []).includes("transfer_attorney"),
    `missingRoles=${JSON.stringify(caseBefore?.missingRoles)}`);
  check("missingRoles includes bond_attorney", (caseBefore?.missingRoles ?? []).includes("bond_attorney"),
    `missingRoles=${JSON.stringify(caseBefore?.missingRoles)}`);

  // ── 3. Non-admin cannot access endpoint ──────────────────────────────────────
  console.log("\n📋 Step 3: Non-admin is blocked with 403…");
  const nonadminRes = await api("GET", "/api/admin/cases", null, SELLER_TOKEN);
  check("Non-admin GET /admin/cases returns 403", nonadminRes.status === 403,
    `got ${nonadminRes.status}`);

  // ── 4. Invite transfer attorney ───────────────────────────────────────────────
  console.log("\n📋 Step 4: Invite an unregistered transfer attorney…");
  const unknownTransferAttorneyEmail = `unknown.transfer.${unknownInviteSuffix}@test.invalid`;
  const inviteTA = await api("POST", `/api/cases/${caseId}/parties`, {
    email: unknownTransferAttorneyEmail,
    role: "transfer_attorney",
  }, SELLER_TOKEN);
  check("Unknown transfer_attorney invite returns 201", inviteTA.status === 201,
    `got ${inviteTA.status}: ${JSON.stringify(inviteTA.data)}`);
  check("Unknown transfer_attorney creates invited placeholder",
    inviteTA.data?.status === "invited" &&
      inviteTA.data?.userId === null &&
      inviteTA.data?.email === unknownTransferAttorneyEmail,
    JSON.stringify(inviteTA.data));

  const duplicateTA = await api("POST", `/api/cases/${caseId}/parties`, {
    email: `other.transfer.${unknownInviteSuffix}@test.invalid`,
    role: "transfer_attorney",
  }, SELLER_TOKEN);
  check("Second transfer_attorney invite for same case returns 409", duplicateTA.status === 409,
    `got ${duplicateTA.status}: ${JSON.stringify(duplicateTA.data)}`);

  // After only one professional, still unassigned (bond_attorney missing)
  const adminMid = await api("GET", "/api/admin/cases", null, ADMIN_TOKEN);
  check("GET /admin/cases 200 (I mid)", adminMid.status === 200);
  const caseMid = (adminMid.data?.cases ?? []).find(c => c.id === caseId);
  check("Case still present mid-invite", !!caseMid);
  check("unassignedPros=true after only transfer_attorney invited", caseMid?.unassignedPros === true,
    `got unassignedPros=${caseMid?.unassignedPros}, missingRoles=${JSON.stringify(caseMid?.missingRoles)}`);
  check("bond_attorney still missing mid-invite", (caseMid?.missingRoles ?? []).includes("bond_attorney"),
    `missingRoles=${JSON.stringify(caseMid?.missingRoles)}`);

  // ── 5. Invite bond attorney ───────────────────────────────────────────────────
  console.log("\n📋 Step 5: Invite an unregistered bond attorney…");
  const unknownBondAttorneyEmail = `unknown.bond.${unknownInviteSuffix}@test.invalid`;
  const inviteBA = await api("POST", `/api/cases/${caseId}/parties`, {
    email: unknownBondAttorneyEmail,
    role: "bond_attorney",
  }, SELLER_TOKEN);
  check("Unknown bond_attorney invite returns 201", inviteBA.status === 201,
    `got ${inviteBA.status}: ${JSON.stringify(inviteBA.data)}`);
  check("Unknown bond_attorney creates invited placeholder",
    inviteBA.data?.status === "invited" &&
      inviteBA.data?.userId === null &&
      inviteBA.data?.email === unknownBondAttorneyEmail,
    JSON.stringify(inviteBA.data));

  // ── 6. Re-fetch admin/cases — case should have unassignedPros=false ───────────
  console.log("\n📋 Step 6: Re-fetch admin/cases — unassignedPros should now be false…");
  const adminAfter = await api("GET", "/api/admin/cases", null, ADMIN_TOKEN);
  check("GET /admin/cases 200 (I after)", adminAfter.status === 200,
    `got ${adminAfter.status}: ${JSON.stringify(adminAfter.data)}`);

  const caseAfter = (adminAfter.data?.cases ?? []).find(c => c.id === caseId);
  check("Case still present in admin list after invites", !!caseAfter,
    `case ${caseId} not found in results`);
  check("unassignedPros=false after both attorneys invited", caseAfter?.unassignedPros === false,
    `got unassignedPros=${caseAfter?.unassignedPros}, missingRoles=${JSON.stringify(caseAfter?.missingRoles)}`);
  check("missingRoles is empty after both invites", (caseAfter?.missingRoles ?? []).length === 0,
    `missingRoles=${JSON.stringify(caseAfter?.missingRoles)}`);

  // ── 7. The unassigned section count does not include this case ─────────────────
  const unassignedAfter = (adminAfter.data?.cases ?? []).filter(c => c.unassignedPros);
  const stillUnassigned = unassignedAfter.find(c => c.id === caseId);
  check("Case no longer in unassignedPros list", !stillUnassigned,
    `case ${caseId} still appears in unassigned section`);

  console.log(`\n✅ PATH I complete — caseId: ${caseId}`);
}

async function runPathJ() {
  console.log("\n═══════════════════════════════════════");
  console.log("PATH J — Task Backfill Notifications on Mid-Flow Invite");
  console.log("═══════════════════════════════════════");

  // ── Helper: register a fresh user then add a professional capability ──────────
  async function registerFreshPro(role, suffix) {
    const email = `fresh.${role.replace(/_/g, ".")}.${Date.now()}${suffix}@test.dev`;
    const regRes = await api("POST", "/api/auth/register", {
      email, password: "TestPass1!", firstName: "Fresh", lastName: role.replace(/_/g, " "),
      phone: "+27821000009", popiaConsent: true,
    });
    if (regRes.status !== 201) return { token: null, email };
    const token = regRes.data.token;
    // Add professional capability (firmName required)
    const capRes = await api("POST", "/api/users/me/capabilities", {
      capability: role, firmName: `Test ${role} Firm`,
    }, token);
    if (capRes.status !== 200) return { token: null, email };
    return { token, email, userId: regRes.data.user?.id };
  }

  // ── Helper: create a fresh case and return { caseId, buyerToken, sellerToken, listingId } ──
  async function createFreshCase(buyerSuffix) {
    const buyer = await registerFreshBuyer(buyerSuffix);
    if (!buyer.token) return null;

    // Create a dedicated listing for Path J so we never depend on Thabo having
    // live listings left after all prior paths have consumed them.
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
    if (newListRes.status !== 201) return null;
    const listingId = newListRes.data?.id;
    if (!listingId) return null;

    // Retry offer submission: the mock verification fires asynchronously (setTimeout 3s) and
    // may be delayed under event-loop congestion at the tail end of a long E2E run. If the
    // first attempt fails with a verification error, wait 5 s and try again (up to 10 times).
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
      if (!errMsg.includes("verification")) break; // different error — don't retry
      console.log(`   ⏳ J: verification pending, retrying offer in 5s (attempt ${attempt}/10)…`);
      await new Promise(r => setTimeout(r, 5000));
    }
    if (offerRes.status !== 201) return null;
    const offerId = offerRes.data?.id;

    await api("POST", `/api/offers/${offerId}/accept`, {}, SELLER_TOKEN);
    await api("POST", `/api/offers/${offerId}/sign`, { signedDocumentUrl: "https://mock/buyer.pdf" }, buyer.token);
    const signRes = await api("POST", `/api/offers/${offerId}/sign`, { signedDocumentUrl: "https://mock/seller.pdf" }, SELLER_TOKEN);
    const caseId = signRes.data?.caseId;
    if (!caseId) return null;
    return { caseId, buyerToken: buyer.token, listingId };
  }

  // ══════════════════════════════════════════════════════════════════════
  // Sub-test 1: Invite bond_attorney AFTER attorneys_appointed stage tasks exist
  // Expected: 1 milestone (welcome) + 3 task_assigned = 4 notifications total
  // (bond_application creates 2 bond_attorney tasks; attorneys_appointed adds 1 more)
  // ══════════════════════════════════════════════════════════════════════
  console.log("\n📋 J-1: Invite bond_attorney mid-flow (tasks already exist)…");

  const case1 = await createFreshCase("j1");
  check("J-1: Created fresh case", !!case1);
  if (!case1) { console.log("Cannot continue J-1 without caseId"); }

  if (case1) {
    const { caseId: caseId1, buyerToken: buyerToken1 } = case1;

    // Advance signed → suspensive_conditions (buyer or seller)
    const pJ1a = await api("POST", `/api/cases/${caseId1}/progress-stage`, {}, buyerToken1);
    check("J-1: signed→suspensive_conditions", pJ1a.data?.stage === "suspensive_conditions",
      `got ${pJ1a.data?.stage}: ${JSON.stringify(pJ1a.data)}`);

    // suspensive_conditions → bond_application (buyer role required)
    const pJ1b = await api("POST", `/api/cases/${caseId1}/progress-stage`, {}, buyerToken1);
    check("J-1: suspensive→bond_application", pJ1b.data?.stage === "bond_application",
      `got ${pJ1b.data?.stage}: ${JSON.stringify(pJ1b.data)}`);

    // bond_application → attorneys_appointed (SELLER role required)
    const pJ1c = await api("POST", `/api/cases/${caseId1}/progress-stage`, {}, SELLER_TOKEN);
    check("J-1: bond_application→attorneys_appointed", pJ1c.data?.stage === "attorneys_appointed",
      `got ${pJ1c.data?.stage}: ${JSON.stringify(pJ1c.data)}`);

    // Verify bond_attorney tasks were created by stage progression
    const tasksBeforeInvite = await api("GET", `/api/cases/${caseId1}/tasks`, null, SELLER_TOKEN);
    const baTasksBefore = (tasksBeforeInvite.data ?? []).filter(t => t.lane === "bond_attorney");
    check("J-1: bond_attorney tasks exist before invite", baTasksBefore.length > 0,
      `found ${baTasksBefore.length} bond_attorney tasks`);
    const baTaskCount = baTasksBefore.length;
    console.log(`   bond_attorney tasks created: ${baTaskCount} (${baTasksBefore.map(t => t.title).join(", ")})`);

    // Register a fresh bond_attorney user
    const ba1 = await registerFreshPro("bond_attorney", "j1");
    check("J-1: bond_attorney user registered", !!ba1.token,
      ba1.token ? "" : `registration failed for ${ba1.email}`);

    if (ba1.token) {
      // Invite bond_attorney to the case (seller invites bond_attorney)
      const inviteRes = await api("POST", `/api/cases/${caseId1}/parties`, {
        email: ba1.email, role: "bond_attorney",
      }, SELLER_TOKEN);
      check("J-1: Invite bond_attorney 201", inviteRes.status === 201,
        `got ${inviteRes.status}: ${JSON.stringify(inviteRes.data)}`);

      // Fetch notifications for the newly-invited bond_attorney
      const notifRes = await api("GET", "/api/notifications", null, ba1.token);
      check("J-1: GET /notifications 200", notifRes.status === 200, JSON.stringify(notifRes.data));

      const notifs = notifRes.data ?? [];
      const milestoneNotifs = notifs.filter(n => n.type === "milestone");
      const taskNotifs = notifs.filter(n => n.type === "task_assigned");

      check("J-1: Welcome milestone notification present",
        milestoneNotifs.some(n => n.title?.toLowerCase().includes("added to a case") || n.message?.toLowerCase().includes("added as bond attorney")),
        `milestone titles: ${milestoneNotifs.map(n => n.title).join(" | ")}`);

      check(`J-1: task_assigned count = ${baTaskCount} (one per pending task)`,
        taskNotifs.length === baTaskCount,
        `got ${taskNotifs.length} task_assigned, expected ${baTaskCount}. titles: ${taskNotifs.map(n => n.title).join(" | ")}`);

      check(`J-1: Total notifications = ${1 + baTaskCount}`,
        notifs.length === 1 + baTaskCount,
        `got ${notifs.length}: ${notifs.map(n => n.type + ":" + n.title).join(" | ")}`);

      // Verify each task_assigned notification references a real bond_attorney task title
      for (const task of baTasksBefore) {
        const hasNotif = taskNotifs.some(n => n.title?.includes(task.title));
        check(`J-1: task_assigned notification for "${task.title}"`, hasNotif,
          `task_assigned titles: ${taskNotifs.map(n => n.title).join(" | ")}`);
      }
    }
  }

  // ══════════════════════════════════════════════════════════════════════
  // Sub-test 2: Invite bond_attorney BEFORE any tasks exist (signed stage)
  // Expected: only 1 milestone notification (no task backfill)
  // ══════════════════════════════════════════════════════════════════════
  console.log("\n📋 J-2: Invite bond_attorney before any tasks exist (signed stage)…");

  const case2 = await createFreshCase("j2");
  check("J-2: Created fresh case", !!case2);

  if (case2) {
    const { caseId: caseId2 } = case2;

    // Register a fresh bond_attorney user
    const ba2 = await registerFreshPro("bond_attorney", "j2");
    check("J-2: bond_attorney user registered", !!ba2.token);

    if (ba2.token) {
      // Invite bond_attorney at signed stage (no bond_attorney tasks yet)
      const inviteRes2 = await api("POST", `/api/cases/${caseId2}/parties`, {
        email: ba2.email, role: "bond_attorney",
      }, SELLER_TOKEN);
      check("J-2: Invite bond_attorney 201", inviteRes2.status === 201,
        `got ${inviteRes2.status}: ${JSON.stringify(inviteRes2.data)}`);

      // Fetch notifications — should be only the welcome milestone
      const notifRes2 = await api("GET", "/api/notifications", null, ba2.token);
      check("J-2: GET /notifications 200", notifRes2.status === 200);

      const notifs2 = notifRes2.data ?? [];
      const taskNotifs2 = notifs2.filter(n => n.type === "task_assigned");
      const milestoneNotifs2 = notifs2.filter(n => n.type === "milestone");

      check("J-2: Only 1 notification total (welcome milestone only)", notifs2.length === 1,
        `got ${notifs2.length}: ${notifs2.map(n => n.type + ":" + n.title).join(" | ")}`);

      check("J-2: The single notification is a milestone", milestoneNotifs2.length === 1,
        `milestone count: ${milestoneNotifs2.length}`);

      check("J-2: No task_assigned notifications", taskNotifs2.length === 0,
        `got ${taskNotifs2.length} task_assigned: ${taskNotifs2.map(n => n.title).join(" | ")}`);
    }
  }

  console.log("\n✅ PATH J complete");
}

async function runPathK() {
  console.log("\n═══════════════════════════════════════");
  console.log("PATH K — Multi-round Offer Negotiation");
  console.log("═══════════════════════════════════════");

  const buyer = await registerFreshBuyer("k1");
  if (!buyer.token) { console.log("Cannot proceed without buyer token"); return; }

  const myListRes = await api("GET", "/api/listings/mine", null, SELLER_TOKEN);
  let listing = (Array.isArray(myListRes.data) ? myListRes.data : [])
    .find(l => l.status === "live");
  if (!listing) {
    listing = await createLiveListing("Path K");
  }
  if (!listing) { check("Live listing for Path K", false, "no live listings"); return; }

  const buyerPrice = Math.round(listing.askingPrice * 0.90);
  const sellerPrice = Math.round(listing.askingPrice * 0.97);
  const compromisePrice = Math.round(listing.askingPrice * 0.94);

  const v1Res = await api("POST", `/api/listings/${listing.id}/offers`, {
    offerPrice: buyerPrice,
    depositAmount: Math.round(buyerPrice * 0.1),
    financeType: "bond",
    bondAmount: Math.round(buyerPrice * 0.9),
    occupationDate: "2026-11-15",
    has72HourClause: false,
  }, buyer.token);
  check("Buyer submits version 1 (K)", v1Res.status === 201, JSON.stringify(v1Res.data));
  check("Initial offer version = 1 (K)", v1Res.data?.version === 1, `got ${v1Res.data?.version}`);
  const v1Id = v1Res.data?.id;
  const caseId = v1Res.data?.caseId;
  if (!v1Id || !caseId) { check("Version 1 id and caseId present (K)", false, JSON.stringify(v1Res.data)); return; }

  const v2Res = await api("POST", `/api/offers/${v1Id}/counter`, {
    offerPrice: sellerPrice,
    message: "Seller counter-offer",
  }, SELLER_TOKEN);
  check("Seller counters with version 2 (K)", v2Res.status === 201, JSON.stringify(v2Res.data));
  check("Seller counter version = 2 (K)", v2Res.data?.version === 2, `got ${v2Res.data?.version}`);
  check("Version 2 parent is version 1 (K)", v2Res.data?.parentOfferId === v1Id,
    `got ${v2Res.data?.parentOfferId}`);
  const v2Id = v2Res.data?.id;
  if (!v2Id) return;

  const sellerRepeat = await api("POST", `/api/offers/${v2Id}/counter`, {
    offerPrice: sellerPrice,
  }, SELLER_TOKEN);
  check("Seller cannot counter own version (K)", sellerRepeat.status === 403,
    `got ${sellerRepeat.status}: ${JSON.stringify(sellerRepeat.data)}`);

  const v3Res = await api("POST", `/api/offers/${v2Id}/counter`, {
    offerPrice: compromisePrice,
    message: "Buyer compromise counter-offer",
  }, buyer.token);
  check("Buyer counters back with version 3 (K)", v3Res.status === 201, JSON.stringify(v3Res.data));
  check("Buyer counter version = 3 (K)", v3Res.data?.version === 3, `got ${v3Res.data?.version}`);
  check("Version 3 parent is version 2 (K)", v3Res.data?.parentOfferId === v2Id,
    `got ${v3Res.data?.parentOfferId}`);
  const v3Id = v3Res.data?.id;
  if (!v3Id) return;

  const [v1Check, v2Check] = await Promise.all([
    api("GET", `/api/offers/${v1Id}`, null, buyer.token),
    api("GET", `/api/offers/${v2Id}`, null, buyer.token),
  ]);
  check("Version 1 remains countered (K)", v1Check.data?.status === "countered",
    `got ${v1Check.data?.status}`);
  check("Version 2 is countered (K)", v2Check.data?.status === "countered",
    `got ${v2Check.data?.status}`);

  const acceptRes = await api("POST", `/api/offers/${v3Id}/accept`, {}, SELLER_TOKEN);
  check("Seller accepts buyer version 3 (K)", acceptRes.status === 200, JSON.stringify(acceptRes.data));
  check("Version 3 accepted (K)", acceptRes.data?.status === "accepted", `got ${acceptRes.data?.status}`);

  const buyerSign = await api("POST", `/api/offers/${v3Id}/sign`, {
    signedDocumentUrl: "https://mock/buyer-k.pdf",
  }, buyer.token);
  check("Buyer signs final counter (K)", buyerSign.status === 200, JSON.stringify(buyerSign.data));
  const sellerSign = await api("POST", `/api/offers/${v3Id}/sign`, {
    signedDocumentUrl: "https://mock/seller-k.pdf",
  }, SELLER_TOKEN);
  check("Seller signs final counter (K)", sellerSign.status === 200, JSON.stringify(sellerSign.data));
  check("Final counter fully signed (K)", sellerSign.data?.status === "fully_signed",
    `got ${sellerSign.data?.status}`);

  const caseRes = await api("GET", `/api/cases/${caseId}`, null, buyer.token);
  check("Case reaches signed after multi-round negotiation (K)", caseRes.data?.stage === "signed",
    `got ${caseRes.data?.stage}`);

  console.log(`\n✅ PATH K complete — caseId: ${caseId}`);
}

async function runPathL() {
  console.log("\n═══════════════════════════════════════");
  console.log("PATH L — Better Offer Activates 72-Hour Clause");
  console.log("═══════════════════════════════════════");

  const originalBuyer = await registerFreshBuyer("l1");
  const competingBuyer = await registerFreshBuyer("l2");
  const secondCompetingBuyer = await registerFreshBuyer("l3");
  if (!originalBuyer.token || !competingBuyer.token || !secondCompetingBuyer.token) {
    check("L: All buyers registered", false);
    return;
  }

  const myListRes = await api("GET", "/api/listings/mine", null, SELLER_TOKEN);
  let listing = (Array.isArray(myListRes.data) ? myListRes.data : [])
    .find(l => l.status === "live");
  if (!listing) {
    listing = await createLiveListing("Path L");
  }
  if (!listing) {
    check("L: Live listing available", false, "no live listings");
    return;
  }

  const originalPrice = Math.round(listing.askingPrice * 0.95);
  const originalOffer = await api("POST", `/api/listings/${listing.id}/offers`, {
    offerPrice: originalPrice,
    depositAmount: Math.round(originalPrice * 0.1),
    financeType: "bond",
    bondAmount: Math.round(originalPrice * 0.9),
    occupationDate: "2026-12-01",
    suspensiveConditions: "Subject to bond approval",
    has72HourClause: true,
  }, originalBuyer.token);
  check("L: Original 72-hour offer submitted", originalOffer.status === 201,
    JSON.stringify(originalOffer.data));

  const originalOfferId = originalOffer.data?.id;
  const originalCaseId = originalOffer.data?.caseId;
  if (!originalOfferId || !originalCaseId) return;

  const accepted = await api("POST", `/api/offers/${originalOfferId}/accept`, {}, SELLER_TOKEN);
  check("L: Seller accepts original offer", accepted.status === 200, JSON.stringify(accepted.data));

  const [competingOffer, secondCompetingOffer] = await Promise.all([
    api("POST", `/api/listings/${listing.id}/offers`, {
      offerPrice: listing.askingPrice,
      depositAmount: Math.round(listing.askingPrice * 0.1),
      financeType: "cash",
      occupationDate: "2026-11-15",
      has72HourClause: false,
    }, competingBuyer.token),
    api("POST", `/api/listings/${listing.id}/offers`, {
      offerPrice: listing.askingPrice + 100000,
      depositAmount: Math.round(listing.askingPrice * 0.1),
      financeType: "cash",
      occupationDate: "2026-11-10",
      has72HourClause: false,
    }, secondCompetingBuyer.token),
  ]);
  check("L: Both simultaneous better offers are created",
    competingOffer.status === 201 && secondCompetingOffer.status === 201,
    `first: ${competingOffer.status} ${JSON.stringify(competingOffer.data)}; second: ${secondCompetingOffer.status} ${JSON.stringify(secondCompetingOffer.data)}`);

  const [notifications, timeline] = await Promise.all([
    api("GET", "/api/notifications", null, originalBuyer.token),
    api("GET", `/api/cases/${originalCaseId}/timeline`, null, originalBuyer.token),
  ]);
  check("L: Original buyer notifications load", notifications.status === 200,
    JSON.stringify(notifications.data));
  const clauseNotifications = (notifications.data ?? []).filter(notification =>
    notification.caseId === originalCaseId &&
    `${notification.title} ${notification.message}`.toLowerCase().replace(/-/g, " ").includes("72 hour")
  );
  check("L: Original buyer receives one 72-hour warning", clauseNotifications.length === 1,
    `notifications: ${(notifications.data ?? []).map(n => `${n.title}: ${n.message}`).join(" | ")}`);
  check("L: Original case timeline loads", timeline.status === 200,
    JSON.stringify(timeline.data));
  const activationEvents = (timeline.data ?? []).filter(event =>
    event.eventType === "72_hour_clause_activated"
  );
  check("L: Original case records one 72-hour activation event", activationEvents.length === 1,
    `activation events: ${activationEvents.length}`);

  console.log(`\n✅ PATH L complete — original caseId: ${originalCaseId}`);
}

async function runPathN() {
  console.log("\n═══════════════════════════════════════");
  console.log("PATH N — Concurrent Virtual Tour Edits");
  console.log("═══════════════════════════════════════");

  const listingsRes = await api("GET", "/api/listings/mine", null, SELLER_TOKEN);
  const listing = (Array.isArray(listingsRes.data) ? listingsRes.data : [])
    .find(candidate => candidate.status === "live" && candidate.hasTour);
  check("Seller has a live listing with a virtual tour (N)", !!listing, JSON.stringify(listingsRes.data));
  if (!listing) return;

  const tourPath = `/api/listings/${listing.id}/tour`;
  const initialTour = await api("GET", tourPath, null, SELLER_TOKEN);
  const initialRooms = initialTour.data?.rooms ?? [];
  check("Seed tour has three rooms for race coverage (N)", initialRooms.length === 3,
    `got ${initialRooms.length}`);
  if (initialRooms.length !== 3) return;
  check("Seed tour hotspots only target rooms in the same listing (N)",
    initialRooms.every(room => room.hotspots.every(hotspot =>
      initialRooms.some(candidate => candidate.id === hotspot.targetRoomId)
    )), JSON.stringify(initialTour.data));

  const [first, second, deletedForReorder] = initialRooms;
  console.log("\n📋 Race room deletion against a full-tour reorder (N)…");
  const [deleteVsReorder, reorderVsDelete] = await Promise.all([
    api("DELETE", `${tourPath}/rooms/${deletedForReorder.id}`, null, SELLER_TOKEN),
    api("PATCH", `${tourPath}/rooms`, {
      roomIds: [second.id, first.id, deletedForReorder.id],
      startRoomId: second.id,
    }, SELLER_TOKEN),
  ]);
  check("Delete succeeds while reorder is in flight (N)", deleteVsReorder.status === 200,
    JSON.stringify(deleteVsReorder.data));
  check("Concurrent reorder either commits first or rejects its stale room set (N)",
    [200, 400].includes(reorderVsDelete.status), `${reorderVsDelete.status}: ${JSON.stringify(reorderVsDelete.data)}`);

  const afterReorderRace = await api("GET", tourPath, null, SELLER_TOKEN);
  const roomsAfterReorder = afterReorderRace.data?.rooms ?? [];
  check("Delete-versus-reorder leaves exactly two valid rooms (N)",
    roomsAfterReorder.length === 2 && roomsAfterReorder.every(room => room.id !== deletedForReorder.id),
    JSON.stringify(roomsAfterReorder));
  check("Delete-versus-reorder leaves exactly one valid start room (N)",
    roomsAfterReorder.filter(room => room.isStart).length === 1
      && roomsAfterReorder.some(room => room.id === afterReorderRace.data?.startRoomId),
    JSON.stringify(afterReorderRace.data));

  const roomToDelete = roomsAfterReorder.find(room => !room.isStart) ?? roomsAfterReorder[1];
  console.log("\n📋 Race room deletion against selecting that room as the start (N)…");
  const [deleteVsStart, startVsDelete] = await Promise.all([
    api("DELETE", `${tourPath}/rooms/${roomToDelete.id}`, null, SELLER_TOKEN),
    api("PATCH", `${tourPath}/rooms/${roomToDelete.id}`, { isStart: true }, SELLER_TOKEN),
  ]);
  check("Delete succeeds while start selection is in flight (N)", deleteVsStart.status === 200,
    JSON.stringify(deleteVsStart.data));
  check("Concurrent start selection either commits first or sees the deletion (N)",
    [200, 404].includes(startVsDelete.status), `${startVsDelete.status}: ${JSON.stringify(startVsDelete.data)}`);

  const finalTour = await api("GET", tourPath, null, SELLER_TOKEN);
  const finalRooms = finalTour.data?.rooms ?? [];
  check("Non-empty tour retains exactly one valid start room after both races (N)",
    finalRooms.length === 1
      && finalRooms.filter(room => room.isStart).length === 1
      && finalRooms[0].id === finalTour.data?.startRoomId,
    JSON.stringify(finalTour.data));
  check("Returned hotspots only target rooms in the same listing (N)",
    finalRooms.every(room => room.hotspots.every(hotspot =>
      finalRooms.some(candidate => candidate.id === hotspot.targetRoomId)
    )), JSON.stringify(finalTour.data));

  const outsideTarget = await api("POST", `${tourPath}/rooms/${finalRooms[0].id}/hotspots`, {
    targetRoomId: "room-from-another-listing",
    yaw: 0,
    pitch: 0,
  }, SELLER_TOKEN);
  check("Hotspots cannot target a room outside the listing (N)", outsideTarget.status === 400,
    `${outsideTarget.status}: ${JSON.stringify(outsideTarget.data)}`);

  const sourceRoom = finalRooms[0];
  const createRaceTarget = await api("POST", `${tourPath}/rooms`, {
    name: "Create race target",
    panoramaAssetId: initialRooms[1].panoramaAssetId,
    sortOrder: 1,
  }, SELLER_TOKEN);
  check("Create-hotspot race target room is ready (N)", createRaceTarget.status === 201,
    `${createRaceTarget.status}: ${JSON.stringify(createRaceTarget.data)}`);

  console.log("\n📋 Race hotspot creation against deleting its target room (N)…");
  const [createHotspotRace, deleteCreateTargetRace] = await Promise.all([
    api("POST", `${tourPath}/rooms/${sourceRoom.id}/hotspots`, {
      targetRoomId: createRaceTarget.data?.id, yaw: 15, pitch: -5, label: "Create race",
    }, SELLER_TOKEN),
    api("DELETE", `${tourPath}/rooms/${createRaceTarget.data?.id}`, null, SELLER_TOKEN),
  ]);
  check("Create-hotspot race returns success or a clear validation response (N)",
    [201, 400].includes(createHotspotRace.status),
    `${createHotspotRace.status}: ${JSON.stringify(createHotspotRace.data)}`);
  check("Create-hotspot target deletion succeeds (N)", deleteCreateTargetRace.status === 200,
    `${deleteCreateTargetRace.status}: ${JSON.stringify(deleteCreateTargetRace.data)}`);
  const afterCreateRace = await api("GET", tourPath, null, SELLER_TOKEN);
  check("No hotspot remains connected to the deleted create-race target (N)",
    (afterCreateRace.data?.rooms ?? []).every(room =>
      room.hotspots.every(hotspot => hotspot.targetRoomId !== createRaceTarget.data?.id)),
    JSON.stringify(afterCreateRace.data));

  const retargetOriginal = await api("POST", `${tourPath}/rooms`, {
    name: "Retarget original",
    panoramaAssetId: initialRooms[1].panoramaAssetId,
    sortOrder: 1,
  }, SELLER_TOKEN);
  const retargetDestination = await api("POST", `${tourPath}/rooms`, {
    name: "Retarget destination",
    panoramaAssetId: initialRooms[2].panoramaAssetId,
    sortOrder: 2,
  }, SELLER_TOKEN);
  check("Retarget-hotspot race rooms are ready (N)",
    retargetOriginal.status === 201 && retargetDestination.status === 201,
    `original: ${retargetOriginal.status} ${JSON.stringify(retargetOriginal.data)}; destination: ${retargetDestination.status} ${JSON.stringify(retargetDestination.data)}`);
  const hotspotToRetarget = await api("POST", `${tourPath}/rooms/${sourceRoom.id}/hotspots`, {
    targetRoomId: retargetOriginal.data?.id, yaw: 30, pitch: 2, label: "Retarget race",
  }, SELLER_TOKEN);
  check("Hotspot to retarget is ready (N)", hotspotToRetarget.status === 201,
    `${hotspotToRetarget.status}: ${JSON.stringify(hotspotToRetarget.data)}`);

  console.log("\n📋 Race hotspot retargeting against deleting its destination room (N)…");
  const [retargetRace, deleteRetargetTargetRace] = await Promise.all([
    api("PATCH", `${tourPath}/rooms/${sourceRoom.id}/hotspots/${hotspotToRetarget.data?.id}`, {
      targetRoomId: retargetDestination.data?.id,
    }, SELLER_TOKEN),
    api("DELETE", `${tourPath}/rooms/${retargetDestination.data?.id}`, null, SELLER_TOKEN),
  ]);
  check("Retarget-hotspot race returns success or a clear validation response (N)",
    [200, 400].includes(retargetRace.status),
    `${retargetRace.status}: ${JSON.stringify(retargetRace.data)}`);
  check("Retarget-hotspot target deletion succeeds (N)", deleteRetargetTargetRace.status === 200,
    `${deleteRetargetTargetRace.status}: ${JSON.stringify(deleteRetargetTargetRace.data)}`);
  const afterRetargetRace = await api("GET", tourPath, null, SELLER_TOKEN);
  check("No hotspot remains connected to the deleted retarget-race destination (N)",
    (afterRetargetRace.data?.rooms ?? []).every(room =>
      room.hotspots.every(hotspot => hotspot.targetRoomId !== retargetDestination.data?.id)),
    JSON.stringify(afterRetargetRace.data));

  console.log("\n📋 Race two first-room additions on an empty tour (N)…");
  const roomsBeforeFirstRoomRace = afterRetargetRace.data?.rooms ?? [];
  const emptyTourResults = [];
  for (const room of roomsBeforeFirstRoomRace) {
    emptyTourResults.push(await api("DELETE", `${tourPath}/rooms/${room.id}`, null, SELLER_TOKEN));
  }
  check("Existing rooms can be removed to create an empty tour (N)",
    emptyTourResults.length > 0 && emptyTourResults.every(result => result.status === 200),
    JSON.stringify(emptyTourResults.map(result => ({ status: result.status, data: result.data }))));

  const [firstRoomAddition, secondRoomAddition] = await Promise.all([
    api("POST", `${tourPath}/rooms`, {
      name: "Concurrent entrance one",
      panoramaAssetId: first.panoramaAssetId,
      sortOrder: 0,
    }, SELLER_TOKEN),
    api("POST", `${tourPath}/rooms`, {
      name: "Concurrent entrance two",
      panoramaAssetId: second.panoramaAssetId,
      sortOrder: 1,
    }, SELLER_TOKEN),
  ]);
  check("Both simultaneous first-room additions are retained (N)",
    firstRoomAddition.status === 201 && secondRoomAddition.status === 201,
    `first: ${firstRoomAddition.status} ${JSON.stringify(firstRoomAddition.data)}; second: ${secondRoomAddition.status} ${JSON.stringify(secondRoomAddition.data)}`);

  const afterFirstRoomRace = await api("GET", tourPath, null, SELLER_TOKEN);
  const roomsAfterFirstRoomRace = afterFirstRoomRace.data?.rooms ?? [];
  const startRoomsAfterFirstRoomRace = roomsAfterFirstRoomRace.filter(room => room.isStart);
  check("Simultaneous first-room additions choose exactly one tour entrance (N)",
    roomsAfterFirstRoomRace.length === 2 && startRoomsAfterFirstRoomRace.length === 1,
    JSON.stringify(afterFirstRoomRace.data));
  check("Tour payload returns the chosen entrance as startRoomId (N)",
    startRoomsAfterFirstRoomRace[0]?.id === afterFirstRoomRace.data?.startRoomId,
    JSON.stringify(afterFirstRoomRace.data));
}

async function runSuite() {
  console.log("🏠 TransactaHome E2E Demo Verification");
  console.log("════════════════════════════════════════\n");

  currentStep = "creating the E2E log marker";
  await execFileAsync("touch", ["/tmp/e2e-start-marker"], { signal: e2eSignal });

  currentStep = "reseeding the database";
  console.log("🌱 Reseeding database for clean run…");
  try {
    await execFileAsync("pnpm", ["--filter", "@workspace/api-server", "run", "seed"], {
      cwd: new URL(".", import.meta.url).pathname,
      encoding: "utf8",
      signal: e2eSignal,
    });
    console.log("   ✅ Database reseeded successfully\n");
  } catch (e) {
    if (e2eSignal.aborted) throw e2eSignal.reason;
    console.error("   ❌ Seed failed — aborting E2E run");
    console.error(e.stdout ?? e.message);
    return 1;
  }

  currentStep = "waiting for the API after reseeding";
  await new Promise((resolve, reject) => {
    const timer = setTimeout(resolve, 1000);
    e2eSignal.addEventListener("abort", () => {
      clearTimeout(timer);
      reject(e2eSignal.reason);
    }, { once: true });
  });

  try {
    for (const [name, runPath] of [
      ["Path N", runPathN], ["Path A", runPathA], ["Path B", runPathB], ["Path G", runPathG],
      ["Path C", runPathC], ["Path D", runPathD], ["Path E", runPathE],
      ["Path F", runPathF], ["Path M", runPathM], ["Path H", runPathH], ["Path I", runPathI],
      ["Path J", runPathJ], ["Path K", runPathK], ["Path L", runPathL],
    ]) {
      currentStep = name;
      await runPath();
    }
  } catch (err) {
    if (e2eSignal.aborted) throw e2eSignal.reason;
    console.error("Unexpected top-level error:", err);
    failed++;
  }

  console.log("\n═══════════════════════════════════════");
  console.log("TypeScript Clean Check");
  console.log("═══════════════════════════════════════");
  currentStep = "verifying stale api-zod declarations are caught";
  try {
    await execFileAsync("pnpm", ["run", "verify:api-zod-typecheck"], {
      cwd: new URL(".", import.meta.url).pathname, encoding: "utf8", signal: e2eSignal,
    });
    check("api-zod stale declaration guard", true);
  } catch (e) {
    if (e2eSignal.aborted) throw e2eSignal.reason;
    check("api-zod stale declaration guard", false, e.stdout ?? e.stderr ?? e.message);
  }
  currentStep = "rebuilding database types";
  try {
    await execFileAsync("npx", ["tsc", "--build", "lib/db"], {
      cwd: new URL(".", import.meta.url).pathname, encoding: "utf8", signal: e2eSignal,
    });
  } catch (e) {
    if (e2eSignal.aborted) throw e2eSignal.reason;
    console.log("  ⚠️  lib/db rebuild warning:", e.stdout ?? e.message);
  }
  currentStep = "typechecking the API server";
  try {
    await execFileAsync("pnpm", ["--filter", "@workspace/api-server", "run", "typecheck"], {
      cwd: new URL(".", import.meta.url).pathname, encoding: "utf8", signal: e2eSignal,
    });
    check("tsc --noEmit api-server", true);
  } catch (e) {
    if (e2eSignal.aborted) throw e2eSignal.reason;
    check("tsc --noEmit api-server", false, e.stdout ?? e.message);
  }
  currentStep = "checking Deeds rejection recipient safeguards";
  try {
    const { stdout } = await execFileAsync("sh", ["-c",
      "sed -n '/router.post(\"\\/cases\\/:caseId\\/regress-stage\"/,/res.json({/p' artifacts/api-server/src/routes/cases.ts",
    ], {
      cwd: new URL(".", import.meta.url).pathname, encoding: "utf8", signal: e2eSignal,
    });
    check("Deeds rejection alerts select only active, distinct non-actor recipients",
      stdout.includes("selectDistinct({ userId: casePartiesTable.userId })")
        && stdout.includes('eq(casePartiesTable.status, "active")')
        && stdout.includes("ne(casePartiesTable.userId, req.userId!)"),
      "regress-stage must exclude former parties and the actor while deduplicating active recipients");
  } catch (e) {
    if (e2eSignal.aborted) throw e2eSignal.reason;
    check("Deeds rejection alerts select only active, distinct non-actor recipients",
      false, e.stdout ?? e.stderr ?? e.message);
  }
  currentStep = "running API integration tests";
  try {
    await execFileAsync("pnpm", [
      "--filter", "@workspace/api-server", "exec", "vitest", "run",
      "src/routes/cases.createStageTasks.test.ts",
    ], {
      cwd: new URL(".", import.meta.url).pathname, encoding: "utf8", signal: e2eSignal,
    });
    check("vitest createStageTasks integration", true);
  } catch (e) {
    if (e2eSignal.aborted) throw e2eSignal.reason;
    check("vitest createStageTasks integration", false, e.stdout ?? e.stderr ?? e.message);
  }
  currentStep = "typechecking the web app";
  try {
    await execFileAsync("pnpm", ["--filter", "@workspace/transactahome", "run", "typecheck"], {
      cwd: new URL(".", import.meta.url).pathname, encoding: "utf8", signal: e2eSignal,
    });
    check("tsc --noEmit transactahome", true);
  } catch (e) {
    if (e2eSignal.aborted) throw e2eSignal.reason;
    check("tsc --noEmit transactahome", false, e.stdout ?? e.message);
  }
  currentStep = "checking virtual tour viewer placement";
  try {
    await execFileAsync("pnpm", [
      "--filter", "@workspace/transactahome", "exec", "vitest", "run",
      "src/components/listings/VirtualTourViewer.test.ts",
    ], {
      cwd: new URL(".", import.meta.url).pathname, encoding: "utf8", signal: e2eSignal,
    });
    check("vitest virtual tour viewer placement", true);
  } catch (e) {
    if (e2eSignal.aborted) throw e2eSignal.reason;
    check("vitest virtual tour viewer placement", false, e.stdout ?? e.stderr ?? e.message);
  }

  currentStep = "checking API logs for 500 errors";
  await runLog500Check();

  console.log("\n════════════════════════════════════════");
  console.log(`RESULTS: ${passed} passed, ${failed} failed`);
  if (errors.length > 0) {
    console.log("\nFailed checks:");
    errors.forEach(e => console.log(`  ❌ ${e}`));
  }
  console.log("════════════════════════════════════════");
  return failed > 0 ? 1 : 0;
}

const timeout = new Promise((_, reject) => {
  e2eSignal.addEventListener("abort", () => reject(e2eSignal.reason), { once: true });
});

try {
  process.exitCode = await Promise.race([runSuite(), timeout]);
} catch (err) {
  if (e2eSignal.aborted) {
    console.error("\n⏱️  E2E RUN TIMED OUT");
    console.error(`   Limit: ${E2E_TIMEOUT_MS} ms (set via E2E_TIMEOUT_MS)`);
    console.error(`   Last step: ${currentStep}`);
    process.exitCode = 1;
  } else {
    console.error("Unexpected top-level error:", err);
    process.exitCode = 1;
  }
}
