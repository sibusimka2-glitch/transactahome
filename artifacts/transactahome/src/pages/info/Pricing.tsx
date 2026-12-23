import { Link } from "wouter"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from "@/components/ui/table"
import { InfoPage, InfoSection } from "./InfoPage"

const COMPARISON = [
  { price: "R800 000", agent: "R46 000 – R64 400" },
  { price: "R1 500 000", agent: "R86 250 – R120 750" },
  { price: "R2 500 000", agent: "R143 750 – R201 250" },
  { price: "R5 000 000", agent: "R287 500 – R402 500" },
]

export default function Pricing() {
  return (
    <InfoPage
      title="Pricing"
      subtitle="During early access, TransactaHome is free for sellers and buyers."
    >
      <Card className="border-primary/40">
        <CardHeader>
          <CardTitle>Early access — R0</CardTitle>
        </CardHeader>
        <CardContent className="text-sm text-muted-foreground space-y-2">
          <p>While we are in early access, everything on the platform is free:</p>
          <ul className="list-disc pl-5 space-y-1">
            <li>Listing your property, photos and 3D video tours</li>
            <li>Buyer identity verification and viewing management</li>
            <li>Digital Offers to Purchase and the 72-hour clause workflow</li>
            <li>Multi-lender bond applications with live progress tracking</li>
            <li>The full transfer cockpit through to Deeds Office registration</li>
          </ul>
          <p className="pt-2">
            Final pricing will be published before general launch, and any listing created during
            early access completes its transaction on early-access terms. You will never be charged
            a percentage-based estate agent commission.
          </p>
        </CardContent>
      </Card>

      <InfoSection title="What an agent would cost you">
        <p>
          Typical estate agency commission in South Africa is 5–7% of the sale price, excluding VAT.
          With VAT at 15%, here is what that means at common price points:
        </p>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Sale price</TableHead>
              <TableHead>Agent commission (5–7% + VAT)</TableHead>
              <TableHead>On TransactaHome</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {COMPARISON.map(r => (
              <TableRow key={r.price}>
                <TableCell className="font-medium">{r.price}</TableCell>
                <TableCell>{r.agent}</TableCell>
                <TableCell className="text-primary font-semibold">R0</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
        <p className="text-xs">
          Commission is negotiable and varies by agency; the range above is indicative. Conveyancing
          fees, transfer duty and bond registration costs apply to every sale, with or without an
          agent — see the <Link href="/bond-calculator" className="underline">bond & transfer cost calculator</Link>.
        </p>
      </InfoSection>

      <Button asChild><Link href="/register?role=seller">Start selling — free</Link></Button>
    </InfoPage>
  )
}
