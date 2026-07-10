import { useState, useEffect } from "react"
import { Link } from "wouter"
import { useAuth } from "@/hooks/use-auth"
import { PrivateRoute } from "@/components/auth/PrivateRoute"
import { useGetCases } from "@workspace/api-client-react"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Loader2, Briefcase, FileText, Clock, CheckCircle2, ArrowRight, Flag, AlertTriangle } from "lucide-react"
import { cn } from "@/lib/utils"

const STAGE_LABELS: Record<string, string> = {
  offer_submitted: "Offer Submitted",
  negotiating: "Negotiating",
  otp_signing: "OTP Signing",
  signed: "Signed",
  suspensive_conditions: "Suspensive Conditions",
  bond_application: "Bond Application",
  attorneys_appointed: "Attorneys Appointed",
  compliance_clearances: "Compliance Clearances",
  lodgement: "Lodgement",
  registration: "Registration",
  closed: "Complete",
}

const ROLE_LABELS: Record<string, string> = {
  transfer_attorney: "Transfer Attorney",
  bond_attorney: "Bond Attorney",
  bond_originator: "Bond Originator",
}

function fmt(cents: number) {
  return `R ${(cents / 100).toLocaleString("en-ZA")}`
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
  return (
    <span className={cn("px-2 py-0.5 rounded-full text-xs font-semibold", colors[stage] ?? "bg-muted text-muted-foreground")}>
      {STAGE_LABELS[stage] ?? stage}
    </span>
  )
}

// ─── Issues queue ─────────────────────────────────────────────────────────────

function IssuesQueue({ cases }: { cases: any[] }) {
  const [allIssues, setAllIssues] = useState<Array<{ issue: any; caseSuburb: string; caseId: string }>>([])
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    if (cases.length === 0) { setLoading(false); return }
    const token = localStorage.getItem("transactahome_token")
    const headers = { Authorization: `Bearer ${token}` }
    Promise.all(
      cases.map(async (c: any) => {
        try {
          const res = await fetch(`/api/cases/${c.id}/issues`, { headers })
          if (!res.ok) return []
          const issues = await res.json()
          return issues.filter((i: any) => i.status === "open").map((issue: any) => ({
            issue, caseSuburb: c.listingSuburb ?? "Property", caseId: c.id,
          }))
        } catch { return [] }
      })
    ).then(results => {
      setAllIssues(results.flat())
      setLoading(false)
    })
  }, [cases.length])

  if (loading || allIssues.length === 0) return null

  return (
    <Card className="mt-6">
      <CardHeader className="pb-3">
        <CardTitle className="text-base flex items-center gap-2">
          <Flag className="h-4 w-4 text-amber-500" />
          Open Issues
          <span className="text-xs bg-amber-100 text-amber-800 px-1.5 py-0.5 rounded-full">{allIssues.length}</span>
        </CardTitle>
      </CardHeader>
      <CardContent>
        <div className="space-y-2">
          {allIssues.map(({ issue, caseSuburb, caseId }) => (
            <div key={issue.id}
              className="flex items-start gap-3 p-3 rounded-lg border border-amber-200 bg-amber-50/50 hover:bg-amber-50 transition-colors cursor-pointer"
              onClick={() => { window.location.href = `/cases/${caseId}` }}>
              <AlertTriangle className="h-4 w-4 text-amber-600 shrink-0 mt-0.5" />
              <div className="flex-1 min-w-0">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="font-medium text-sm">{issue.title}</span>
                  <span className="text-xs text-muted-foreground">{caseSuburb}</span>
                </div>
                {issue.description && <p className="text-xs text-muted-foreground mt-0.5 truncate">{issue.description}</p>}
                <p className="text-[10px] text-amber-600 mt-0.5">
                  {issue.raisedByName} · {new Date(issue.createdAt).toLocaleDateString("en-ZA")}
                </p>
              </div>
              <ArrowRight className="h-4 w-4 text-muted-foreground shrink-0" />
            </div>
          ))}
        </div>
      </CardContent>
    </Card>
  )
}

