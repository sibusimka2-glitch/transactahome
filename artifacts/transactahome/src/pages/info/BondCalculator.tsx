import { useMemo, useState } from "react"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { InfoPage } from "./InfoPage"

const fmt = (v: number) =>
  `R${Math.round(v).toLocaleString("en-ZA")}`

/**
 * SARS transfer duty — table effective 1 April 2025 (unchanged for 2026/27).
 * Source: sars.gov.za/tax-rates/transfer-duty
 */
function transferDuty(price: number): number {
  if (price <= 1_210_000) return 0
  if (price <= 1_663_800) return (price - 1_210_000) * 0.03
  if (price <= 2_329_300) return 13_614 + (price - 1_663_800) * 0.06
  if (price <= 2_994_800) return 53_544 + (price - 2_329_300) * 0.08
  if (price <= 13_310_000) return 106_784 + (price - 2_994_800) * 0.11
  return 1_241_456 + (price - 13_310_000) * 0.13
}

function monthlyInstalment(principal: number, annualRatePct: number, years: number): number {
  if (principal <= 0 || years <= 0) return 0
  const r = annualRatePct / 100 / 12
  const n = years * 12
  if (r === 0) return principal / n
  return (principal * r) / (1 - Math.pow(1 + r, -n))
}

function NumberField({
  label, value, onChange, suffix, step = 1,
}: {
  label: string; value: number; onChange: (v: number) => void; suffix?: string; step?: number
}) {
  return (
    <div className="space-y-1.5">
      <Label>{label}{suffix ? ` (${suffix})` : ""}</Label>
      <Input
        type="number"
        inputMode="decimal"
        min={0}
        step={step}
        value={Number.isFinite(value) ? value : ""}
        onChange={e => onChange(Number(e.target.value))}
      />
    </div>
  )
}

export default function BondCalculator() {
  const [price, setPrice] = useState(1_500_000)
  const [deposit, setDeposit] = useState(150_000)
  const [rate, setRate] = useState(11)
  const [years, setYears] = useState(20)

  const r = useMemo(() => {
    const principal = Math.max(0, price - deposit)
    const instalment = monthlyInstalment(principal, rate, years)
    const totalPaid = instalment * years * 12
    const duty = transferDuty(price)
    return { principal, instalment, totalInterest: Math.max(0, totalPaid - principal), duty }
  }, [price, deposit, rate, years])

  return (
    <InfoPage
      title="Bond & transfer cost calculator"
      subtitle="Estimate your monthly bond repayment and the SARS transfer duty on a purchase."
      wide
    >
      <div className="grid md:grid-cols-2 gap-6">
        <Card>
          <CardHeader><CardTitle>Your numbers</CardTitle></CardHeader>
          <CardContent className="space-y-4">
            <NumberField label="Purchase price" value={price} onChange={setPrice} suffix="R" step={10000} />
            <NumberField label="Deposit" value={deposit} onChange={setDeposit} suffix="R" step={10000} />
            <NumberField label="Interest rate" value={rate} onChange={setRate} suffix="% per year" step={0.25} />
            <NumberField label="Term" value={years} onChange={setYears} suffix="years" />
            <p className="text-xs text-muted-foreground">
              Tip: your actual rate depends on your credit profile — banks quote relative to prime.
              Applying through TransactaHome sends your application to multiple lenders at once so
              you can compare real offers.
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader><CardTitle>Estimate</CardTitle></CardHeader>
          <CardContent>
            <dl className="space-y-3 text-sm">
              <div className="flex justify-between"><dt className="text-muted-foreground">Bond amount</dt><dd className="font-medium">{fmt(r.principal)}</dd></div>
              <div className="flex justify-between items-baseline border-t pt-3">
                <dt className="text-muted-foreground">Monthly repayment</dt>
                <dd className="text-2xl font-bold text-primary">{fmt(r.instalment)}</dd>
              </div>
              <div className="flex justify-between"><dt className="text-muted-foreground">Total interest over {years} years</dt><dd className="font-medium">{fmt(r.totalInterest)}</dd></div>
              <div className="flex justify-between border-t pt-3">
                <dt className="text-muted-foreground">SARS transfer duty</dt>
                <dd className="font-medium">{r.duty === 0 ? "R0 (below R1,210,000 threshold)" : fmt(r.duty)}</dd>
              </div>
            </dl>
            <p className="mt-6 text-xs text-muted-foreground leading-relaxed">
              Transfer duty uses the SARS table effective 1 April 2025 (unchanged for 2026/27).
              Conveyancing and bond registration attorney fees are additional and depend on the
              tariff — your transfer attorney will quote these exactly. This is an estimate, not
              financial advice or a credit quotation.
            </p>
          </CardContent>
        </Card>
      </div>
    </InfoPage>
  )
}
