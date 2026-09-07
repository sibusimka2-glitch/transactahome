import { useState, useEffect, useCallback } from "react"
import { Link } from "wouter"
import { useAuth } from "@/hooks/use-auth"
import { PrivateRoute } from "@/components/auth/PrivateRoute"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { useToast } from "@/hooks/use-toast"
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import {
  Loader2, AlertTriangle, ShieldAlert, CheckCircle2,
  ArrowRight, Clock, RefreshCw, User, UserX, UserPlus,
  Archive, LockKeyhole, History, ArrowUpDown,
} from "lucide-react"
import { cn } from "@/lib/utils"

// ─── Types ────────────────────────────────────────────────────────────────────
import { Textarea } from "@/components/ui/textarea"

interface OverdueTask {
  taskId: string
  taskTitle: string
  assignedRole: string
  dueDate: string
  daysOverdue: number
  responsiblePartyName: string | null
  responsiblePartyEmail: string | null
}

interface AdminCase {
  id: string

  listingSuburb: string

  listingCoverPhotoUrl: string | null

  offerPrice: number

  status: string

  stage: string

  healthStatus: "on_track" | "at_risk" | "stalled"

  healthResetGraceUntil: string | null

  pendingTaskCount: number

  overdueTasks: OverdueTask[]

  unassignedPros: boolean

  missingRoles: string[]

  bondOrigination: {
    originationMode: "app_led" | "human_assisted"
    escalationStatus: string
    complexityReasons: string[]
  }

  createdAt: string

  updatedAt: string

  pendingRoles: string[]

  pendingInvites: Array<{
    role: string
    name: string | null
    email: string | null
    invitedAt: string | null
    daysPending: number | null
    isStale: boolean
  }>

  oldestPendingInviteAt: string | null
}

interface AdminCasesData {
  cases: AdminCase[]
  summary: { stalled: number; at_risk: number; on_track: number }
}

interface AdminArchive {
  id: string
  caseId: string
  listingSuburb: string
  archivedFor: string
  archivedAt: string
  caseStatus: string
  legalHold: boolean
  retainUntil: string | null
  retentionReason: string | null
  latestChange: string | null
  latestChangeAt: string | null
  changedBy: string | null
}

interface ArchiveRetentionHistoryEntry {
  id: string
  previousLegalHold: boolean
  previousRetainUntil: string | null
  legalHold: boolean
  retainUntil: string | null
  reason: string
  actor: string
  createdAt: string
}
const STAGE_LABELS: Record<string, string> = {
  signed: "Signed",
  suspensive_conditions: "Suspensive Conditions",
  bond_application: "Bond Application",
  attorneys_appointed: "Attorneys Appointed",
  compliance_clearances: "Compliance Clearances",
  lodgement: "Lodgement",
  registration: "Registration",
  closed: "Closed",
}

const ROLE_LABELS: Record<string, string> = {
  seller: "Seller",
  buyer: "Buyer",
  transfer_attorney: "Transfer Attorney",
  bond_attorney: "Bond Attorney",
  bond_originator: "Bond Originator",
  admin: "Admin",
}

function fmt(cents: number) {
  return `R ${(cents / 100).toLocaleString("en-ZA")}`
}

function daysSince(iso: string) {
  return Math.floor((Date.now() - new Date(iso).getTime()) / 86_400_000)
}

function sortByOldestPendingInvite(cases: AdminCase[]) {
  return cases
    .map((adminCase, originalIndex) => ({ adminCase, originalIndex }))
    .sort((a, b) => {
      const aTime = a.adminCase.oldestPendingInviteAt
        ? new Date(a.adminCase.oldestPendingInviteAt).getTime()
        : null
      const bTime = b.adminCase.oldestPendingInviteAt
        ? new Date(b.adminCase.oldestPendingInviteAt).getTime()
        : null

      if (aTime === null && bTime === null) return a.originalIndex - b.originalIndex
      if (aTime === null) return 1
      if (bTime === null) return -1
      return aTime - bTime || a.originalIndex - b.originalIndex
    })
    .map(({ adminCase }) => adminCase)
}

function StageBadge({ stage }: { stage: string }) {
  return (
    <span className="px-2 py-0.5 rounded-full text-xs font-semibold bg-muted text-muted-foreground">
      {STAGE_LABELS[stage] ?? stage}
    </span>
  )
}

function HealthBadge({ status }: { status: string }) {
  if (status === "stalled") {
    return (
      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-semibold bg-red-100 text-red-800">
        <ShieldAlert className="h-3 w-3" /> Stalled
      </span>
    )
  }
  if (status === "at_risk") {
    return (
      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-semibold bg-amber-100 text-amber-800">
        <AlertTriangle className="h-3 w-3" /> At Risk
      </span>
    )
  }
  return (
    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-semibold bg-green-100 text-green-800">
      <CheckCircle2 className="h-3 w-3" /> On Track
    </span>
  )
}

