/**
 * Market Insights — suburb-level sales trends from the MarketDataProvider
 * (seeded sample data now; Lightstone/deeds-data provider later).
 */
import { useState } from "react"
import { useQuery } from "@tanstack/react-query"
import { Loader2, TrendingUp } from "lucide-react"
import {
  ResponsiveContainer, LineChart, Line, XAxis, YAxis, Tooltip, CartesianGrid,
} from "recharts"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { cn } from "@/lib/utils"

interface SuburbStats {
  suburb: string
  medianSalePrice: number
  pricePerSqm: number
  salesVolume: number
  avgDaysToSale: number
  priceHistory: Array<{ year: number; medianPrice: number; salesVolume: number }>
}

const ZAR = (cents: number) => `R${Math.round(cents / 100).toLocaleString("en-ZA")}`
const ZAR_M = (cents: number) => `R${(cents / 100 / 1_000_000).toFixed(2)}M`

export default function MarketInsights() {
  const { data, isLoading } = useQuery<{ suburbs: SuburbStats[] }>({
    queryKey: ["/api/market/insights"],
    queryFn: async () => {
      const response = await fetch("/api/market/insights")
      if (!response.ok) throw new Error("Could not load market insights")
      return response.json()
    },
  })
  const suburbs = data?.suburbs ?? []
  const [selected, setSelected] = useState<string | null>(null)
  const active = suburbs.find(s => s.suburb === selected) ?? suburbs[0] ?? null

  if (isLoading) {
    return <div className="container py-20 flex justify-center"><Loader2 className="h-6 w-6 animate-spin text-muted-foreground" /></div>
  }

  return (
    <div className="container py-8 space-y-6">
      <div>
        <h1 className="text-3xl font-display font-bold flex items-center gap-2">
          <TrendingUp className="h-7 w-7 text-primary" /> Market Insights
        </h1>
        <p className="text-muted-foreground mt-1">
          Suburb sales trends — know what homes really sell for before you price or offer.
        </p>
      </div>

      <div className="flex flex-wrap gap-2">
        {suburbs.map(suburb => (
          <button
            key={suburb.suburb}
            onClick={() => setSelected(suburb.suburb)}
            className={cn("px-3.5 py-1.5 rounded-full border text-sm transition",
              active?.suburb === suburb.suburb ? "bg-primary text-primary-foreground border-primary" : "bg-background hover:border-primary/50")}
            data-testid={`suburb-${suburb.suburb}`}
          >
            {suburb.suburb}
          </button>
        ))}
      </div>

      {active && (
        <>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            <StatCard label="Median sale price" value={ZAR_M(active.medianSalePrice)} />
            <StatCard label="Price per m²" value={ZAR(active.pricePerSqm)} />
            <StatCard label="Sales last 12 months" value={String(active.salesVolume)} />
            <StatCard label="Average days to sale" value={`${active.avgDaysToSale} days`} />
          </div>

          <Card>
            <CardHeader>
              <CardTitle className="text-base">Median price — {active.suburb}, five-year trend</CardTitle>
            </CardHeader>
            <CardContent>
              <div className="h-72">
                <ResponsiveContainer width="100%" height="100%">
                  <LineChart data={active.priceHistory.map(point => ({ ...point, medianRands: Math.round(point.medianPrice / 100) }))}>
                    <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" />
                    <XAxis dataKey="year" tick={{ fontSize: 12 }} />
                    <YAxis
                      tickFormatter={(value: number) => `R${(value / 1_000_000).toFixed(1)}M`}
                      tick={{ fontSize: 12 }}
                      width={70}
                    />
                    <Tooltip
                      formatter={(value) => [`R${Number(value).toLocaleString("en-ZA")}`, "Median price"]}
                      labelFormatter={(year) => `Year ${year}`}
                    />
                    <Line type="monotone" dataKey="medianRands" stroke="hsl(var(--primary))" strokeWidth={2.5} dot={{ r: 4 }} />
                  </LineChart>
                </ResponsiveContainer>
              </div>
              <p className="text-xs text-muted-foreground mt-3">
                Indicative market data for guidance only — not a valuation. Production figures will come from a
                commercial deeds-data provider.
              </p>
            </CardContent>
          </Card>
        </>
      )}
    </div>
  )
}

function StatCard({ label, value }: { label: string; value: string }) {
  return (
    <Card>
      <CardContent className="pt-5 pb-4">
        <p className="text-xs uppercase tracking-wide text-muted-foreground">{label}</p>
        <p className="text-xl font-bold mt-1">{value}</p>
      </CardContent>
    </Card>
  )
}
