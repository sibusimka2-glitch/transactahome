// Canonical compliance checklist items for South African FSBO property sales
export interface ComplianceItemTemplate {
  key: string;
  label: string;
  description: string;
  required: boolean;
  category: "always_required" | "conditional" | "tour";
  condition?: string;
  why: string;
  issuer: string;
  typicalCost: string;
  typicalTurnaround: string;
}

export const ALWAYS_REQUIRED_ITEMS: ComplianceItemTemplate[] = [
  {
    key: "electrical_coc",
    label: "Electrical Certificate of Compliance (COC)",
    description: "A certificate issued by a registered electrician confirming that the electrical installation complies with SANS 10142.",
    required: true,
    category: "always_required",
    why: "Legally required for every property sale in South Africa under the Occupational Health and Safety Act. The transfer attorney cannot register the transfer without it.",
    issuer: "Any ECSA-registered electrician or electrical contractor",
    typicalCost: "R 1 500 – R 4 000 (depending on property size)",
    typicalTurnaround: "1–3 days",
  },
  {
    key: "title_deed",
    label: "Title Deed Copy",
    description: "A copy of the current title deed confirming you are the registered owner of the property.",
    required: true,
    category: "always_required",
    why: "Proves your legal ownership of the property. The transfer attorney needs it to draft transfer documents.",
    issuer: "Deeds Office or your bond attorney / cancellation attorney",
    typicalCost: "R 50 – R 200 (office copy from Deeds Office)",
    typicalTurnaround: "1–5 business days",
  },
  {
    key: "seller_id",
    label: "Seller Identity (ID/Passport + FICA Documents)",
    description: "A certified copy of your South African ID or passport, plus proof of address (utility bill or bank statement, not older than 3 months).",
    required: true,
    category: "always_required",
    why: "Required under FICA (Financial Intelligence Centre Act) for anti-money-laundering compliance. Both attorneys will need certified copies.",
    issuer: "Self / Commissioner of Oaths for certification",
    typicalCost: "Free to R 30 for certification",
    typicalTurnaround: "Immediate",
  },
  {
    key: "rates_clearance",
    label: "Municipal Rates Status / Clearance Figures",
    description: "Confirmation of your current rates account balance and a request for clearance figures from your local municipality.",
    required: true,
    category: "always_required",
    why: "The municipality must issue a rates clearance certificate before transfer can be registered. Outstanding rates are paid from sale proceeds.",
    issuer: "Your local municipality (e.g. City of Ekurhuleni, City of Johannesburg, Tshwane)",
    typicalCost: "Depends on outstanding balance. Application fee: R 200 – R 500",
    typicalTurnaround: "2–6 weeks for figures; 3–5 days for certificate once paid",
  },
  {
    key: "marital_status_declaration",
    label: "Marital Status & Matrimonial Regime Declaration",
    description: "A sworn affidavit or declaration confirming your marital status and, if married, the applicable matrimonial property regime (ANC, community of property, or accrual).",
    required: true,
    category: "always_required",
    why: "Transfer attorneys need to know the correct legal capacity in which you are selling. If married in community of property, your spouse must also consent to the sale.",
    issuer: "Self / Commissioner of Oaths / Transfer Attorney",
    typicalCost: "Free – R 100",
    typicalTurnaround: "Immediate",
  },
];

