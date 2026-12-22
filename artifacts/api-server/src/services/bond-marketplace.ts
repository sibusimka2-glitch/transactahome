/**
 * Bond Marketplace — automated multi-lender bond application fan-out.
 *
 * Design:
 *   BuyerSubmitsApplication → BondApplicationService.submit()
 *     → fans out to each registered LenderProvider
 *     → each provider simulates async response (setTimeout mock or real integration later)
 *     → responses stored as lender_offers rows
 *     → GET /bond/offers returns ranked results
 *     → buyer accepts one → case bond status → granted, bond attorney instructed
 */

export interface LenderApplication {
  applicationId: string;
  caseId: string;
  loanAmount: number;       // ZAR cents
  depositAmount: number;    // ZAR cents
  propertyValue: number;    // ZAR cents
  incomeMonthly: number;    // ZAR cents
  expensesMonthly: number;  // ZAR cents
  termMonths: number;
  employmentType: string;
  employmentDurationMonths: number;
}

export interface LenderOfferResult {
  lenderCode: string;
  lenderName: string;
  status: "approved_in_principle" | "declined" | "pending";
  approvedAmount?: number;   // ZAR cents
  interestRate?: number;     // annual %, e.g. 11.25
  termMonths?: number;
  monthlyPayment?: number;   // ZAR cents
  conditions?: string;
  declineReason?: string;
  delayMs: number;           // simulated async response delay
}

