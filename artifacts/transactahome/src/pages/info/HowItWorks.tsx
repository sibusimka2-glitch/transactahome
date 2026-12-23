import { Link } from "wouter"
import {
  Banknote, Building2, Gavel, Home, Landmark, ScrollText, User,
} from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { InfoPage } from "./InfoPage"

type ActorSection = {
  value: string
  tab: string
  icon: React.ComponentType<{ className?: string }>
  title: string
  intro: string
  flow: Array<{ step: string; detail: string }>
  capabilities: string[]
  note?: string
}

const ACTORS: ActorSection[] = [
  {
    value: "seller",
    tab: "Seller",
    icon: Home,
    title: "Sellers — sell without an agent, keep the commission",
    intro:
      "You list, you decide, you accept. The platform runs the admin an agent would have charged 5–7% for.",
    flow: [
      { step: "List", detail: "Create the listing with photos, a video walkthrough that becomes the 3D tour, and your asking price. Your property-specific compliance checklist is generated immediately." },
      { step: "Control who sees what", detail: "Casual browsers see an approximate area only. Your exact address and the 3D tour unlock exclusively for identity-verified buyers, and every tour viewing is logged by name." },
      { step: "Viewings", detail: "Approve or decline viewing requests from verified buyers in your dashboard." },
      { step: "Offers", detail: "Offers arrive as structured, legally binding Offers to Purchase. Accept, decline or counter; sign digitally. Competing offers run under the standard 72-hour clause with full transparency." },
      { step: "Appoint your attorney", detail: "On acceptance you appoint the transfer attorney — your right as the seller — and the transaction file opens." },
      { step: "Track to registration", detail: "Watch the transfer cockpit move through FICA, clearances, transfer duty, guarantees and lodgement until registration. Reminders chase whoever is holding things up — you don't have to." },
    ],
    capabilities: [
      "Free listing with photo and video tour management",
      "Auto-generated compliance checklist with document uploads",
      "Viewing approvals, offer review, digital counters and signing",
      "72-hour clause workflow for competing offers",
      "3D tour viewing log — see exactly who walked through, when",
      "Transfer attorney appointment and live case tracking",
    ],
  },
  {
    value: "buyer",
    tab: "Buyer",
    icon: User,
    title: "Buyers — deal directly with the owner",
    intro:
      "One verified account takes you from browsing to keys, with the bond handled through a single application.",
    flow: [
      { step: "Verify once", detail: "Upload your SA ID or passport with a selfie; we match them (POPIA-compliant). Verification unlocks addresses, 3D tours, viewings and offers across every listing." },
      { step: "Find the home", detail: "Search with filters and the map view, save searches, favourite listings, and check suburb-level Market Insights before deciding what to offer." },
      { step: "View it", detail: "Walk the watermarked 3D tour from your phone, then book in-person viewings directly — no agent gatekeeping." },
      { step: "Offer and sign", detail: "Submit a structured Offer to Purchase — price, deposit, bond condition, occupational date — and sign digitally. Counters keep all other terms unless changed." },
      { step: "One bond application", detail: "Your application fans out to multiple lenders simultaneously. Track each bank live — received, in assessment, credit check, valuation — compare approved rates and instalments, and accept the best." },
      { step: "Transfer", detail: "Follow every step of the transfer in the same cockpit the seller and attorneys see, through to registration in your name." },
    ],
    capabilities: [
      "Tiered identity verification (ID + selfie match) and proof of funds",
      "Map search, saved searches with alerts, favourites, market insights",
      "Watermarked 3D tours and direct viewing requests",
      "Digital Offer to Purchase with suspensive conditions and e-signing",
      "Multi-lender bond application with live per-bank progress and secure messaging",
      "Full transaction visibility from offer to Deeds Office registration",
    ],
  },
  {
    value: "bank",
    tab: "Bank",
    icon: Banknote,
    title: "Banks & lenders — a clean bond pipeline",
    intro:
      "Lenders work in a dedicated Bond Desk workspace. Applications arrive structured and verified instead of as email chains.",
    flow: [
      { step: "Receive", detail: "New applications land in your queue with the full fact set: verified buyer identity, income and expense summary, disposable income, deposit, purchase price and LTV." },
      { step: "Assess", detail: "Advance the application through your stages — received, in assessment, credit check, valuation. Each update is pushed to the buyer instantly, so nobody phones to ask." },
      { step: "Communicate", detail: "Request outstanding documents or clarification through the built-in message thread with the buyer — all of it on the record." },
      { step: "Decide", detail: "Approve with rate, amount and term (the platform computes the amortised instalment) or decline with a reason. Your offer is compared alongside the other lenders' and the buyer accepts one." },
    ],
    capabilities: [
      "Provisioned lender accounts — self-registered users can never act as a bank",
      "Application queue with affordability facts and LTV pre-computed",
      "Stage-by-stage progress updates, visible to the buyer in real time",
      "Secure, audited buyer messaging per application",
      "Structured approve/decline decisions with automatic instalment calculation",
      "Full audit trail of every action on every application",
    ],
  },
  {
    value: "attorney",
    tab: "Attorneys",
    icon: Gavel,
    title: "Attorneys — all three sets, one case file",
    intro:
      "A bonded South African transfer involves up to three conveyancers: the transfer attorney (appointed by the seller) who moves ownership, the bond attorney (appointed by the buyer's bank) who registers the new bond, and the cancellation attorney (appointed by the seller's bank) who cancels the existing bond. All three sets lodge at the Deeds Office together — and the platform tracks each one.",
    flow: [
      { step: "Transfer attorney appointed", detail: "When the seller appoints you, the case file opens with the signed OTP, both parties' verified identities and the seller's compliance documents already attached. Your stage tasks — FICA, clearances, transfer duty, guarantees — are generated as the case moves." },
      { step: "Bond attorney joins", detail: "Once the buyer's bank grants the bond, its bond attorney works their own task lane on the same case: buyer FICA for the bond registration, bond mandate, and issuing the bank guarantee to the transfer attorney." },
      { step: "Cancellation coordinated", detail: "Where the seller has an existing bond, the case tracks the cancellation leg: the seller requests cancellation figures from their bank, and the transfer attorney coordinates with the bank's cancellation attorney so the cancellation set is ready alongside the other two." },
      { step: "Simultaneous lodgement", detail: "Lodgement is blocked until guarantees, clearances and duty are in place; the linked sets — transfer, new bond, cancellation — go in together, and registration (or a rejection-and-relodge) updates every party at once." },
    ],
    capabilities: [
      "Separate task lanes for the transfer attorney and the bond attorney on one case",
      "Cancellation-leg tracking: figures requested, cancellation attorney coordinated, set ready",
      "Case file with signed OTP, FICA-ready identities and compliance documents",
      "Dependency-aware tasks mirroring practice (guarantees block lodgement, cancellation figures before coordination)",
      "Document vault with role-based access control",
      "SLA reminders that chase outstanding items; Deeds Office rejection and relodgement handling",
    ],
    note: "The transfer and bond attorneys work directly on the platform with their own accounts and task lanes. The cancellation attorney is appointed by the seller's bank and typically works through the transfer attorney — the platform tracks that leg on the case rather than requiring them to sign up.",
  },
  {
    value: "municipality",
    tab: "Municipality",
    icon: Building2,
    title: "Municipalities — clearance without the paper chase",
    intro:
      "Rates clearance is the step transfers most often stall on. The platform makes it a tracked request, not a fax into the void.",
    flow: [
      { step: "Request", detail: "Clearance figures are requested through the case the moment the sale goes unconditional, with the property and account details attached correctly the first time." },
      { step: "Figures & payment", detail: "Issued figures and their validity window are recorded on the case; the seller sees exactly what to pay and by when." },
      { step: "Certificate", detail: "The issued rates clearance certificate is filed in the case vault, unblocking lodgement." },
    ],
    capabilities: [
      "Structured clearance requests with complete, correct property details",
      "Status tracking of figures requested → issued → paid → certificate",
      "Validity-window visibility so figures don't lapse unnoticed",
      "A single accountable record of the clearance trail for audits",
    ],
    note: "Today the clearance workflow is coordinated through the transfer attorney with the platform tracking every status. Direct municipal revenue-system integration is on the roadmap — municipalities interested in piloting it can reach us via the contact page.",
  },
  {
    value: "deeds",
    tab: "Deeds Office",
    icon: ScrollText,
    title: "Deeds Office — lodgement and registration, tracked",
    intro:
      "Registration stays exactly where the law puts it: with conveyancers and the Deeds Office. The platform tracks it, it doesn't replace it.",
    flow: [
      { step: "Prepare", detail: "Lodgement is blocked until its legal prerequisites — guarantees, clearances, transfer duty — are actually in place, so sets aren't lodged to be rejected." },
      { step: "Lodge", detail: "The attorney records lodgement; buyer, seller and lenders all see the case move." },
      { step: "Register (or relodge)", detail: "Registration completes the transaction. Rejections are captured with reasons and the relodgement path keeps everyone informed." },
    ],
    capabilities: [
      "Prerequisite-aware lodgement (dependencies enforced before sets go in)",
      "Live stage visibility for every party, without phone calls to the attorney",
      "Rejection reasons and relodgement tracking",
    ],
    note: "There is no public Deeds Office API today; the e-DRS Act (19 of 2019) paves the way for electronic registration, and the platform is built to plug into it when it arrives.",
  },
]

