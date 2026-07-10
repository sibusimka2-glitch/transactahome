import { Link } from "wouter"
import { useAuth } from "@/hooks/use-auth"
import { PrivateRoute } from "@/components/auth/PrivateRoute"
import { useGetSellerDashboard, useGetMyListings, useGetViewingRequests, useUpdateViewingRequest } from "@workspace/api-client-react"
import type { Listing } from "@workspace/api-client-react"
import { useQueryClient } from "@tanstack/react-query"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { useToast } from "@/hooks/use-toast"
import {
  Plus, Home, FileText, AlertTriangle, Eye, ArrowRight,
  CheckCircle2, Circle, ChevronRight, Calendar, X, Clock,
} from "lucide-react"
import { cn } from "@/lib/utils"

// ─── Helpers ──────────────────────────────────────────────────────────────────

const STATUS_LABELS: Record<string, { label: string; dot: string }> = {
  draft:              { label: "Draft",              dot: "bg-muted-foreground" },
  pending_compliance: { label: "Pending compliance", dot: "bg-amber-400" },
  live:               { label: "Live",               dot: "bg-green-500" },
  under_offer:        { label: "Under offer",        dot: "bg-blue-500" },
  sold:               { label: "Sold",               dot: "bg-primary" },
  archived:           { label: "Archived",           dot: "bg-muted-foreground" },
}

function centsToZar(cents: number): string {
  return `R ${Math.round(cents / 100).toLocaleString("en-ZA")}`
}

function ScorePill({ score }: { score: number | null | undefined }) {
  if (score == null) return null
  const color =
    score >= 80 ? "bg-green-50 text-green-700" :
    score >= 40 ? "bg-amber-50 text-amber-700" :
    "bg-destructive/10 text-destructive"
  return (
    <span className={cn("text-xs font-semibold px-2 py-0.5 rounded-full", color)}>
      {score}% compliant
    </span>
  )
}

function StatusDot({ status }: { status: string }) {
  const cfg = STATUS_LABELS[status] ?? { label: status, dot: "bg-muted-foreground" }
  return (
    <span className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground capitalize">
      <span className={cn("h-2 w-2 rounded-full shrink-0", cfg.dot)} />
      {cfg.label}
    </span>
  )
}

// ─── Per-listing viewing requests subcomponent ────────────────────────────────

function ListingViewings({ listingId, suburb }: { listingId: string; suburb: string }) {
  const { toast } = useToast()
  const queryClient = useQueryClient()
  const updateViewing = useUpdateViewingRequest()

  const { data: viewings = [], isLoading, refetch } = useGetViewingRequests(listingId, {
    query: { enabled: !!listingId } as any,
  })

  const pending = viewings.filter((v: any) => v.status === "pending")
  if (isLoading || pending.length === 0) return null

  async function act(requestId: string, status: "confirmed" | "declined") {
    try {
      await updateViewing.mutateAsync({ requestId, data: { status } as any })
      toast({ title: status === "confirmed" ? "Viewing confirmed" : "Viewing declined" })
      refetch()
    } catch {
      toast({ variant: "destructive", title: "Action failed" })
    }
  }

  return (
    <div className="space-y-2">
      <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wider mt-2">{suburb}</p>
      {pending.map((v: any) => (
        <div key={v.id} className="rounded-lg border p-3 space-y-2">
          <div className="flex items-start justify-between gap-2">
            <div>
              <p className="text-sm font-medium flex items-center gap-1.5">
                <Calendar className="h-3.5 w-3.5 text-primary" />
                {new Date(v.preferredDate).toLocaleDateString("en-ZA", { weekday: "short", day: "numeric", month: "short" })} · {v.preferredTime}
              </p>
              {v.message && <p className="text-xs text-muted-foreground mt-1 italic">"{v.message}"</p>}
            </div>
            <span className={cn(
              "text-[10px] font-bold px-2 py-0.5 rounded-full shrink-0",
              (v.buyerTier ?? 0) >= 2 ? "bg-primary/10 text-primary" : "bg-muted text-muted-foreground"
            )}>
              Tier {v.buyerTier ?? 1}
            </span>
          </div>
          <div className="flex gap-2">
            <Button size="sm" className="flex-1 h-7 text-xs" onClick={() => act(v.id, "confirmed")}>
              <CheckCircle2 className="h-3 w-3 mr-1" />Confirm
            </Button>
            <Button size="sm" variant="outline" className="flex-1 h-7 text-xs" onClick={() => act(v.id, "declined")}>
              <X className="h-3 w-3 mr-1" />Decline
            </Button>
          </div>
        </div>
      ))}
    </div>
  )
}

