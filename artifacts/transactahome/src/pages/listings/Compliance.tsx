import { useRef, useState } from "react"
import { Link, useParams } from "wouter"
import { useAuth } from "@/hooks/use-auth"
import { PrivateRoute } from "@/components/auth/PrivateRoute"
import {
  useGetComplianceChecklist,
  useGetListing,
  useUploadComplianceDocument,
} from "@workspace/api-client-react"
import type { ComplianceItem } from "@workspace/api-client-react"
import { uploadFile } from "@/lib/upload-utils"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { Badge } from "@/components/ui/badge"
import {
  AlertCircle, BadgeCheck, CheckCircle2, Clock, FileText,
  Loader2, RefreshCw, Shield, Upload, XCircle, ChevronDown, ChevronRight,
} from "lucide-react"
import { cn } from "@/lib/utils"
import { useQueryClient } from "@tanstack/react-query"

// ─── Status helpers ───────────────────────────────────────────────────────────

const STATUS_CONFIG: Record<string, { label: string; icon: React.ReactNode; border: string; badge: string }> = {
  not_started:       { label: "Not started",        icon: <AlertCircle className="h-4 w-4 text-destructive" />,         border: "border-l-destructive",     badge: "bg-destructive/10 text-destructive" },
  uploaded:          { label: "Uploaded — pending",  icon: <Clock className="h-4 w-4 text-amber-500" />,                border: "border-l-amber-400",        badge: "bg-amber-50 text-amber-700" },
  triage_pending:    { label: "Being reviewed",      icon: <Loader2 className="h-4 w-4 text-amber-500 animate-spin" />, border: "border-l-amber-400",        badge: "bg-amber-50 text-amber-700" },
  triage_passed:     { label: "Triage passed ✓",     icon: <CheckCircle2 className="h-4 w-4 text-green-600" />,         border: "border-l-green-500",        badge: "bg-green-50 text-green-700" },
  triage_flagged:    { label: "Needs attention",     icon: <XCircle className="h-4 w-4 text-destructive" />,            border: "border-l-destructive",      badge: "bg-destructive/10 text-destructive" },
  attorney_confirmed:{ label: "Attorney confirmed",  icon: <BadgeCheck className="h-4 w-4 text-primary" />,             border: "border-l-primary",          badge: "bg-primary/10 text-primary" },
  rejected:          { label: "Rejected",            icon: <XCircle className="h-4 w-4 text-destructive" />,            border: "border-l-destructive",      badge: "bg-destructive/10 text-destructive" },
}

function statusConfig(status: string) {
  return STATUS_CONFIG[status] ?? STATUS_CONFIG.not_started
}

// ─── Score ring ────────────────────────────────────────────────────────────────

function ScoreRing({ score, canPublish }: { score: number; canPublish: boolean }) {
  const circumference = 2 * Math.PI * 46
  const dash = (score / 100) * circumference
  const color = score >= 80 ? "text-green-500" : score >= 50 ? "text-amber-500" : "text-destructive"
  return (
    <div className="bg-muted p-4 rounded-xl flex items-center gap-4 min-w-[220px]">
      <div className="relative h-20 w-20 flex items-center justify-center flex-shrink-0">
        <svg className="absolute inset-0 h-full w-full -rotate-90" viewBox="0 0 100 100">
          <circle cx="50" cy="50" r="46" fill="transparent" stroke="currentColor"
            strokeWidth="7" className="text-muted-foreground/20" />
          <circle cx="50" cy="50" r="46" fill="transparent" stroke="currentColor"
            strokeWidth="7" className={color}
            strokeDasharray={`${dash} ${circumference}`}
            strokeLinecap="round" style={{ transition: "stroke-dasharray 0.5s ease" }} />
        </svg>
        <span className="font-bold text-xl font-display">{score}%</span>
      </div>
      <div>
        <div className="font-bold text-base">Readiness Score</div>
        {canPublish
          ? <p className="text-xs text-green-600 font-medium mt-0.5 flex items-center gap-1"><CheckCircle2 className="h-3 w-3" /> Ready to go live</p>
          : <p className="text-xs text-muted-foreground mt-0.5">Upload all mandatory items to go live</p>}
      </div>
    </div>
  )
}

// ─── Blocked items summary ─────────────────────────────────────────────────────

function BlockedItemsSummary({ items }: { items: { key: string; label: string; status: string; required?: boolean }[] }) {
  const blocked = items.filter(i => i.required && !["triage_passed", "attorney_confirmed", "uploaded"].includes(i.status))
  if (blocked.length === 0) return null
  return (
    <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 space-y-2 mb-8">
      <p className="text-sm font-semibold text-amber-900 flex items-center gap-2">
        <AlertCircle className="h-4 w-4 shrink-0" />
        {blocked.length} item{blocked.length !== 1 ? "s" : ""} need attention before go-live
      </p>
      <ul className="space-y-1.5">
        {blocked.map(item => {
          const cfg = statusConfig(item.status)
          const reason =
            item.status === "triage_flagged" ? "Document was flagged — replace or await attorney review" :
            item.status === "not_started" ? "Not uploaded yet" :
            item.status === "uploaded" ? "Awaiting AI triage" :
            item.status
          return (
            <li key={item.key} className="text-xs text-amber-800 flex items-start gap-2">
              <span className="shrink-0 mt-0.5">{cfg.icon}</span>
              <span><span className="font-medium">{item.label}</span> — {reason}</span>
            </li>
          )
        })}
      </ul>
    </div>
  )
}