function ProDashboardContent() {
  const { user } = useAuth()
  const { data: cases = [], isLoading } = useGetCases({ query: {} as any })

  const activeCases = cases.filter((c: any) => c.stage !== "closed")
  const closedCases = cases.filter((c: any) => c.stage === "closed")
  const pendingTasks = cases.reduce((sum: number, c: any) => sum + (c.pendingTaskCount ?? 0), 0)

  const roleLabel = ROLE_LABELS[user?.role ?? ""] ?? (user?.role ?? "Professional")

  return (
    <div className="container py-8 max-w-5xl">
      {/* Header */}
      <div className="mb-8">
        <div className="flex items-center gap-2 mb-1">
          <Briefcase className="h-5 w-5 text-purple-600" />
          <span className="text-sm font-medium text-purple-600">{roleLabel}</span>
        </div>
        <h1 className="text-3xl font-display font-bold">
          Welcome, {user?.firstName}
        </h1>
        <p className="text-muted-foreground mt-1">
          Manage your active property transaction files.
        </p>
      </div>

      {/* Stats row */}
      <div className="grid grid-cols-3 gap-4 mb-8">
        <Card>
          <CardContent className="pt-6">
            <div className="text-3xl font-bold text-primary">{activeCases.length}</div>
            <p className="text-sm text-muted-foreground mt-1">Active cases</p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="pt-6">
            <div className="text-3xl font-bold text-amber-600">{pendingTasks}</div>
            <p className="text-sm text-muted-foreground mt-1">Tasks pending</p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="pt-6">
            <div className="text-3xl font-bold text-green-600">{closedCases.length}</div>
            <p className="text-sm text-muted-foreground mt-1">Closed</p>
          </CardContent>
        </Card>
      </div>

      {/* Cases list */}
      <Card>
        <CardHeader className="flex flex-row items-center justify-between pb-3">
          <CardTitle className="text-base">Active Cases</CardTitle>
          <Button variant="outline" size="sm" asChild>
            <Link href="/cases">View all</Link>
          </Button>
        </CardHeader>
        <CardContent>
          {isLoading ? (
            <div className="flex justify-center py-10">
              <Loader2 className="h-6 w-6 animate-spin text-primary" />
            </div>
          ) : activeCases.length === 0 ? (
            <div className="text-center py-10 text-muted-foreground">
              <FileText className="h-10 w-10 mx-auto mb-2 opacity-30" />
              <p className="text-sm">No active cases yet.</p>
              <p className="text-xs mt-1">You will appear here once a seller or buyer adds you to a case.</p>
            </div>
          ) : (
            <div className="space-y-3">
              {activeCases.map((c: any) => (
                <div key={c.id} className="flex items-center gap-4 p-4 rounded-lg border hover:bg-muted/30 transition-colors">
                  <div className="h-10 w-10 rounded-full bg-purple-100 flex items-center justify-center shrink-0">
                    <Briefcase className="h-5 w-5 text-purple-600" />
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="font-medium text-sm">{c.listingSuburb || "Property"}</span>
                      <StageBadge stage={c.stage} />
                      {c.healthStatus && c.healthStatus !== "on_track" && (
                        <span className={cn(
                          "px-2 py-0.5 rounded-full text-xs font-semibold flex items-center gap-1",
                          c.healthStatus === "stalled" ? "bg-red-100 text-red-800" : "bg-amber-100 text-amber-800"
                        )}>
                          <AlertTriangle className="h-3 w-3" />
                          {c.healthStatus === "stalled" ? "Stalled" : "At Risk"}
                        </span>
                      )}
                    </div>
                    <div className="flex items-center gap-3 mt-0.5 text-xs text-muted-foreground">
                      <span>{fmt(c.offerPrice ?? 0)}</span>
                      {c.pendingTaskCount > 0 && (
                        <span className="flex items-center gap-0.5 text-amber-700">
                          <Clock className="h-3 w-3" />{c.pendingTaskCount} task{c.pendingTaskCount !== 1 ? "s" : ""}
                        </span>
                      )}
                      {c.pendingTaskCount === 0 && (
                        <span className="flex items-center gap-0.5 text-green-700">
                          <CheckCircle2 className="h-3 w-3" />All tasks done
                        </span>
                      )}
                    </div>
                  </div>
                  <Button variant="ghost" size="sm" asChild>
                    <Link href={`/cases/${c.id}`}>
                      <ArrowRight className="h-4 w-4" />
                    </Link>
                  </Button>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>

      {/* Issues queue */}
      {!isLoading && <IssuesQueue cases={activeCases} />}
    </div>
  )
}

export default function ProDashboard() {
  return (
    <PrivateRoute>
      <ProDashboardContent />
    </PrivateRoute>
  )
}
