import { useState, useEffect, useRef } from "react"
import { Link, useParams, useLocation } from "wouter"
import { useAuth } from "@/hooks/use-auth"
import { PrivateRoute } from "@/components/auth/PrivateRoute"
import {
  useGetCase, useGetCaseTimeline, useGetCaseTasks, useGetCaseDocuments,
  useUpdateCaseTask, useAcceptOffer, useDeclineOffer, useCounterOffer, useRemoveSuspensiveConditions,
  useArchiveCase, useUnarchiveCase,
} from "@workspace/api-client-react"
import type { CaseParty, CaseTask, CaseTaskBlockedByItem } from "@workspace/api-client-react"
import { useQueryClient } from "@tanstack/react-query"
import { uploadFile } from "@/lib/upload-utils"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Badge } from "@/components/ui/badge"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog"
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip"
import { useToast } from "@/hooks/use-toast"
import {
  Loader2, ChevronLeft, CheckCircle2, Clock, Home, Upload, FileText, User2,
  Lock, AlertCircle, CheckSquare, ArrowRight, PenLine, ZapOff, Zap,
  UserPlus, Download, RefreshCw, RotateCcw, Building2, Waves,
  Flag, AlertTriangle, Timer, XCircle, Archive, ArchiveRestore,
} from "lucide-react"
import BondMarketplace from "./BondMarketplace"
import { cn } from "@/lib/utils"
import { revealAndScrollToTask } from "./task-navigation"

// ─── Stage definitions ────────────────────────────────────────────────────────

// Stages advanced by system events — manual button hidden for these
const SYSTEM_DRIVEN_STAGES = new Set(["offer_submitted", "negotiating", "otp_signing"])

// UI mirror of backend STAGE_PERMITTED_ROLES (for pre-flight button hiding)
const STAGE_PERMITTED_ROLES_UI: Record<string, string[]> = {
  signed:                ["seller", "buyer"],
  suspensive_conditions: ["buyer"],
  bond_application:      ["seller"],
  attorneys_appointed:   ["seller"],
  compliance_clearances: ["seller", "transfer_attorney"],
  lodgement:             ["seller", "transfer_attorney"],
  registration:          ["seller", "transfer_attorney"],
}

const STAGES = [
  { key: "offer_submitted",       label: "Offer Submitted" },
  { key: "negotiating",           label: "Negotiating" },
  { key: "otp_signing",           label: "OTP Signing" },
  { key: "signed",                label: "Signed" },
  { key: "suspensive_conditions", label: "Suspensive Conditions" },
  { key: "bond_application",      label: "Bond Application" },
  { key: "attorneys_appointed",   label: "Attorneys Appointed" },
  { key: "compliance_clearances", label: "Compliance Clearances" },
  { key: "lodgement",             label: "Lodgement" },
  { key: "registration",          label: "Registration" },
  { key: "closed",                label: "Complete" },
] as const

type StageKey = typeof STAGES[number]["key"]

const STAGE_IDX: Record<string, number> = Object.fromEntries(STAGES.map((s, i) => [s.key, i]))

// ─── Helpers ──────────────────────────────────────────────────────────────────

function fmt(cents: number) {
  return `R ${(cents / 100).toLocaleString("en-ZA")}`
}

function relDate(iso: string) {
  return new Date(iso).toLocaleDateString("en-ZA", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" })
}

function StageBadge({ stage }: { stage: string }) {
  const colors: Record<string, string> = {
    offer_submitted: "bg-blue-100 text-blue-800",
    negotiating: "bg-purple-100 text-purple-800",
    otp_signing: "bg-amber-100 text-amber-800",
    signed: "bg-teal-100 text-teal-800",
    suspensive_conditions: "bg-yellow-100 text-yellow-800",
    bond_application: "bg-indigo-100 text-indigo-800",
    attorneys_appointed: "bg-sky-100 text-sky-800",
    compliance_clearances: "bg-orange-100 text-orange-800",
    lodgement: "bg-emerald-100 text-emerald-800",
    registration: "bg-green-100 text-green-800",
    closed: "bg-gray-100 text-gray-800",
  }
  const label = STAGES.find(s => s.key === stage)?.label ?? stage
  return <span className={cn("px-2.5 py-1 rounded-full text-xs font-semibold", colors[stage] ?? "bg-muted text-muted-foreground")}>{label}</span>
}

// ─── Health badge ─────────────────────────────────────────────────────────────

function HealthBadge({ healthStatus }: { healthStatus: string }) {
  if (!healthStatus || healthStatus === "on_track") return null
  const cfg = healthStatus === "stalled"
    ? { label: "Stalled", cls: "bg-red-100 text-red-800 border-red-200" }
    : { label: "At Risk", cls: "bg-amber-100 text-amber-800 border-amber-200" }
  return (
    <span className={cn("px-2.5 py-1 rounded-full text-xs font-semibold flex items-center gap-1 border", cfg.cls)}>
      <AlertTriangle className="h-3 w-3" />{cfg.label}
    </span>
  )
}

// ─── Suspensive countdown ─────────────────────────────────────────────────────

function SuspensiveCountdown({ deadline }: { deadline: string | null }) {
  if (!deadline) return null
  const daysLeft = Math.ceil((new Date(deadline).getTime() - Date.now()) / 86400000)
  const expired = daysLeft < 0
  const cls = expired || daysLeft <= 2
    ? "bg-red-50 border-red-200 text-red-800"
    : daysLeft <= 5
    ? "bg-amber-50 border-amber-200 text-amber-800"
    : "bg-blue-50 border-blue-200 text-blue-800"
  return (
    <div className={cn("flex items-center gap-2 rounded-lg border px-3 py-2 text-sm", cls)}>
      <Timer className="h-4 w-4 shrink-0" />
      <div>
        <span className="font-semibold">Suspensive condition deadline: </span>
        {expired
          ? <span className="font-bold">Passed ({Math.abs(daysLeft)} days ago)</span>
          : daysLeft === 0
          ? <span className="font-bold">Due today</span>
          : <span className="font-bold">{daysLeft} day{daysLeft !== 1 ? "s" : ""} remaining</span>}
        <span className="ml-2 text-xs opacity-70">({new Date(deadline).toLocaleDateString("en-ZA")})</span>
      </div>
    </div>
  )
}

// ─── Issues card ──────────────────────────────────────────────────────────────

function IssuesCard({ caseId, myRole: _myRole }: { caseId: string; myRole: string }) {
  const { toast } = useToast()
  const [issues, setIssues] = useState<any[]>([])
  const [showForm, setShowForm] = useState(false)
  const [issueTitle, setIssueTitle] = useState("")
  const [issueDesc, setIssueDesc] = useState("")
  const [submitting, setSubmitting] = useState(false)

  function authHdr() {
    const token = localStorage.getItem("transactahome_token")
    return { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) }
  }

  async function fetchIssues() {
    try {
      const res = await fetch(`/api/cases/${caseId}/issues`, { headers: authHdr() })
      if (res.ok) setIssues(await res.json())
    } catch { /* ignore */ }
  }

  useEffect(() => { fetchIssues() }, [caseId])

  async function submitIssue() {
    if (!issueTitle.trim()) { toast({ variant: "destructive", title: "Title required" }); return }
    setSubmitting(true)
    try {
      const res = await fetch(`/api/cases/${caseId}/issues`, {
        method: "POST", headers: authHdr(),
        body: JSON.stringify({ title: issueTitle, description: issueDesc }),
      })
      if (!res.ok) throw new Error((await res.json()).error ?? "Failed")
      toast({ title: "Issue raised", description: "All parties have been notified." })
      setShowForm(false); setIssueTitle(""); setIssueDesc("")
      fetchIssues()
    } catch (err: any) {
      toast({ variant: "destructive", title: "Failed", description: err.message })
    } finally { setSubmitting(false) }
  }

  const openIssues = issues.filter(i => i.status === "open")

  return (
    <Card>
      <CardHeader className="pb-2">
        <div className="flex items-center justify-between">
          <CardTitle className="text-base flex items-center gap-1.5">
            <Flag className="h-4 w-4 text-amber-500" />
            Issues
            {openIssues.length > 0 && (
              <span className="ml-1 text-xs bg-amber-100 text-amber-800 px-1.5 py-0.5 rounded-full">{openIssues.length}</span>
            )}
          </CardTitle>
          <Button size="sm" variant="outline" className="h-7 text-xs" onClick={() => setShowForm(v => !v)}>
            <Flag className="h-3 w-3 mr-1" />Raise Issue
          </Button>
        </div>
      </CardHeader>
      <CardContent className="space-y-2">
        {showForm && (
          <div className="space-y-2 p-3 bg-muted/30 rounded-lg">
            <Input placeholder="Issue title" value={issueTitle} onChange={e => setIssueTitle(e.target.value)} className="h-8 text-sm" />
            <Textarea placeholder="Describe the issue (optional)" value={issueDesc} onChange={e => setIssueDesc(e.target.value)} rows={2} className="text-sm" />
            <div className="flex gap-2">
              <Button size="sm" onClick={submitIssue} disabled={submitting} className="flex-1">
                {submitting ? <Loader2 className="h-3 w-3 animate-spin" /> : "Submit"}
              </Button>
              <Button size="sm" variant="outline" onClick={() => setShowForm(false)}>Cancel</Button>
            </div>
          </div>
        )}
        {openIssues.length === 0 && !showForm
          ? <p className="text-xs text-muted-foreground text-center py-2">No open issues.</p>
          : openIssues.map(issue => (
            <div key={issue.id} className="rounded-lg border border-amber-200 bg-amber-50/50 p-3 space-y-1">
              <p className="font-medium text-sm text-amber-900">{issue.title}</p>
              {issue.description && <p className="text-xs text-amber-700">{issue.description}</p>}
              <p className="text-[10px] text-amber-600">{issue.raisedByName} · {new Date(issue.createdAt).toLocaleDateString("en-ZA")}</p>
            </div>
          ))
        }
      </CardContent>
    </Card>
  )
}

