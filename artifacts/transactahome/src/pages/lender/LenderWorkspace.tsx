/**
 * LenderWorkspace — the bank consultant's queue for portal-managed bond
 * applications. Work each application through the assessment stages (the buyer
 * is advised at every step), answer buyer questions, and issue the decision.
 */
import { useState } from "react"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import {
  Loader2, Landmark, MessageSquare, CheckCircle2, XCircle, ChevronRight, Send,
} from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Badge } from "@/components/ui/badge"
import { cn } from "@/lib/utils"

interface QueueApplication {
  offerId: string
  applicationId: string
  caseId: string
  status: string
  progressStage: string
  progressLabel: string
  routedAt: string
  caseStatus: string
  buyerName: string
  area: string
  loanAmount: number
  depositAmount: number
  propertyValue: number
  incomeMonthly: number
  expensesMonthly: number
  employmentType: string
  employmentDurationMonths: number
  termMonths: number
  decidedRate: number | null
  declineReason: string | null
}

interface LenderQueue {
  bankName: string
  lenderCode: string
  applications: QueueApplication[]
}

const WORKABLE_STAGES = [
  { key: "in_assessment", label: "Start assessment" },
  { key: "credit_check", label: "Run credit check" },
  { key: "valuation", label: "Order valuation" },
] as const

function headers(json = true): HeadersInit {
  const token = localStorage.getItem("transactahome_token")
  return { ...(json ? { "Content-Type": "application/json" } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}) }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(path, { ...init, headers: { ...headers(), ...init?.headers } })
  if (!response.ok) {
    const body = await response.json().catch(() => ({}))
    throw new Error(body.error ?? `Request failed (${response.status})`)
  }
  return response.json() as Promise<T>
}

const ZAR = (cents: number) =>
  `R${Math.round(cents / 100).toLocaleString("en-ZA")}`

export default function LenderWorkspace() {
  const queryClient = useQueryClient()
  const [selectedId, setSelectedId] = useState<string | null>(null)

  const { data: queue, isLoading, isError, error } = useQuery<LenderQueue>({
    queryKey: ["/api/lender/queue"],
    queryFn: () => request<LenderQueue>("/api/lender/queue"),
    refetchInterval: 15000,
  })

  const invalidate = () => void queryClient.invalidateQueries({ queryKey: ["/api/lender/queue"] })

  const progress = useMutation({
    mutationFn: ({ applicationId, stage }: { applicationId: string; stage: string }) =>
      request(`/api/lender/applications/${applicationId}/progress`, {
        method: "PATCH", body: JSON.stringify({ stage }),
      }),
    onSuccess: invalidate,
  })

  if (isLoading) return <div className="container py-16 flex justify-center"><Loader2 className="h-6 w-6 animate-spin text-muted-foreground" /></div>
  if (isError) {
    return (
      <div className="container py-16 text-center text-muted-foreground">
        {(error as Error)?.message ?? "This account has no lender workspace."}
      </div>
    )
  }

  const applications = queue?.applications ?? []
  const pending = applications.filter(application => application.status === "pending")
  const decided = applications.filter(application => application.status !== "pending")
  const selected = applications.find(application => application.applicationId === selectedId) ?? null

  return (
    <div className="container py-8 space-y-6">
      <div className="flex items-center gap-3">
        <div className="h-11 w-11 rounded-lg bg-primary/10 flex items-center justify-center">
          <Landmark className="h-5 w-5 text-primary" />
        </div>
        <div>
          <h1 className="text-2xl font-display font-bold">{queue?.bankName} — Bond Desk</h1>
          <p className="text-sm text-muted-foreground">
            {pending.length} application{pending.length === 1 ? "" : "s"} awaiting a decision · buyers are advised automatically at every stage
          </p>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-5 gap-6">
        <div className="lg:col-span-2 space-y-3">
          {applications.length === 0 && (
            <Card><CardContent className="py-10 text-center text-sm text-muted-foreground">
              No applications routed to {queue?.bankName} yet.
            </CardContent></Card>
          )}
          {[...pending, ...decided].map(application => (
            <button
              key={application.applicationId}
              onClick={() => setSelectedId(application.applicationId)}
              className={cn(
                "w-full text-left rounded-lg border p-3 transition hover:border-primary/50",
                selected?.applicationId === application.applicationId && "border-primary ring-1 ring-primary/30",
              )}
              data-testid={`lender-queue-${application.applicationId}`}
            >
              <div className="flex items-center justify-between gap-2">
                <p className="font-semibold text-sm truncate">{application.buyerName}</p>
                <Badge variant="outline" className={cn("shrink-0 text-xs",
                  application.status === "pending" ? "border-amber-200 bg-amber-50 text-amber-700"
                    : application.status === "declined" ? "border-red-200 bg-red-50 text-red-700"
                      : "border-green-200 bg-green-50 text-green-700")}>
                  {application.status === "pending" ? application.progressLabel
                    : application.status === "declined" ? "Declined" : "Approved"}
                </Badge>
              </div>
              <p className="text-xs text-muted-foreground mt-1">
                {ZAR(application.loanAmount)} bond · {application.area}
              </p>
            </button>
          ))}
        </div>

        <div className="lg:col-span-3">
          {selected ? (
            <ApplicationDetail
              application={selected}
              onAdvance={(stage) => progress.mutate({ applicationId: selected.applicationId, stage })}
              advancing={progress.isPending}
              onDecided={invalidate}
            />
          ) : (
            <Card><CardContent className="py-16 text-center text-sm text-muted-foreground">
              Select an application to work it.
            </CardContent></Card>
          )}
        </div>
      </div>
    </div>
  )
}