export const CONDITIONAL_ITEMS: ComplianceItemTemplate[] = [
  {
    key: "gas_coc",
    label: "Gas Certificate of Compliance",
    description: "A certificate confirming that all gas installations (LPG or natural gas) comply with SANS 10087.",
    required: false,
    category: "conditional",
    condition: "Required if the property has any gas appliances, gas stoves, gas geysers, or gas braais",
    why: "Legally required where gas installations exist. Purchasers are entitled to a safe gas installation.",
    issuer: "Registered LP Gas installer / LPGAS South Africa registered contractor",
    typicalCost: "R 800 – R 2 000",
    typicalTurnaround: "1–3 days",
  },
  {
    key: "electric_fence_coc",
    label: "Electric Fence System Certificate of Compliance",
    description: "Certificate confirming the electric fence installation complies with SANS 10222-3 and the Electrical Machinery Regulations.",
    required: false,
    category: "conditional",
    condition: "Required if the property has an electric fence or energiser",
    why: "A new certificate is required each time the property is sold, even if one exists.",
    issuer: "Registered electric fence installer",
    typicalCost: "R 600 – R 1 500",
    typicalTurnaround: "1–2 days",
  },
  {
    key: "plumbing_certificate",
    label: "Water/Plumbing Certificate (Cape Town only)",
    description: "A certificate from a registered plumber confirming compliance with the City of Cape Town's plumbing by-laws.",
    required: false,
    category: "conditional",
    condition: "Currently only required in the City of Cape Town jurisdiction",
    why: "Mandatory for property sales within the City of Cape Town since 2010. Checks for water meter compliance and illegal connections.",
    issuer: "City-approved registered plumber",
    typicalCost: "R 1 200 – R 3 000",
    typicalTurnaround: "1–5 days",
  },
  {
    key: "borehole_registration",
    label: "Borehole Registration / Water Use Licence",
    description: "Registration of the borehole with the Department of Water and Sanitation and evidence of lawful water use.",
    required: false,
    category: "conditional",
    condition: "Required if the property has a borehole or any form of alternative water source",
    why: "Water use must be authorised under the National Water Act. Discloses borehole existence and status to the buyer.",
    issuer: "Department of Water and Sanitation (DWS)",
    typicalCost: "R 300 – R 1 000 (registration) + professional fees if needed",
    typicalTurnaround: "2–8 weeks (DWS backlog can be significant)",
  },
  {
    key: "levy_clearance",
    label: "Levy Clearance Certificate & Body Corporate Consent",
    description: "A levy clearance certificate from the body corporate confirming levies are paid up, and body corporate consent to the transfer.",
    required: false,
    category: "conditional",
    condition: "Required for sectional title properties (flats, townhouses, cluster homes in a scheme)",
    why: "Sectional title Act requires levy accounts to be current and body corporate to consent before a unit can transfer.",
    issuer: "Body Corporate or managing agent",
    typicalCost: "R 200 – R 800 (admin fee) + any outstanding levies",
    typicalTurnaround: "3–10 business days",
  },
];

export const TOUR_ITEMS: ComplianceItemTemplate[] = [
  {
    key: "tour_capture",
    label: "3D Virtual Tour Capture",
    description: "Record a 2–4 minute smooth video walkthrough of each room using your smartphone's ultra-wide lens. Videos are processed into an interactive 3D tour for verified buyers.",
    required: false,
    category: "tour",
    why: "Verified buyers can explore the property remotely before requesting an in-person viewing. Listings with 3D tours receive significantly more qualified enquiries.",
    issuer: "Self (follow the in-app capture guide)",
    typicalCost: "Free (one tour included per listing)",
    typicalTurnaround: "24–48 hours processing after video submission",
  },
];

export function getComplianceItemsForListing(options: {
  isSectionalTitle: boolean;
  hasGas: boolean;
  hasBorehole: boolean;
  hasElectricFence: boolean;
  isCapeTown: boolean;
}): ComplianceItemTemplate[] {
  const items: ComplianceItemTemplate[] = [...ALWAYS_REQUIRED_ITEMS];

  if (options.hasGas) {
    items.push(CONDITIONAL_ITEMS.find(i => i.key === "gas_coc")!);
  }
  if (options.hasElectricFence) {
    items.push(CONDITIONAL_ITEMS.find(i => i.key === "electric_fence_coc")!);
  }
  if (options.isCapeTown) {
    items.push(CONDITIONAL_ITEMS.find(i => i.key === "plumbing_certificate")!);
  }
  if (options.hasBorehole) {
    items.push(CONDITIONAL_ITEMS.find(i => i.key === "borehole_registration")!);
  }
  if (options.isSectionalTitle) {
    items.push(CONDITIONAL_ITEMS.find(i => i.key === "levy_clearance")!);
  }

  items.push(...TOUR_ITEMS);
  return items;
}
