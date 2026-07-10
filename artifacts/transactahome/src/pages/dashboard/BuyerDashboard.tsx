import { useLocation, Link } from "wouter"
import { useAuth } from "@/hooks/use-auth"
import { PrivateRoute } from "@/components/auth/PrivateRoute"
import { useGetBuyerDashboard, useUpdateViewingRequest } from "@workspace/api-client-react"
import { useQueryClient } from "@tanstack/react-query"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { Search, Home, FileText, ShieldCheck, Heart, ArrowRight, Eye, ShieldAlert, Calendar, CheckCircle2, X } from "lucide-react"
import { useToast } from "@/hooks/use-toast"

function BuyerDashboardContent() {
  const { user, isAuthenticated } = useAuth()
  const [, setLocation] = useLocation()
  const { toast } = useToast()
  const queryClient = useQueryClient()
  const updateViewing = useUpdateViewingRequest()

  const { data: dashboard, isLoading, refetch: refetchDashboard } = useGetBuyerDashboard({
    query: { enabled: isAuthenticated } as any,
  })

  const tier = user?.verificationTier ?? 0

  async function cancelViewing(requestId: string) {
    try {
      await updateViewing.mutateAsync({ requestId, data: { status: "cancelled" } as any })
      toast({ title: "Viewing request cancelled" })
      refetchDashboard()
    } catch {
      toast({ variant: "destructive", title: "Could not cancel viewing" })
    }
  }

  return (
    <div className="container py-8 space-y-8">
      {/* Header */}
      <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-4">
        <div>
          <h1 className="text-3xl font-display font-bold">Welcome back, {user?.firstName}</h1>
          <p className="text-muted-foreground mt-1">Your property search dashboard.</p>
        </div>
        <Button asChild>
          <Link href="/listings">
            <Search className="mr-2 h-4 w-4" />
            Browse Properties
          </Link>
        </Button>
      </div>

      {/* Verification prompt */}
      {tier < 1 && (
        <Card className="border-amber-200 bg-amber-50">
          <CardContent className="p-5 flex items-start gap-4">
            <ShieldAlert className="h-6 w-6 text-amber-600 shrink-0 mt-0.5" />
            <div className="flex-1">
              <p className="font-semibold text-amber-900">Verify your identity to unlock property addresses</p>
              <p className="text-sm text-amber-700 mt-1">
                Tier 1 verification lets you see full street addresses and book viewings.
              </p>
            </div>
            <Button size="sm" variant="outline" className="border-amber-400 text-amber-800 hover:bg-amber-100" asChild>
              <Link href="/verify-identity">Verify Now</Link>
            </Button>
          </CardContent>
        </Card>
      )}

      {tier === 1 && (
        <Card className="border-blue-200 bg-blue-50">
          <CardContent className="p-5 flex items-start gap-4">
            <ShieldCheck className="h-6 w-6 text-blue-600 shrink-0 mt-0.5" />
            <div className="flex-1">
              <p className="font-semibold text-blue-900">Upload proof of funds to make offers</p>
              <p className="text-sm text-blue-700 mt-1">
                Tier 2 verification unlocks the Make an Offer button on listings.
              </p>
            </div>
            <Button size="sm" variant="outline" className="border-blue-400 text-blue-800 hover:bg-blue-100" asChild>
              <Link href="/verify-funds">Upload Proof</Link>
            </Button>
          </CardContent>
        </Card>
      )}

      {/* Stats */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
        {[
          { icon: Heart, label: "Saved", value: dashboard?.savedListings?.length ?? 0 },
          { icon: Eye, label: "Viewings", value: dashboard?.pendingViewings?.length ?? 0 },
          { icon: FileText, label: "Active Cases", value: dashboard?.activeCases?.length ?? 0 },
          { icon: ShieldCheck, label: "Tier", value: `${tier}` },
        ].map(({ icon: Icon, label, value }) => (
          <Card key={label}>
            <CardContent className="p-5">
              <Icon className="h-5 w-5 text-primary mb-2" />
              <div className="text-2xl font-bold">{value}</div>
              <div className="text-xs text-muted-foreground uppercase tracking-wide mt-0.5">{label}</div>
            </CardContent>
          </Card>
        ))}
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
        {/* Saved listings */}
        <Card>
          <CardHeader>
            <CardTitle className="text-lg">Saved Properties</CardTitle>
            <CardDescription>Properties you've bookmarked</CardDescription>
          </CardHeader>
          <CardContent>
            {isLoading ? (
              <div className="h-32 flex items-center justify-center text-muted-foreground text-sm">Loading…</div>
            ) : (dashboard?.savedListings ?? []).length === 0 ? (
              <div className="text-center py-8 text-muted-foreground">
                <Home className="h-10 w-10 mx-auto mb-2 opacity-40" />
                <p className="text-sm">No saved properties yet.</p>
                <Button size="sm" variant="ghost" asChild className="mt-2">
                  <Link href="/listings">Browse Properties</Link>
                </Button>
              </div>
            ) : (
              <div className="space-y-3">
                {(dashboard?.savedListings ?? []).slice(0, 5).map((l: any) => (
                  <div key={l.id} className="flex items-center justify-between gap-3">
                    <div>
                      <p className="font-medium text-sm">{l.suburb}, {l.city}</p>
                      <p className="text-xs text-muted-foreground capitalize">{l.propertyType?.replace("_", " ")} · R {(l.askingPrice / 100).toLocaleString("en-ZA")}</p>
                    </div>
                    <Button size="sm" variant="ghost" asChild>
                      <Link href={`/listings/${l.id}`}><ArrowRight className="h-4 w-4" /></Link>
                    </Button>
                  </div>
                ))}
              </div>
            )}
          </CardContent>
        </Card>

        {/* Active cases */}
        <Card>
          <CardHeader>
            <CardTitle className="text-lg">Active Cases</CardTitle>
            <CardDescription>Your ongoing property transactions</CardDescription>
          </CardHeader>
          <CardContent>
            {isLoading ? (
              <div className="h-32 flex items-center justify-center text-muted-foreground text-sm">Loading…</div>
            ) : (dashboard?.activeCases ?? []).length === 0 ? (
              <div className="text-center py-8 text-muted-foreground">
                <FileText className="h-10 w-10 mx-auto mb-2 opacity-40" />
                <p className="text-sm">No active cases.</p>
                <p className="text-xs mt-1">Make an offer on a property to start a transaction.</p>
              </div>
            ) : (
              <div className="space-y-3">
                {(dashboard?.activeCases ?? []).map((c: any) => (
                  <div key={c.id} className="flex items-center justify-between gap-3">
                    <div>
                      <p className="font-medium text-sm">{c.listingSuburb}</p>
                      <p className="text-xs text-muted-foreground capitalize">{c.stage?.replace(/_/g, " ")} · {c.pendingTaskCount ?? 0} task(s)</p>
                    </div>
                    <Button size="sm" variant="ghost" asChild>
                      <Link href={`/cases/${c.id}`}><ArrowRight className="h-4 w-4" /></Link>
                    </Button>
                  </div>
                ))}
              </div>
            )}
          </CardContent>
        </Card>
      </div>

      {/* Pending viewings */}
      {(dashboard?.pendingViewings ?? []).length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle className="text-lg flex items-center gap-2">
              <Calendar className="h-5 w-5 text-primary" />
              Pending Viewings
            </CardTitle>
            <CardDescription>Viewing requests awaiting seller confirmation</CardDescription>
          </CardHeader>
          <CardContent>
            <div className="space-y-3">
              {(dashboard?.pendingViewings ?? []).map((v: any) => (
                <div key={v.id} className="flex items-center justify-between gap-3 p-3 rounded-lg border">
                  <div>
                    {v.suburb && <p className="font-semibold text-sm">{v.suburb}</p>}
                    <p className="text-sm">
                      {new Date(v.preferredDate).toLocaleDateString("en-ZA", { weekday: "short", day: "numeric", month: "short" })}
                      {" at "}{v.preferredTime}
                    </p>
                    <p className="text-xs text-muted-foreground capitalize">
                      {v.status === "pending" ? "Awaiting confirmation" : v.status}
                      {v.status === "confirmed" && v.confirmedDate && ` · Confirmed for ${v.confirmedDate}`}
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <Button size="sm" variant="ghost" asChild>
                      <Link href={`/listings/${v.listingId}`}><ArrowRight className="h-4 w-4" /></Link>
                    </Button>
                    <Button
                      size="sm" variant="ghost"
                      className="text-muted-foreground hover:text-destructive"
                      onClick={() => cancelViewing(v.id)}
                    >
                      <X className="h-4 w-4" />
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          </CardContent>
        </Card>
      )}
    </div>
  )
}

// Named export so Dashboard.tsx can embed it directly without a PrivateRoute wrapper
export { BuyerDashboardContent }

export default function BuyerDashboard() {
  return (
    <PrivateRoute>
      <BuyerDashboardContent />
    </PrivateRoute>
  )
}