// ─── Compliance item card ──────────────────────────────────────────────────────

function ComplianceCard({
  item,
  listingId,
  onUploaded,
}: {
  item: ComplianceItem
  listingId: string
  onUploaded: () => void
}) {
  const fileInputRef = useRef<HTMLInputElement>(null)
  const [uploading, setUploading] = useState(false)
  const [uploadError, setUploadError] = useState("")
  const [expanded, setExpanded] = useState(false)

  const uploadDoc = useUploadComplianceDocument()
  const cfg = statusConfig(item.status)

  const handleFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (!file) return
    e.target.value = ""
    setUploading(true)
    setUploadError("")
    try {
      // Step 1 — upload the file to generic storage, get a fileKey
      const { fileKey } = await uploadFile(file)
      // Step 2 — send fileKey to compliance triage endpoint
      await uploadDoc.mutateAsync({
        listingId,
        itemKey: item.key,
        data: { uploadedFileKey: fileKey },
      })
      onUploaded()
    } catch (err: any) {
      setUploadError(err?.message ?? "Upload failed. Please try again.")
    } finally {
      setUploading(false)
    }
  }

  const isActionable = item.status !== "attorney_confirmed"
  const hasDoc = item.documentUrl || item.documentId

  return (
    <Card className={cn("border-l-4 transition-all", cfg.border)}>
      <CardContent className="p-5">
        {/* Header row */}
        <div className="flex items-start justify-between gap-3 flex-wrap">
          <div className="flex items-start gap-2 min-w-0">
            <div className="mt-0.5 shrink-0">{cfg.icon}</div>
            <div className="min-w-0">
              <h3 className="font-bold text-base leading-snug">{item.label}</h3>
              {item.condition && (
                <p className="text-xs text-muted-foreground mt-0.5 italic">{item.condition}</p>
              )}
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <span className={cn("text-xs font-semibold px-2 py-1 rounded", cfg.badge)}>
              {cfg.label}
            </span>
            {!item.required && (
              <Badge variant="outline" className="text-xs">Optional</Badge>
            )}
          </div>
        </div>

        {/* Description */}
        <p className="text-sm text-muted-foreground mt-3 leading-relaxed">{item.description}</p>

        {/* Meta grid */}
        {(item.issuer || item.typicalCost || item.typicalTurnaround) && (
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 mt-4 bg-muted/50 rounded-lg p-3 text-xs">
            {item.issuer && <div><span className="font-semibold text-foreground">Issuer: </span>{item.issuer}</div>}
            {item.typicalCost && <div><span className="font-semibold text-foreground">Cost: </span>{item.typicalCost}</div>}
            {item.typicalTurnaround && <div><span className="font-semibold text-foreground">Time: </span>{item.typicalTurnaround}</div>}
          </div>
        )}

        {/* Triage result */}
        {item.visionTriageMessage && (
          <div className={cn(
            "mt-3 p-3 rounded-lg text-xs leading-relaxed flex gap-2",
            item.visionTriageResult === "pass"
              ? "bg-green-50 text-green-800 border border-green-200"
              : "bg-amber-50 text-amber-800 border border-amber-200"
          )}>
            {item.visionTriageResult === "pass"
              ? <CheckCircle2 className="h-3.5 w-3.5 shrink-0 mt-0.5" />
              : <AlertCircle className="h-3.5 w-3.5 shrink-0 mt-0.5" />}
            <span>{item.visionTriageMessage}</span>
          </div>
        )}

        {/* Why this is needed — expandable */}
        {item.why && (
          <button
            onClick={() => setExpanded(!expanded)}
            className="mt-3 text-xs text-primary flex items-center gap-1 hover:underline"
          >
            {expanded ? <ChevronDown className="h-3 w-3" /> : <ChevronRight className="h-3 w-3" />}
            Why is this required?
          </button>
        )}
        {expanded && item.why && (
          <p className="text-xs text-muted-foreground mt-1.5 leading-relaxed pl-4 border-l-2 border-muted">
            {item.why}
          </p>
        )}

        {/* Actions */}
        {isActionable && (
          <div className="flex items-center gap-3 mt-4 flex-wrap">
            {hasDoc ? (
              <div className="flex items-center gap-2 text-sm text-primary">
                <FileText className="h-4 w-4" />
                <span className="font-medium truncate max-w-[200px]">
                  {item.documentId ?? "Document uploaded"}
                </span>
              </div>
            ) : null}

            <input
              ref={fileInputRef}
              type="file"
              accept=".pdf,.jpg,.jpeg,.png,.webp"
              className="hidden"
              onChange={handleFile}
            />

            <Button
              size="sm"
              variant={hasDoc ? "outline" : "default"}
              disabled={uploading}
              onClick={() => fileInputRef.current?.click()}
              className="shrink-0"
            >
              {uploading
                ? <><Loader2 className="h-3.5 w-3.5 mr-1.5 animate-spin" /> Uploading…</>
                : <><Upload className="h-3.5 w-3.5 mr-1.5" /> {hasDoc ? "Replace document" : "Upload document"}</>}
            </Button>
          </div>
        )}

        {/* Upload error */}
        {uploadError && (
          <p className="text-xs text-destructive mt-2">{uploadError}</p>
        )}
      </CardContent>
    </Card>
  )
}