// ─── Stage tracker ────────────────────────────────────────────────────────────

function StageTracker({ current, cancelled = false }: { current: string; cancelled?: boolean }) {
  const currentIdx = STAGE_IDX[current] ?? 0
  return (
    <div className="space-y-2">
      {cancelled && (
        <div className="flex items-center gap-2 text-xs font-semibold text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-1.5">
          <XCircle className="h-3.5 w-3.5 shrink-0" />
          This case was cancelled — the OTP lapsed before completion.
        </div>
      )}
      <div className="overflow-x-auto">
        <div className="flex items-start min-w-max gap-0">
          {STAGES.map((s, i) => {
            const done = i < currentIdx
            const active = i === currentIdx
            return (
              <div key={s.key} className="flex items-center">
                <div className="flex flex-col items-center w-24">
                  <div className={cn(
                    "h-8 w-8 rounded-full flex items-center justify-center border-2 text-xs font-bold shrink-0",
                    cancelled
                      ? done ? "bg-muted border-muted-foreground/30 text-muted-foreground" :
                        active ? "bg-red-100 border-red-300 text-red-600" :
                        "bg-muted border-muted-foreground/10 text-muted-foreground/40"
                      : done ? "bg-primary border-primary text-primary-foreground" :
                        active ? "bg-primary/10 border-primary text-primary" :
                        "bg-muted border-muted-foreground/20 text-muted-foreground"
                  )}>
                    {cancelled && active ? <XCircle className="h-4 w-4" /> : done ? <CheckCircle2 className="h-4 w-4" /> : i + 1}
                  </div>
                  <p className={cn(
                    "text-xs text-center mt-1.5 leading-tight",
                    cancelled
                      ? active ? "font-semibold text-red-600" : "text-muted-foreground/60"
                      : active ? "font-semibold text-primary" :
                        done ? "text-foreground" : "text-muted-foreground"
                  )}>{s.label}</p>
                </div>
                {i < STAGES.length - 1 && (
                  <div className={cn(
                    "h-0.5 w-8 mt-[-20px] shrink-0",
                    cancelled ? "bg-muted-foreground/15" : done ? "bg-primary" : "bg-muted-foreground/20"
                  )} />
                )}
              </div>
            )
          })}
        </div>
      </div>
    </div>
  )
}

// ─── Offer panel ──────────────────────────────────────────────────────────────

function OfferPanel({ txCase, myRole, onRefresh }: { txCase: any; myRole: string; onRefresh: () => void }) {
  const offer = txCase.currentOffer
  const { toast } = useToast()
  const acceptOffer = useAcceptOffer()
  const declineOffer = useDeclineOffer()
  const counterOffer = useCounterOffer()
  const removeSuspensiveConditions = useRemoveSuspensiveConditions()

  const [showCounter, setShowCounter] = useState(false)
  const [showDecline, setShowDecline] = useState(false)
  const [declineReason, setDeclineReason] = useState("")
  const [counterPrice, setCounterPrice] = useState("")
  const [counterDeposit, setCounterDeposit] = useState("")
  const [counterFinanceType, setCounterFinanceType] = useState("bond")
  const [counterBondAmount, setCounterBondAmount] = useState("")
  const [counterOccupationDate, setCounterOccupationDate] = useState("")
  const [submitting, setSubmitting] = useState(false)

  if (!offer) return (
    <div className="text-center py-8 text-muted-foreground">
      <FileText className="h-10 w-10 mx-auto mb-2 opacity-30" />
      <p className="text-sm">No offer data available</p>
    </div>
  )

  const statusLabel: Record<string, string> = {
    pending: "Awaiting response",
    accepted: "Accepted",
    declined: "Declined",
    countered: "Countered",
    signed_buyer: "Signed by buyer",
    signed_seller: "Signed by seller",
    withdrawn: "Withdrawn",
  }

  const canSellerAct = myRole === "seller" && ["pending"].includes(offer.status)
  const canBuyerAct = myRole === "buyer" && ["countered"].includes(offer.status)

  // Sign CTA: show when this party still needs to sign
  const needsMySignature =
    offer.status === "accepted" ||
    (offer.status === "signed_buyer" && myRole === "seller") ||
    (offer.status === "signed_seller" && myRole === "buyer")
  const iWaitingForOther =
    (offer.status === "signed_buyer" && myRole === "buyer") ||
    (offer.status === "signed_seller" && myRole === "seller")

  const signUrl = offer ? `/offers/${offer.id}/sign` : "#"
  const clauseExpiresAt = txCase.clause72ExpiresAt ? new Date(txCase.clause72ExpiresAt) : null
  const clauseDeadline = clauseExpiresAt
    ? `${clauseExpiresAt.toLocaleString("en-ZA", {
        dateStyle: "medium",
        timeStyle: "short",
        timeZone: "Africa/Johannesburg",
      })} SAST`
    : null
  const hasActiveClause = txCase.clause72Resolution === "pending" && clauseExpiresAt !== null
  const clauseHasExpired = clauseExpiresAt ? clauseExpiresAt.getTime() <= Date.now() : false

  async function doAccept() {
    setSubmitting(true)
    try {
      await acceptOffer.mutateAsync({ offerId: offer.id })
      toast({ title: "Offer accepted", description: "Both parties will be notified to sign the OTP." })
      onRefresh()
    } catch { toast({ variant: "destructive", title: "Failed to accept offer" }) }
    finally { setSubmitting(false) }
  }

  async function doDecline() {
    setSubmitting(true)
    try {
      await declineOffer.mutateAsync({ offerId: offer.id, data: { reason: declineReason } as any })
      toast({ title: "Offer declined" })
      setShowDecline(false)
      onRefresh()
    } catch { toast({ variant: "destructive", title: "Failed to decline" }) }
    finally { setSubmitting(false) }
  }

  async function doRemoveSuspensiveConditions() {
    setSubmitting(true)
    try {
      await removeSuspensiveConditions.mutateAsync({ offerId: offer.id })
      toast({
        title: "Suspensive conditions removed",
        description: "Your original transaction will continue and the competing offer has been declined.",
      })
      onRefresh()
    } catch {
      toast({
        variant: "destructive",
        title: "Could not remove conditions",
        description: "The response window may already have expired. Refresh the case and try again.",
      })
    } finally {
      setSubmitting(false)
    }
  }

  function openCounter() {
    setCounterPrice("")
    setCounterDeposit(offer ? (offer.depositAmount / 100).toString() : "")
    setCounterFinanceType(offer?.financeType ?? "bond")
    setCounterBondAmount(offer?.bondAmount ? (offer.bondAmount / 100).toString() : "")
    setCounterOccupationDate(offer?.occupationDate ?? "")
    setShowCounter(true)
  }

  async function doCounter() {
    const cents = Math.round(parseFloat(counterPrice.replace(/\s|,/g, "")) * 100)
    if (!cents || cents < 1000) { toast({ variant: "destructive", title: "Enter a valid price" }); return }
    const depositCents = counterDeposit ? Math.round(parseFloat(counterDeposit.replace(/\s|,/g, "")) * 100) : offer.depositAmount
    const bondCents = counterBondAmount ? Math.round(parseFloat(counterBondAmount.replace(/\s|,/g, "")) * 100) : (offer.bondAmount ?? undefined)
    setSubmitting(true)
    try {
      await counterOffer.mutateAsync({
        offerId: offer.id,
        data: {
          offerPrice: cents,
          depositAmount: depositCents,
          financeType: counterFinanceType || offer.financeType,
          bondAmount: bondCents,
          occupationDate: counterOccupationDate || offer.occupationDate,
          occupationalRent: offer.occupationalRent ?? undefined,
          fixturesList: offer.fixturesList ?? undefined,
          has72HourClause: offer.has72HourClause,
        } as any,
      })
      toast({ title: "Counter-offer sent" })
      setShowCounter(false)
      onRefresh()
    } catch { toast({ variant: "destructive", title: "Failed to counter" }) }
    finally { setSubmitting(false) }
  }

  return (
    <div className="space-y-4">
      {/* Offer card */}
      <div className="rounded-xl border border-primary/20 bg-primary/5 p-5 space-y-3">
        <div className="flex items-center justify-between">
          <span className="text-xs text-muted-foreground font-medium uppercase tracking-wider">
            Offer v{offer.version}
          </span>
          <span className={cn(
            "text-xs px-2 py-0.5 rounded-full font-semibold",
            offer.status === "accepted" ? "bg-green-100 text-green-800" :
            offer.status === "declined" ? "bg-red-100 text-red-800" :
            offer.status === "countered" ? "bg-purple-100 text-purple-800" :
            "bg-muted text-muted-foreground"
          )}>
            {statusLabel[offer.status] ?? offer.status}
          </span>
        </div>

        <div className="text-3xl font-bold text-primary">{fmt(offer.offerPrice)}</div>

        <div className="grid grid-cols-2 gap-2 text-sm">
          <div><span className="text-muted-foreground">Deposit </span><span className="font-semibold">{fmt(offer.depositAmount)}</span></div>
          <div><span className="text-muted-foreground">Finance </span><span className="font-semibold capitalize">{offer.financeType}</span></div>
          {offer.bondAmount && <div><span className="text-muted-foreground">Bond </span><span className="font-semibold">{fmt(offer.bondAmount)}</span></div>}
          <div>
            <span className="text-muted-foreground">Occupation </span>
            <span className="font-semibold">
              {offer.occupationDate ? new Date(offer.occupationDate).toLocaleDateString("en-ZA") : "—"}
            </span>
          </div>
          {offer.has72HourClause && <div className="col-span-2 text-amber-700 text-xs flex items-center gap-1"><AlertCircle className="h-3 w-3" />72-hour clause</div>}
        </div>
      </div>

      {hasActiveClause && myRole === "buyer" && (
        <div className="rounded-lg border border-amber-300 bg-amber-50 p-4 space-y-3">
          <div className="flex items-start gap-3">
            <Timer className="h-5 w-5 text-amber-700 shrink-0 mt-0.5" />
            <div>
              <p className="font-semibold text-amber-950 text-sm">72-hour clause active</p>
              <p className="text-xs text-amber-800 mt-0.5">
                A better competing offer was received. Remove all suspensive conditions before{" "}
                <span className="font-semibold">{clauseDeadline}</span>{" "}
                to keep this transaction in place.
              </p>
            </div>
          </div>
          <Button
            size="sm"
            onClick={doRemoveSuspensiveConditions}
            disabled={submitting || clauseHasExpired}
          >
            {submitting ? <Loader2 className="mr-1.5 h-3 w-3 animate-spin" /> : <Zap className="mr-1.5 h-3 w-3" />}
            {clauseHasExpired ? "Response window expired" : "Remove suspensive conditions"}
          </Button>
        </div>
      )}

      {/* Sign CTA */}
      {needsMySignature && (
        <div className="rounded-lg bg-green-50 border border-green-200 p-4 flex items-center justify-between gap-3">
          <div>
            <p className="font-semibold text-green-900 text-sm">Sign the OTP now</p>
            <p className="text-xs text-green-700">
              {offer.status === "accepted"
                ? "Both parties must sign the Offer to Purchase."
                : offer.status === "signed_buyer"
                  ? "The buyer has signed. Your signature is needed to proceed."
                  : "The seller has signed. Your signature is needed to proceed."}
            </p>
          </div>
          <Button size="sm" asChild>
            <Link href={signUrl}><PenLine className="mr-1.5 h-3 w-3" />Sign OTP</Link>
          </Button>
        </div>
      )}
      {iWaitingForOther && (
        <div className="rounded-lg bg-muted/60 border p-4 flex items-center gap-3 text-sm text-muted-foreground">
          <CheckCircle2 className="h-5 w-5 text-primary shrink-0" />
          <div>
            <p className="font-medium text-foreground">You've signed</p>
            <p className="text-xs">Waiting for the other party to add their signature.</p>
          </div>
        </div>
      )}

      {/* Negotiation actions */}
      {(canSellerAct || canBuyerAct) && (
        <div className="flex flex-wrap gap-2">
          {canSellerAct && (
            <Button size="sm" onClick={doAccept} disabled={submitting}>
              {submitting ? <Loader2 className="h-3 w-3 animate-spin" /> : <CheckCircle2 className="mr-1.5 h-3 w-3" />}
              Accept Offer
            </Button>
          )}
          <Button size="sm" variant="outline" onClick={openCounter}>
            Counter Offer
          </Button>
          {canSellerAct && (
            <Button size="sm" variant="destructive" onClick={() => setShowDecline(true)}>
              Decline
            </Button>
          )}
        </div>
      )}

      {/* Counter dialog */}
      <Dialog open={showCounter} onOpenChange={setShowCounter}>
        <DialogContent className="max-w-md">
          <DialogHeader><DialogTitle>Counter Offer</DialogTitle></DialogHeader>
          <div className="space-y-4 py-2 max-h-[60vh] overflow-y-auto pr-1">
            <p className="text-sm text-muted-foreground">Set a new price and adjust any other terms below. Pre-filled from the current offer.</p>

            <div className="space-y-1.5">
              <Label htmlFor="counterPrice">Counter price (ZAR) <span className="text-destructive">*</span></Label>
              <div className="relative">
                <span className="absolute left-3 top-2.5 text-muted-foreground text-sm font-medium">R</span>
                <Input id="counterPrice" className="pl-7" value={counterPrice}
                  onChange={e => setCounterPrice(e.target.value)} placeholder="0" inputMode="numeric" />
              </div>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="counterDeposit">Deposit (ZAR)</Label>
              <div className="relative">
                <span className="absolute left-3 top-2.5 text-muted-foreground text-sm font-medium">R</span>
                <Input id="counterDeposit" className="pl-7" value={counterDeposit}
                  onChange={e => setCounterDeposit(e.target.value)} placeholder="0" inputMode="numeric" />
              </div>
            </div>

            <div className="space-y-1.5">
              <Label>Finance type</Label>
              <select
                className="w-full h-9 rounded-md border bg-background px-3 text-sm"
                value={counterFinanceType}
                onChange={e => setCounterFinanceType(e.target.value)}
              >
                <option value="bond">Bond</option>
                <option value="cash">Cash</option>
              </select>
            </div>

            {counterFinanceType === "bond" && (
              <div className="space-y-1.5">
                <Label htmlFor="counterBondAmount">Bond amount (ZAR)</Label>
                <div className="relative">
                  <span className="absolute left-3 top-2.5 text-muted-foreground text-sm font-medium">R</span>
                  <Input id="counterBondAmount" className="pl-7" value={counterBondAmount}
                    onChange={e => setCounterBondAmount(e.target.value)} placeholder="0" inputMode="numeric" />
                </div>
              </div>
            )}

            <div className="space-y-1.5">
              <Label htmlFor="counterOccDate">Occupation date</Label>
              <Input id="counterOccDate" type="date" value={counterOccupationDate}
                onChange={e => setCounterOccupationDate(e.target.value)} />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setShowCounter(false)}>Cancel</Button>
            <Button onClick={doCounter} disabled={submitting}>
              {submitting ? <Loader2 className="h-4 w-4 animate-spin" /> : "Send Counter Offer"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Decline dialog */}
      <Dialog open={showDecline} onOpenChange={setShowDecline}>
        <DialogContent>
          <DialogHeader><DialogTitle>Decline Offer</DialogTitle></DialogHeader>
          <div className="space-y-4 py-2">
            <p className="text-sm text-muted-foreground">Optionally provide a reason for declining.</p>
            <Textarea placeholder="Reason (optional)…" value={declineReason} onChange={e => setDeclineReason(e.target.value)} rows={3} />
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setShowDecline(false)}>Cancel</Button>
            <Button variant="destructive" onClick={doDecline} disabled={submitting}>
              {submitting ? <Loader2 className="h-4 w-4 animate-spin" /> : "Decline Offer"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}