// ─── Listing card ─────────────────────────────────────────────────────────────

function ListingCard({ listing }: { listing: Listing }) {
  const needsCompliance =
    (listing.status === "draft" || listing.status === "pending_compliance") &&
    (listing.complianceScore ?? 0) < 100

  return (
    <Card className="overflow-hidden hover:border-primary/40 transition-colors">
      <div className="flex flex-col sm:flex-row">
        {/* Thumbnail */}
        <div className="w-full sm:w-44 h-32 sm:h-auto bg-muted flex-shrink-0 relative">
          {listing.coverPhotoUrl ? (
            <img
              src={listing.coverPhotoUrl}
              alt={listing.suburb}
              className="w-full h-full object-cover"
            />
          ) : (
            <div className="w-full h-full flex flex-col items-center justify-center gap-1 text-muted-foreground/40">
              <Home className="h-8 w-8" />
              <span className="text-xs">No photos</span>
            </div>
          )}
        </div>

        {/* Body */}
        <div className="p-4 flex-1 flex flex-col justify-between min-w-0">
          <div>
            <div className="flex flex-wrap items-start justify-between gap-2 mb-1">
              <div>
                <h3 className="font-bold text-base font-display leading-snug">
                  {listing.suburb}, {listing.city}
                </h3>
                <p className="text-xs text-muted-foreground capitalize">
                  {listing.propertyType.replace(/_/g, " ")} · {listing.beds} bed · {listing.baths} bath
                </p>
              </div>
              <span className="font-bold text-primary text-base shrink-0">
                {centsToZar(listing.askingPrice)}
              </span>
            </div>

            {/* Status + compliance */}
            <div className="flex flex-wrap items-center gap-2 mt-2">
              <StatusDot status={listing.status} />
              <ScorePill score={listing.complianceScore} />
            </div>

            {/* Compliance progress bar */}
            {(listing.status === "draft" || listing.status === "pending_compliance") && (
              <div className="mt-3">
                <div className="flex items-center justify-between mb-1">
                  <span className="text-xs text-muted-foreground">Compliance readiness</span>
                  <span className="text-xs font-medium">{listing.complianceScore ?? 0}%</span>
                </div>
                <div className="h-1.5 bg-muted rounded-full overflow-hidden">
                  <div
                    className={cn(
                      "h-full rounded-full transition-all",
                      (listing.complianceScore ?? 0) >= 100 ? "bg-green-500" :
                      (listing.complianceScore ?? 0) >= 50 ? "bg-amber-400" : "bg-destructive/60",
                    )}
                    style={{ width: `${listing.complianceScore ?? 0}%` }}
                  />
                </div>
              </div>
            )}
          </div>

          {/* Actions */}
          <div className="flex flex-wrap gap-2 mt-4">
            <Button variant="default" size="sm" asChild>
              <Link href={`/listings/${listing.id}/manage`}>
                Manage listing <ChevronRight className="h-3.5 w-3.5 ml-1" />
              </Link>
            </Button>
            {needsCompliance && (
              <Button variant="outline" size="sm" asChild>
                <Link href={`/listings/${listing.id}/compliance`}>
                  <FileText className="h-3.5 w-3.5 mr-1.5" /> Compliance
                </Link>
              </Button>
            )}
            <Button variant="ghost" size="sm" asChild>
              <Link href={`/listings/${listing.id}`}>
                <Eye className="h-3.5 w-3.5 mr-1.5" /> Public view
              </Link>
            </Button>
          </div>
        </div>
      </div>
    </Card>
  )
}

// ─── Page ─────────────────────────────────────────────────────────────────────

