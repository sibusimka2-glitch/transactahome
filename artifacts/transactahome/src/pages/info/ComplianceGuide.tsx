import { Link } from "wouter"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { InfoPage, InfoSection } from "./InfoPage"

const ITEMS: Array<{ label: string; when: string; body: string }> = [
  {
    label: "Electrical Certificate of Compliance (COC)",
    when: "Every sale",
    body: "Issued by a registered electrician and not older than two years at transfer (or newer if work was done since). Budget for repairs if the installation doesn't pass first time.",
  },
  {
    label: "Title deed copy",
    when: "Every sale",
    body: "Confirms you are the registered owner. If your bond is still running, the bank holds the deed — your transfer attorney requests it when cancellation figures are asked for.",
  },
  {
    label: "Seller identity & FICA documents",
    when: "Every sale",
    body: "ID/passport, proof of address and related FICA documents for the conveyancer. Both sides of the transaction are FICA-verified before transfer.",
  },
  {
    label: "Municipal rates clearance figures",
    when: "Every sale",
    body: "The municipality must certify your rates account before the Deeds Office will register a transfer. Figures are typically issued for 60–120 days and usually require a few months paid in advance.",
  },
  {
    label: "Marital status & matrimonial regime declaration",
    when: "Every sale",
    body: "Married in community of property? Your spouse must consent to the sale. The regime affects how signing works, so it's confirmed up front.",
  },
  {
    label: "Gas Certificate of Compliance",
    when: "If there's a gas installation",
    body: "Required wherever a fixed gas installation exists (hob, geyser, fireplace). Issued by a registered gas practitioner.",
  },
  {
    label: "Electric fence system COC",
    when: "If there's an electric fence",
    body: "A separate certificate from the electrical COC, required for any electrified fencing on the property.",
  },
  {
    label: "Water / plumbing certificate",
    when: "City of Cape Town only",
    body: "Cape Town requires a plumbing certificate confirming the water installation complies with the by-laws.",
  },
  {
    label: "Borehole registration / water use licence",
    when: "If there's a borehole",
    body: "Boreholes must be registered; disclosure to the buyer is standard practice.",
  },
  {
    label: "Levy clearance & body corporate consent",
    when: "Sectional title",
    body: "Flats, townhouses and cluster homes in a scheme need the body corporate to certify levies are paid before transfer can be registered.",
  },
]

export default function ComplianceGuide() {
  return (
    <InfoPage
      title="Seller compliance guide"
      subtitle="The certificates and documents South African law requires before your transfer can register — the same checklist the platform tracks on your listing."
      wide
    >
      <div className="space-y-3">
        {ITEMS.map(i => (
          <Card key={i.label}>
            <CardContent className="pt-5">
              <div className="flex flex-wrap items-center gap-2 mb-1">
                <h3 className="font-semibold">{i.label}</h3>
                <Badge variant={i.when === "Every sale" ? "default" : "secondary"}>{i.when}</Badge>
              </div>
              <p className="text-sm text-muted-foreground leading-relaxed">{i.body}</p>
            </CardContent>
          </Card>
        ))}
      </div>
      <InfoSection title="How the platform helps">
        <p>
          When you create a listing, TransactaHome generates this checklist for your specific
          property type and location, lets you upload each document once, and shares it with your
          transfer attorney when the sale goes through — so nothing is chased by email at the last
          minute.
        </p>
      </InfoSection>
      <Button asChild><Link href="/register?role=seller">List with the checklist built in</Link></Button>
    </InfoPage>
  )
}
