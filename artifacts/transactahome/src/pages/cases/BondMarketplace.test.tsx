import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it, vi } from "vitest"

import BondMarketplace, { BondRoundHistoryDisclosure, type BondData } from "./BondMarketplace"

vi.mock("@/hooks/use-toast", () => ({
  useToast: () => ({ toast: vi.fn() }),
}))

const application = (id: string, submittedAt: string) => ({
  id,
  status: "declined",
  loanAmount: 2_000_000_00,
  depositAmount: 200_000_00,
  propertyValue: 2_200_000_00,
  incomeMonthly: 80_000_00,
  expensesMonthly: 25_000_00,
  employmentType: "employed",
  employmentDurationMonths: 60,
  termMonths: 240,
  submittedAt,
  originationMode: "app_led" as const,
  escalationStatus: "not_escalated" as const,
  complexityReasons: [],
})

const offer = (
  id: string,
  lenderName: string,
  status: "declined" | "approved_in_principle",
  declineReason: string | null,
) => ({
  id,
  lenderCode: id.toUpperCase(),
  lenderName,
  status,
  approvedAmount: status === "approved_in_principle" ? 2_000_000_00 : null,
  interestRate: status === "approved_in_principle" ? 10.25 : null,
  termMonths: 240,
  monthlyPayment: status === "approved_in_principle" ? 19_632_00 : null,
  conditions: null,
  declineReason,
  buyerAccepted: false,
})

describe("bond application rounds", () => {
  it("opens and closes earlier lender rounds while exposing disclosure state", () => {
    const history: BondData["applicationHistory"] = [{
      application: application("previous", "2026-08-20T10:00:00.000Z"),
      offers: [offer("older-bank", "Earlier Bank", "declined", "Affordability threshold not met")],
    }]
    let open = false
    const renderDisclosure = () => BondRoundHistoryDisclosure({
      history,
      open,
      panelId: "earlier-lender-rounds",
      onOpenChange: nextOpen => { open = nextOpen },
    })
    const disclosureButton = () => {
      const disclosure = renderDisclosure()
      const button = Array.isArray(disclosure.props.children)
        ? disclosure.props.children[0]
        : disclosure.props.children
      return button
    }

    expect(disclosureButton().props["aria-expanded"]).toBe(false)
    expect(disclosureButton().props["aria-controls"]).toBe("earlier-lender-rounds")
    expect(renderToStaticMarkup(renderDisclosure())).not.toContain("Earlier Bank")

    disclosureButton().props.onClick()

    expect(disclosureButton().props["aria-expanded"]).toBe(true)
    const expandedMarkup = renderToStaticMarkup(renderDisclosure())
    expect(expandedMarkup).toContain('id="earlier-lender-rounds"')
    expect(expandedMarkup).toContain("Earlier Bank")
    expect(expandedMarkup).toContain("Affordability threshold not met")
    expect(expandedMarkup).not.toContain("Accept Earlier Bank")

    disclosureButton().props.onClick()

    expect(disclosureButton().props["aria-expanded"]).toBe(false)
    expect(renderToStaticMarkup(renderDisclosure())).not.toContain("Earlier Bank")

    disclosureButton().props.onClick()

    expect(disclosureButton().props["aria-expanded"]).toBe(true)
    expect(renderToStaticMarkup(renderDisclosure())).not.toContain("Accept Earlier Bank")
  })

  it("keeps earlier lender feedback grouped and read-only while the current offer remains actionable", () => {
    const bondResponse: BondData = {
      application: {
        ...application("current", "2026-09-05T10:00:00.000Z"),
        status: "responses_received",
      },
      offers: [offer("current", "Current Bank", "approved_in_principle", null)],
      rankedOffers: ["CURRENT"],
      pendingResponses: 0,
      totalLenders: 1,
      applicationHistory: [
        {
          application: application("previous-2", "2026-08-20T10:00:00.000Z"),
          offers: [
            offer("older-bank-a", "Earlier Bank Two A", "declined", "Affordability threshold not met"),
            offer("older-bank-b", "Earlier Bank Two B", "declined", "Credit score below policy"),
          ],
        },
        {
          application: application("previous-1", "2026-07-12T10:00:00.000Z"),
          offers: [
            offer("oldest-bank-a", "Earlier Bank One A", "declined", "Insufficient deposit"),
            offer("oldest-bank-b", "Earlier Bank One B", "declined", "Employment history too short"),
          ],
        },
      ],
    }

    const markup = renderToStaticMarkup(
      <BondMarketplace
        caseId="case-1"
        myRole="buyer"
        offerPrice={2_200_000_00}
        onRefresh={vi.fn()}
        initialBondData={bondResponse}
        initialHistoryOpen
      />,
    )

    const currentRound = markup.slice(
      markup.indexOf("Current application round"),
      markup.indexOf("Earlier application rounds"),
    )

    expect(currentRound).toContain("Current Bank")
    expect(currentRound).toContain("Accept Current Bank")
    const earlierRoundTwo = markup.slice(markup.indexOf('aria-label="Earlier application round 2"'), markup.indexOf('aria-label="Earlier application round 1"'))
    const earlierRoundOne = markup.slice(markup.indexOf('aria-label="Earlier application round 1"'))

    expect(earlierRoundOne).toContain("Earlier round 1")
    expect(earlierRoundOne).toContain("Earlier Bank One A")
    expect(earlierRoundOne).toContain("Earlier Bank One B")
    expect(earlierRoundOne).toContain("Declined")
    expect(earlierRoundOne).toContain("Insufficient deposit")
    expect(earlierRoundOne).toContain("Employment history too short")
    expect(earlierRoundOne).not.toContain("Earlier Bank Two")

    expect(earlierRoundTwo).toContain("Earlier round 2")
    expect(earlierRoundTwo).toContain("Earlier Bank Two A")
    expect(earlierRoundTwo).toContain("Earlier Bank Two B")
    expect(earlierRoundTwo).toContain("Declined")
    expect(earlierRoundTwo).toContain("Affordability threshold not met")
    expect(earlierRoundTwo).toContain("Credit score below policy")
    expect(earlierRoundTwo).not.toContain("Earlier Bank One")

    expect(`${earlierRoundTwo}${earlierRoundOne}`).not.toContain("Accept ")
  })
})