function SellerDashboardContent() {
  const { user, isAuthenticated } = useAuth()

  // Dashboard summary (viewing requests, offers, tasks, active cases)
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data: dashboard, isLoading: dashLoading } = useGetSellerDashboard({ query: { enabled: isAuthenticated } as any })

  // Full listing list with compliance scores
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data: myListings = [], isLoading: listingsLoading } = useGetMyListings({ query: { enabled: isAuthenticated } as any })

  const isLoading = dashLoading || listingsLoading

  return (
    <div className="container py-8 space-y-8">
      {/* Header */}
      <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-4">
        <div>
          <h1 className="text-3xl font-display font-bold">Welcome back, {user?.firstName}</h1>
          <p className="text-muted-foreground mt-1">Here's the status of your property sales.</p>
        </div>
        <Button asChild className="shrink-0 bg-primary text-primary-foreground hover:bg-primary/90">
          <Link href="/listings/new">
            <Plus className="mr-2 h-4 w-4" />
            New listing
          </Link>
        </Button>
      </div>

      {/* Summary stats */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
        <Card className="bg-primary text-primary-foreground border-none">
          <CardHeader className="pb-2">
            <CardDescription className="text-primary-foreground/80">My listings</CardDescription>
            <CardTitle className="text-3xl font-display">{isLoading ? "—" : myListings.length}</CardTitle>
          </CardHeader>
        </Card>
        <Card>
          <CardHeader className="pb-2">
            <CardDescription>Viewing requests</CardDescription>
            <CardTitle className="text-3xl font-display">{isLoading ? "—" : dashboard?.totalViewingRequests ?? 0}</CardTitle>
          </CardHeader>
        </Card>
        <Card>
          <CardHeader className="pb-2">
            <CardDescription>Pending offers</CardDescription>
            <CardTitle className="text-3xl font-display">{isLoading ? "—" : dashboard?.recentOffers?.length ?? 0}</CardTitle>
          </CardHeader>
        </Card>
        <Card className={dashboard?.pendingTasks?.length ? "border-secondary/50 bg-secondary/5" : ""}>
          <CardHeader className="pb-2">
            <CardDescription>Action required</CardDescription>
            <CardTitle className="text-3xl font-display">{isLoading ? "—" : dashboard?.pendingTasks?.length ?? 0}</CardTitle>
          </CardHeader>
        </Card>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-8">
        {/* Listings list */}
        <div className="lg:col-span-2 space-y-5">
          <div className="flex items-center justify-between">
            <h2 className="text-xl font-bold font-display">Your properties</h2>
          </div>

          {isLoading ? (
            <div className="space-y-3">
              {[1, 2].map((i) => (
                <Card key={i} className="h-40 animate-pulse bg-muted/40" />
              ))}
            </div>
          ) : myListings.length === 0 ? (
            <Card className="border-dashed bg-muted/30">
              <CardContent className="flex flex-col items-center justify-center p-12 text-center">
                <div className="h-16 w-16 rounded-full bg-primary/10 flex items-center justify-center mb-4">
                  <Home className="h-8 w-8 text-primary" />
                </div>
                <h3 className="text-xl font-semibold mb-2">No properties yet</h3>
                <p className="text-muted-foreground max-w-md mb-6">
                  List your property to start finding verified buyers without the commission fees.
                </p>
                <Button asChild>
                  <Link href="/listings/new">Create your first listing</Link>
                </Button>
              </CardContent>
            </Card>
          ) : (
            <div className="space-y-4">
              {myListings.filter(l => l.status !== "sold").map((listing) => (
                <ListingCard key={listing.id} listing={listing} />
              ))}
              {myListings.filter(l => l.status === "sold").length > 0 && (
                <div className="mt-6 space-y-3">
                  <h3 className="text-base font-bold flex items-center gap-2 text-muted-foreground">
                    <CheckCircle2 className="h-4 w-4 text-green-600" />
                    Completed Sales
                  </h3>
                  {myListings.filter(l => l.status === "sold").map(listing => (
                    <Card key={listing.id} className="overflow-hidden border-green-200 bg-green-50/30">
                      <div className="flex items-center gap-3 p-4">
                        <div className="w-16 h-12 rounded bg-muted shrink-0 overflow-hidden">
                          {listing.coverPhotoUrl
                            ? <img src={listing.coverPhotoUrl} alt="" className="w-full h-full object-cover" />
                            : <div className="w-full h-full flex items-center justify-center"><Home className="h-4 w-4 text-muted-foreground/30" /></div>}
                        </div>
                        <div className="flex-1 min-w-0">
                          <p className="font-semibold text-sm">{listing.suburb}, {listing.city}</p>
                          <p className="text-xs text-muted-foreground">{centsToZar(listing.askingPrice)}</p>
                        </div>
                        <span className="text-xs px-2 py-0.5 rounded-full bg-green-100 text-green-800 font-semibold shrink-0">Sold</span>
                      </div>
                    </Card>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Sidebar: active cases + compliance alerts */}
        <div className="space-y-6">
          <h2 className="text-xl font-bold font-display">Active cases</h2>

          {!dashboard?.activeCases || dashboard.activeCases.length === 0 ? (
            <Card>
              <CardContent className="p-6 text-center text-muted-foreground">
                <FileText className="h-10 w-10 mx-auto text-muted-foreground/30 mb-3" />
                <p className="text-sm">No active transactions yet.</p>
              </CardContent>
            </Card>
          ) : (
            <div className="space-y-3">
              {dashboard.activeCases.map((c: any) => (
                <Card
                  key={c.id}
                  className="cursor-pointer hover:border-primary/40 transition-colors"
                  onClick={() => { window.location.href = `/cases/${c.id}` }}
                >
                  <CardContent className="p-4">
                    <div className="flex items-center gap-2 mb-2 flex-wrap">
                      <span className="text-xs font-semibold px-2 py-0.5 bg-primary/10 text-primary rounded-full uppercase tracking-wider">
                        {c.stage.replace(/_/g, " ")}
                      </span>
                      {c.pendingTaskCount > 0 && (
                        <span className="text-xs font-semibold px-2 py-0.5 bg-secondary/20 text-secondary-foreground rounded-full flex items-center gap-1">
                          <AlertTriangle className="h-3 w-3" /> {c.pendingTaskCount} tasks
                        </span>
                      )}
                    </div>
                    <h3 className="font-bold text-sm">{c.listingSuburb}</h3>
                    <p className="text-xs text-muted-foreground">Offer: {centsToZar(c.offerPrice)}</p>
                    <div className="flex items-center justify-between mt-3 text-xs font-medium text-primary">
                      <span>View case</span>
                      <ArrowRight className="h-3.5 w-3.5" />
                    </div>
                  </CardContent>
                </Card>
              ))}
            </div>
          )}

          {/* Viewing requests (live listings only) */}
          {myListings.filter(l => l.status === "live" || l.status === "under_offer").length > 0 && (
            <div className="space-y-2 mt-4">
              <h3 className="font-bold text-base flex items-center gap-2">
                <Calendar className="h-4 w-4 text-primary" />
                Viewing Requests
              </h3>
              <div className="space-y-0">
                {myListings
                  .filter(l => l.status === "live" || l.status === "under_offer")
                  .map(l => (
                    <ListingViewings key={l.id} listingId={l.id} suburb={l.suburb} />
                  ))}
              </div>
              <Button size="sm" variant="ghost" className="w-full text-xs text-muted-foreground" asChild>
                <Link href={dashboard?.listings?.[0]?.id ? `/listings/${dashboard.listings[0].id}/manage` : "/dashboard"}>
                  Manage in listing <ChevronRight className="h-3 w-3 ml-1" />
                </Link>
              </Button>
            </div>
          )}

          {/* Compliance alerts — real blocked items from API */}
          {(dashboard?.complianceAlerts ?? []).length > 0 && (
            <div className="space-y-3 mt-6">
              <h3 className="font-bold text-base flex items-center gap-2">
                <AlertTriangle className="h-4 w-4 text-amber-500" />
                Compliance actions needed
              </h3>
              {(dashboard!.complianceAlerts as any[]).map((alert: any) => (
                <Card key={alert.listingId} className="border-amber-200 bg-amber-50/50">
                  <CardContent className="p-3 space-y-2">
                    <p className="text-xs font-bold text-amber-900">
                      {alert.suburb} — {alert.blockedItems.length} issue{alert.blockedItems.length !== 1 ? "s" : ""} blocking go-live
                    </p>
                    <ul className="space-y-1">
                      {(alert.blockedItems as any[]).slice(0, 3).map((item: any) => (
                        <li key={item.key} className="text-xs text-amber-800 flex items-start gap-1.5">
                          <span className="mt-0.5 h-1.5 w-1.5 rounded-full bg-amber-500 shrink-0 mt-1" />
                          <span>
                            <span className="font-medium">{item.label}</span>
                            {item.reason && <span className="text-amber-700"> — {item.reason}</span>}
                          </span>
                        </li>
                      ))}
                      {alert.blockedItems.length > 3 && (
                        <li className="text-xs text-amber-700 ml-3">
                          +{alert.blockedItems.length - 3} more issue(s)
                        </li>
                      )}
                    </ul>
                    <Button size="sm" variant="link" className="p-0 h-auto text-xs text-amber-700 mt-1" asChild>
                      <Link href={`/listings/${alert.listingId}/compliance`}>
                        Fix compliance issues <ChevronRight className="h-3 w-3 ml-0.5" />
                      </Link>
                    </Button>
                  </CardContent>
                </Card>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  )
}

// Named export so Dashboard.tsx can embed it directly without a PrivateRoute wrapper
export { SellerDashboardContent }

export default function SellerDashboard() {
  return (
    <PrivateRoute>
      <SellerDashboardContent />
    </PrivateRoute>
  )
}
