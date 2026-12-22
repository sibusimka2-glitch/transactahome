import { useState } from "react"
import { Link, useParams, useLocation } from "wouter"
import { useAuth } from "@/hooks/use-auth"
import { PrivateRoute } from "@/components/auth/PrivateRoute"
import {
  useGetListing,
  useGetComplianceScore,
  useUpdateListingStatus,
  useGetViewingRequests,
  useUpdateViewingRequest,
} from "@workspace/api-client-react"
import { PhotoUpload } from "@/components/listings/PhotoUpload"
import { VirtualTourEditor } from "@/components/listings/VirtualTourEditor"
import { VideoTourManager } from "@/components/listings/VideoTourManager"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Badge } from "@/components/ui/badge"
import {
  CheckCircle2, AlertCircle, ChevronRight, Loader2,
  FileText, Image, ArrowRight, Home, Eye, Calendar, X, Clock, Rotate3D,
} from "lucide-react"
import { cn } from "@/lib/utils"
import { useQueryClient } from "@tanstack/react-query"
import { useToast } from "@/hooks/use-toast"

// ─── Status config ────────────────────────────────────────────────────────────

const STATUS_LABELS: Record<string, { label: string; color: string }> = {
  draft:               { label: "Draft",               color: "bg-muted text-muted-foreground" },
  pending_compliance:  { label: "Pending compliance",  color: "bg-amber-100 text-amber-700" },
  live:                { label: "Live",                 color: "bg-green-100 text-green-700" },
  under_offer:         { label: "Under offer",          color: "bg-blue-100 text-blue-700" },
  sold:                { label: "Sold",                 color: "bg-primary/10 text-primary" },
  archived:            { label: "Archived",             color: "bg-muted text-muted-foreground" },
}

// Allowed forward transitions for each status
const TRANSITIONS: Record<string, { to: string; label: string; requiresCompliance?: boolean }[]> = {
  draft:              [{ to: "pending_compliance", label: "Start compliance →" }],
  pending_compliance: [{ to: "live", label: "Go live ↑", requiresCompliance: true }, { to: "draft", label: "Back to draft" }],
  live:               [{ to: "under_offer", label: "Mark under offer" }, { to: "archived", label: "Archive" }],
  under_offer:        [{ to: "sold", label: "Mark sold" }, { to: "live", label: "Back to live" }],
  sold:               [],
  archived:           [{ to: "draft", label: "Restore to draft" }],
}

function StatusBadge({ status }: { status: string }) {
  const cfg = STATUS_LABELS[status] ?? { label: status, color: "bg-muted text-muted-foreground" }
  return <span className={cn("text-xs font-bold px-2.5 py-1 rounded-full uppercase tracking-wider", cfg.color)}>{cfg.label}</span>
}

function centsToZar(cents: number): string {
  return `R ${Math.round(cents / 100).toLocaleString("en-ZA")}`
}

// ─── Viewing requests section ─────────────────────────────────────────────────