describe("bond document checklist", () => {
  const bondResponse: BondData = {
    application: {
      ...application("current", "2026-09-05T10:00:00.000Z"),
      status: "responses_received",
      documentAssessment: {
        policyVersion: "2026-09",
        checkedAt: "2026-09-05T10:01:00.000Z",
        requirements: [
          { key: "identity", label: "Identity document", acceptedTypes: ["sa_id", "id"], satisfied: false },
          { key: "signed_otp", label: "Signed offer to purchase", acceptedTypes: ["otp", "signed_otp"], satisfied: false },
        ],
        missing: ["identity", "signed_otp"],
        exceptional: [],
      },
    },
    offers: [],
    rankedOffers: [],
    pendingResponses: 0,
    totalLenders: 0,
    applicationHistory: [],
  }

  it("offers buyers a direct upload action for every missing policy requirement", () => {
    const markup = renderToStaticMarkup(
      <BondMarketplace caseId="case-1" myRole="buyer" offerPrice={2_200_000_00} onRefresh={vi.fn()} initialBondData={bondResponse} />,
    )

    expect(markup).toContain("Upload identity document")
    expect(markup).toContain("Upload signed offer to purchase")
    expect(markup.match(/>Upload<\/button>/g)).toHaveLength(2)
  })

  it("keeps the remediation upload actions buyer-only", () => {
    const markup = renderToStaticMarkup(
      <BondMarketplace caseId="case-1" myRole="seller" offerPrice={2_200_000_00} onRefresh={vi.fn()} initialBondData={bondResponse} />,
    )

    expect(markup).toContain("Documents need attention")
    expect(markup).not.toContain(">Upload</button>")
  })
})