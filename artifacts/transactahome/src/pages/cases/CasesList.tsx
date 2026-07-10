import { Link } from "wouter"
import { useAuth } from "@/hooks/use-auth"
import { PrivateRoute } from "@/components/auth/PrivateRoute"
import { useGetCases } from "@workspace/api-client-react"
import { Card, CardContent } from "@/components/ui/card"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Home, ArrowRight, Loader2, FileText, Clock, AlertTriangle } from "lucide-react"
import { cn } from "@/lib/utils"

const STAGE_LABELS: Record<string, string> = {
  offer_submitted:      "Offer Submitted",
  negotiating:          "Negotiating",
  otp_signing:          "OTP Signing",
  signed:               "OTP Signed",
  suspensive_conditions:"Suspensive Conditions",
  bond_application:     "Bond Application",
  attorneys_appointed:  "Attorneys Appointed",
  compliance_clearances:"Compliance Clearances",
  lodgement:            "Lodgement",
  registration:         "Registration",
  closed:               "Closed",
}

const STAGE_COLOR: Record<string, string> = {
  offer_submitted:      "bg-blue-100 text-blue-800",
  negotiating:          "bg-purple-100 text-purple-800",
  otp_signing:          "bg-amber-100 text-amber-800",
  signed:               "bg-teal-100 text-teal-800",
  suspensive_conditions:"bg-yellow-100 text-yellow-800",
  bond_application:     "bg-indigo-100 text-indigo-800",
  attorneys_appointed:  "bg-sky-100 text-sky-800",
  compliance_clearances:"bg-orange-100 text-orange-800",
  lodgement:            "bg-emerald-100 text-emerald-800",
  registration:         "bg-green-100 text-green-800",
  closed:               "bg-gray-100 text-gray-800",
}

function fmt(cents: number) {
  return `R ${(cents / 100).toLocaleString("en-ZA")}`
}

function relativeDate(iso: string) {
  const diff = Date.now() - new Date(iso).getTime()
  const d = Math.floor(diff / 86400000)
  if (d === 0) return "Today"
  if (d === 1) return "Yesterday"
  return `${d} days ago`
}

function CasesListContent() {
  const { user } = useAuth()
  const { data: cases = [], isLoading } = useGetCases()

  return (
    <div className="container py-8 space-y-6">
      <div>
        <h1 className="text-3xl font-display font-bold text-foreground">My Cases</h1>
        <p className="text-muted-foreground mt-1">Track the progress of your property transactions.</p>
      </div>

      {isLoading ? (
        <div className="flex items-center justify-center py-20 text-muted-foreground">
          <Loader2 className="h-6 w-6 animate-spin mr-2" />Loading cases…
        </div>
      ) : cases.length === 0 ? (
        <Card>
          <CardContent className="p-16 text-center">
            <FileText className="h-14 w-14 mx-auto text-muted-foreground/30 mb-4" />
            <h2 className="text-xl font-bold mb-2">No cases yet</h2>
            <p className="text-muted-foreground mb-6">
              {user?.role === "buyer"
                ? "Make an offer on a property to start a transaction case."
                : "Cases are created when a buyer submits an offer on one of your listings."}
            </p>
            <Button asChild>
              <Link href={user?.role === "seller" ? "/dashboard" : "/listings"}>
                {user?.role === "seller" ? "View Listings" : "Browse Properties"}
              </Link>
            </Button>
          </CardContent>
        </Card>
      ) : (
        <div className="space-y-3">
          {cases.map(c => (
            <Link key={c.id} href={`/cases/${c.id}`} className="block">
              <Card className="hover:border-primary/40 hover:shadow-md transition-all cursor-pointer">
                <CardContent className="p-5">
                  <div className="flex items-start gap-4">
                    {/* Thumbnail */}
                    <div className="h-16 w-24 rounded-lg bg-muted shrink-0 overflow-hidden">
                      {c.listingCoverPhotoUrl ? (
                        <img src={c.listingCoverPhotoUrl} alt="" className="h-full w-full object-cover" />
                      ) : (
                        <div className="h-full w-full flex items-center justify-center">
                          <Home className="h-6 w-6 text-muted-foreground/30" />
                        </div>
                      )}
                    </div>

                    {/* Info */}
                    <div className="flex-1 min-w-0">
                      <div className="flex items-start justify-between gap-2 flex-wrap">
                        <div>
                          <p className="font-semibold truncate">{c.listingSuburb ?? "Property"}</p>
                          <p className="text-sm text-muted-foreground">
                            {fmt(c.offerPrice ?? 0)} · {c.myRole === "buyer" ? "Buyer" : "Seller"}
                          </p>
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          {(c as any).healthStatus && (c as any).healthStatus !== "on_track" && (
                            <span className={cn(
                              "px-2 py-0.5 rounded-full text-xs font-semibold flex items-center gap-1",
                              (c as any).healthStatus === "stalled" ? "bg-red-100 text-red-800" : "bg-amber-100 text-amber-800"
                            )}>
                              <AlertTriangle className="h-3 w-3" />
                              {(c as any).healthStatus === "stalled" ? "Stalled" : "At Risk"}
                            </span>
                          )}
                          <span className={cn("px-2.5 py-1 rounded-full text-xs font-semibold", STAGE_COLOR[c.stage ?? ""] ?? "bg-muted text-muted-foreground")}>
                            {STAGE_LABELS[c.stage ?? ""] ?? c.stage}
                          </span>
                          <ArrowRight className="h-4 w-4 text-muted-foreground" />
                        </div>
                      </div>

                      <div className="flex items-center gap-4 mt-2 text-xs text-muted-foreground">
                        {(c.pendingTaskCount ?? 0) > 0 && (
                          <span className="flex items-center gap-1 text-amber-700">
                            <Clock className="h-3 w-3" />
                            {c.pendingTaskCount} task{c.pendingTaskCount !== 1 ? "s" : ""} pending
                          </span>
                        )}
                        <span>Updated {relativeDate(c.updatedAt)}</span>
                      </div>
                    </div>
                  </div>
                </CardContent>
              </Card>
            </Link>
          ))}
        </div>
      )}
    </div>
  )
}

export default function CasesList() {
  return (
    <PrivateRoute>
      <CasesListContent />
    </PrivateRoute>
  )
}