// ─── Task lane ────────────────────────────────────────────────────────────────

/** Topological sort: tasks with no pending dependencies come first within each lane. */
function sortTasksByDependency(tasks: CaseTask[]): CaseTask[] {
  const byId = new Map(tasks.map(t => [t.id, t]))
  const visited = new Set<string>()
  const result: any[] = []

  function visit(t: any) {
    if (visited.has(t.id)) return
    visited.add(t.id)
    // Visit dependencies first
    for (const depId of (t.dependsOn ?? [])) {
      const dep = byId.get(depId)
      if (dep) visit(dep)
    }
    result.push(t)
  }

  for (const t of tasks) visit(t)
  return result
}

function TaskAssignee({ task, parties }: { task: CaseTask; parties: CaseParty[] }) {
  if (!task.assignedUserId) {
    return <span className="text-xs font-medium text-muted-foreground">Unassigned</span>
  }

  const assignee = parties.find(party => party.userId === task.assignedUserId)
  if (!assignee) {
    return (
      <span className="text-xs font-medium text-muted-foreground flex items-center gap-1">
        <User2 className="h-3 w-3" />
        Former professional
      </span>
    )
  }

  const isRemoved = assignee.status === "removed"
  return (
    <span className={cn(
      "text-xs font-medium flex items-center gap-1.5",
      isRemoved ? "text-muted-foreground line-through" : "text-foreground",
    )}>
      <User2 className="h-3 w-3" />
      {assignee.name}
      {isRemoved && (
        <Badge variant="outline" className="h-5 px-1.5 text-[10px] font-medium no-underline border-red-200 bg-red-50 text-red-700">
          Removed
        </Badge>
      )}
    </span>
  )
}
export function TasksTab({
  caseId,
  myRole,
  parties = [],
  cancelled = false,
}: {
  caseId: string
  myRole: string
  parties?: CaseParty[]
  cancelled?: boolean
}) {
  const { data: tasks = [], isLoading, refetch } = useGetCaseTasks(caseId, { query: { enabled: !!caseId } as any })
  const updateTask = useUpdateCaseTask()
  const { toast } = useToast()
  const [completing, setCompleting] = useState<string | null>(null)
  const [showAll, setShowAll] = useState(false)

  function goToBlockingTask(taskId: string) {
    revealAndScrollToTask(taskId, () => setShowAll(true))
  }

  async function complete(taskId: string) {
    setCompleting(taskId)
    try {
      await updateTask.mutateAsync({ caseId, taskId, data: { status: "completed" } as any })
      toast({ title: "Task marked complete" })
      refetch()
    } catch { toast({ variant: "destructive", title: "Failed to update task" }) }
    finally { setCompleting(null) }
  }

  if (isLoading) return <div className="py-8 flex justify-center"><Loader2 className="h-5 w-5 animate-spin text-primary" /></div>

  const myTasks = tasks.filter(t => t.assignedRole === myRole || t.assignedRole === "both")
  const showingAllTasks = myRole === "admin" || showAll
  const displayed = sortTasksByDependency(showingAllTasks ? tasks : myTasks)

  const statusIcon = (t: any) => {
    if (t.status === "completed") return <CheckCircle2 className="h-5 w-5 text-primary shrink-0" />
    if (t.isBlocked && t.status !== "completed") return <Lock className="h-5 w-5 text-muted-foreground/60 shrink-0" />
    return <Clock className="h-5 w-5 text-amber-500 shrink-0" />
  }

  return (
    <TooltipProvider>
      <div className="space-y-4">
        {cancelled && (
          <div className="flex items-center gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800">
            <XCircle className="h-4 w-4 shrink-0" />
            This case was cancelled. Tasks are shown for reference only and can no longer be actioned.
          </div>
        )}
        <div className="flex items-center justify-between">
          {cancelled || myRole === "admin" ? (
            <p className="text-sm text-muted-foreground">{tasks.length} task{tasks.length !== 1 ? "s" : ""} recorded</p>
          ) : (
            <p className="text-sm text-muted-foreground">
              {myTasks.filter(t => t.status !== "completed" && !t.isBlocked).length} task{myTasks.filter(t => t.status !== "completed" && !t.isBlocked).length !== 1 ? "s" : ""} ready for you
              {myTasks.filter(t => t.isBlocked && t.status !== "completed").length > 0 && (
                <span className="ml-2 text-muted-foreground/70">
                  · {myTasks.filter(t => t.isBlocked && t.status !== "completed").length} waiting on prerequisite{myTasks.filter(t => t.isBlocked && t.status !== "completed").length !== 1 ? "s" : ""}
                </span>
              )}
            </p>
          )}
          {myRole !== "admin" && (
            <Button size="sm" variant="ghost" onClick={() => setShowAll(v => !v)}>
              {showAll ? "My tasks only" : `Show all ${tasks.length}`}
            </Button>
          )}
        </div>

        {displayed.length === 0 ? (
          <div className="text-center py-10 text-muted-foreground">
            <CheckSquare className="h-10 w-10 mx-auto mb-2 opacity-30" />
            <p className="text-sm">No tasks yet for this stage.</p>
          </div>
        ) : (
          <div className="space-y-2">
            {displayed.map(t => {
              const isBlocked = t.isBlocked && t.status !== "completed"
              const isMine = t.assignedRole === myRole || t.assignedRole === "both"
              const blockedBy: CaseTaskBlockedByItem[] = t.blockedBy ?? []
              return (
                <div id={`task-${t.id}`} key={t.id} className={cn(
                  "flex items-start gap-3 p-4 rounded-lg border transition-opacity",
                  t.status === "completed" && "opacity-60 bg-muted/30",
                  isBlocked && "opacity-50 border-dashed bg-muted/10",
                  !isBlocked && t.status !== "completed" && isMine && "border-primary/20",
                  !isMine && !isBlocked && t.status !== "completed" && "bg-muted/20"
                )}>
                  {statusIcon(t)}
                  <div className="flex-1 min-w-0">
                    <p className={cn(
                      "font-medium text-sm",
                      t.status === "completed" && "line-through text-muted-foreground",
                      isBlocked && "text-muted-foreground"
                    )}>
                      {t.title}
                    </p>
                    {t.description && <p className="text-xs text-muted-foreground mt-0.5">{t.description}</p>}
                    {(t as any).notes && <p className="text-xs mt-1 bg-muted/60 px-2 py-1 rounded text-foreground italic">{(t as any).notes}</p>}
                    <div className="flex flex-wrap items-center gap-3 mt-1.5">
                      <span className="text-xs text-muted-foreground capitalize">{t.assignedRole?.replace(/_/g, " ")}</span>
                      <TaskAssignee task={t} parties={parties} />
                      {t.dueDate && (
                        <span className="text-xs text-muted-foreground">
                          Due {new Date(t.dueDate).toLocaleDateString("en-ZA")}
                        </span>
                      )}
                      {isBlocked && blockedBy.length > 0 && (
                        <span className="text-xs text-muted-foreground flex flex-wrap items-center gap-1">
                          <Lock className="h-3 w-3" />
                          <span>Blocked by</span>
                          {blockedBy.map((blocker, index) => (
                            <span key={blocker.id}>
                              {cancelled ? (
                                <span className="font-medium text-muted-foreground">{blocker.title}</span>
                              ) : (
                                <button
                                  type="button"
                                  className="font-medium text-foreground underline underline-offset-2 hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring rounded-sm"
                                  onClick={() => goToBlockingTask(blocker.id)}
                                >
                                  {blocker.title}
                                </button>
                              )}
                              {index < blockedBy.length - 1 ? "," : ""}
                            </span>
                          ))}
                        </span>
                      )}
                    </div>
                  </div>
                  {!cancelled && isMine && t.status !== "completed" && (
                    isBlocked ? (
                      <Tooltip>
                        <TooltipTrigger asChild>
                          <span className="shrink-0">
                            <Button size="sm" variant="outline" className="shrink-0 opacity-50 cursor-not-allowed" disabled>
                              <Lock className="h-3 w-3 mr-1" />Complete
                            </Button>
                          </span>
                        </TooltipTrigger>
                        <TooltipContent side="left" className="max-w-[220px] text-center">
                          Blocked by {blockedBy.map(blocker => blocker.title).join(", ")}
                        </TooltipContent>
                      </Tooltip>
                    ) : (
                      <Button
                        size="sm" variant="outline"
                        className="shrink-0"
                        disabled={completing === t.id}
                        onClick={() => complete(t.id)}
                      >
                        {completing === t.id ? <Loader2 className="h-3 w-3 animate-spin" /> : "Complete"}
                      </Button>
                    )
                  )}
                </div>
              )
            })}
          </div>
        )}
      </div>
    </TooltipProvider>
  )
}

