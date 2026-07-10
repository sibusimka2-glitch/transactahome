import { Link } from "wouter"
import { useAuth } from "@/hooks/use-auth"
import { PrivateRoute } from "@/components/auth/PrivateRoute"
import { useGetCases } from "@workspace/api-client-react"
import { Card, CardContent } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { FileText, Loader2, ArrowRight, Tag } from "lucide-react"
import { cn } from "@/lib/utils"

const STAGE_COLORS: Record<string, string> = {
  offer_submitted:       "bg-blue-100 text-blue-800",
  negotiating:           "bg-purple-100 text-purple-800",
  otp_signing:           "bg-amber-100 text-amber-800",
  signed:                "bg-teal-100 text-teal-800",
  suspensive_conditions: "bg-yellow-100 text-yellow-800",
  bond_application:      "bg-indigo-100 text-indigo-800",
  attorneys_appointed:   "bg-sky-100 text-sky-800",
  compliance_clearances: "bg-orange-100 text-orange-800",
  lodgement:             "bg-emerald-100 text-emerald-800",
  registration:          "bg-green-100 text-green-800",
  closed:                "bg-gray-100 text-gray-800",
}

const STAGE_LABELS: Record<string, string> = {
  offer_submitted:       "Offer Submitted",
  negotiating:           "Negotiating",
  otp_signing:           "OTP Signing",
  signed:                "Signed",
  suspensive_conditions: "Suspensive Conditions",
  bond_application:      "Bond Application",
  attorneys_appointed:   "Attorneys Appointed",
  compliance_clearances: "Compliance Clearances",
  lodgement:             "Lodgement",
  registration:          "Registration",
  closed:                "Closed",
}

function centsToZar(cents: number) {
  return `R ${Math.round(cents / 100).toLocaleString("en-ZA")}`
}

function MyOffersContent() {
  const { isAuthenticated } = useAuth()

  // Cases include offer info — buyer cases with an offer price represent submitted offers
  const { data: cases = [], isLoading } = useGetCases({
    query: { enabled: isAuthenticated } as any,
  })

  const buyerCases = (cases as any[]).filter((c: any) => c.myRole === "buyer" && c.offerPrice > 0)

  return (
    <div className="container py-8 space-y-6">
      <div>
        <h1 className="text-3xl font-display font-bold flex items-center gap-3">
          <Tag className="h-7 w-7 text-primary" />
          My Offers
        </h1>
        <p className="text-muted-foreground mt-1">Offers you've submitted on properties.</p>
      </div>

      {isLoading ? (
        <div className="flex items-center justify-center py-20">
          <Loader2 className="h-6 w-6 animate-spin text-primary" />
        </div>
      ) : buyerCases.length === 0 ? (
        <Card>
          <CardContent className="p-16 text-center">
            <FileText className="h-14 w-14 mx-auto text-muted-foreground/20 mb-4" />
            <h2 className="text-xl font-bold mb-2">No offers yet</h2>
            <p className="text-muted-foreground mb-6">
              Browse listings and make an offer on a property to start a transaction.
            </p>
            <Button asChild>
              <Link href="/listings">Browse Properties</Link>
            </Button>
          </CardContent>
        </Card>
      ) : (
        <div className="space-y-3">
          {buyerCases.map((c: any) => (
            <Card key={c.id} className="hover:border-primary/40 transition-colors">
              <CardContent className="p-5">
                <div className="flex items-start justify-between gap-4">
                  <div className="flex-1">
                    <div className="flex items-center gap-2 flex-wrap mb-1">
                      <h3 className="font-bold">{c.listingSuburb ?? "Property"}</h3>
                      <span className={cn("text-xs px-2 py-0.5 rounded-full font-semibold", STAGE_COLORS[c.stage] ?? "bg-muted text-muted-foreground")}>
                        {STAGE_LABELS[c.stage] ?? c.stage}
                      </span>
                    </div>
                    <p className="text-2xl font-bold text-primary">{centsToZar(c.offerPrice)}</p>
                    <div className="flex items-center gap-4 mt-1 text-xs text-muted-foreground">
                      <span>{c.pendingTaskCount ?? 0} task(s) pending</span>
                    </div>
                  </div>
                  <Button size="sm" variant="outline" asChild>
                    <Link href={`/cases/${c.id}`}>
                      View case <ArrowRight className="ml-1 h-3.5 w-3.5" />
                    </Link>
                  </Button>
                </div>
              </CardContent>
            </Card>
          ))}
        </div>
      )}
    </div>
  )
}

export default function MyOffersPage() {
  return (
    <PrivateRoute>
      <MyOffersContent />
    </PrivateRoute>
  )
}