function ApplicationDetail({
  application, onAdvance, advancing, onDecided,
}: {
  application: QueueApplication
  onAdvance: (stage: string) => void
  advancing: boolean
  onDecided: () => void
}) {
  const disposable = application.incomeMonthly - application.expensesMonthly
  const ltv = Math.round((application.loanAmount / application.propertyValue) * 100)
  const currentIndex = ["received", "in_assessment", "credit_check", "valuation"].indexOf(application.progressStage)

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center justify-between text-base">
          <span>{application.buyerName} · {ZAR(application.loanAmount)} over {application.termMonths} months</span>
          <span className="text-xs font-normal text-muted-foreground">{application.area}</span>
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-5">
        <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 text-sm">
          <Fact label="Property value" value={ZAR(application.propertyValue)} />
          <Fact label="Deposit" value={ZAR(application.depositAmount)} />
          <Fact label="Loan-to-value" value={`${ltv}%`} highlight={ltv > 90} />
          <Fact label="Gross income / m" value={ZAR(application.incomeMonthly)} />
          <Fact label="Expenses / m" value={ZAR(application.expensesMonthly)} />
          <Fact label="Disposable / m" value={ZAR(disposable)} highlight={disposable <= 0} />
          <Fact label="Employment" value={`${application.employmentType.replace(/_/g, " ")} · ${application.employmentDurationMonths} months`} />
        </div>

        {application.status === "pending" ? (
          <>
            <div>
              <p className="text-sm font-medium mb-2">Assessment progress — each step advises the buyer</p>
              <div className="flex flex-wrap gap-2">
                {WORKABLE_STAGES.map((stage, index) => {
                  const done = currentIndex > index
                  const next = currentIndex === index
                  return (
                    <Button
                      key={stage.key}
                      size="sm"
                      variant={done ? "secondary" : next ? "default" : "outline"}
                      disabled={advancing || done || !next}
                      onClick={() => onAdvance(stage.key)}
                      data-testid={`stage-${stage.key}`}
                    >
                      {done ? <CheckCircle2 className="h-3.5 w-3.5 mr-1" /> : <ChevronRight className="h-3.5 w-3.5 mr-1" />}
                      {stage.label}
                    </Button>
                  )
                })}
              </div>
            </div>
            <DecisionForm application={application} onDecided={onDecided} />
          </>
        ) : (
          <div className={cn("rounded-md border px-4 py-3 text-sm",
            application.status === "declined" ? "border-red-200 bg-red-50 text-red-800" : "border-green-200 bg-green-50 text-green-800")}>
            {application.status === "declined"
              ? <>Declined — {application.declineReason}</>
              : <>Approved in principle at {application.decidedRate}% p.a.</>}
          </div>
        )}

        <MessageThread applicationId={application.applicationId} />
      </CardContent>
    </Card>
  )
}

function Fact({ label, value, highlight }: { label: string; value: string; highlight?: boolean }) {
  return (
    <div className="rounded-md bg-muted/50 px-3 py-2">
      <p className="text-[11px] uppercase tracking-wide text-muted-foreground">{label}</p>
      <p className={cn("font-semibold", highlight && "text-red-600")}>{value}</p>
    </div>
  )
}