export default function HowItWorks() {
  return (
    <InfoPage
      title="How it works"
      subtitle="One transaction, six actors, zero estate agent. Pick your role to see your flow and what the platform gives you."
      wide
    >
      <Tabs defaultValue="seller">
        <TabsList className="flex flex-wrap h-auto">
          {ACTORS.map(a => (
            <TabsTrigger key={a.value} value={a.value} className="gap-1.5">
              <a.icon className="h-4 w-4" />
              {a.tab}
            </TabsTrigger>
          ))}
        </TabsList>

        {ACTORS.map(a => (
          <TabsContent key={a.value} value={a.value} className="mt-6 space-y-6">
            <div>
              <h2 className="text-xl font-semibold">{a.title}</h2>
              <p className="mt-1 text-muted-foreground">{a.intro}</p>
            </div>

            <div className="space-y-3">
              {a.flow.map((f, i) => (
                <Card key={f.step}>
                  <CardContent className="pt-5 flex gap-4">
                    <div className="flex-none h-7 w-7 rounded-full bg-primary/10 text-primary flex items-center justify-center text-sm font-semibold">
                      {i + 1}
                    </div>
                    <div>
                      <h3 className="font-semibold">{f.step}</h3>
                      <p className="text-sm text-muted-foreground leading-relaxed">{f.detail}</p>
                    </div>
                  </CardContent>
                </Card>
              ))}
            </div>

            <div>
              <h3 className="font-semibold mb-2 flex items-center gap-2">
                <Landmark className="h-4 w-4 text-primary" />
                What the platform gives you
              </h3>
              <ul className="grid md:grid-cols-2 gap-2">
                {a.capabilities.map(c => (
                  <li key={c} className="text-sm text-muted-foreground flex gap-2">
                    <Badge variant="outline" className="flex-none h-5 px-1.5 mt-0.5">✓</Badge>
                    {c}
                  </li>
                ))}
              </ul>
            </div>

            {a.note && (
              <p className="text-sm rounded-md border bg-muted/50 p-3 text-muted-foreground">{a.note}</p>
            )}
          </TabsContent>
        ))}
      </Tabs>

      <div className="border-t pt-6">
        <p className="text-sm text-muted-foreground mb-4">
          Estate agent commission in South Africa typically runs at 5–7% of the sale price plus VAT —
          R86,000 to R120,000 on a R1,500,000 home. On TransactaHome that stays in the seller's pocket,
          while every legally required professional stays in the deal.
        </p>
        <div className="flex flex-wrap gap-3">
          <Button asChild><Link href="/register?role=seller">List your property</Link></Button>
          <Button asChild variant="outline"><Link href="/register?role=buyer">Start as a buyer</Link></Button>
          <Button asChild variant="outline"><Link href="/contact">Partner with us (banks, attorneys, municipalities)</Link></Button>
        </div>
      </div>
    </InfoPage>
  )
}