// ─── Timeline tab ─────────────────────────────────────────────────────────────

function TimelineTab({ caseId }: { caseId: string }) {
  const { data: events = [], isLoading } = useGetCaseTimeline(caseId, { query: { enabled: !!caseId } as any })

  if (isLoading) return <div className="py-8 flex justify-center"><Loader2 className="h-5 w-5 animate-spin text-primary" /></div>
  if (events.length === 0) return <p className="text-center py-8 text-sm text-muted-foreground">No events yet.</p>

  return (
    <div className="relative pl-6 border-l-2 border-primary/20 space-y-6 py-2">
      {[...events].reverse().map((e: any, i) => (
        <div key={e.id} className="relative">
          <div className={cn(
            "absolute -left-[33px] h-4 w-4 rounded-full border-4 border-background",
            e.milestone ? "bg-primary" : "bg-muted-foreground/40"
          )} />
          <div>
            <p className={cn("font-semibold text-sm", e.milestone && "text-primary")}>{e.description}</p>
            <div className="flex items-center gap-2 mt-0.5 text-xs text-muted-foreground">
              <span>{relDate(e.createdAt)}</span>
              {e.createdByName && <><span>·</span><span>{e.createdByName}</span></>}
              {e.stage && <><span>·</span><StageBadge stage={e.stage} /></>}
            </div>
          </div>
        </div>
      ))}
    </div>
  )
}

// ─── Documents tab ────────────────────────────────────────────────────────────