export interface LenderProvider {
  code: string;
  name: string;
  evaluate(app: LenderApplication): Promise<LenderOfferResult>;
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

function monthlyPayment(principal: number, annualRate: number, termMonths: number): number {
  const r = annualRate / 100 / 12;
  if (r === 0) return Math.round(principal / termMonths);
  return Math.round((principal * r * Math.pow(1 + r, termMonths)) / (Math.pow(1 + r, termMonths) - 1));
}

function delay(ms: number) {
  return new Promise<void>(resolve => setTimeout(resolve, ms));
}

// ─── Mock Lender Providers ────────────────────────────────────────────────────

// Standard Bank — competitive rate, moderate LTV
const StandardBankProvider: LenderProvider = {
  code: "STD",
  name: "Standard Bank",
  async evaluate(app) {
    await delay(1200 + Math.random() * 800);
    const ltv = app.loanAmount / app.propertyValue;
    const dsr = (app.expensesMonthly / app.incomeMonthly); // debt-service ratio
    if (ltv > 0.95 || dsr > 0.45 || app.incomeMonthly < 2000_00) {
      return { lenderCode: "STD", lenderName: "Standard Bank", status: "declined", declineReason: "Affordability criteria not met", delayMs: 2000 };
    }
    const rate = 11.25 + (ltv > 0.9 ? 0.5 : 0) + (app.employmentDurationMonths < 6 ? 0.5 : 0);
    const mp = monthlyPayment(app.loanAmount, rate, app.termMonths);
    return {
      lenderCode: "STD", lenderName: "Standard Bank", status: "approved_in_principle",
      approvedAmount: app.loanAmount, interestRate: rate, termMonths: app.termMonths,
      monthlyPayment: mp,
      conditions: "Subject to formal valuation and final credit approval. Bond registration costs apply.",
      delayMs: 2000,
    };
  },
};

// ABSA — slightly higher rate, more generous LTV
const AbsaProvider: LenderProvider = {
  code: "ABSA",
  name: "ABSA Bank",
  async evaluate(app) {
    await delay(900 + Math.random() * 600);
    const ltv = app.loanAmount / app.propertyValue;
    if (ltv > 1.0 || app.incomeMonthly < 1500_00) {
      return { lenderCode: "ABSA", lenderName: "ABSA Bank", status: "declined", declineReason: "Loan-to-value exceeds maximum", delayMs: 1500 };
    }
    const rate = 11.5 + (ltv > 0.9 ? 0.25 : 0);
    const mp = monthlyPayment(app.loanAmount, rate, app.termMonths);
    return {
      lenderCode: "ABSA", lenderName: "ABSA Bank", status: "approved_in_principle",
      approvedAmount: app.loanAmount, interestRate: rate, termMonths: app.termMonths,
      monthlyPayment: mp,
      conditions: "Linked to prime less 0.25%. Homeowner's insurance through ABSA required. Registration bond attorney to be nominated.",
      delayMs: 1500,
    };
  },
};

// FNB — best rate for strong affordability, strict employment check
const FNBProvider: LenderProvider = {
  code: "FNB",
  name: "First National Bank",
  async evaluate(app) {
    await delay(1500 + Math.random() * 1000);
    if (app.employmentType === "self_employed" || app.employmentDurationMonths < 12) {
      return { lenderCode: "FNB", lenderName: "First National Bank", status: "declined", declineReason: "Minimum 12 months employment required for this product", delayMs: 2500 };
    }
    const ltv = app.loanAmount / app.propertyValue;
    if (ltv > 0.9) {
      return { lenderCode: "FNB", lenderName: "First National Bank", status: "declined", declineReason: "Maximum LTV 90% for this product", delayMs: 2500 };
    }
    const rate = 11.0;
    const mp = monthlyPayment(app.loanAmount, rate, app.termMonths);
    return {
      lenderCode: "FNB", lenderName: "First National Bank", status: "approved_in_principle",
      approvedAmount: app.loanAmount, interestRate: rate, termMonths: app.termMonths,
      monthlyPayment: mp,
      conditions: "Best available rate. eBucks rewards on bond repayments. Subject to final credit committee approval.",
      delayMs: 2500,
    };
  },
};

// Nedbank — flexible terms, slightly higher rate
const NedbankProvider: LenderProvider = {
  code: "NED",
  name: "Nedbank",
  async evaluate(app) {
    await delay(700 + Math.random() * 500);
    const ltv = app.loanAmount / app.propertyValue;
    if (ltv > 1.0 || app.incomeMonthly < 1800_00) {
      return { lenderCode: "NED", lenderName: "Nedbank", status: "declined", declineReason: "Income below minimum threshold", delayMs: 1200 };
    }
    const rate = 11.75;
    const mp = monthlyPayment(app.loanAmount, rate, app.termMonths);
    return {
      lenderCode: "NED", lenderName: "Nedbank", status: "approved_in_principle",
      approvedAmount: app.loanAmount, interestRate: rate, termMonths: app.termMonths,
      monthlyPayment: mp,
      conditions: "Nedbank Green Homes rate applies if property has a green energy rating. 100% bonds available for qualifying applicants.",
      delayMs: 1200,
    };
  },
};

// SA Home Loans — specialist home loan provider, best for 100% bonds
const SAHomeLoansProvider: LenderProvider = {
  code: "SAHL",
  name: "SA Home Loans",
  async evaluate(app) {
    await delay(2000 + Math.random() * 1000);
    const ltv = app.loanAmount / app.propertyValue;
    const net = app.incomeMonthly - app.expensesMonthly;
    if (net < 500_00) {
      return { lenderCode: "SAHL", lenderName: "SA Home Loans", status: "declined", declineReason: "Insufficient net disposable income", delayMs: 3000 };
    }
    const rate = ltv > 0.9 ? 12.25 : 11.5;
    const mp = monthlyPayment(app.loanAmount, rate, app.termMonths);
    return {
      lenderCode: "SAHL", lenderName: "SA Home Loans", status: "approved_in_principle",
      approvedAmount: app.loanAmount, interestRate: rate, termMonths: app.termMonths,
      monthlyPayment: mp,
      conditions: "Specialist home-loan funder. Competitive on 100% bonds. Own panel of bond attorneys required.",
      delayMs: 3000,
    };
  },
};

/**
 * Portal-managed lender: this bank has no automated decisioning API. Its
 * applications land as status "pending" and are worked by the bank's own
 * consultants in the lender workspace (assessment → credit check → valuation →
 * decision), which is also how real banks onboard before any API integration.
 * Deliberately a fictitious brand — never attribute manual decisions to a real
 * bank.
 */
export const PortalManagedLenderProvider: LenderProvider = {
  code: "UHF",
  name: "Ubuntu Home Finance",
  evaluate: async () => ({
    lenderCode: "UHF",
    lenderName: "Ubuntu Home Finance",
    status: "pending",
    delayMs: 500,
  }),
};

// ─── Registry ─────────────────────────────────────────────────────────────────

export const LENDER_PROVIDERS: LenderProvider[] = [
  StandardBankProvider,
  AbsaProvider,
  FNBProvider,
  NedbankProvider,
  SAHomeLoansProvider,
  PortalManagedLenderProvider,
];

/** Bank-side workflow stages while an application is pending with a lender. */
export const LENDER_PROGRESS_STAGES = [
  "received", "in_assessment", "credit_check", "valuation", "decision_issued",
] as const;
export type LenderProgressStage = (typeof LENDER_PROGRESS_STAGES)[number];

/**
 * Rank offers: approved first, then sort by lowest effective rate, then by monthly payment.
 * Declined offers appear last.
 */
export function rankOffers(offers: { lenderCode: string; status: string; interestRate?: number | null; monthlyPayment?: number | null }[]) {
  return [...offers].sort((a, b) => {
    if (a.status !== b.status) return a.status === "approved_in_principle" ? -1 : 1;
    const rA = a.interestRate ?? 99;
    const rB = b.interestRate ?? 99;
    if (rA !== rB) return rA - rB;
    return (a.monthlyPayment ?? 0) - (b.monthlyPayment ?? 0);
  });
}
