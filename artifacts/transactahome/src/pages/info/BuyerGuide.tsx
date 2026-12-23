import { Link } from "wouter"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { InfoPage, InfoSection } from "./InfoPage"

const STEPS = [
  {
    title: "1. Create your account and verify your identity",
    body: "Browsing is open to everyone, but addresses, 3D tours, viewings and offers need identity verification: upload your SA ID or passport with a selfie, and we match them. This protects sellers — and it protects you, because every other party in your transaction is verified too.",
  },
  {
    title: "2. Browse and shortlist",
    body: "Search by suburb, price and property type, view listings on the map, save searches for alerts, and favourite the homes you like. Check Market Insights for suburb-level price history before you decide what to offer.",
  },
  {
    title: "3. Book viewings and walk the 3D tour",
    body: "Once verified, request viewings directly from the listing — no agent gatekeeping. Many listings carry a full 3D tour so you can walk through the home before travelling to it.",
  },
  {
    title: "4. Make your offer",
    body: "Submit a structured Offer to Purchase with your price, deposit, bond condition and occupational date, then sign digitally. The seller accepts, declines or counters — and you'll see competing-offer situations handled transparently under the 72-hour clause.",
  },
  {
    title: "5. Apply for your bond — once",
    body: "One application goes to multiple lenders simultaneously. Track each bank's progress (assessment, credit check, valuation) live, compare approved rates side by side, and accept the best offer.",
  },
  {
    title: "6. Transfer and registration",
    body: "The transaction cockpit shows every remaining step — FICA with the attorneys, transfer duty, guarantees, lodgement — until the Deeds Office registers the property in your name and you get the keys.",
  },
]

export default function BuyerGuide() {
  return (
    <InfoPage
      title="Buyer's guide"
      subtitle="Buying directly from the owner, with the process handled for you."
    >
      <div className="space-y-4">
        {STEPS.map(s => (
          <Card key={s.title}>
            <CardContent className="pt-6">
              <h3 className="font-semibold mb-1">{s.title}</h3>
              <p className="text-sm text-muted-foreground leading-relaxed">{s.body}</p>
            </CardContent>
          </Card>
        ))}
      </div>
      <InfoSection title="Budget beyond the price">
        <p>
          Remember transfer duty (nil up to R1,210,000), conveyancing fees and bond registration
          costs. Use the <Link href="/bond-calculator" className="underline">bond & transfer cost
          calculator</Link> to estimate your monthly repayment and duty before you offer.
        </p>
      </InfoSection>
      <Button asChild><Link href="/register?role=buyer">Create your buyer account</Link></Button>
    </InfoPage>
  )
}
