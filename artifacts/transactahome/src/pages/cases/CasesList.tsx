import { Link } from "wouter"
import { useAuth } from "@/hooks/use-auth"
import { PrivateRoute } from "@/components/auth/PrivateRoute"
import { useGetCases, useArchiveCase, useUnarchiveCase } from "@workspace/api-client-react"
import { useQueryClient } from "@tanstack/react-query"
import { Card, CardContent } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Home, ArrowRight, Loader2, FileText, Clock, AlertTriangle, XCircle, ChevronDown, ChevronRight, Archive, ArchiveRestore } from "lucide-react"
import { cn } from "@/lib/utils"
import { useState } from "react"
import { useToast } from "@/hooks/use-toast"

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

function CaseCard({
  c,
  cancelled = false,
  onArchive,
  onUnarchive,
  archiving,
}: {
  c: any
  cancelled?: boolean
  onArchive?: (id: string) => void
  onUnarchive?: (id: string) => void
  archiving?: string | null
}) {
  return (
    <div className="relative group">
      <Link href={`/cases/${c.id}`} className="block">
        <Card className={cn(
          "transition-all cursor-pointer",
          cancelled
            ? "opacity-60 border-dashed hover:opacity-80"
            : "hover:border-primary/40 hover:shadow-md"
        )}>
          <CardContent className="p-5">
            <div className="flex items-start gap-4">
              {/* Thumbnail */}
              <div className={cn(
                "h-16 w-24 rounded-lg bg-muted shrink-0 overflow-hidden",
                cancelled && "grayscale"
              )}>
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
                    <p className={cn("font-semibold truncate", cancelled && "text-muted-foreground")}>
                      {c.listingSuburb ?? "Property"}
                    </p>
                    <p className="text-sm text-muted-foreground">
                      {fmt(c.offerPrice ?? 0)} · {c.myRole === "buyer" ? "Buyer" : "Seller"}
                    </p>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    {cancelled ? (
                      <span className="px-2.5 py-1 rounded-full text-xs font-semibold bg-red-100 text-red-800 flex items-center gap-1">
                        <XCircle className="h-3 w-3" />Lapsed
                      </span>
                    ) : (
                      <>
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
                      </>
                    )}
                    <ArrowRight className="h-4 w-4 text-muted-foreground" />
                  </div>
                </div>

                <div className="flex items-center gap-4 mt-2 text-xs text-muted-foreground">
                  {!cancelled && (c.pendingTaskCount ?? 0) > 0 && (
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

      {/* Archive / Unarchive button — only for cancelled cases */}
      {cancelled && (onArchive || onUnarchive) && (
        <div
          className="absolute top-2 right-2 opacity-0 group-hover:opacity-100 transition-opacity"
          onClick={e => e.stopPropagation()}
        >
          {c.isArchived ? (
            <Button
              size="sm"
              variant="outline"
              className="h-7 text-xs bg-background"
              disabled={archiving === c.id}
              onClick={() => onUnarchive?.(c.id)}
              title="Restore from archive"
            >
              {archiving === c.id
                ? <Loader2 className="h-3 w-3 animate-spin" />
                : <ArchiveRestore className="h-3 w-3 mr-1" />}
              Restore
            </Button>
          ) : (
            <Button
              size="sm"
              variant="outline"
              className="h-7 text-xs bg-background"
              disabled={archiving === c.id}
              onClick={() => onArchive?.(c.id)}
              title="Archive this case"
            >
              {archiving === c.id
                ? <Loader2 className="h-3 w-3 animate-spin" />
                : <Archive className="h-3 w-3 mr-1" />}
              Archive
            </Button>
          )}
        </div>
      )}
    </div>
  )
}

function CasesListContent() {
  const { user } = useAuth()
  const queryClient = useQueryClient()
  const { toast } = useToast()
  const [showClosed, setShowClosed] = useState(false)
  const [showArchived, setShowArchived] = useState(false)
  const [archiving, setArchiving] = useState<string | null>(null)

  // Fetch without archived cases by default
  const { data: cases = [], isLoading } = useGetCases()
  // Fetch with archived cases when user requests them
  const { data: archivedCases = [], isLoading: isLoadingArchived } = useGetCases(
    { request: { signal: undefined } } as any
  ) as any

  const activeCases = (cases as any[]).filter((c: any) => c.status !== "cancelled")
  const lapsedCases = (cases as any[]).filter((c: any) => c.status === "cancelled")

  // For archived: fetch cases with includeArchived=true via manual fetch
  const [archivedList, setArchivedList] = useState<any[]>([])
  const [archivedLoaded, setArchivedLoaded] = useState(false)
  const [archivedLoading, setArchivedLoading] = useState(false)

  async function loadArchived() {
    setArchivedLoading(true)
    try {
      const token = localStorage.getItem("transactahome_token")
      const res = await fetch("/api/cases?includeArchived=true", {
        headers: { Authorization: `Bearer ${token}` },
      })
      if (res.ok) {
        const all = await res.json()
        setArchivedList(all.filter((c: any) => c.isArchived))
      }
    } catch { /* ignore */ }
    finally { setArchivedLoading(false); setArchivedLoaded(true) }
  }

  function toggleArchived() {
    if (!showArchived && !archivedLoaded) loadArchived()
    setShowArchived(v => !v)
  }

  const archiveCase = useArchiveCase()
  const unarchiveCase = useUnarchiveCase()

  async function handleArchive(caseId: string) {
    setArchiving(caseId)
    try {
      await archiveCase.mutateAsync({ caseId })
      toast({ title: "Case archived", description: "It won't appear in your list. Use 'Show archived' to recover it." })
      queryClient.invalidateQueries({ queryKey: ["/api/cases"] })
      if (archivedLoaded) loadArchived()
    } catch {
      toast({ variant: "destructive", title: "Failed to archive case" })
    } finally { setArchiving(null) }
  }

  async function handleUnarchive(caseId: string) {
    setArchiving(caseId)
    try {
      await unarchiveCase.mutateAsync({ caseId })
      toast({ title: "Case restored", description: "The case is back in your Closed & Lapsed section." })
      queryClient.invalidateQueries({ queryKey: ["/api/cases"] })
      if (archivedLoaded) loadArchived()
    } catch {
      toast({ variant: "destructive", title: "Failed to restore case" })
    } finally { setArchiving(null) }
  }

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
      ) : activeCases.length === 0 && lapsedCases.length === 0 ? (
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
        <div className="space-y-6">
          {/* Active cases */}
          {activeCases.length > 0 && (
            <div className="space-y-3">
              {activeCases.map((c: any) => (
                <CaseCard key={c.id} c={c} />
              ))}
            </div>
          )}

          {activeCases.length === 0 && (
            <Card>
              <CardContent className="p-10 text-center">
                <FileText className="h-10 w-10 mx-auto text-muted-foreground/30 mb-3" />
                <p className="text-muted-foreground text-sm">No active transactions.</p>
              </CardContent>
            </Card>
          )}

          {/* Closed / lapsed cases */}
          {lapsedCases.length > 0 && (
            <div className="space-y-3">
              <button
                className="flex items-center gap-2 text-sm font-medium text-muted-foreground hover:text-foreground transition-colors"
                onClick={() => setShowClosed(v => !v)}
              >
                {showClosed ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
                Closed &amp; Lapsed ({lapsedCases.length})
              </button>
              {showClosed && (
                <div className="space-y-3">
                  {lapsedCases.map((c: any) => (
                    <CaseCard
                      key={c.id}
                      c={c}
                      cancelled
                      onArchive={handleArchive}
                      archiving={archiving}
                    />
                  ))}
                </div>
              )}
            </div>
          )}

          {/* Archived cases */}
          <div className="space-y-3">
            <button
              className="flex items-center gap-2 text-sm font-medium text-muted-foreground hover:text-foreground transition-colors"
              onClick={toggleArchived}
            >
              {showArchived ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
              <Archive className="h-3.5 w-3.5" />
              Archived
            </button>
            {showArchived && (
              <div className="space-y-3">
                {archivedLoading ? (
                  <div className="flex items-center gap-2 text-sm text-muted-foreground py-2 pl-2">
                    <Loader2 className="h-4 w-4 animate-spin" />Loading archived cases…
                  </div>
                ) : archivedList.length === 0 ? (
                  <p className="text-xs text-muted-foreground pl-2 py-2">No archived cases. Hover a lapsed case and click "Archive" to hide it here.</p>
                ) : (
                  archivedList.map((c: any) => (
                    <CaseCard
                      key={c.id}
                      c={c}
                      cancelled
                      onUnarchive={handleUnarchive}
                      archiving={archiving}
                    />
                  ))
                )}
              </div>
            )}
          </div>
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