function ViewingRequestsSection({ listingId }: { listingId: string }) {
  const { toast } = useToast()
  const updateViewing = useUpdateViewingRequest()
  const { data: viewings = [], isLoading, refetch } = useGetViewingRequests(listingId, {
    query: { enabled: !!listingId } as any,
  })

  async function act(requestId: string, status: "confirmed" | "declined") {
    try {
      await updateViewing.mutateAsync({ requestId, data: { status } as any })
      toast({ title: status === "confirmed" ? "Viewing confirmed!" : "Viewing declined" })
      refetch()
    } catch { toast({ variant: "destructive", title: "Action failed" }) }
  }

  const pending = viewings.filter((v: any) => v.status === "pending")
  const confirmed = viewings.filter((v: any) => v.status === "confirmed")

  return (
    <Card>
      <CardHeader className="pb-3">
        <CardTitle className="text-base flex items-center gap-2">
          <Calendar className="h-4 w-4 text-primary" />
          Viewing Requests
          {pending.length > 0 && (
            <span className="ml-1 bg-primary text-primary-foreground text-[10px] font-bold rounded-full h-4 w-4 flex items-center justify-center">
              {pending.length}
            </span>
          )}
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        {isLoading ? (
          <div className="flex items-center gap-2 text-muted-foreground text-sm">
            <Loader2 className="h-3.5 w-3.5 animate-spin" />Loading…
          </div>
        ) : viewings.length === 0 ? (
          <p className="text-sm text-muted-foreground">No viewing requests yet.</p>
        ) : (
          <div className="space-y-3">
            {/* Pending */}
            {pending.map((v: any) => (
              <div key={v.id} className="rounded-lg border border-amber-200 bg-amber-50/50 p-3 space-y-2">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <p className="text-sm font-semibold flex items-center gap-1.5">
                      <Clock className="h-3.5 w-3.5 text-amber-600" />
                      {new Date(v.preferredDate).toLocaleDateString("en-ZA", { weekday: "short", day: "numeric", month: "short" })}
                      {" at "}{v.preferredTime}
                    </p>
                    {v.message && <p className="text-xs text-muted-foreground mt-0.5 italic">"{v.message}"</p>}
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
            {/* Confirmed */}
            {confirmed.map((v: any) => (
              <div key={v.id} className="rounded-lg border border-green-200 bg-green-50/30 p-3">
                <p className="text-sm font-medium flex items-center gap-1.5 text-green-800">
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  {new Date(v.preferredDate).toLocaleDateString("en-ZA", { weekday: "short", day: "numeric", month: "short" })}
                  {" at "}{v.preferredTime}
                </p>
                <p className="text-xs text-muted-foreground mt-0.5">Confirmed</p>
              </div>
            ))}
          </div>
        )}
      </CardContent>
    </Card>
  )
}

// ─── Compliance summary card ───────────────────────────────────────────────────

function ComplianceSummary({
  listingId,
  score,
  canPublish,
  isLoading,
}: {
  listingId: string
  score: number
  canPublish: boolean
  isLoading: boolean
}) {
  const color = score >= 80 ? "text-green-600" : score >= 50 ? "text-amber-600" : "text-destructive"
  const ring = score >= 80 ? "bg-green-500" : score >= 50 ? "bg-amber-400" : "bg-destructive"
  return (
    <Card className="overflow-hidden">
      <CardHeader className="pb-3">
        <CardTitle className="text-base flex items-center gap-2">
          <FileText className="h-4 w-4 text-primary" />
          Compliance readiness
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        {isLoading ? (
          <div className="flex items-center gap-2 text-muted-foreground text-sm">
            <Loader2 className="h-4 w-4 animate-spin" /> Loading…
          </div>
        ) : (
          <>
            <div className="flex items-center gap-4">
              <div className="flex-1 bg-muted rounded-full h-2.5 overflow-hidden">
                <div
                  className={cn("h-full rounded-full transition-all duration-500", ring)}
                  style={{ width: `${score}%` }}
                />
              </div>
              <span className={cn("text-xl font-bold font-display tabular-nums", color)}>{score}%</span>
            </div>
            {canPublish ? (
              <div className="flex items-center gap-2 text-green-600 text-sm font-medium">
                <CheckCircle2 className="h-4 w-4" />
                All mandatory documents uploaded — you can go live
              </div>
            ) : (
              <div className="flex items-center gap-2 text-amber-700 text-sm">
                <AlertCircle className="h-4 w-4" />
                Upload all mandatory documents before going live
              </div>
            )}
          </>
        )}
        <Button variant="outline" size="sm" className="w-full" asChild>
          <Link href={`/listings/${listingId}/compliance`}>
            Manage checklist <ChevronRight className="h-3.5 w-3.5 ml-auto" />
          </Link>
        </Button>
      </CardContent>
    </Card>
  )
}

// ─── Page ─────────────────────────────────────────────────────────────────────

function ManageListingPage() {
  const { id: listingId } = useParams<{ id: string }>()
  const { isAuthenticated } = useAuth()
  const [, setLocation] = useLocation()
  const queryClient = useQueryClient()
  const [transitionError, setTransitionError] = useState("")

  const enabled = !!listingId && isAuthenticated
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data: listing, isLoading: listingLoading } = useGetListing(listingId ?? "", { query: { enabled } as any })
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data: scoreData, isLoading: scoreLoading } = useGetComplianceScore(listingId ?? "", { query: { enabled } as any })
  const updateStatus = useUpdateListingStatus()

  if (listingLoading) {
    return (
      <div className="container py-16 flex items-center justify-center text-muted-foreground">
        <Loader2 className="h-6 w-6 animate-spin mr-3" /> Loading…
      </div>
    )
  }

  if (!listing) {
    return (
      <div className="container py-16 text-center">
        <Home className="h-12 w-12 mx-auto text-muted-foreground/40 mb-4" />
        <p className="text-muted-foreground">Listing not found or you don't have access.</p>
        <Button variant="outline" className="mt-4" asChild>
          <Link href="/dashboard">Back to dashboard</Link>
        </Button>
      </div>
    )
  }

  const canPublish = scoreData?.canPublish ?? false
  const score = scoreData?.score ?? listing.complianceScore ?? 0
  const transitions = TRANSITIONS[listing.status] ?? []

  const doTransition = async (toStatus: string, requiresCompliance?: boolean) => {
    setTransitionError("")
    if (requiresCompliance && !canPublish) {
      setTransitionError("Complete all mandatory compliance documents before going live.")
      return
    }
    try {
      await updateStatus.mutateAsync({
        listingId: listing.id,
        data: { status: toStatus as any },
      })
      queryClient.invalidateQueries({ queryKey: ["getListing", listingId] })
      queryClient.invalidateQueries({ queryKey: ["getMyListings"] })
      queryClient.invalidateQueries({ queryKey: ["getSellerDashboard"] })
    } catch (e: any) {
      setTransitionError(e?.message ?? "Status update failed.")
    }
  }

  return (
    <div className="container py-8 max-w-5xl">
      {/* Back */}
      <div className="mb-6">
        <Button variant="ghost" size="sm" className="px-2" asChild>
          <Link href="/dashboard">← Dashboard</Link>
        </Button>
      </div>

      {/* Listing header */}
      <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4 mb-8">
        <div>
          <div className="flex items-center gap-3 flex-wrap mb-1">
            <h1 className="text-3xl font-display font-bold">{listing.suburb}, {listing.city}</h1>
            <StatusBadge status={listing.status} />
          </div>
          <p className="text-muted-foreground">
            {listing.propertyType.replace(/_/g, " ")} · {listing.beds} bed · {listing.baths} bath
            {listing.erfSize ? ` · ${listing.erfSize} m²` : ""}
          </p>
          <p className="text-xl font-bold text-primary mt-1">
            {centsToZar(listing.askingPrice)}
          </p>
        </div>
        <div className="flex gap-2 shrink-0">
          <Button variant="outline" size="sm" asChild>
            <Link href={`/listings/${listingId}`}>
              <Eye className="h-3.5 w-3.5 mr-1.5" /> Public view
            </Link>
          </Button>
        </div>
      </div>

      {/* Status actions */}
      {transitions.length > 0 && (
        <Card className="mb-8 border-primary/20 bg-primary/5">
          <CardContent className="p-5">
            <p className="text-sm font-semibold mb-3">Next steps for this listing</p>
            <div className="flex flex-wrap gap-3">
              {transitions.map((t) => {
                const blocked = t.requiresCompliance && !canPublish
                return (
                  <div key={t.to}>
                    <Button
                      size="sm"
                      variant={t.requiresCompliance ? "default" : "outline"}
                      disabled={updateStatus.isPending}
                      onClick={() => doTransition(t.to, t.requiresCompliance)}
                      className={cn(blocked && "opacity-60")}
                    >
                      {updateStatus.isPending
                        ? <Loader2 className="h-3.5 w-3.5 mr-1.5 animate-spin" />
                        : null}
                      {t.label}
                      {blocked && <AlertCircle className="h-3.5 w-3.5 ml-1.5 text-amber-500" />}
                    </Button>
                  </div>
                )
              })}
            </div>
            {transitionError && (
              <p className="text-sm text-destructive mt-3 flex items-center gap-1.5">
                <AlertCircle className="h-4 w-4 shrink-0" /> {transitionError}
              </p>
            )}
            {listing.status === "draft" && (
              <p className="text-xs text-muted-foreground mt-3">
                "Start compliance" moves your listing to pending compliance status and opens the compliance checklist. You can still edit the listing at any time.
              </p>
            )}
            {listing.status === "pending_compliance" && !canPublish && (
              <p className="text-xs text-amber-700 mt-3 flex items-center gap-1.5">
                <AlertCircle className="h-3.5 w-3.5" />
                You need to upload all mandatory compliance documents before going live.{" "}
                <Link href={`/listings/${listingId}/compliance`} className="underline font-medium">
                  Go to checklist →
                </Link>
              </p>
            )}
          </CardContent>
        </Card>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-8">
        {/* Photos — main column */}
        <div className="lg:col-span-2 space-y-6">
          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="text-base flex items-center gap-2">
                <Image className="h-4 w-4 text-primary" />
                Photos
                {(listing.photoCount ?? 0) > 0 && (
                  <span className="text-xs text-muted-foreground font-normal">({listing.photoCount} uploaded)</span>
                )}
              </CardTitle>
            </CardHeader>
            <CardContent>
              <PhotoUpload listingId={listingId!} />
            </CardContent>
          </Card>
           <Card>
             <CardHeader className="pb-3">
               <CardTitle className="text-base flex items-center gap-2">
                 <Rotate3D className="h-4 w-4 text-primary" />
                 Virtual Tour
               </CardTitle>
             </CardHeader>
             <CardContent>
               <p className="text-sm text-muted-foreground mb-4">Add 360° rooms, choose the starting room, and connect rooms with hotspots.</p>
               <VirtualTourEditor listingId={listingId!} />
             </CardContent>
           </Card>
           <Card>
             <CardContent className="pt-6">
               <VideoTourManager listingId={listingId!} />
             </CardContent>
           </Card>
        </div>

        {/* Sidebar */}
        <div className="space-y-5">
          {/* Viewing requests */}
          <ViewingRequestsSection listingId={listingId!} />

          {/* Compliance */}
          <ComplianceSummary
            listingId={listingId!}
            score={score}
            canPublish={canPublish}
            isLoading={scoreLoading}
          />

          {/* Listing details summary */}
          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="text-base">Listing details</CardTitle>
            </CardHeader>
            <CardContent className="space-y-2 text-sm">
              <DetailRow label="Suburb" value={listing.suburb} />
              <DetailRow label="City" value={listing.city} />
              <DetailRow label="Type" value={listing.propertyType.replace(/_/g, " ")} />
              {listing.erfSize && <DetailRow label="Erf" value={`${listing.erfSize} m²`} />}
              {listing.floorSize && <DetailRow label="Floor" value={`${listing.floorSize} m²`} />}
              <DetailRow label="Beds" value={String(listing.beds)} />
              <DetailRow label="Baths" value={String(listing.baths)} />
              <DetailRow label="Garages" value={String(listing.garages)} />
              <DetailRow label="Asking price" value={centsToZar(listing.askingPrice)} bold />
              {listing.monthlyRates && <DetailRow label="Rates" value={`${centsToZar(listing.monthlyRates)}/mo`} />}
              {listing.monthlyLevy && <DetailRow label="Levy" value={`${centsToZar(listing.monthlyLevy)}/mo`} />}
            </CardContent>
          </Card>

          {/* Quick links */}
          <Card>
            <CardContent className="p-4 space-y-2">
              <Link
                href={`/listings/${listingId}/compliance`}
                className="flex items-center justify-between p-2 rounded-lg hover:bg-muted transition-colors text-sm font-medium"
              >
                <span className="flex items-center gap-2"><FileText className="h-4 w-4 text-primary" /> Compliance checklist</span>
                <ArrowRight className="h-4 w-4 text-muted-foreground" />
              </Link>
              <Link
                href={`/listings/${listingId}`}
                className="flex items-center justify-between p-2 rounded-lg hover:bg-muted transition-colors text-sm font-medium"
              >
                <span className="flex items-center gap-2"><Eye className="h-4 w-4 text-primary" /> View public listing</span>
                <ArrowRight className="h-4 w-4 text-muted-foreground" />
              </Link>
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  )
}

function DetailRow({ label, value, bold }: { label: string; value: string; bold?: boolean }) {
  return (
    <div className="flex justify-between gap-2">
      <span className="text-muted-foreground">{label}</span>
      <span className={cn("font-medium text-right capitalize", bold && "text-primary font-bold")}>{value}</span>
    </div>
  )
}

const ManageListingInner = ManageListingPage

export default function ManageListing() {
  return (
    <PrivateRoute>
      <ManageListingInner />
    </PrivateRoute>
  )
}