// ─── Page ─────────────────────────────────────────────────────────────────────

function ComplianceChecklist() {
  const { id: listingId } = useParams<{ id: string }>()
  const { isAuthenticated } = useAuth()
  const queryClient = useQueryClient()

  const enabled = !!listingId && isAuthenticated
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data: listing } = useGetListing(listingId ?? "", { query: { enabled } as any })
  const {
    data: checklist,
    isLoading,
    isError,
    refetch,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  } = useGetComplianceChecklist(listingId ?? "", { query: { enabled } as any })

  const invalidate = () => {
    queryClient.invalidateQueries({ queryKey: ["getComplianceChecklist", listingId] })
    queryClient.invalidateQueries({ queryKey: ["getComplianceScore", listingId] })
    queryClient.invalidateQueries({ queryKey: ["getListing", listingId] })
  }

  if (!listingId) return null

  const mandatory = checklist?.items.filter((i) => i.required && i.category !== "tour") ?? []
  const conditional = checklist?.items.filter((i) => !i.required && i.category === "conditional") ?? []
  const score = checklist?.score ?? listing?.complianceScore ?? 0
  const canPublish = checklist?.canPublish ?? false

  return (
    <div className="container py-8 max-w-3xl">
      {/* Back */}
      <div className="mb-6">
        <Button variant="ghost" size="sm" className="px-2" asChild>
          <Link href={`/listings/${listingId}/manage`}>← Back to listing</Link>
        </Button>
      </div>

      {/* Header */}
      <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-4 mb-8">
        <div>
          <h1 className="text-3xl font-display font-bold">Compliance Checklist</h1>
          {listing && (
            <p className="text-muted-foreground mt-1">{listing.suburb}, {listing.city}</p>
          )}
          <p className="text-sm text-muted-foreground mt-1">
            Complete these requirements before your property can go live.
          </p>
        </div>
        {!isLoading && <ScoreRing score={score} canPublish={canPublish} />}
      </div>
      {!isLoading && !isError && !canPublish && (checklist?.items ?? []).length > 0 && (
        <BlockedItemsSummary items={(checklist!.items as any)} />
      )}

      {/* Loading / error states */}
      {isLoading && (
        <div className="flex items-center justify-center py-16 text-muted-foreground">
          <Loader2 className="h-6 w-6 animate-spin mr-3" /> Loading compliance items…
        </div>
      )}

      {isError && (
        <div className="flex flex-col items-center gap-4 py-16">
          <AlertCircle className="h-10 w-10 text-destructive" />
          <p className="text-muted-foreground">Could not load compliance items.</p>
          <Button variant="outline" onClick={() => refetch()}>
            <RefreshCw className="h-4 w-4 mr-2" /> Try again
          </Button>
        </div>
      )}

      {/* Mandatory items */}
      {!isLoading && !isError && mandatory.length > 0 && (
        <section className="space-y-4 mb-10">
          <h2 className="text-xl font-bold font-display flex items-center gap-2">
            <AlertCircle className="h-5 w-5 text-destructive" />
            Mandatory requirements
            <span className="text-sm font-normal text-muted-foreground">
              ({mandatory.filter((i) => i.status !== "not_started").length}/{mandatory.length} uploaded)
            </span>
          </h2>
          {mandatory.map((item) => (
            <ComplianceCard
              key={item.key}
              item={item}
              listingId={listingId}
              onUploaded={invalidate}
            />
          ))}
        </section>
      )}

      {/* Conditional items */}
      {!isLoading && !isError && conditional.length > 0 && (
        <section className="space-y-4">
          <h2 className="text-xl font-bold font-display flex items-center gap-2">
            <Shield className="h-5 w-5 text-muted-foreground" />
            Property-specific items
          </h2>
          <p className="text-sm text-muted-foreground -mt-2">
            These apply based on your property's features. Upload them early to avoid delays at transfer.
          </p>
          {conditional.map((item) => (
            <ComplianceCard
              key={item.key}
              item={item}
              listingId={listingId}
              onUploaded={invalidate}
            />
          ))}
        </section>
      )}
    </div>
  )
}

const ComplianceInner = ComplianceChecklist

export default function ComplianceChecklistPage() {
  return (
    <PrivateRoute>
      <ComplianceInner />
    </PrivateRoute>
  )
}