function DecisionForm({ application, onDecided }: { application: QueueApplication; onDecided: () => void }) {
  const [mode, setMode] = useState<"approve" | "decline" | null>(null)
  const [rate, setRate] = useState("11.25")
  const [amount, setAmount] = useState(String(Math.round(application.loanAmount / 100)))
  const [conditions, setConditions] = useState("")
  const [declineReason, setDeclineReason] = useState("")
  const [error, setError] = useState<string | null>(null)

  const decide = useMutation({
    mutationFn: (body: Record<string, unknown>) =>
      request(`/api/lender/applications/${application.applicationId}/decision`, {
        method: "POST", body: JSON.stringify(body),
      }),
    onSuccess: () => { setMode(null); onDecided() },
    onError: (mutationError: Error) => setError(mutationError.message),
  })

  return (
    <div className="rounded-lg border p-4 space-y-3">
      <p className="text-sm font-medium">Issue decision</p>
      <div className="flex gap-2">
        <Button size="sm" variant={mode === "approve" ? "default" : "outline"} onClick={() => setMode("approve")} data-testid="decision-approve">
          <CheckCircle2 className="h-4 w-4 mr-1" /> Approve in principle
        </Button>
        <Button size="sm" variant={mode === "decline" ? "destructive" : "outline"} onClick={() => setMode("decline")} data-testid="decision-decline">
          <XCircle className="h-4 w-4 mr-1" /> Decline
        </Button>
      </div>

      {mode === "approve" && (
        <div className="space-y-2">
          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="text-xs text-muted-foreground">Interest rate (% p.a.)</label>
              <Input value={rate} onChange={event => setRate(event.target.value)} data-testid="approve-rate" />
            </div>
            <div>
              <label className="text-xs text-muted-foreground">Approved amount (R)</label>
              <Input value={amount} onChange={event => setAmount(event.target.value)} data-testid="approve-amount" />
            </div>
          </div>
          <Textarea placeholder="Conditions (optional)" value={conditions} onChange={event => setConditions(event.target.value)} rows={2} />
          <Button
            size="sm"
            disabled={decide.isPending}
            onClick={() => decide.mutate({
              decision: "approve",
              interestRate: Number(rate),
              approvedAmount: Math.round(Number(amount.replace(/\D/g, "")) * 100),
              termMonths: application.termMonths,
              conditions: conditions || undefined,
            })}
            data-testid="confirm-approve"
          >
            {decide.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : "Confirm approval"}
          </Button>
        </div>
      )}
      {mode === "decline" && (
        <div className="space-y-2">
          <Textarea placeholder="Decline reason shared with the applicant" value={declineReason} onChange={event => setDeclineReason(event.target.value)} rows={2} data-testid="decline-reason" />
          <Button size="sm" variant="destructive" disabled={decide.isPending}
            onClick={() => decide.mutate({ decision: "decline", declineReason })} data-testid="confirm-decline">
            {decide.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : "Confirm decline"}
          </Button>
        </div>
      )}
      {error && <p className="text-sm text-red-600">{error}</p>}
    </div>
  )
}

function MessageThread({ applicationId }: { applicationId: string }) {
  const queryClient = useQueryClient()
  const [draft, setDraft] = useState("")
  const { data: messages } = useQuery<Array<{ id: string; message: string; senderName: string; fromBank: boolean; createdAt: string }>>({
    queryKey: ["/api/lender/applications", applicationId, "messages"],
    queryFn: () => request(`/api/lender/applications/${applicationId}/messages`),
    refetchInterval: 12000,
  })
  const send = useMutation({
    mutationFn: (message: string) =>
      request(`/api/lender/applications/${applicationId}/messages`, { method: "POST", body: JSON.stringify({ message }) }),
    onSuccess: () => {
      setDraft("")
      void queryClient.invalidateQueries({ queryKey: ["/api/lender/applications", applicationId, "messages"] })
    },
  })

  return (
    <div className="space-y-2">
      <p className="text-sm font-medium flex items-center gap-1.5"><MessageSquare className="h-4 w-4" /> Applicant questions</p>
      <div className="max-h-48 overflow-y-auto space-y-2 rounded-md border p-3 bg-muted/30">
        {(messages ?? []).length === 0 && <p className="text-xs text-muted-foreground">No messages yet.</p>}
        {(messages ?? []).map(message => (
          <div key={message.id} className={cn("text-sm max-w-[85%] rounded-lg px-3 py-1.5",
            message.fromBank ? "ml-auto bg-primary text-primary-foreground" : "bg-background border")}>
            <p className="text-[10px] opacity-70">{message.senderName}</p>
            {message.message}
          </div>
        ))}
      </div>
      <div className="flex gap-2">
        <Input placeholder="Reply to the applicant…" value={draft} onChange={event => setDraft(event.target.value)}
          onKeyDown={event => { if (event.key === "Enter" && draft.trim()) send.mutate(draft.trim()) }} />
        <Button size="icon" disabled={!draft.trim() || send.isPending} onClick={() => send.mutate(draft.trim())}>
          <Send className="h-4 w-4" />
        </Button>
      </div>
    </div>
  )
}
