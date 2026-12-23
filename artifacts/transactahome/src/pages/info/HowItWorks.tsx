import { Link } from "wouter"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { InfoPage, InfoSection } from "./InfoPage"

const STEPS = [
  {
    title: "1. List your property — free",
    body: "Create your listing with photos, a video walkthrough for the 3D tour, and your asking price. Our compliance checklist tells you exactly which certificates you'll need (electrical COC, rates clearance and the rest) so nothing surprises you at transfer.",
  },
  {
    title: "2. Verified buyers only",
    body: "Every buyer who wants your address, a viewing or a 3D tour must first pass POPIA-compliant identity verification against their ID document. Casual browsers only ever see an approximate location.",
  },
  {
    title: "3. Viewings and offers",
    body: "Approve viewing requests from your dashboard. Offers arrive as structured, legally binding Offers to Purchase — review, counter or accept, and sign digitally. Competing offers are handled with the standard 72-hour clause.",
  },
  {
    title: "4. Bond and attorneys",
    body: "Once you accept, the buyer's bond application goes to multiple lenders at once and you both track its progress live. You appoint the transfer attorney (your right as the seller) and the platform opens the transaction file.",
  },
  {
    title: "5. Transfer to registration",
    body: "The transaction cockpit tracks every step — FICA, clearance certificates, transfer duty, lodgement at the Deeds Office — with automatic reminders to whoever is holding things up, until the property is registered in the buyer's name.",
  },
]

export default function HowItWorks() {
  return (
    <InfoPage
      title="How it works"
      subtitle="Selling without an agent doesn't mean selling without support. The platform runs the process; you stay in control."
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
      <InfoSection title="What you save">
        <p>
          Estate agent commission in South Africa typically runs at 5–7% of the sale price plus VAT.
          On a R1,500,000 home that is <strong>R86,000 to R120,000</strong> — money that stays in your
          pocket when you sell directly.
        </p>
      </InfoSection>
      <div className="flex gap-3">
        <Button asChild><Link href="/register?role=seller">List your property</Link></Button>
        <Button asChild variant="outline"><Link href="/compliance">Compliance guide</Link></Button>
      </div>
    </InfoPage>
  )
}