function EscalationGraceBadge({ graceUntil, caseId }: { graceUntil: string | null; caseId: string }) {
  if (!graceUntil) return null

  const expiry = new Date(graceUntil)
  if (Number.isNaN(expiry.getTime()) || expiry.getTime() <= Date.now()) return null

  return (
    <span
      className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-semibold bg-sky-100 text-sky-800"
      data-testid={`status-escalation-grace-${caseId}`}
      title={`Automatic escalation resumes ${expiry.toLocaleString("en-ZA")}`}
    >
      <LockKeyhole className="h-3 w-3" />
      Protected until {expiry.toLocaleString("en-ZA", { dateStyle: "medium", timeStyle: "short" })}
    </span>
  )
}

// ─── Summary stat cards ───────────────────────────────────────────────────────

function SummaryCards({ summary }: { summary: AdminCasesData["summary"] }) {
  return (
    <div className="grid grid-cols-3 gap-4 mb-8">
      <Card className="border-red-200">
        <CardContent className="pt-6">
          <div className="text-3xl font-bold text-red-600">{summary.stalled}</div>
          <p className="text-sm text-muted-foreground mt-1 flex items-center gap-1">
            <ShieldAlert className="h-3.5 w-3.5 text-red-500" /> Stalled cases
          </p>
        </CardContent>
      </Card>
      <Card className="border-amber-200">
        <CardContent className="pt-6">
          <div className="text-3xl font-bold text-amber-600">{summary.at_risk}</div>
          <p className="text-sm text-muted-foreground mt-1 flex items-center gap-1">
            <AlertTriangle className="h-3.5 w-3.5 text-amber-500" /> At-risk cases
          </p>
        </CardContent>
      </Card>
      <Card className="border-green-200">
        <CardContent className="pt-6">
          <div className="text-3xl font-bold text-green-600">{summary.on_track}</div>
          <p className="text-sm text-muted-foreground mt-1 flex items-center gap-1">
            <CheckCircle2 className="h-3.5 w-3.5 text-green-500" /> On-track cases
          </p>
        </CardContent>
      </Card>
    </div>
  )
}

// ─── Overdue task detail ──────────────────────────────────────────────────────

function OverdueTaskRow({ task }: { task: OverdueTask }) {
  return (
    <div className="flex items-start gap-2 py-1.5 border-t first:border-t-0">
      <Clock className="h-3.5 w-3.5 text-red-500 shrink-0 mt-0.5" />
      <div className="flex-1 min-w-0">
        <p className="text-xs font-medium truncate">{task.taskTitle}</p>
        <div className="flex items-center gap-2 flex-wrap">
          <span className="text-[10px] text-red-600 font-semibold">
            {task.daysOverdue === 0 ? "Due today" : `${task.daysOverdue}d overdue`}
          </span>
          <span className="text-[10px] text-muted-foreground flex items-center gap-0.5">
            <User className="h-2.5 w-2.5" />
            {task.responsiblePartyName
              ? `${task.responsiblePartyName} (${ROLE_LABELS[task.assignedRole] ?? task.assignedRole})`
              : (ROLE_LABELS[task.assignedRole] ?? task.assignedRole) + " — not yet assigned"}
          </span>
        </div>
      </div>
    </div>
  )
}

// ─── Unassigned professionals section ────────────────────────────────────────

const MISSING_ROLE_LABELS: Record<string, string> = {
  transfer_attorney: "Transfer Attorney",
  bond_attorney: "Bond Attorney",
  bond_originator: "Human Bond Originator",
}

// Dialog that lets an admin invite a professional for a specific role on a case.
function InvitePartyDialog({
  caseId,
  role,
  onSuccess,
}: {
  caseId: string
  role: string
  onSuccess: () => void
}) {
  const { toast } = useToast()
  const [open, setOpen] = useState(false)
  const [name, setName] = useState("")
  const [email, setEmail] = useState("")
  const [submitting, setSubmitting] = useState(false)

  async function handleInvite() {
    if (!email.trim()) {
      toast({ variant: "destructive", title: "Email is required" })
      return
    }
    setSubmitting(true)
    try {
      const token = localStorage.getItem("transactahome_token")
      const res = await fetch(`/api/cases/${caseId}/parties`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ email: email.trim(), role, name: name.trim() || undefined }),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error ?? "Failed to invite professional")
      toast({ title: "Professional invited", description: data.message })
      setOpen(false)
      setName("")
      setEmail("")
      onSuccess()
    } catch (err: any) {
      toast({ variant: "destructive", title: "Invite failed", description: err.message })
    } finally {
      setSubmitting(false)
    }
  }

  const roleLabel = MISSING_ROLE_LABELS[role] ?? role

  return (
    <>
      <Button
        size="sm"
        variant="outline"
        className="h-7 text-xs border-orange-300 text-orange-700 hover:bg-orange-50"
        onClick={() => setOpen(true)}
      >
        <UserPlus className="h-3 w-3 mr-1" />
        Invite {roleLabel}
      </Button>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Invite {roleLabel}</DialogTitle>
          </DialogHeader>
          <div className="space-y-4 py-2">
            <div className="space-y-1.5">
              <Label htmlFor="invite-name">Full name <span className="text-muted-foreground font-normal">(optional)</span></Label>
              <Input
                id="invite-name"
                placeholder="Jane Smith"
                value={name}
                onChange={e => setName(e.target.value)}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="invite-email">Email address</Label>
              <Input
                id="invite-email"
                type="email"
                placeholder="attorney@lawfirm.co.za"
                value={email}
                onChange={e => setEmail(e.target.value)}
                onKeyDown={e => e.key === "Enter" && handleInvite()}
              />
              <p className="text-xs text-muted-foreground">
                If they are already registered, they will be added immediately. Otherwise an invitation placeholder is created.
              </p>
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setOpen(false)} disabled={submitting}>
              Cancel
            </Button>
            <Button onClick={handleInvite} disabled={submitting}>
              {submitting ? <Loader2 className="h-4 w-4 animate-spin mr-1" /> : <UserPlus className="h-4 w-4 mr-1" />}
              Invite
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  )
}

