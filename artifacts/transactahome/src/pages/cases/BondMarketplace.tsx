/**
 * BondMarketplace — multi-lender bond application and comparison.
 *
 * Flow:
 *   1. Buyer fills application form (income, expenses, loan details)
 *   2. Submitted to backend which fans out to 5 mock lenders in parallel
 *   3. Buyer polls for results — lenders respond over ~1–3 seconds
 *   4. Ranked comparison table shown (best rate first)
 *   5. Buyer accepts one offer → bond status → granted → attorney instructed
 */

import { useState, useEffect, useCallback, useId } from "react"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Badge } from "@/components/ui/badge"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog"
import { useToast } from "@/hooks/use-toast"
import { Loader2, CheckCircle2, XCircle, Clock, TrendingDown, Award, Building2, ChevronDown, Info, RotateCcw, FileWarning, Upload } from "lucide-react"
import { cn } from "@/lib/utils"

const LENDER_LOGOS: Record<string, string> = {
  STD:  "Standard Bank",
  ABSA: "ABSA",
  FNB:  "FNB",
  NED:  "Nedbank",
  SAHL: "SA Home Loans",
}

const COMPLEXITY_LABELS: Record<string, string> = {
  self_employed_income: "Self-employed income",
  irregular_income: "Irregular or contract income",
  repeated_lender_declines: "Repeated lender declines",
  missing_documents: "Missing documents",
  exceptional_documents: "Exceptional documents",
  lender_escalation: "Lender requested escalation",
  buyer_requested_assistance: "Buyer requested assistance",
  admin_requested_assistance: "Admin requested assistance",
}
function fmt(cents: number) {
  return `R ${Math.round(cents / 100).toLocaleString("en-ZA")}`
}

function rateDisplay(rate: number | null) {
  if (rate == null) return "—"
  return `${rate.toFixed(2)}% p.a.`
}