function DocumentsTab({ caseId }: { caseId: string }) {
  const { data: docs = [], isLoading, refetch } = useGetCaseDocuments(caseId, { query: { enabled: !!caseId } as any })
  const { toast } = useToast()
  const [showUpload, setShowUpload] = useState(false)
  const [docLabel, setDocLabel] = useState("")
  const [docType, setDocType] = useState("general")
  const [file, setFile] = useState<File | null>(null)
  const [uploading, setUploading] = useState(false)

  async function handleDocUpload() {
    if (!file || !docLabel.trim()) { toast({ variant: "destructive", title: "Provide a label and file" }); return }
    setUploading(true)
    try {
      const uploaded = await uploadFile(file)
      const token = localStorage.getItem("transactahome_token")
      await fetch(`/api/cases/${caseId}/documents`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ label: docLabel, documentType: docType, fileKey: uploaded.fileKey }),
      })
      toast({ title: "Document uploaded" })
      setShowUpload(false)
      setFile(null)
      setDocLabel("")
      refetch()
    } catch { toast({ variant: "destructive", title: "Upload failed" }) }
    finally { setUploading(false) }
  }

  if (isLoading) return <div className="py-8 flex justify-center"><Loader2 className="h-5 w-5 animate-spin text-primary" /></div>

  return (
    <div className="space-y-4">
      <div className="flex justify-end">
        <Button size="sm" variant="outline" onClick={() => setShowUpload(v => !v)}>
          <Upload className="mr-1.5 h-3.5 w-3.5" />Upload Document
        </Button>
      </div>

      {showUpload && (
        <Card className="border-primary/20">
          <CardContent className="p-5 space-y-4">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="space-y-1.5">
                <Label htmlFor="docLabel">Document label</Label>
                <Input id="docLabel" value={docLabel} onChange={e => setDocLabel(e.target.value)} placeholder="e.g. Bond approval letter" />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="docType">Document type</Label>
                <select id="docType" value={docType} onChange={e => setDocType(e.target.value)}
                  className="w-full h-10 rounded-md border bg-background px-3 py-2 text-sm">
                  <option value="general">General</option>
                  <option value="bond_approval">Bond Approval</option>
                  <option value="clearance_certificate">Clearance Certificate</option>
                  <option value="otp">OTP Document</option>
                  <option value="mandate">Mandate</option>
                </select>
              </div>
            </div>
            <label htmlFor="doc-file"
              className={cn(
                "flex flex-col items-center justify-center h-28 border-2 border-dashed rounded-lg cursor-pointer transition-colors",
                file ? "border-primary bg-primary/5" : "border-muted-foreground/30 hover:border-primary/50"
              )}>
              {file ? (
                <><CheckCircle2 className="h-6 w-6 text-primary mb-1" /><p className="text-sm font-medium">{file.name}</p></>
              ) : (
                <><Upload className="h-6 w-6 text-muted-foreground/40 mb-1" /><p className="text-sm text-muted-foreground">Click to select file</p></>
              )}
              <input id="doc-file" type="file" className="hidden"
                onChange={e => { const f = e.target.files?.[0]; if (f) setFile(f) }} />
            </label>
            <div className="flex gap-2 justify-end">
              <Button size="sm" variant="outline" onClick={() => setShowUpload(false)}>Cancel</Button>
              <Button size="sm" onClick={handleDocUpload} disabled={!file || !docLabel.trim() || uploading}>
                {uploading ? <Loader2 className="h-3 w-3 animate-spin" /> : "Upload"}
              </Button>
            </div>
          </CardContent>
        </Card>
      )}

      {docs.length === 0 ? (
        <div className="text-center py-10 text-muted-foreground">
          <FileText className="h-10 w-10 mx-auto mb-2 opacity-30" />
          <p className="text-sm">No documents uploaded yet.</p>
        </div>
      ) : (
        <div className="space-y-2">
          {docs.map((d: any) => (
            <div key={d.id} className="flex items-center gap-3 p-3 rounded-lg border hover:bg-muted/30">
              <FileText className="h-5 w-5 text-primary shrink-0" />
              <div className="flex-1 min-w-0">
                <p className="font-medium text-sm truncate">{d.label}</p>
                <p className="text-xs text-muted-foreground">{d.uploadedByName} · {relDate(d.createdAt)}</p>
              </div>
              <span className="text-xs bg-muted px-2 py-0.5 rounded capitalize">{d.documentType?.replace(/_/g, " ")}</span>
              {d.url && (
                <a href={d.url} target="_blank" rel="noreferrer"
                  className="ml-1 p-1 rounded hover:bg-muted transition-colors shrink-0" title="Download document">
                  <Download className="h-4 w-4 text-muted-foreground" />
                </a>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

// ─── Progress stage button ────────────────────────────────────────────────────

type StageToast = ReturnType<typeof useToast>["toast"]

export async function progressCaseStage({
  caseId,
  nextStageLabel,
  onDone,
  toast,
  requestInFlight,
  setLoading,
  token,
  fetchImpl = fetch,
}: {
  caseId: string
  nextStageLabel: string
  onDone: () => void
  toast: StageToast
  requestInFlight: { current: boolean }
  setLoading: (loading: boolean) => void
  token: string | null
  fetchImpl?: typeof fetch
}) {
  if (requestInFlight.current) return
  requestInFlight.current = true
  setLoading(true)
  try {
    const res = await fetchImpl(`/api/cases/${caseId}/progress-stage`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
    })
    if (res.status === 409) {
      toast({ title: "Stage was already updated — refreshing…" })
      onDone()
      return
    }
    if (!res.ok) {
      const err = await res.json()
      throw new Error(err.error ?? "Failed")
    }
    toast({ title: "Stage advanced", description: `Now at: ${nextStageLabel}` })
    onDone()
  } catch (err: any) {
    toast({ variant: "destructive", title: "Cannot advance stage", description: err.message })
  } finally {
    requestInFlight.current = false
    setLoading(false)
  }
}

function ProgressStageButton({ caseId, stage, myRole, onDone }: { caseId: string; stage: string; myRole: string; onDone: () => void }) {
  const { toast } = useToast()
  const [loading, setLoading] = useState(false)
  const requestInFlight = useRef(false)
  const currentIdx = STAGE_IDX[stage] ?? 0
  const isLast = currentIdx >= STAGES.length - 1

  // System-driven stages: no manual advancement allowed
  if (SYSTEM_DRIVEN_STAGES.has(stage) || isLast) return null

  const nextStage = STAGES[currentIdx + 1]
  const permittedRoles = STAGE_PERMITTED_ROLES_UI[stage] ?? ["seller", "buyer"]
  const canAdvance = permittedRoles.includes(myRole) || myRole === "admin"

  async function advance() {
    await progressCaseStage({
      caseId,
      nextStageLabel: nextStage.label,
      onDone,
      toast,
      requestInFlight,
      setLoading,
      token: localStorage.getItem("transactahome_token"),
    })
  }

  if (!canAdvance) {
    return (
      <p className="text-xs text-muted-foreground text-center py-1">
        This stage is advanced by the <span className="font-medium capitalize">{permittedRoles.join(" or ")}</span>.
      </p>
    )
  }

  return (
    <Button size="sm" variant="outline" className="w-full border-primary/40 text-primary hover:bg-primary/5" onClick={advance} disabled={loading}>
      {loading ? <Loader2 className="mr-1.5 h-3 w-3 animate-spin" /> : <Zap className="mr-1.5 h-3 w-3" />}
      Advance to {nextStage.label}
    </Button>
  )
}

// ─── Party invite dialog ──────────────────────────────────────────────────────

const INVITABLE_ROLES = [
  { value: "transfer_attorney", label: "Transfer Attorney" },
  { value: "bond_attorney", label: "Bond Attorney" },
  { value: "bond_originator", label: "Bond Originator" },
]

function PartyInviteDialog({ caseId, myRole, allowOriginator, onDone }: { caseId: string; myRole: string; allowOriginator: boolean; onDone: () => void }) {
  const { toast } = useToast()
  const [open, setOpen] = useState(false)
  const [email, setEmail] = useState("")
  const [role, setRole] = useState(myRole === "buyer" ? "bond_originator" : "transfer_attorney")
  const [submitting, setSubmitting] = useState(false)

  if (!["seller", "buyer", "admin"].includes(myRole)) return null
  const availableRoles = INVITABLE_ROLES.filter(r => {
    if (myRole === "buyer") return r.value === "bond_originator" && allowOriginator
    if (myRole === "seller") return r.value !== "bond_originator"
    return r.value !== "bond_originator" || allowOriginator
  })
  if (availableRoles.length === 0) return null

  async function invite() {
    if (!email.trim()) { toast({ variant: "destructive", title: "Email required" }); return }
    setSubmitting(true)
    try {
      const token = localStorage.getItem("transactahome_token")
      const res = await fetch(`/api/cases/${caseId}/parties`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ email: email.trim(), role }),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error ?? "Failed")
      toast({ title: "Party added", description: data.message })
      setOpen(false)
      setEmail("")
      onDone()
    } catch (err: any) {
      toast({ variant: "destructive", title: "Could not add party", description: err.message })
    } finally { setSubmitting(false) }
  }

  return (
    <>
      <Button size="sm" variant="outline" className="w-full mt-2" onClick={() => { setRole(availableRoles[0].value); setOpen(true) }}>
        <UserPlus className="mr-1.5 h-3.5 w-3.5" />Add Party
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <DialogHeader><DialogTitle>Add a Party to this Case</DialogTitle></DialogHeader>
          <div className="space-y-4 py-2">
            <div className="space-y-1.5">
              <Label htmlFor="invite-role">Role</Label>
              <select id="invite-role" value={role} onChange={e => setRole(e.target.value)}
                className="w-full h-10 rounded-md border bg-background px-3 py-2 text-sm">
                {availableRoles.map(r => <option key={r.value} value={r.value}>{r.label}</option>)}
              </select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="invite-email">Email address</Label>
              <Input id="invite-email" type="email" placeholder="attorney@lawfirm.co.za"
                value={email} onChange={e => setEmail(e.target.value)} />
              <p className="text-xs text-muted-foreground">They must already be registered on TransactaHome with the selected role.</p>
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setOpen(false)}>Cancel</Button>
            <Button onClick={invite} disabled={submitting}>
              {submitting ? <Loader2 className="h-4 w-4 animate-spin" /> : "Add Party"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  )
}

// ─── Deeds Office rejection button ────────────────────────────────────────────

function DeedsRejectionButton({ caseId, stage, myRole, onDone }: { caseId: string; stage: string; myRole: string; onDone: () => void }) {
  const { toast } = useToast()
  const [open, setOpen] = useState(false)
  const [reason, setReason] = useState("")
  const [submitting, setSubmitting] = useState(false)

  // Only transfer_attorney can do this, and only during lodgement
  if (myRole !== "transfer_attorney" && myRole !== "admin") return null
  if (stage !== "lodgement") return null

  async function submit() {
    if (!reason.trim()) { toast({ variant: "destructive", title: "A rejection note is required" }); return }
    setSubmitting(true)
    try {
      const token = localStorage.getItem("transactahome_token")
      const res = await fetch(`/api/cases/${caseId}/regress-stage`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ rejectionNote: reason }),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error ?? "Failed")
      toast({ title: "Rejection recorded", description: data.message })
      setOpen(false)
      setReason("")
      onDone()
    } catch (err: any) {
      toast({ variant: "destructive", title: "Could not record rejection", description: err.message })
    } finally { setSubmitting(false) }
  }

  return (
    <>
      <Button size="sm" variant="outline" className="w-full border-destructive/30 text-destructive hover:bg-destructive/5" onClick={() => setOpen(true)}>
        <RotateCcw className="mr-1.5 h-3 w-3" />Record Deeds Office Rejection
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <DialogHeader><DialogTitle>Record Deeds Office Rejection</DialogTitle></DialogHeader>
          <div className="space-y-4 py-2">
            <p className="text-sm text-muted-foreground">
              Recording a rejection will regress the case back to <strong>Compliance Clearances</strong>. All affected tasks will be reopened. All parties will be notified.
            </p>
            <div className="space-y-1.5">
              <Label htmlFor="rejection-note">Rejection note <span className="text-destructive">*</span></Label>
              <Textarea id="rejection-note" placeholder="Describe the reason for the Deeds Office rejection…"
                value={reason} onChange={e => setReason(e.target.value)} rows={4} />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setOpen(false)}>Cancel</Button>
            <Button variant="destructive" onClick={submit} disabled={submitting}>
              {submitting ? <Loader2 className="h-4 w-4 animate-spin" /> : "Record Rejection"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  )
}

// ─── Bond application status card ─────────────────────────────────────────────

const BOND_STATUS_LABELS: Record<string, string> = {
  not_started: "Not started",
  submitted: "Application submitted",
  assessed: "Under assessment",
  granted_in_principle: "Granted in principle",
  final_grant: "Final grant",
  bond_attorney_instructed: "Bond attorney instructed",
}

const BOND_STATUS_COLORS: Record<string, string> = {
  not_started: "bg-muted text-muted-foreground",
  submitted: "bg-blue-100 text-blue-800",
  assessed: "bg-indigo-100 text-indigo-800",
  granted_in_principle: "bg-amber-100 text-amber-800",
  final_grant: "bg-green-100 text-green-800",
  bond_attorney_instructed: "bg-emerald-100 text-emerald-800",
}

const BOND_STATUS_ORDER = ["not_started", "submitted", "assessed", "granted_in_principle", "final_grant", "bond_attorney_instructed"]

// ─── Clearances tab ───────────────────────────────────────────────────────────

function ClearancesTab({ caseId, myRole }: { caseId: string; myRole: string }) {
  const { toast } = useToast()
  const [clearances, setClearances] = useState<any[]>([])
  const [loading, setLoading] = useState(true)
  const [requesting, setRequesting] = useState<string | null>(null)
  const [actioning, setActioning] = useState<string | null>(null)

  function authHdr() {
    const token = localStorage.getItem("transactahome_token")
    return { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) }
  }

  async function fetchClearances() {
    try {
      const res = await fetch(`/api/cases/${caseId}/clearances`, { headers: authHdr() })
      if (res.ok) setClearances(await res.json())
    } catch { /* ignore */ }
    finally { setLoading(false) }
  }

  useEffect(() => { fetchClearances() }, [caseId])

  async function request(clearanceType: "rates" | "levy") {
    setRequesting(clearanceType)
    try {
      const res = await fetch(`/api/cases/${caseId}/clearances`, {
        method: "POST",
        headers: authHdr(),
        body: JSON.stringify({ clearanceType }),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error ?? "Failed")
      toast({ title: `${clearanceType} clearance requested`, description: data.message })
      await fetchClearances()
    } catch (err: any) {
      toast({ variant: "destructive", title: "Request failed", description: err.message })
    } finally { setRequesting(null) }
  }

  async function doAction(requestId: string, action: string) {
    setActioning(requestId + action)
    try {
      const res = await fetch(`/api/cases/${caseId}/clearances/${requestId}`, {
        method: "PATCH",
        headers: authHdr(),
        body: JSON.stringify({ action }),
      })
      if (!res.ok) throw new Error((await res.json()).error ?? "Failed")
      toast({ title: action === "confirm_payment" ? "Payment confirmed" : "Certificate uploaded" })
      await fetchClearances()
    } catch (err: any) {
      toast({ variant: "destructive", title: "Action failed", description: err.message })
    } finally { setActioning(null) }
  }

  const CLEARANCE_STATUS_LABELS: Record<string, string> = {
    requested: "Figures requested",
    figures_received: "Figures received — confirm payment",
    payment_confirmed: "Payment confirmed — upload certificate",
    certificate_uploaded: "Certificate uploaded ✓",
    cancelled: "Cancelled",
  }

  const hasRates = clearances.some(c => c.clearanceType === "rates")
  const hasLevy = clearances.some(c => c.clearanceType === "levy")
  const canAct = ["seller", "transfer_attorney", "admin"].includes(myRole)

  if (loading) return <div className="flex justify-center py-8"><Loader2 className="h-5 w-5 animate-spin text-primary" /></div>

  return (
    <div className="space-y-4">
      <p className="text-sm text-muted-foreground">
        Request rates and levy clearance figures from the municipality. Once figures are received,
        confirm payment and upload the issued clearance certificate.
      </p>

      {/* Request buttons */}
      {canAct && (
        <div className="flex gap-2 flex-wrap">
          {!hasRates && (
            <Button size="sm" variant="outline" onClick={() => request("rates")} disabled={!!requesting}>
              {requesting === "rates" ? <Loader2 className="h-3.5 w-3.5 animate-spin mr-1.5" /> : <CheckSquare className="h-3.5 w-3.5 mr-1.5" />}
              Request Rates Clearance
            </Button>
          )}
          {!hasLevy && (
            <Button size="sm" variant="outline" onClick={() => request("levy")} disabled={!!requesting}>
              {requesting === "levy" ? <Loader2 className="h-3.5 w-3.5 animate-spin mr-1.5" /> : <CheckSquare className="h-3.5 w-3.5 mr-1.5" />}
              Request Levy Clearance
            </Button>
          )}
        </div>
      )}

      {clearances.length === 0 && !canAct && (
        <div className="text-center py-8 text-muted-foreground">
          <p className="text-sm">No clearance requests have been made yet.</p>
        </div>
      )}

      {/* Clearance request cards */}
      {clearances.map(c => (
        <Card key={c.id} className={cn(
          "border-l-4",
          c.status === "certificate_uploaded" ? "border-l-green-500" :
          c.status === "figures_received" ? "border-l-amber-400" :
          c.status === "requested" ? "border-l-blue-400" : "border-l-border"
        )}>
          <CardContent className="p-4 space-y-2">
            <div className="flex items-center justify-between">
              <p className="font-semibold text-sm capitalize">{c.clearanceType} Clearance</p>
              <span className="text-xs text-muted-foreground">{CLEARANCE_STATUS_LABELS[c.status] ?? c.status}</span>
            </div>

            {c.municipalityReference && (
              <p className="text-xs text-muted-foreground">Ref: {c.municipalityReference}</p>
            )}
            {c.figuresAmount && (
              <div className="text-sm">
                <span className="text-muted-foreground">Figures: </span>
                <span className="font-semibold">R {Math.round(c.figuresAmount / 100).toLocaleString("en-ZA")}</span>
              </div>
            )}
            {c.notes && c.status === "requested" && (
              <p className="text-xs text-muted-foreground italic">{c.notes}</p>
            )}

            {/* Actions */}
            {canAct && (
              <div className="flex gap-2 flex-wrap pt-1">
                {c.status === "figures_received" && (
                  <Button size="sm" onClick={() => doAction(c.id, "confirm_payment")}
                    disabled={actioning === c.id + "confirm_payment"}>
                    {actioning === c.id + "confirm_payment" ? <Loader2 className="h-3 w-3 animate-spin" /> : <CheckCircle2 className="h-3 w-3 mr-1" />}
                    Confirm Payment
                  </Button>
                )}
                {c.status === "payment_confirmed" && (
                  <Button size="sm" variant="outline" onClick={() => doAction(c.id, "upload_certificate")}
                    disabled={actioning === c.id + "upload_certificate"}>
                    {actioning === c.id + "upload_certificate" ? <Loader2 className="h-3 w-3 animate-spin" /> : <Upload className="h-3 w-3 mr-1" />}
                    Upload Certificate
                  </Button>
                )}
              </div>
            )}
          </CardContent>
        </Card>
      ))}
    </div>
  )
}

function BondStatusCard({ caseId, stage, myRole, currentStatus, onDone }: { caseId: string; stage: string; myRole: string; currentStatus: string; onDone: () => void }) {
  const { toast } = useToast()
  const [updating, setUpdating] = useState(false)

  // Only show during bond_application or after
  const BOND_STAGES = new Set(["bond_application", "attorneys_appointed", "compliance_clearances", "lodgement", "registration", "closed"])
  if (!BOND_STAGES.has(stage)) return null
  if (!["buyer", "bond_originator", "admin"].includes(myRole)) return null

  const nextStatuses = BOND_STATUS_ORDER.filter(s => s !== currentStatus && s !== "not_started")

  async function updateStatus(newStatus: string) {
    setUpdating(true)
    try {
      const token = localStorage.getItem("transactahome_token")
      const res = await fetch(`/api/cases/${caseId}/bond-application`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ status: newStatus }),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error ?? "Failed")
      toast({ title: "Bond status updated", description: BOND_STATUS_LABELS[newStatus] })
      onDone()
    } catch (err: any) {
      toast({ variant: "destructive", title: "Update failed", description: err.message })
    } finally { setUpdating(false) }
  }

  return (
    <Card>
      <CardHeader className="pb-2"><CardTitle className="text-base">Bond Application</CardTitle></CardHeader>
      <CardContent className="space-y-3">
        <span className={cn("text-xs px-2 py-0.5 rounded-full font-semibold inline-block", BOND_STATUS_COLORS[currentStatus] ?? "bg-muted text-muted-foreground")}>
          {BOND_STATUS_LABELS[currentStatus] ?? currentStatus}
        </span>
        {currentStatus !== "bond_attorney_instructed" && (
          <div className="space-y-1">
            <p className="text-xs text-muted-foreground">Update status:</p>
            <select
              className="w-full h-9 rounded-md border bg-background px-2 py-1 text-xs"
              defaultValue=""
              onChange={e => { if (e.target.value) updateStatus(e.target.value) }}
              disabled={updating}
            >
              <option value="">— select —</option>
              {nextStatuses.map(s => <option key={s} value={s}>{BOND_STATUS_LABELS[s]}</option>)}
            </select>
          </div>
        )}
      </CardContent>
    </Card>
  )
}

// ─── Main page ────────────────────────────────────────────────────────────────

function CaseDetailContent() {
  const [location] = useLocation()
  const requestedTab = new URLSearchParams(location.split("?")[1] ?? "").get("tab")
  const validTabs = ["offer", "tasks", "bond", "clearances", "timeline", "documents"]
  const initialTab = validTabs.includes(requestedTab ?? "")
    ? requestedTab!
    : "offer"
  const [activeTab, setActiveTab] = useState(initialTab)
  const { id: caseId } = useParams<{ id: string }>()
  const { user, isAuthenticated } = useAuth()
  const queryClient = useQueryClient()

  useEffect(() => {
    if (requestedTab && validTabs.includes(requestedTab)) setActiveTab(requestedTab)
  }, [requestedTab])
  const { toast } = useToast()

  const { data: txCase, isLoading, refetch } = useGetCase(caseId ?? "", {
    query: { enabled: !!caseId && isAuthenticated } as any,
  })

  const [archiving, setArchiving] = useState(false)
  const [localArchived, setLocalArchived] = useState<boolean | null>(null)
  const isArchived = localArchived ?? (txCase as any)?.isArchived ?? false

  const archiveCase = useArchiveCase()
  const unarchiveCase = useUnarchiveCase()

  async function handleArchive() {
    setArchiving(true)
    try {
      await archiveCase.mutateAsync({ caseId: caseId! })
      setLocalArchived(true)
      queryClient.invalidateQueries({ queryKey: ["/api/cases"] })
      toast({ title: "Case archived", description: "It's hidden from your dashboard. Use the Archived section to recover it." })
    } catch {
      toast({ variant: "destructive", title: "Failed to archive case" })
    } finally { setArchiving(false) }
  }

  async function handleUnarchive() {
    setArchiving(true)
    try {
      await unarchiveCase.mutateAsync({ caseId: caseId! })
      setLocalArchived(false)
      queryClient.invalidateQueries({ queryKey: ["/api/cases"] })
      toast({ title: "Case restored", description: "The case will appear in your Closed & Lapsed section again." })
    } catch {
      toast({ variant: "destructive", title: "Failed to restore case" })
    } finally { setArchiving(false) }
  }

  function refresh() {
    queryClient.invalidateQueries({ queryKey: [`/api/cases/${caseId}`] })
    refetch()
  }

  if (isLoading) {
    return (
      <div className="container py-20 flex justify-center">
        <Loader2 className="h-8 w-8 animate-spin text-primary" />
      </div>
    )
  }

  if (!txCase) {
    return (
      <div className="container py-16 text-center space-y-4">
        <AlertCircle className="h-12 w-12 mx-auto text-muted-foreground/40" />
        <p className="text-muted-foreground">Case not found or you don't have access.</p>
        <Button asChild variant="outline"><Link href="/cases">Back to Cases</Link></Button>
      </div>
    )
  }

  const myParty = txCase.parties?.find((p: any) => p.userId === user?.id)
  const myRole: string = myParty?.role ?? user?.role ?? "buyer"
  const counterparty = txCase.parties?.find((p: any) => p.userId !== user?.id && ["buyer", "seller"].includes(p.role))
  const isCancelled = (txCase as any).status === "cancelled"

  return (
    <div className="container py-8 max-w-6xl">
      {/* Back */}
      <div className="mb-6">
        <Button variant="ghost" size="sm" className="px-2" asChild>
          <Link href="/cases"><ChevronLeft className="h-4 w-4 mr-1" />All Cases</Link>
        </Button>
      </div>

      {/* Header */}
      <div className="flex flex-col md:flex-row justify-between items-start md:items-end gap-4 mb-6">
        <div>
          <div className="flex items-center gap-2 mb-2 flex-wrap">
            {isCancelled ? (
              <span className="px-2.5 py-1 rounded-full text-xs font-semibold bg-red-100 text-red-800 flex items-center gap-1">
                <XCircle className="h-3 w-3" />Lapsed / Cancelled
              </span>
            ) : (
              <>
                <StageBadge stage={txCase.stage} />
                <HealthBadge healthStatus={(txCase as any).healthStatus ?? "on_track"} />
              </>
            )}
            <span className="text-xs text-muted-foreground capitalize">You: {myRole.replace(/_/g, " ")}</span>
          </div>
          <h1 className={cn("text-2xl md:text-3xl font-display font-bold", isCancelled && "text-muted-foreground")}>
            {txCase.listing?.suburb ?? "Property"}, {txCase.listing?.city ?? ""}
          </h1>
          {txCase.currentOffer && (
            <p className="text-muted-foreground mt-1">
              {fmt(txCase.currentOffer.offerPrice)} · {txCase.listing?.propertyType?.replace(/_/g, " ")}
            </p>
          )}
        </div>
        {txCase.listing && (
          <Button variant="outline" size="sm" asChild>
            <Link href={`/listings/${txCase.listingId}`}><Home className="mr-1.5 h-3.5 w-3.5" />View Listing</Link>
          </Button>
        )}
      </div>

      {/* Cancelled / Lapsed banner */}
      {isCancelled && (
        <div className="mb-6 rounded-xl border-2 border-red-200 bg-red-50 p-5 space-y-2">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <div className="flex items-center gap-2">
              <XCircle className="h-6 w-6 text-red-600 shrink-0" />
              <h2 className="text-lg font-bold text-red-900">OTP Lapsed — Transaction Cancelled</h2>
            </div>
            {/* Archive / Restore action */}
            {isArchived ? (
              <Button
                size="sm"
                variant="outline"
                className="border-red-300 text-red-700 hover:bg-red-100"
                onClick={handleUnarchive}
                disabled={archiving}
              >
                {archiving ? <Loader2 className="h-3.5 w-3.5 animate-spin mr-1.5" /> : <ArchiveRestore className="h-3.5 w-3.5 mr-1.5" />}
                Restore from archive
              </Button>
            ) : (
              <Button
                size="sm"
                variant="outline"
                className="border-red-300 text-red-700 hover:bg-red-100"
                onClick={handleArchive}
                disabled={archiving}
              >
                {archiving ? <Loader2 className="h-3.5 w-3.5 animate-spin mr-1.5" /> : <Archive className="h-3.5 w-3.5 mr-1.5" />}
                Archive this case
              </Button>
            )}
          </div>
          <p className="text-sm text-red-700">
            The suspensive conditions were not fulfilled in time. The OTP has lapsed and this transaction has been cancelled.
            The listing has been returned to the market.
          </p>
          {isArchived && (
            <p className="text-xs text-red-600/70 flex items-center gap-1">
              <Archive className="h-3 w-3" />
              Archived — this case is hidden from your dashboard.
            </p>
          )}
          <div className="grid grid-cols-2 md:grid-cols-3 gap-3 text-sm pt-1">
            <div>
              <p className="text-red-600/70 text-xs">Property</p>
              <p className="font-semibold text-red-900">{txCase.listing?.suburb}, {txCase.listing?.city}</p>
            </div>
            <div>
              <p className="text-red-600/70 text-xs">Lapsed at stage</p>
              <p className="font-semibold text-red-900 capitalize">{txCase.stage?.replace(/_/g, " ")}</p>
            </div>
            <div>
              <p className="text-red-600/70 text-xs">Cancelled</p>
              <p className="font-semibold text-red-900">{relDate(txCase.updatedAt)}</p>
            </div>
          </div>
        </div>
      )}

      {/* Stage tracker */}
      <Card className={cn("mb-4 overflow-hidden", isCancelled && "opacity-70")}>
        <CardContent className="p-5">
          <StageTracker current={txCase.stage} cancelled={isCancelled} />
        </CardContent>
      </Card>

      {/* Suspensive countdown (during signed / bond stages) — hide for cancelled */}
      {!isCancelled && ["signed", "suspensive_conditions", "bond_application"].includes(txCase.stage) && (txCase as any).suspensiveDeadline && (
        <div className="mb-4">
          <SuspensiveCountdown deadline={(txCase as any).suspensiveDeadline} />
        </div>
      )}

      {/* Transfer attorney invite banner — hide for cancelled */}
      {!isCancelled && txCase.stage === "signed" && myRole === "seller" && !txCase.parties?.some((p: any) => p.role === "transfer_attorney") && (
        <div className="mb-4 rounded-lg bg-amber-50 border border-amber-200 p-4 flex items-start gap-3">
          <AlertTriangle className="h-5 w-5 text-amber-600 shrink-0 mt-0.5" />
          <div className="flex-1">
            <p className="font-semibold text-amber-900 text-sm">Invite your transfer attorney</p>
            <p className="text-xs text-amber-700 mt-0.5">The OTP is signed. Add your transfer attorney to begin the transfer process.</p>
          </div>
        </div>
      )}

      {/* Case Closed summary card */}
      {!isCancelled && txCase.stage === "closed" && (
        <div className="mb-6 rounded-xl border-2 border-green-300 bg-green-50 p-6 space-y-3">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="h-6 w-6 text-green-600" />
            <h2 className="text-xl font-bold text-green-900">Transfer Complete — Case Closed</h2>
          </div>
          <div className="grid grid-cols-2 md:grid-cols-3 gap-4 text-sm">
            <div>
              <p className="text-muted-foreground text-xs">Property</p>
              <p className="font-semibold">{txCase.listing?.suburb}, {txCase.listing?.city}</p>
            </div>
            <div>
              <p className="text-muted-foreground text-xs">Sale Price</p>
              <p className="font-semibold text-primary">{txCase.currentOffer ? fmt(txCase.currentOffer.offerPrice) : "—"}</p>
            </div>
            <div>
              <p className="text-muted-foreground text-xs">Closed</p>
              <p className="font-semibold">{relDate(txCase.updatedAt)}</p>
            </div>
          </div>
          <p className="text-xs text-green-700">The property has been registered in the buyer's name. This case is archived.</p>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Main */}
        <div className="lg:col-span-2">
          <Tabs value={activeTab} onValueChange={setActiveTab}>
            <TabsList className="w-full justify-start mb-4 h-auto flex-wrap gap-1">
              <TabsTrigger value="offer">Offer</TabsTrigger>
              <TabsTrigger value="tasks">Tasks</TabsTrigger>
              <TabsTrigger value="bond"><Building2 className="h-3.5 w-3.5 mr-1.5" />Bond</TabsTrigger>
              <TabsTrigger value="clearances"><Waves className="h-3.5 w-3.5 mr-1.5" />Clearances</TabsTrigger>
              <TabsTrigger value="timeline">Timeline</TabsTrigger>
              <TabsTrigger value="documents">Documents</TabsTrigger>
            </TabsList>

            <TabsContent value="offer">
              <Card>
                <CardHeader>
                  <CardTitle className="text-base">Offer to Purchase</CardTitle>
                </CardHeader>
                <CardContent>
                  <OfferPanel txCase={txCase} myRole={myRole} onRefresh={refresh} />
                </CardContent>
              </Card>
            </TabsContent>

            <TabsContent value="tasks">
              <Card>
                <CardHeader><CardTitle className="text-base">Tasks</CardTitle></CardHeader>
                <CardContent>
                  <TasksTab caseId={caseId!} myRole={myRole} parties={txCase.parties} cancelled={isCancelled} />
                </CardContent>
              </Card>
            </TabsContent>

            <TabsContent value="bond">
              <Card>
                <CardHeader><CardTitle className="text-base flex items-center gap-2"><Building2 className="h-4 w-4" />Bond Marketplace</CardTitle></CardHeader>
                <CardContent>
                  <BondMarketplace
                    caseId={caseId!}
                    myRole={myRole}
                    offerPrice={txCase.currentOffer?.offerPrice ?? 0}
                    caseStatus={(txCase as any).status}
                    onRefresh={refresh}
                  />
                </CardContent>
              </Card>
            </TabsContent>

            <TabsContent value="clearances">
              <Card>
                <CardHeader><CardTitle className="text-base">Rates &amp; Levy Clearances</CardTitle></CardHeader>
                <CardContent><ClearancesTab caseId={caseId!} myRole={myRole} /></CardContent>
              </Card>
            </TabsContent>

            <TabsContent value="timeline">
              <Card>
                <CardHeader><CardTitle className="text-base">Audit Timeline</CardTitle></CardHeader>
                <CardContent><TimelineTab caseId={caseId!} /></CardContent>
              </Card>
            </TabsContent>

            <TabsContent value="documents">
              <Card>
                <CardHeader><CardTitle className="text-base">Document Vault</CardTitle></CardHeader>
                <CardContent><DocumentsTab caseId={caseId!} /></CardContent>
              </Card>
            </TabsContent>
          </Tabs>
        </div>

        {/* Sidebar */}
        <div className="space-y-4">
          {/* Parties */}
          <Card>
            <CardHeader><CardTitle className="text-base">Parties</CardTitle></CardHeader>
            <CardContent className="space-y-3">
              {txCase.parties?.map((p: any) => (
                <div key={p.role + (p.userId ?? p.email)} className="flex items-start gap-3">
                  <div className="h-8 w-8 rounded-full bg-muted flex items-center justify-center shrink-0">
                    <User2 className="h-4 w-4 text-muted-foreground" />
                  </div>
                  <div>
                    <p className="font-medium text-sm leading-tight">{p.name}</p>
                    <p className="text-xs text-muted-foreground capitalize">{p.role.replace(/_/g, " ")}</p>
                    <span className={cn(
                      "text-xs px-1.5 py-0.5 rounded",
                      p.status === "active" ? "bg-green-100 text-green-800" : "bg-amber-100 text-amber-800"
                    )}>{p.status}</span>
                  </div>
                </div>
              ))}
              <div className="flex items-start gap-3 rounded-lg border bg-primary/5 p-2">
                <div className="h-8 w-8 rounded-full bg-primary/10 flex items-center justify-center shrink-0">
                  <Building2 className="h-4 w-4 text-primary" />
                </div>
                <div>
                  <p className="font-medium text-sm leading-tight">TransactaHome</p>
                  <p className="text-xs text-muted-foreground">Default bond originator</p>
                </div>
              </div>
              {/* Unfilled professional roles */}
              {["seller", "buyer", "admin"].includes(myRole) && (() => {
                const filledRoles = new Set(txCase.parties?.map((p: any) => p.role) ?? [])
                  const required = [
                  { role: "transfer_attorney", label: "Transfer Attorney" },
                  { role: "bond_attorney", label: "Bond Attorney" },
                    ...((txCase as any).bondOrigination?.originationMode === "human_assisted"
                      ? [{ role: "bond_originator", label: "Human Bond Originator (optional support)" }]
                      : []),
                ]
                return required.filter(r => !filledRoles.has(r.role)).map(r => (
                  <div key={r.role} className="flex items-center gap-3 p-2 rounded-lg border border-dashed border-muted-foreground/30 bg-muted/20">
                    <div className="h-8 w-8 rounded-full border-2 border-dashed border-muted-foreground/30 flex items-center justify-center shrink-0">
                      <UserPlus className="h-3.5 w-3.5 text-muted-foreground/50" />
                    </div>
                    <div className="flex-1 min-w-0">
                      <p className="text-xs text-muted-foreground font-medium">{r.label}</p>
                      <p className="text-[10px] text-muted-foreground/70">Slot unfilled</p>
                    </div>
                  </div>
                ))
              })()}
              <PartyInviteDialog
                caseId={caseId!}
                myRole={myRole}
                allowOriginator={(txCase as any).bondOrigination?.originationMode === "human_assisted"}
                onDone={refresh}
              />
            </CardContent>
          </Card>

          {/* Bond application status */}
          <BondStatusCard
            caseId={caseId!}
            stage={txCase.stage}
            myRole={myRole}
            currentStatus={(txCase as any).bondApplicationStatus ?? "not_started"}
            onDone={refresh}
          />

          {/* Stage info */}
          <Card>
            <CardHeader><CardTitle className="text-base">Stage Progress</CardTitle></CardHeader>
            <CardContent className="space-y-3">
              <div className="text-sm text-muted-foreground">
                Stage {(STAGE_IDX[txCase.stage] ?? 0) + 1} of {STAGES.length}
              </div>
              <div className="h-2 w-full bg-muted rounded-full overflow-hidden">
                <div
                  className="h-full bg-primary rounded-full transition-all"
                  style={{ width: `${(((STAGE_IDX[txCase.stage] ?? 0) + 1) / STAGES.length) * 100}%` }}
                />
              </div>
              {isCancelled ? (
                <div className="rounded-lg border border-red-200 bg-red-50 p-3 text-center space-y-1">
                  <XCircle className="h-5 w-5 text-red-500 mx-auto" />
                  <p className="text-xs text-red-700 font-medium">Case cancelled — no further progression possible.</p>
                </div>
              ) : txCase.stage === "otp_signing" && txCase.currentOffer && ["buyer", "seller"].includes(myRole) ? (
                (() => {
                  const offer = txCase.currentOffer
                  const iHaveSigned =
                    (myRole === "buyer" && offer.status === "signed_buyer") ||
                    (myRole === "seller" && offer.status === "signed_seller")
                  return iHaveSigned ? (
                    <div className="rounded-lg bg-muted/50 p-3 text-sm text-center space-y-1">
                      <CheckCircle2 className="h-5 w-5 text-primary mx-auto" />
                      <p className="text-muted-foreground text-xs">You've signed. Waiting for the other party.</p>
                    </div>
                  ) : (
                    <div className="rounded-lg bg-amber-50 border border-amber-200 p-3 space-y-2">
                      <p className="text-xs font-semibold text-amber-900 flex items-center gap-1.5">
                        <PenLine className="h-3.5 w-3.5" />Signature required
                      </p>
                      <p className="text-xs text-amber-700">Sign the Offer to Purchase to continue.</p>
                      <Button size="sm" className="w-full" asChild>
                        <Link href={`/offers/${offer.id}/sign`}>
                          <PenLine className="mr-1.5 h-3.5 w-3.5" />Sign OTP Now
                        </Link>
                      </Button>
                    </div>
                  )
                })()
              ) : (
                <div className="space-y-2">
                  <ProgressStageButton caseId={caseId!} stage={txCase.stage} myRole={myRole} onDone={refresh} />
                  <DeedsRejectionButton caseId={caseId!} stage={txCase.stage} myRole={myRole} onDone={refresh} />
                </div>
              )}
            </CardContent>
          </Card>

          {/* Issues */}
          <IssuesCard caseId={caseId!} myRole={myRole} />

          {/* Listing summary */}
          {txCase.listing && (
            <Card>
              <CardHeader><CardTitle className="text-base">Property</CardTitle></CardHeader>
              <CardContent className="space-y-2 text-sm">
                <p className="font-semibold">{txCase.listing.suburb}, {txCase.listing.city}</p>
                <p className="text-muted-foreground capitalize">{txCase.listing.propertyType?.replace(/_/g, " ")}</p>
                <div className="flex gap-3 text-xs text-muted-foreground">
                  <span>{txCase.listing.beds} bed</span>
                  <span>{txCase.listing.baths} bath</span>
                  <span>{txCase.listing.garages} garage</span>
                </div>
                <p className="font-bold text-primary">{fmt(txCase.listing.askingPrice ?? 0)}</p>
              </CardContent>
            </Card>
          )}
        </div>
      </div>
    </div>
  )
}

export default function CaseDetail() {
  return (
    <PrivateRoute>
      <CaseDetailContent />
    </PrivateRoute>
  )
}