function UnassignedProsSection({
  cases,
  onInviteSuccess,
}: {
  cases: AdminCase[]
  onInviteSuccess: () => void
}) {
  const unassigned = cases.filter(c => c.unassignedPros)
  if (unassigned.length === 0) return null

  return (
    <div className="mb-8">
      <h2 className="text-sm font-semibold text-muted-foreground uppercase tracking-wider mb-3 flex items-center gap-2">
        <UserX className="h-4 w-4 text-orange-500" />
        Unassigned Professionals
        <span className="ml-1 font-bold text-foreground">{unassigned.length}</span>
      </h2>
      <div className="space-y-3">
        {unassigned.map(c => (
          <Card key={c.id} className="border-orange-200 bg-orange-50/30 transition-colors">
            <CardContent className="pt-4 pb-4">
              <div className="flex items-start gap-4">
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-2 flex-wrap mb-1">
                    <span className="font-semibold text-sm">{c.listingSuburb}</span>
                    <StageBadge stage={c.stage} />
                    <span className={cn(
                      "px-2 py-0.5 rounded-full text-xs font-semibold",
                      c.bondOrigination.originationMode === "app_led"
                        ? "bg-blue-100 text-blue-800"
                        : "bg-violet-100 text-violet-800",
                    )}>
                      {c.bondOrigination.originationMode === "app_led" ? "TransactaHome originated" : "Human assistance required"}
                    </span>
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-semibold bg-orange-100 text-orange-800">
                      <UserX className="h-3 w-3" />
                      {c.missingRoles.length > 0 ? "Unassigned" : "Pending"}
                    </span>
                  </div>
                  <p className="text-xs text-muted-foreground mb-2">
                    {fmt(c.offerPrice)} · Opened {daysSince(c.createdAt)}d ago
                  </p>
                  <div className="rounded-md border border-orange-200 bg-white/70 px-3 py-2 space-y-2">
                    {c.missingRoles.map(role => (
                      <div key={role} className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2 text-xs">
                          <User className="h-3 w-3 text-orange-500 shrink-0" />
                          <span className="text-orange-700 font-medium">
                            {MISSING_ROLE_LABELS[role] ?? role} not yet assigned
                          </span>
                        </div>
                        <InvitePartyDialog
                          caseId={c.id}
                          role={role}
                          onSuccess={onInviteSuccess}
                        />
                      </div>
                    ))}
                    {c.pendingInvites.map(invite => (
                      <div
                        key={invite.role}
                        className={cn(
                          "flex items-center justify-between gap-2 rounded-md",
                          invite.isStale && "border border-red-200 bg-red-50 px-2 py-2",
                        )}
                        data-testid={invite.isStale ? `stale-invite-${c.id}-${invite.role}` : undefined}
                      >
                        <div className="flex items-start gap-2 text-xs min-w-0">
                          {invite.isStale
                            ? <AlertTriangle className="h-3.5 w-3.5 text-red-600 shrink-0" />
                            : <Clock className="h-3 w-3 text-amber-500 shrink-0" />}
                          <div className="min-w-0">
                            <p className={cn("font-medium", invite.isStale ? "text-red-800" : "text-amber-700")}>
                              {invite.isStale ? "Follow up: " : ""}
                              {MISSING_ROLE_LABELS[invite.role] ?? invite.role}
                              {invite.isStale ? ` invite for ${c.listingSuburb} is stale` : ""}
                            </p>
                            <p className="text-muted-foreground truncate">
                              {invite.name || invite.email || "Invitee details unavailable"}
                              {invite.name && invite.email ? ` · ${invite.email}` : ""}
                            </p>
                          </div>
                        </div>
                        <span className={cn(
                          "inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-semibold",
                          invite.isStale ? "bg-red-100 text-red-800" : "bg-amber-100 text-amber-800",
                        )}>
                          {invite.daysPending !== null ? `Pending ${invite.daysPending}d` : "Pending"}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
                <div className="flex flex-col items-end gap-2 shrink-0">
                  <Button variant="ghost" size="sm" asChild>
                    <Link href={`/cases/${c.id}`}>
                      <ArrowRight className="h-4 w-4" />
                    </Link>
                  </Button>
                </div>
              </div>
            </CardContent>
          </Card>
        ))}
      </div>
    </div>
  )
}

// ─── Case group section ───────────────────────────────────────────────────────

function CaseGroup({
  title,
  icon,
  cases,
  onResetHealth,
  resetting,
  onResolveEscalation,
  resolving,
}: {
  title: string
  icon: React.ReactNode
  cases: AdminCase[]
  onResetHealth: (caseId: string) => void
  resetting: string | null
  onResolveEscalation: (caseId: string, note: string) => Promise<boolean>
  resolving: string | null
}) {
  if (cases.length === 0) return null

  return (
    <div className="mb-8">
      <h2 className="text-sm font-semibold text-muted-foreground uppercase tracking-wider mb-3 flex items-center gap-2">
        {icon}
        {title}
        <span className="ml-1 font-bold text-foreground">{cases.length}</span>
      </h2>
      <div className="space-y-3">
        {cases.map(c => (
          <Card key={c.id} className={cn(
            "transition-colors",
            c.healthStatus === "stalled" && "border-red-200 bg-red-50/30",
            c.healthStatus === "at_risk" && "border-amber-200 bg-amber-50/20",
          )}>
            <CardContent className="pt-4 pb-4">
              <div className="flex items-start gap-4">
                {/* Left: case info */}
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-2 flex-wrap mb-1">
                    <span className="font-semibold text-sm">{c.listingSuburb}</span>
                    <StageBadge stage={c.stage} />
                    <HealthBadge status={c.healthStatus} />
                    <EscalationGraceBadge graceUntil={c.healthResetGraceUntil} caseId={c.id} />
                    <span className={cn(
                      "px-2 py-0.5 rounded-full text-xs font-semibold",
                      c.bondOrigination.originationMode === "app_led"
                        ? "bg-blue-100 text-blue-800"
                        : "bg-violet-100 text-violet-800",
                    )}>
                      {c.bondOrigination.originationMode === "app_led" ? "TransactaHome originated" : "Human-assisted bond"}
                    </span>
                  </div>
                  <p className="text-xs text-muted-foreground mb-2">{fmt(c.offerPrice)}</p>

                  {/* Overdue tasks */}
                  {c.overdueTasks.length > 0 ? (
                    <div className="rounded-md border bg-white/70 px-3 py-2 space-y-0">
                      {c.overdueTasks.map(t => (
                        <OverdueTaskRow key={t.taskId} task={t} />
                      ))}
                    </div>
                  ) : (
                    <p className="text-xs text-muted-foreground italic">
                      No overdue tasks — health status was set by a previous escalation.
                    </p>
                  )}
                </div>

                {/* Right: actions */}
                <div className="flex flex-col items-end gap-2 shrink-0">
                  <Button variant="ghost" size="sm" asChild>
                    <Link href={`/cases/${c.id}`}>
                      <ArrowRight className="h-4 w-4" />
                    </Link>
                  </Button>
                  {c.healthStatus !== "on_track" && (
                    <Button
                      variant="outline"
                      size="sm"
                      className="text-xs h-7"
                      disabled={resetting === c.id}
                      onClick={() => onResetHealth(c.id)}
                    >
                      {resetting === c.id ? (
                        <Loader2 className="h-3 w-3 animate-spin mr-1" />
                      ) : (
                        <RefreshCw className="h-3 w-3 mr-1" />
                      )}
                      Reset to on-track
                    </Button>
                  )}
                  {c.bondOrigination.originationMode === "human_assisted"
                    && ["requested", "assigned"].includes(c.bondOrigination.escalationStatus) && (
                    <ResolveEscalationDialog
                      caseId={c.id}
                      resolving={resolving === c.id}
                      onResolve={onResolveEscalation}
                    />
                  )}
                </div>
              </div>
            </CardContent>
          </Card>
        ))}
      </div>
    </div>
  )
}

function ResolveEscalationDialog({
  caseId,
  resolving,
  onResolve,
}: {
  caseId: string
  resolving: boolean
  onResolve: (caseId: string, note: string) => Promise<boolean>
}) {
  const [open, setOpen] = useState(false)
  const [note, setNote] = useState("")

  const submit = async () => {
    if (await onResolve(caseId, note)) {
      setOpen(false)
      setNote("")
    }
  }

  return (
    <>
      <Button variant="outline" size="sm" className="text-xs h-7" onClick={() => setOpen(true)}>
        <CheckCircle2 className="h-3 w-3 mr-1" />
        Resolve assistance
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Return to TransactaHome processing</DialogTitle>
          </DialogHeader>
          <div className="space-y-2">
            <Label htmlFor={`resolution-note-${caseId}`}>Resolution note</Label>
            <Textarea
              id={`resolution-note-${caseId}`}
              value={note}
              onChange={event => setNote(event.target.value)}
              maxLength={2000}
              placeholder="Describe how the escalation was resolved."
            />
            <p className="text-xs text-muted-foreground">
              This closes bond-originator access and outstanding originator tasks.
            </p>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setOpen(false)} disabled={resolving}>Cancel</Button>
            <Button onClick={submit} disabled={resolving || !note.trim()}>
              {resolving && <Loader2 className="h-4 w-4 animate-spin mr-2" />}
              Resolve and return
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  )
}

function ArchiveRetentionSection() {
  const [archives, setArchives] = useState<AdminArchive[]>([])
  const [loading, setLoading] = useState(true)
  const [editing, setEditing] = useState<AdminArchive | null>(null)
  const [legalHold, setLegalHold] = useState(false)
  const [retainUntil, setRetainUntil] = useState("")
  const [reason, setReason] = useState("")
  const [saving, setSaving] = useState(false)
  const [historyArchive, setHistoryArchive] = useState<AdminArchive | null>(null)
  const [history, setHistory] = useState<ArchiveRetentionHistoryEntry[]>([])
  const [historyLoading, setHistoryLoading] = useState(false)
  const { toast } = useToast()

  const loadArchives = useCallback(async () => {
    try {
      const token = localStorage.getItem("transactahome_token")
      const res = await fetch("/api/admin/case-archives", {
        headers: { Authorization: `Bearer ${token}` },
      })
      if (!res.ok) throw new Error(await res.text())
      const body = await res.json()
      setArchives(body.archives)
    } catch (err: any) {
      toast({ title: "Failed to load archived cases", description: err.message, variant: "destructive" })
    } finally {
      setLoading(false)
    }
  }, [toast])

  useEffect(() => { loadArchives() }, [loadArchives])

  const openEditor = (archive: AdminArchive) => {
    setEditing(archive)
    setLegalHold(archive.legalHold)
    setRetainUntil(archive.retainUntil ? new Date(archive.retainUntil).toISOString().slice(0, 16) : "")
    setReason(archive.retentionReason ?? "")
  }

  const save = async () => {
    if (!editing || reason.trim().length < 3) return
    setSaving(true)
    try {
      const token = localStorage.getItem("transactahome_token")
      const res = await fetch(`/api/admin/case-archives/${editing.id}/retention`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({
          legalHold,
          retainUntil: retainUntil ? new Date(retainUntil).toISOString() : null,
          reason: reason.trim(),
        }),
      })
      if (!res.ok) throw new Error(await res.text())
      toast({ title: "Retention safeguard updated", description: "The change was recorded in the case audit trail." })
      setEditing(null)
      await loadArchives()
    } catch (err: any) {
      toast({ title: "Update failed", description: err.message, variant: "destructive" })
    } finally {
      setSaving(false)
    }
  }

  const openHistory = async (archive: AdminArchive) => {
    setHistoryArchive(archive)
    setHistory([])
    setHistoryLoading(true)
    try {
      const token = localStorage.getItem("transactahome_token")
      const res = await fetch(`/api/admin/case-archives/${archive.id}/retention-history`, {
        headers: { Authorization: `Bearer ${token}` },
      })
      if (!res.ok) throw new Error(await res.text())
      const body = await res.json()
      setHistory(body.history)
    } catch (err: any) {
      toast({ title: "Failed to load safeguard history", description: err.message, variant: "destructive" })
      setHistoryArchive(null)
    } finally {
      setHistoryLoading(false)
    }
  }

  const safeguardSummary = (legalHold: boolean, retainedUntil: string | null) => {
    const safeguards: string[] = []
    if (legalHold) safeguards.push("Legal hold")
    if (retainedUntil) safeguards.push(`Retain until ${new Date(retainedUntil).toLocaleString("en-ZA")}`)
    return safeguards.length > 0 ? safeguards.join(" · ") : "No safeguard"
  }

  return (
    <section className="mt-10 border-t pt-8">
      <div className="flex items-start justify-between gap-4 mb-4">
        <div>
          <h2 className="text-xl font-display font-bold flex items-center gap-2">
            <Archive className="h-5 w-5" /> Archive retention
          </h2>
          <p className="text-sm text-muted-foreground mt-1">
            Protect archived case records from automatic cleanup and review the latest recorded change.
          </p>
        </div>
        <Button variant="outline" size="sm" onClick={loadArchives} disabled={loading}>
          <RefreshCw className={cn("h-3.5 w-3.5 mr-1", loading && "animate-spin")} /> Refresh
        </Button>
      </div>

      {loading ? (
        <div className="flex justify-center py-8"><Loader2 className="h-6 w-6 animate-spin text-primary" /></div>
      ) : archives.length === 0 ? (
        <p className="text-sm text-muted-foreground rounded-lg border p-5">No archived case records.</p>
      ) : (
        <div className="space-y-3">
          {archives.map(archive => (
            <Card key={archive.id}>
              <CardContent className="py-4 flex flex-col sm:flex-row sm:items-center gap-4">
                <div className="flex-1 min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="font-semibold">{archive.listingSuburb}</p>
                    {archive.legalHold && (
                      <span className="inline-flex items-center gap-1 rounded-full bg-red-100 text-red-800 px-2 py-0.5 text-xs font-semibold">
                        <LockKeyhole className="h-3 w-3" /> Legal hold
                      </span>
                    )}
                    {archive.retainUntil && (
                      <span className="rounded-full bg-amber-100 text-amber-800 px-2 py-0.5 text-xs font-semibold">
                        Retain until {new Date(archive.retainUntil).toLocaleDateString("en-ZA")}
                      </span>
                    )}
                  </div>
                  <p className="text-xs text-muted-foreground mt-1">
                    Archived for {archive.archivedFor} on {new Date(archive.archivedAt).toLocaleDateString("en-ZA")}
                  </p>
                  {archive.retentionReason && <p className="text-sm mt-2">{archive.retentionReason}</p>}
                  {archive.latestChangeAt && (
                    <div className="mt-2 rounded-md bg-muted/60 px-3 py-2">
                      <p className="text-xs font-medium">Latest audit entry</p>
                      {archive.latestChange && <p className="text-xs text-muted-foreground mt-0.5">{archive.latestChange}</p>}
                      <p className="text-[11px] text-muted-foreground mt-1">
                        {new Date(archive.latestChangeAt).toLocaleString("en-ZA")}
                        {archive.changedBy ? ` by ${archive.changedBy}` : ""}
                      </p>
                    </div>
                  )}
                </div>
                <div className="flex flex-wrap gap-2">
                  <Button variant="outline" size="sm" onClick={() => openHistory(archive)}>
                    <History className="h-3.5 w-3.5 mr-1.5" /> View history
                  </Button>
                  <Button variant="outline" size="sm" onClick={() => openEditor(archive)}>Manage safeguards</Button>
                </div>
              </CardContent>
            </Card>
          ))}
        </div>
      )}

      <Dialog open={!!editing} onOpenChange={open => !open && setEditing(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Manage archive retention</DialogTitle>
          </DialogHeader>
          <div className="space-y-4 py-2">
            <div className="flex items-center justify-between rounded-lg border p-3">
              <div>
                <Label>Legal hold</Label>
                <p className="text-xs text-muted-foreground">Prevents automatic cleanup indefinitely.</p>
              </div>
              <Button variant={legalHold ? "destructive" : "outline"} size="sm" onClick={() => setLegalHold(value => !value)}>
                {legalHold ? "Release hold" : "Place hold"}
              </Button>
            </div>
            <div className="space-y-2">
              <Label htmlFor="retain-until">Retain until</Label>
              <Input id="retain-until" type="datetime-local" value={retainUntil} onChange={event => setRetainUntil(event.target.value)} />
              <p className="text-xs text-muted-foreground">Leave blank to clear the explicit retention date.</p>
            </div>
            <div className="space-y-2">
              <Label htmlFor="retention-reason">Reason for change</Label>
              <Input id="retention-reason" value={reason} maxLength={500} onChange={event => setReason(event.target.value)} placeholder="e.g. Litigation review in progress" />
              <p className="text-xs text-muted-foreground">Required and recorded in the case audit trail.</p>
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setEditing(null)}>Cancel</Button>
            <Button onClick={save} disabled={saving || reason.trim().length < 3}>
              {saving && <Loader2 className="h-4 w-4 animate-spin mr-2" />} Save safeguards
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={!!historyArchive} onOpenChange={open => !open && setHistoryArchive(null)}>
        <DialogContent className="max-w-2xl max-h-[85vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Retention history · {historyArchive?.listingSuburb}</DialogTitle>
          </DialogHeader>
          {historyLoading ? (
            <div className="flex justify-center py-10">
              <Loader2 className="h-6 w-6 animate-spin text-primary" />
            </div>
          ) : history.length === 0 ? (
            <p className="rounded-lg border p-5 text-sm text-muted-foreground">
              No safeguard changes have been recorded for this archive.
            </p>
          ) : (
            <ol className="relative ml-2 border-l space-y-6 py-2">
              {history.map(entry => (
                <li key={entry.id} className="ml-5">
                  <span className="absolute -left-1.5 mt-1.5 h-3 w-3 rounded-full border-2 border-background bg-primary" />
                  <p className="text-xs text-muted-foreground">
                    {new Date(entry.createdAt).toLocaleString("en-ZA")} · {entry.actor}
                  </p>
                  <div className="mt-2 grid gap-2 sm:grid-cols-[1fr_auto_1fr] sm:items-center">
                    <div className="rounded-md border bg-muted/40 p-3">
                      <p className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">Before</p>
                      <p className="mt-1 text-sm">{safeguardSummary(entry.previousLegalHold, entry.previousRetainUntil)}</p>
                    </div>
                    <ArrowRight className="hidden h-4 w-4 text-muted-foreground sm:block" aria-hidden="true" />
                    <div className="rounded-md border bg-muted/40 p-3">
                      <p className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">After</p>
                      <p className="mt-1 text-sm">{safeguardSummary(entry.legalHold, entry.retainUntil)}</p>
                    </div>
                  </div>
                  <p className="mt-2 text-sm"><span className="font-medium">Reason:</span> {entry.reason}</p>
                </li>
              ))}
            </ol>
          )}
        </DialogContent>
      </Dialog>
    </section>
  )
}

// ─── Main page content ─────────────────────────────────────────────────────────

function AdminCasesContent() {
  const [data, setData] = useState<AdminCasesData | null>(null)
  const [loading, setLoading] = useState(true)
  const [resetting, setResetting] = useState<string | null>(null)
  const [chaserRunning, setChaserRunning] = useState(false)
  const [resolving, setResolving] = useState<string | null>(null)
  const [filter, setFilter] = useState<"all" | "stalled" | "at_risk" | "on_track">("all")
  const [oldestInvitesFirst, setOldestInvitesFirst] = useState(false)
  const { toast } = useToast()

  const fetchData = useCallback(async () => {
    setLoading(true)
    try {
      const token = localStorage.getItem("transactahome_token")
      const res = await fetch("/api/admin/cases", {
        headers: { Authorization: `Bearer ${token}` },
      })
      if (!res.ok) throw new Error(await res.text())
      setData(await res.json())
    } catch (err: any) {
      toast({ title: "Failed to load cases", description: err.message, variant: "destructive" })
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => { fetchData() }, [fetchData])

  const handleRunChaser = async () => {
    setChaserRunning(true)
    try {
      const token = localStorage.getItem("transactahome_token")
      const res = await fetch("/api/admin/escalation-chaser", {
        method: "POST",
        headers: { Authorization: `Bearer ${token}` },
      })
      if (!res.ok) throw new Error(await res.text())
      const result = await res.json()
      const { newlyStalled, newlyAtRisk } = result.summary
      const parts: string[] = []
      if (newlyStalled > 0) parts.push(`${newlyStalled} newly stalled`)
      if (newlyAtRisk > 0) parts.push(`${newlyAtRisk} newly at-risk`)
      toast({
        title: "Escalation chaser complete",
        description: parts.length > 0
          ? `Updated: ${parts.join(", ")}.`
          : "No health-status changes — all cases already current.",
      })
      await fetchData()
    } catch (err: any) {
      toast({ title: "Chaser failed", description: err.message, variant: "destructive" })
    } finally {
      setChaserRunning(false)
    }
  }

  const handleResetHealth = async (caseId: string) => {
    setResetting(caseId)
    try {
      const token = localStorage.getItem("transactahome_token")
      const res = await fetch(`/api/admin/cases/${caseId}/health`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ healthStatus: "on_track" }),
      })
      if (!res.ok) throw new Error(await res.text())
      toast({ title: "Health status reset", description: "Case marked as on-track." })
      await fetchData()
    } catch (err: any) {
      toast({ title: "Reset failed", description: err.message, variant: "destructive" })
    } finally {
      setResetting(null)
    }
  }

  const handleResolveEscalation = async (caseId: string, note: string) => {
    setResolving(caseId)
    try {
      const token = localStorage.getItem("transactahome_token")
      const res = await fetch(`/api/cases/${caseId}/bond/resolve-escalation`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ note }),
      })
      const result = await res.json()
      if (!res.ok) throw new Error(result.error ?? "Failed to resolve assistance")
      toast({ title: "Human assistance resolved", description: result.message })
      await fetchData()
      return true
    } catch (err: any) {
      toast({ title: "Resolution failed", description: err.message, variant: "destructive" })
      return false
    } finally {
      setResolving(null)
    }
  }

  if (loading) {
    return (
      <div className="flex justify-center py-20">
        <Loader2 className="h-8 w-8 animate-spin text-primary" />
      </div>
    )
  }

  if (!data) return null

  const { cases, summary } = data

  const unassignedCount = cases.filter(c => c.unassignedPros).length
  const orderedCases = oldestInvitesFirst ? sortByOldestPendingInvite(cases) : cases
  const filtered = filter === "all" ? orderedCases : orderedCases.filter(c => c.healthStatus === filter)
  const stalled = filtered.filter(c => c.healthStatus === "stalled")
  const atRisk = filtered.filter(c => c.healthStatus === "at_risk")
  const onTrack = filtered.filter(c => c.healthStatus === "on_track")

  return (
    <div className="container py-8 max-w-4xl">
      {/* Header */}
      <div className="mb-8">
        <div className="flex items-center gap-2 mb-1">
          <ShieldAlert className="h-5 w-5 text-red-600" />
          <span className="text-sm font-medium text-red-600">Admin</span>
        </div>
        <div className="flex items-start justify-between gap-4">
          <div>
            <h1 className="text-3xl font-display font-bold">Case Health Overview</h1>
            <p className="text-muted-foreground mt-1">
              Monitor stalled and at-risk transactions across all active cases.
            </p>
          </div>
          <Button
            onClick={handleRunChaser}
            disabled={chaserRunning || loading}
            className="shrink-0"
          >
            {chaserRunning ? (
              <Loader2 className="h-4 w-4 animate-spin mr-2" />
            ) : (
              <RefreshCw className="h-4 w-4 mr-2" />
            )}
            Run escalation chaser now
          </Button>
        </div>
      </div>

      {/* Summary cards */}
      <SummaryCards summary={summary} />

      {/* Unassigned professionals alert */}
      {unassignedCount > 0 && (
        <div className="mb-6 flex items-center gap-3 rounded-lg border border-orange-200 bg-orange-50 px-4 py-3">
          <UserX className="h-5 w-5 text-orange-500 shrink-0" />
          <p className="text-sm text-orange-800">
            <span className="font-semibold">{unassignedCount} active {unassignedCount === 1 ? "case" : "cases"}</span>{" "}
            {unassignedCount === 1 ? "has" : "have"} no transfer or bond attorney assigned yet. Tasks won't be generated until professionals are appointed.
          </p>
        </div>
      )}

      {/* Filter tabs */}
      <div className="flex gap-2 mb-6 flex-wrap">
        {(["all", "stalled", "at_risk", "on_track"] as const).map(f => (
          <button
            key={f}
            onClick={() => setFilter(f)}
            className={cn(
              "px-3 py-1.5 rounded-full text-xs font-semibold border transition-colors",
              filter === f
                ? "bg-primary text-primary-foreground border-primary"
                : "bg-background border-border text-muted-foreground hover:border-primary"
            )}
          >
            {f === "all" ? "All cases" : f === "at_risk" ? "At Risk" : f === "on_track" ? "On Track" : "Stalled"}
            {" "}
            <span className={cn("opacity-70", filter === f && "opacity-100")}>
              ({f === "all" ? cases.length : cases.filter(c => c.healthStatus === f).length})
            </span>
          </button>
        ))}
        <Button
          variant={oldestInvitesFirst ? "default" : "outline"}
          size="sm"
          className="h-7 text-xs"
          aria-pressed={oldestInvitesFirst}
          onClick={() => setOldestInvitesFirst(current => !current)}
        >
          <ArrowUpDown className="h-3 w-3 mr-1" />
          Oldest pending invites first
        </Button>
        <Button
          variant="outline"
          size="sm"
          className="ml-auto h-7 text-xs"
          onClick={fetchData}
          disabled={loading}
        >
          <RefreshCw className={cn("h-3 w-3 mr-1", loading && "animate-spin")} />
          Refresh
        </Button>
      </div>

      {/* Unassigned professionals section — always shown regardless of filter */}
      <UnassignedProsSection cases={orderedCases} onInviteSuccess={fetchData} />

      {/* Case groups */}
      {filtered.length === 0 ? (
        <div className="text-center py-16 text-muted-foreground">
          <CheckCircle2 className="h-12 w-12 mx-auto mb-3 opacity-30" />
          <p className="text-sm">No cases in this category.</p>
        </div>
      ) : (
        <>
          <CaseGroup
            title="Stalled"
            icon={<ShieldAlert className="h-4 w-4 text-red-500" />}
            cases={stalled}
            onResetHealth={handleResetHealth}
            resetting={resetting}
            onResolveEscalation={handleResolveEscalation}
            resolving={resolving}
          />
          <CaseGroup
            title="At Risk"
            icon={<AlertTriangle className="h-4 w-4 text-amber-500" />}
            cases={atRisk}
            onResetHealth={handleResetHealth}
            resetting={resetting}
            onResolveEscalation={handleResolveEscalation}
            resolving={resolving}
          />
          <CaseGroup
            title="On Track"
            icon={<CheckCircle2 className="h-4 w-4 text-green-500" />}
            cases={onTrack}
            onResetHealth={handleResetHealth}
            resetting={resetting}
            onResolveEscalation={handleResolveEscalation}
            resolving={resolving}
          />
        </>
      )}
      <ArchiveRetentionSection />
    </div>
  )
}

export default function AdminCases() {
  return (
    <PrivateRoute allowedRoles={["admin"]} wrongRoleMessage="This page is for admins only.">
      <AdminCasesContent />
    </PrivateRoute>
  )
}