function applicationDate(value: string) {
  return new Intl.DateTimeFormat("en-ZA", {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date(value))
}

function statusLabel(status: string) {
  return status.replace(/_/g, " ").replace(/\b\w/g, letter => letter.toUpperCase())
}

interface Offer {
  id: string
  lenderCode: string
  lenderName: string
  progressStage?: string | null
  status: string
  approvedAmount: number | null
  interestRate: number | null
  termMonths: number | null
  monthlyPayment: number | null
  conditions: string | null
  declineReason: string | null
  buyerAccepted: boolean
}

interface ApplicationState {
  id: string
  status: string
  loanAmount: number
  depositAmount: number
  propertyValue: number
  incomeMonthly: number
  expensesMonthly: number
  employmentType: string
  employmentDurationMonths: number
  termMonths: number
  submittedAt: string
  originationMode: "app_led" | "human_assisted"
  escalationStatus: "not_escalated" | "requested" | "assigned" | "resolved"
  complexityReasons: string[]
  documentAssessment?: {
    policyVersion: string
    checkedAt: string
    requirements: Array<{ key: string; label: string; acceptedTypes: string[]; satisfied: boolean }>
    missing: string[]
    exceptional: string[]
  } | null
}

type BondDocumentRequirement = NonNullable<ApplicationState["documentAssessment"]>["requirements"][number]

export interface BondData {
  application: ApplicationState | null
  offers: Offer[]
  rankedOffers: string[]
  pendingResponses: number
  totalLenders: number
  applicationHistory: Array<{ application: ApplicationState; offers: Offer[] }>
}

export function OfferCard({ offer, rank, onAccept, accepting, disabled }: {
  offer: Offer
  rank: number
  onAccept: () => void
  accepting: boolean
  disabled: boolean
}) {
  const [showConditions, setShowConditions] = useState(false)
  const approved = offer.status === "approved_in_principle"
  const best = rank === 0 && approved

  return (
    <Card className={cn(
      "relative transition-all",
      best ? "border-primary shadow-sm" : "border-border/60",
      offer.buyerAccepted ? "bg-green-50 border-green-300" : "",
      !approved ? "opacity-70" : ""
    )}>
      {best && !offer.buyerAccepted && (
        <div className="absolute -top-2.5 left-4">
          <span className="bg-primary text-primary-foreground text-[10px] font-bold px-2 py-0.5 rounded-full flex items-center gap-1">
            <Award className="h-2.5 w-2.5" /> Best Rate
          </span>
        </div>
      )}
      {offer.buyerAccepted && (
        <div className="absolute -top-2.5 left-4">
          <span className="bg-green-600 text-white text-[10px] font-bold px-2 py-0.5 rounded-full flex items-center gap-1">
            <CheckCircle2 className="h-2.5 w-2.5" /> Accepted
          </span>
        </div>
      )}
      <CardContent className="p-4 pt-5">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="h-9 w-9 rounded-full bg-muted flex items-center justify-center shrink-0">
              <Building2 className="h-5 w-5 text-muted-foreground" />
            </div>
            <div>
              <p className="font-bold text-sm">{offer.lenderName}</p>
              {approved ? (
                <p className="text-xs text-muted-foreground">{offer.termMonths ? `${offer.termMonths / 12} year term` : ""}</p>
              ) : (
                <p className="text-xs text-destructive">{offer.declineReason ?? "Application declined"}</p>
              )}
            </div>
          </div>
          <div className="text-right shrink-0">
            {approved ? (
              <>
                <p className="font-bold text-lg text-primary">{rateDisplay(offer.interestRate)}</p>
                <p className="text-xs text-muted-foreground">{offer.monthlyPayment ? `${fmt(offer.monthlyPayment)}/mo` : ""}</p>
              </>
            ) : (
              <XCircle className="h-5 w-5 text-destructive" />
            )}
          </div>
        </div>

        {approved && (
          <div className="mt-3 grid grid-cols-3 gap-2 text-xs bg-muted/40 rounded p-2">
            <div><p className="text-muted-foreground">Approved</p><p className="font-semibold">{fmt(offer.approvedAmount ?? 0)}</p></div>
            <div><p className="text-muted-foreground">Rate</p><p className="font-semibold">{rateDisplay(offer.interestRate)}</p></div>
            <div><p className="text-muted-foreground">Monthly</p><p className="font-semibold">{offer.monthlyPayment ? fmt(offer.monthlyPayment) : "—"}</p></div>
          </div>
        )}

        {approved && offer.conditions && (
          <div className="mt-2">
            <button
              onClick={() => setShowConditions(!showConditions)}
              className="text-[11px] text-muted-foreground flex items-center gap-1 hover:text-foreground"
            >
              <Info className="h-3 w-3" />
              {showConditions ? "Hide conditions" : "View conditions"}
            </button>
            {showConditions && (
              <p className="text-xs text-muted-foreground mt-1 italic leading-relaxed">{offer.conditions}</p>
            )}
          </div>
        )}

        {approved && !offer.buyerAccepted && (
          <Button
            size="sm" className="w-full mt-3" onClick={onAccept}
            disabled={accepting || disabled}
          >
            {accepting ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : `Accept ${offer.lenderName}`}
          </Button>
        )}
      </CardContent>
    </Card>
  )
}

export function HistoricalRound({ application, offers, roundNumber }: {
  application: ApplicationState
  offers: Offer[]
  roundNumber: number
}) {
  return (
    <section className="rounded-lg border bg-background p-3" aria-label={`Earlier application round ${roundNumber}`}>
      <div className="flex flex-wrap items-start justify-between gap-2 border-b pb-3">
        <div>
          <p className="text-sm font-semibold">Earlier round {roundNumber}</p>
          <p className="text-xs text-muted-foreground">
            Submitted {applicationDate(application.submittedAt)} · {fmt(application.loanAmount)} requested
          </p>
        </div>
        <Badge variant="outline" className="border-red-200 bg-red-50 text-red-700">
          {statusLabel(application.status)}
        </Badge>
      </div>
      <div className="divide-y">
        {offers.map(offer => (
          <div key={offer.id} className="grid gap-2 py-3 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-start">
            <div className="flex min-w-0 items-start gap-2.5">
              <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-muted">
                <Building2 className="h-4 w-4 text-muted-foreground" />
              </div>
              <div className="min-w-0">
                <p className="text-sm font-semibold">{offer.lenderName}</p>
                <p className="mt-0.5 text-xs text-muted-foreground">
                  {offer.status === "declined"
                    ? offer.declineReason || "No decline reason was provided."
                    : offer.status === "pending"
                      ? ({
                          received: "Application received by the bank",
                          in_assessment: "Being assessed by the bank",
                          credit_check: "Credit check in progress",
                          valuation: "Property valuation in progress",
                        }[offer.progressStage ?? "received"] ?? "Being assessed by the bank")
                      : offer.conditions || "No additional feedback was provided."}
                </p>
              </div>
            </div>
            <Badge
              variant="outline"
              className={cn(
                "w-fit",
                offer.status === "declined"
                  ? "border-red-200 bg-red-50 text-red-700"
                  : offer.status === "pending"
                    ? "border-amber-200 bg-amber-50 text-amber-700"
                    : "border-green-200 bg-green-50 text-green-700",
              )}
            >
              {statusLabel(offer.status)}
            </Badge>
          </div>
        ))}
        {offers.length === 0 && (
          <p className="py-3 text-xs text-muted-foreground">No lender decisions were recorded for this round.</p>
        )}
      </div>
    </section>
  )
}

export function BondRoundHistory({ history, initiallyOpen = false }: {
  history: BondData["applicationHistory"]
  initiallyOpen?: boolean
}) {
  const [historyOpen, setHistoryOpen] = useState(initiallyOpen)
  const historyPanelId = useId()

  if (history.length === 0) return null

  return (
    <BondRoundHistoryDisclosure
      history={history}
      open={historyOpen}
      panelId={historyPanelId}
      onOpenChange={setHistoryOpen}
    />
  )
}

export function BondRoundHistoryDisclosure({ history, open, panelId, onOpenChange }: {
  history: BondData["applicationHistory"]
  open: boolean
  panelId: string
  onOpenChange: (open: boolean) => void
}) {
  return (
    <div className="rounded-lg border bg-muted/20">
      <button
        type="button"
        className="flex w-full items-center justify-between p-3 text-left text-sm font-medium"
        aria-expanded={open}
        aria-controls={panelId}
        data-testid="button-toggle-bond-round-history"
        onClick={() => onOpenChange(!open)}
      >
        <span>
          Earlier application rounds
          <span className="ml-1.5 text-xs font-normal text-muted-foreground">
            ({history.length})
          </span>
        </span>
        <ChevronDown aria-hidden="true" className={cn("h-4 w-4 transition-transform", open && "rotate-180")} />
      </button>
      {open && (
        <div id={panelId} className="space-y-3 border-t p-3">
          <p className="text-xs text-muted-foreground">
            Compare previous lender feedback with the current round. Earlier decisions are read-only.
          </p>
          {history.map((entry, index) => (
            <HistoricalRound
              key={entry.application.id}
              application={entry.application}
              offers={entry.offers}
              roundNumber={history.length - index}
            />
          ))}
        </div>
      )}
    </div>
  )
}

interface Props {
  caseId: string
  myRole: string
  offerPrice: number   // ZAR cents — property value for LTV calc
  caseStatus?: string  // "cancelled" shows terminal state
  onRefresh: () => void
  initialBondData?: BondData
  initialHistoryOpen?: boolean
}

export default function BondMarketplace({ caseId, myRole, offerPrice, caseStatus, onRefresh, initialBondData, initialHistoryOpen = false }: Props) {
  const { toast } = useToast()

  const [bondData, setBondData] = useState<BondData | null>(initialBondData ?? null)
  const [loading, setLoading] = useState(!initialBondData)
  const [polling, setPolling] = useState(false)
  const [showForm, setShowForm] = useState(false)
  const [accepting, setAccepting] = useState<string | null>(null)
  const [submitting, setSubmitting] = useState(false)
  const [requestingHelp, setRequestingHelp] = useState(false)
  const [uploadRequirement, setUploadRequirement] = useState<BondDocumentRequirement | null>(null)
  const [uploadDocumentType, setUploadDocumentType] = useState("")
  const [uploadDocumentFile, setUploadDocumentFile] = useState<File | null>(null)
  const [uploadingDocument, setUploadingDocument] = useState(false)

  // Form state
  const [loanAmount, setLoanAmount] = useState("")
  const [depositAmount, setDepositAmount] = useState("")
  const [incomeMonthly, setIncomeMonthly] = useState("")
  const [expensesMonthly, setExpensesMonthly] = useState("")
  const [employmentType, setEmploymentType] = useState("employed")
  const [employmentDuration, setEmploymentDuration] = useState("24")
  const [termMonths, setTermMonths] = useState("240")

  function authHeaders(): Record<string, string> {
    const token = localStorage.getItem("transactahome_token")
    return { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) }
  }

  const fetchBondData = useCallback(async () => {
    try {
      const res = await fetch(`/api/cases/${caseId}/bond`, { headers: authHeaders() })
      if (res.ok) {
        const data = await res.json()
        setBondData(data)
        return data
      }
    } catch { /* ignore */ }
    return null
  }, [caseId])

  useEffect(() => {
    fetchBondData().finally(() => setLoading(false))
  }, [fetchBondData])

  // Poll while responses are still pending
  useEffect(() => {
    if (!bondData?.application || bondData.application.status === "responses_received" || bondData.application.status === "granted" || bondData.application.status === "declined") return
    setPolling(true)
    const timer = setInterval(async () => {
      const fresh = await fetchBondData()
      if (fresh?.application?.status === "responses_received" || fresh?.pendingResponses === 0) {
        setPolling(false)
        clearInterval(timer)
      }
    }, 2000)
    return () => { clearInterval(timer); setPolling(false) }
  }, [bondData?.application?.id, fetchBondData])

  async function submitApplication() {
    const loan = Math.round(parseFloat(loanAmount.replace(/\s|,/g, "")) * 100)
    const deposit = Math.round(parseFloat(depositAmount.replace(/\s|,/g, "")) * 100)
    const income = Math.round(parseFloat(incomeMonthly.replace(/\s|,/g, "")) * 100)
    const expenses = Math.round(parseFloat(expensesMonthly.replace(/\s|,/g, "")) * 100)
    if (!loan || loan < 10000_00 || !income || !expenses) {
      toast({ variant: "destructive", title: "Please fill in all required fields with valid amounts" }); return
    }
    setSubmitting(true)
    try {
      const res = await fetch("/api/bond/apply", {
        method: "POST",
        headers: authHeaders(),
        body: JSON.stringify({
          caseId, loanAmount: loan, depositAmount: deposit || 0,
          propertyValue: offerPrice,
          incomeMonthly: income, expensesMonthly: expenses,
          employmentType, employmentDurationMonths: Number(employmentDuration),
          termMonths: Number(termMonths),
        }),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error ?? "Failed")
      toast({ title: "Application submitted", description: data.message })
      setShowForm(false)
      await fetchBondData()
    } catch (err: any) {
      toast({ variant: "destructive", title: "Submission failed", description: err.message })
    } finally { setSubmitting(false) }
  }

  function openApplicationForm(application?: ApplicationState) {
    if (application) {
      setLoanAmount(String(application.loanAmount / 100))
      setDepositAmount(String(application.depositAmount / 100))
      setIncomeMonthly(String(application.incomeMonthly / 100))
      setExpensesMonthly(String(application.expensesMonthly / 100))
      setEmploymentType(application.employmentType || "employed")
      setEmploymentDuration(String(application.employmentDurationMonths || 24))
      setTermMonths(String(application.termMonths || 240))
    }
    setShowForm(true)
  }

  const applicationDialog = (
    <Dialog open={showForm} onOpenChange={setShowForm}>
      <DialogContent className="max-w-md">
        <DialogHeader><DialogTitle>{bondData?.application?.status === "declined" ? "Revise Bond Application" : "Bond Application"}</DialogTitle></DialogHeader>
        <div className="space-y-4 py-2 max-h-[60vh] overflow-y-auto pr-1">
          <p className="text-xs text-muted-foreground">
            {bondData?.application?.status === "declined"
              ? "Your previous details are filled in below. Update what has changed, then resubmit to all lenders."
              : "Your application is sent to all partner lenders simultaneously. Most respond within minutes; portal-managed banks advise progress as they assess."}
          </p>
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5"><Label>Loan Amount (ZAR)</Label><div className="relative"><span className="absolute left-2.5 top-2.5 text-muted-foreground text-sm">R</span><Input className="pl-6" placeholder="0" value={loanAmount} onChange={e => setLoanAmount(e.target.value)} inputMode="numeric" /></div></div>
            <div className="space-y-1.5"><Label>Deposit (ZAR)</Label><div className="relative"><span className="absolute left-2.5 top-2.5 text-muted-foreground text-sm">R</span><Input className="pl-6" placeholder="0" value={depositAmount} onChange={e => setDepositAmount(e.target.value)} inputMode="numeric" /></div></div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5"><Label>Gross Monthly Income</Label><div className="relative"><span className="absolute left-2.5 top-2.5 text-muted-foreground text-sm">R</span><Input className="pl-6" placeholder="0" value={incomeMonthly} onChange={e => setIncomeMonthly(e.target.value)} inputMode="numeric" /></div></div>
            <div className="space-y-1.5"><Label>Monthly Expenses</Label><div className="relative"><span className="absolute left-2.5 top-2.5 text-muted-foreground text-sm">R</span><Input className="pl-6" placeholder="0" value={expensesMonthly} onChange={e => setExpensesMonthly(e.target.value)} inputMode="numeric" /></div></div>
          </div>
          <div className="space-y-1.5">
            <Label>Employment Type</Label>
            <Select value={employmentType} onValueChange={setEmploymentType}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent><SelectItem value="employed">Permanently employed</SelectItem><SelectItem value="contract">Contract / temp</SelectItem><SelectItem value="self_employed">Self-employed</SelectItem></SelectContent></Select>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5"><Label>Employment Duration</Label><Select value={employmentDuration} onValueChange={setEmploymentDuration}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent><SelectItem value="3">3 months</SelectItem><SelectItem value="6">6 months</SelectItem><SelectItem value="12">1 year</SelectItem><SelectItem value="24">2+ years</SelectItem><SelectItem value="60">5+ years</SelectItem></SelectContent></Select></div>
            <div className="space-y-1.5"><Label>Loan Term</Label><Select value={termMonths} onValueChange={setTermMonths}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent><SelectItem value="120">10 years</SelectItem><SelectItem value="180">15 years</SelectItem><SelectItem value="240">20 years</SelectItem><SelectItem value="300">25 years</SelectItem></SelectContent></Select></div>
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => setShowForm(false)}>Cancel</Button>
          <Button onClick={submitApplication} disabled={submitting}>{submitting ? <Loader2 className="h-4 w-4 animate-spin" /> : bondData?.application?.status === "declined" ? "Resubmit to all lenders" : "Submit to all lenders"}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )

  async function acceptOffer(offerId: string) {
    setAccepting(offerId)
    try {
      const res = await fetch(`/api/cases/${caseId}/bond/accept/${offerId}`, { method: "POST", headers: authHeaders() })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error ?? "Failed")
      toast({ title: "Bond accepted", description: data.message })
      await fetchBondData()
      onRefresh()
    } catch (err: any) {
      toast({ variant: "destructive", title: "Failed to accept offer", description: err.message })
    } finally { setAccepting(null) }
  }

  async function requestHumanHelp() {
    setRequestingHelp(true)
    try {
      const res = await fetch(`/api/cases/${caseId}/bond/escalate`, {
        method: "POST",
        headers: authHeaders(),
        body: JSON.stringify({ reasons: [myRole === "admin" ? "admin_requested_assistance" : "buyer_requested_assistance"] }),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error ?? "Failed")
      toast({ title: "Human assistance requested", description: "You can now invite a bond originator to help with this application." })
      await fetchBondData()
      onRefresh()
    } catch (err: any) {
      toast({ variant: "destructive", title: "Could not request assistance", description: err.message })
    } finally { setRequestingHelp(false) }
  }

  function openDocumentUpload(requirement: BondDocumentRequirement) {
    setUploadRequirement(requirement)
    setUploadDocumentType(requirement.acceptedTypes[0] ?? "")
    setUploadDocumentFile(null)
  }

  function closeDocumentUpload() {
    if (uploadingDocument) return
    setUploadRequirement(null)
    setUploadDocumentType("")
    setUploadDocumentFile(null)
  }

  async function uploadMissingDocument() {
    if (!uploadRequirement || !uploadDocumentType || !uploadDocumentFile) return
    setUploadingDocument(true)
    try {
      const form = new FormData()
      form.append("file", uploadDocumentFile)
      form.append("requirementKey", uploadRequirement.key)
      form.append("documentType", uploadDocumentType)
      const token = localStorage.getItem("transactahome_token")
      const response = await fetch(`/api/cases/${caseId}/documents/upload`, {
        method: "POST",
        headers: token ? { Authorization: `Bearer ${token}` } : {},
        body: form,
      })
      const data = await response.json().catch(() => null)
      if (!response.ok) throw new Error(data?.error ?? "Could not save the document")

      setUploadRequirement(null)
      setUploadDocumentType("")
      setUploadDocumentFile(null)
      await fetchBondData()
      onRefresh()
      toast({
        title: "Document uploaded",
        description: `${uploadRequirement.label} has been added and the checklist is up to date.`,
      })
    } catch (error) {
      toast({
        variant: "destructive",
        title: "Upload failed",
        description: error instanceof Error ? error.message : "Please try again.",
      })
    } finally {
      setUploadingDocument(false)
    }
  }

  if (loading) {
    return <div className="flex justify-center py-10"><Loader2 className="h-6 w-6 animate-spin text-primary" /></div>
  }

  // Terminal state: case was cancelled / OTP lapsed
  if (caseStatus === "cancelled") {
    return (
      <div className="rounded-xl border-2 border-red-200 bg-red-50/50 p-6 space-y-3 text-center">
        <XCircle className="h-10 w-10 text-red-400 mx-auto" />
        <div>
          <h3 className="font-bold text-red-900">Bond Application Closed</h3>
          <p className="text-sm text-red-700 mt-1 max-w-sm mx-auto">
            The OTP lapsed and this transaction was cancelled. No further bond applications can be submitted for this case.
          </p>
        </div>
        {bondData?.application && (
          <div className="inline-flex items-center gap-2 rounded-lg bg-red-100 px-3 py-2 text-xs text-red-800">
            <span className="font-medium">Last application status:</span>
            <span className="capitalize">{bondData.application.status.replace(/_/g, " ")}</span>
          </div>
        )}
      </div>
    )
  }

  const isBuyer = myRole === "buyer"
  const app = bondData?.application
  const offers = bondData?.offers ?? []
  const ranked = bondData?.rankedOffers ?? []
  const approved = offers.filter(o => o.status === "approved_in_principle")
  const anyAccepted = offers.some(o => o.buyerAccepted)

  // Sort offers by ranked order
  const sortedOffers = [...offers].sort((a, b) => {
    const ri = ranked.indexOf(a.lenderCode)
    const rj = ranked.indexOf(b.lenderCode)
    return (ri === -1 ? 99 : ri) - (rj === -1 ? 99 : rj)
  })

  if (!app) {
    return (
      <div className="space-y-4">
        <div className="text-center py-10 space-y-3">
          <div className="h-16 w-16 rounded-full bg-primary/10 flex items-center justify-center mx-auto">
            <Building2 className="h-8 w-8 text-primary" />
          </div>
          <div>
            <h3 className="font-bold text-lg">Bond Marketplace</h3>
            <p className="text-sm text-muted-foreground mt-1 max-w-md mx-auto">
              {isBuyer
                ? "Submit one application and compare offers from 5 major lenders side-by-side. No obligation until you accept."
                : "The buyer can apply for bond financing through the marketplace to get competing lender offers."}
            </p>
          </div>
          {isBuyer && (
            <Button onClick={() => openApplicationForm()}>
              Apply for Bond Financing
            </Button>
          )}
        </div>

        {applicationDialog}
      </div>
    )
  }

  return (
    <div className="space-y-4">
      {app.documentAssessment && (app.documentAssessment.missing.length > 0 || app.documentAssessment.exceptional.length > 0) && (
        <div className="rounded-lg border border-amber-300 bg-amber-50 p-4 text-amber-950">
          <div className="flex items-start gap-3">
            <FileWarning className="mt-0.5 h-5 w-5 shrink-0 text-amber-700" />
            <div className="space-y-2">
              <div>
                <p className="text-sm font-semibold">Documents need attention</p>
                <p className="text-xs text-amber-800">You can continue comparing lenders, but resolving these items now can prevent processing delays.</p>
              </div>
              {app.documentAssessment.missing.length > 0 && (
                <ul className="space-y-2 text-xs">
                  {app.documentAssessment.requirements.filter(item => !item.satisfied).map(item => (
                    <li key={item.key} className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-amber-200 bg-white/60 px-3 py-2">
                      <span>Upload {item.label.toLowerCase()}</span>
                      {isBuyer && (
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          className="h-7 border-amber-300 bg-white text-amber-950 hover:bg-amber-100"
                          onClick={() => openDocumentUpload(item)}
                        >
                          <Upload className="mr-1.5 h-3.5 w-3.5" />
                          Upload
                        </Button>
                      )}
                    </li>
                  ))}
                </ul>
              )}
              {app.documentAssessment.exceptional.length > 0 && (
                <p className="text-xs">Exceptional documents need human review: {app.documentAssessment.exceptional.map(statusLabel).join(", ")}.</p>
              )}
            </div>
          </div>
        </div>
      )}
      <Dialog open={uploadRequirement !== null} onOpenChange={open => { if (!open) closeDocumentUpload() }}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Upload {uploadRequirement?.label.toLowerCase()}</DialogTitle>
          </DialogHeader>
          {uploadRequirement && (
            <div className="space-y-4 py-2">
              <div className="space-y-1.5">
                <Label htmlFor="bond-document-type">Document type</Label>
                <Select value={uploadDocumentType} onValueChange={setUploadDocumentType}>
                  <SelectTrigger id="bond-document-type">
                    <SelectValue placeholder="Choose a document type" />
                  </SelectTrigger>
                  <SelectContent>
                    {uploadRequirement.acceptedTypes.map(type => (
                      <SelectItem key={type} value={type}>{statusLabel(type)}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <p className="text-xs text-muted-foreground">These choices are accepted for this checklist item.</p>
              </div>
              <Label
                htmlFor={`bond-document-file-${uploadRequirement.key}`}
                className={cn(
                  "flex h-28 cursor-pointer flex-col items-center justify-center rounded-lg border-2 border-dashed transition-colors",
                  uploadDocumentFile ? "border-primary bg-primary/5" : "border-muted-foreground/30 hover:border-primary/50",
                )}
              >
                {uploadDocumentFile ? (
                  <>
                    <CheckCircle2 className="mb-1 h-6 w-6 text-primary" />
                    <span className="max-w-full truncate px-4 text-sm font-medium">{uploadDocumentFile.name}</span>
                  </>
                ) : (
                  <>
                    <Upload className="mb-1 h-6 w-6 text-muted-foreground/40" />
                    <span className="text-sm text-muted-foreground">Click to select a file</span>
                  </>
                )}
                <input
                  id={`bond-document-file-${uploadRequirement.key}`}
                  type="file"
                  className="hidden"
                  onChange={event => setUploadDocumentFile(event.target.files?.[0] ?? null)}
                />
              </Label>
            </div>
          )}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={closeDocumentUpload} disabled={uploadingDocument}>Cancel</Button>
            <Button
              type="button"
              onClick={uploadMissingDocument}
              disabled={!uploadDocumentFile || !uploadDocumentType || uploadingDocument}
            >
              {uploadingDocument ? <Loader2 className="h-4 w-4 animate-spin" /> : "Upload document"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <div className="rounded-lg border bg-primary/5 p-3 flex items-start justify-between gap-3">
        <div>
          <p className="text-sm font-semibold">
            {app.originationMode === "app_led" ? "Originated by TransactaHome" : "Human-assisted origination"}
          </p>
          <p className="text-xs text-muted-foreground">
            {app.originationMode === "app_led"
              ? app.escalationStatus === "resolved"
                ? "Human assistance has ended. TransactaHome is managing this application again."
                : "TransactaHome submits, tracks, and compares lender outcomes for you."
              : app.escalationStatus === "assigned"
                ? "A human bond originator has been assigned to this escalated application."
                : "This application needs human assistance. Invite a bond originator from the Parties panel."}
          </p>
          {app.originationMode === "human_assisted" && app.complexityReasons.length > 0 && (
            <p className="mt-1 text-xs text-violet-700">
              Reason: {app.complexityReasons.map(reason => COMPLEXITY_LABELS[reason] ?? reason.replace(/_/g, " ")).join(", ")}
            </p>
          )}
        </div>
        {(isBuyer || myRole === "admin") && app.originationMode === "app_led" && (
          <Button size="sm" variant="outline" onClick={requestHumanHelp} disabled={requestingHelp}>
            {requestingHelp ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : "Request human help"}
          </Button>
        )}
      </div>
      {/* Status header */}
      <div className="flex items-center justify-between rounded-lg border border-primary/20 bg-primary/5 p-3">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wide text-primary">Current application round</p>
          <p className="text-sm font-medium">
            Loan applied: {fmt(app.loanAmount)} · {app.termMonths / 12} year term
          </p>
          <p className="text-xs text-muted-foreground">
            {polling ? (
              <span className="flex items-center gap-1.5">
                <Loader2 className="h-3 w-3 animate-spin" />
                Waiting for lender responses ({offers.length}/{bondData?.totalLenders ?? 5} received)…
              </span>
            ) : (
              <span className="flex items-center gap-1.5">
                <CheckCircle2 className="h-3 w-3 text-green-600" />
                {approved.length} approval{approved.length !== 1 ? "s" : ""} received from {offers.length} lenders
              </span>
            )}
          </p>
        </div>
        <Badge className={cn(
          app.status === "granted" ? "bg-green-100 text-green-800" :
          app.status === "responses_received" ? "bg-blue-100 text-blue-800" :
          app.status === "declined" ? "bg-red-100 text-red-800" :
          "bg-amber-100 text-amber-800"
        )}>
          {app.status === "granted" ? "Granted" :
           app.status === "responses_received" ? "Compare offers" :
           app.status === "declined" ? "All declined" : "Processing…"}
        </Badge>
      </div>

      {/* Lender offer cards */}
      {app.status !== "declined" && (
        <div className="space-y-3">
          {sortedOffers.map((offer, i) => (
          <OfferCard
            key={offer.id}
            offer={offer}
            rank={i}
            onAccept={() => acceptOffer(offer.id)}
            accepting={accepting === offer.id}
            disabled={anyAccepted || !isBuyer}
          />
          ))}
          {/* Pending placeholder slots */}
          {Array.from({ length: (bondData?.totalLenders ?? 5) - offers.length }).map((_, i) => (
          <Card key={`pending-${i}`} className="border-dashed">
            <CardContent className="p-4 flex items-center gap-3 text-muted-foreground">
              <Clock className="h-4 w-4 animate-pulse" />
              <p className="text-sm">Awaiting lender response…</p>
            </CardContent>
          </Card>
          ))}
        </div>
      )}

      {app.status === "declined" && (
        <div className="space-y-3">
          <p className="text-sm font-semibold">Current lender decisions</p>
          {sortedOffers.map((offer, index) => (
            <OfferCard key={offer.id} offer={offer} rank={index} onAccept={() => {}} accepting={false} disabled />
          ))}
        </div>
      )}

      <BondRoundHistory history={bondData?.applicationHistory ?? []} initiallyOpen={initialHistoryOpen} />

      {approved.length > 1 && !anyAccepted && isBuyer && (
        <div className="rounded-lg bg-blue-50 border border-blue-200 p-3 text-xs text-blue-800 flex items-start gap-2">
          <TrendingDown className="h-4 w-4 shrink-0 mt-0.5" />
          <p>You have {approved.length} approvals. Accepting a lender offer will update your bond status and instruct your bond attorney to proceed.</p>
        </div>
      )}

      {/* All lenders declined — show outcome options */}
      {(bondData?.application?.status === "responses_received" || bondData?.application?.status === "declined") && approved.length === 0 && isBuyer && !anyAccepted && (
        <BondDeclineOutcome
          caseId={caseId}
          onRevise={() => openApplicationForm(app)}
          onRefresh={onRefresh}
          authHeaders={authHeaders}
        />
      )}
      {applicationDialog}
    </div>
  )
}

// ─── Bond decline outcome screen ──────────────────────────────────────────────

function BondDeclineOutcome({ caseId, onRevise, onRefresh, authHeaders }: {
  caseId: string
  onRevise: () => void
  onRefresh: () => void
  authHeaders: () => Record<string, string>
}) {
  const { toast } = useToast()
  const [lapsing, setLapsing] = useState(false)
  const [showRevise, setShowRevise] = useState(false)

  async function doLapse() {
    setLapsing(true)
    try {
      const res = await fetch(`/api/cases/${caseId}/lapse`, { method: "POST", headers: authHeaders() })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error ?? "Failed")
      toast({ title: "OTP lapsed", description: "The transaction has been cancelled. The listing is back on the market." })
      onRefresh()
    } catch (err: any) {
      toast({ variant: "destructive", title: "Failed to lapse", description: err.message })
    } finally { setLapsing(false) }
  }

  return (
    <div className="rounded-xl border-2 border-red-200 bg-red-50/50 p-5 space-y-4">
      <div className="flex items-start gap-3">
        <XCircle className="h-6 w-6 text-red-600 shrink-0 mt-0.5" />
        <div>
          <h3 className="font-bold text-red-900">All lenders declined</h3>
          <p className="text-sm text-red-700 mt-0.5">No lender approved your application. You have two options:</p>
        </div>
      </div>

      <div className="grid gap-3">
        {/* Option 1: Revise & Resubmit */}
        <div
          className="rounded-lg border bg-white p-4 space-y-2 cursor-pointer hover:border-primary/40 transition-colors"
          onClick={() => setShowRevise(true)}
        >
          <p className="font-semibold text-sm flex items-center gap-2">
            <RotateCcw className="h-5 w-5 text-primary shrink-0" />
            Revise &amp; Resubmit
          </p>
          <p className="text-xs text-muted-foreground">Update your income, expenses, deposit, employment details, or loan term and submit a revised application to all lenders.</p>
        </div>

        {/* Option 2: Let OTP Lapse */}
        <div className="rounded-lg border border-red-200 bg-red-50 p-4 space-y-2">
          <p className="font-semibold text-sm flex items-center gap-2">
            <span className="h-5 w-5 rounded-full bg-red-600 text-white text-xs flex items-center justify-center shrink-0">2</span>
            Let the OTP Lapse
          </p>
          <p className="text-xs text-red-700">Cancel the transaction. The listing returns to the live market and the deposit is refunded to you.</p>
          <Button size="sm" variant="destructive" onClick={doLapse} disabled={lapsing} className="w-full mt-2">
            {lapsing ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : "Let OTP Lapse"}
          </Button>
        </div>
      </div>

      {showRevise && (
        <div className="rounded-lg border bg-white p-4 space-y-3">
          <p className="font-semibold text-sm">Start a revised application</p>
          <p className="text-xs text-muted-foreground">
            Your previous application and lender feedback will remain available in history. Update the details that may improve affordability.
          </p>
          <div className="flex gap-2">
            <Button size="sm" onClick={() => { onRevise(); setShowRevise(false) }} className="flex-1">
              Revise &amp; Resubmit
            </Button>
            <Button size="sm" variant="outline" onClick={() => setShowRevise(false)}>Cancel</Button>
          </div>
        </div>
      )}
    </div>
  )
}
