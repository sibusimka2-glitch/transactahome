import { Link } from "wouter"
import { useAuth } from "@/hooks/use-auth"
import { PrivateRoute } from "@/components/auth/PrivateRoute"
import { useGetBuyerDashboard, useUpdateViewingRequest } from "@workspace/api-client-react"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { useToast } from "@/hooks/use-toast"
import { Calendar, Loader2, ArrowRight, X, CheckCircle2, Clock } from "lucide-react"
import { cn } from "@/lib/utils"

function statusLabel(status: string) {
  if (status === "pending") return "Awaiting confirmation"
  if (status === "confirmed") return "Confirmed"
  if (status === "declined") return "Declined by seller"
  if (status === "cancelled") return "Cancelled"
  return status
}

function ViewingsContent() {
  const { isAuthenticated } = useAuth()
  const { toast } = useToast()
  const updateViewing = useUpdateViewingRequest()

  const { data: dashboard, isLoading, refetch } = useGetBuyerDashboard({
    query: { enabled: isAuthenticated } as any,
  })

  const viewings: any[] = dashboard?.pendingViewings ?? []

  async function handleCancel(requestId: string) {
    try {
      await updateViewing.mutateAsync({ requestId, data: { status: "cancelled" } as any })
      toast({ title: "Viewing cancelled" })
      refetch()
    } catch {
      toast({ variant: "destructive", title: "Could not cancel viewing" })
    }
  }

  return (
    <div className="container py-8 space-y-6">
      <div>
        <h1 className="text-3xl font-display font-bold flex items-center gap-3">
          <Calendar className="h-7 w-7 text-primary" />
          My Viewings
        </h1>
        <p className="text-muted-foreground mt-1">Viewing requests you've submitted to sellers.</p>
      </div>

      {isLoading ? (
        <div className="flex items-center justify-center py-20">
          <Loader2 className="h-6 w-6 animate-spin text-primary" />
        </div>
      ) : viewings.length === 0 ? (
        <Card>
          <CardContent className="p-16 text-center">
            <Calendar className="h-14 w-14 mx-auto text-muted-foreground/20 mb-4" />
            <h2 className="text-xl font-bold mb-2">No viewings scheduled</h2>
            <p className="text-muted-foreground mb-6">
              Browse listings and request a viewing on any property you're interested in.
            </p>
            <Button asChild>
              <Link href="/listings">Browse Properties</Link>
            </Button>
          </CardContent>
        </Card>
      ) : (
        <div className="space-y-3">
          {viewings.map((v: any) => (
            <Card key={v.id}>
              <CardContent className="p-5">
                <div className="flex items-start justify-between gap-4">
                  <div className="flex-1">
                    {v.suburb && (
                      <p className="font-bold">{v.suburb}</p>
                    )}
                    <div className="flex items-center gap-2 mt-1 text-sm">
                      <Calendar className="h-4 w-4 text-primary shrink-0" />
                      <span>
                        {new Date(v.preferredDate).toLocaleDateString("en-ZA", {
                          weekday: "long", day: "numeric", month: "long", year: "numeric"
                        })} at {v.preferredTime}
                      </span>
                    </div>
                    {v.message && (
                      <p className="text-xs text-muted-foreground mt-1 italic">"{v.message}"</p>
                    )}
                    <div className="flex items-center gap-1.5 mt-2">
                      {v.status === "confirmed" ? (
                        <CheckCircle2 className="h-3.5 w-3.5 text-green-600" />
                      ) : v.status === "pending" ? (
                        <Clock className="h-3.5 w-3.5 text-amber-500" />
                      ) : (
                        <X className="h-3.5 w-3.5 text-muted-foreground" />
                      )}
                      <span className={cn(
                        "text-xs font-medium",
                        v.status === "confirmed" ? "text-green-700" :
                        v.status === "pending" ? "text-amber-700" :
                        "text-muted-foreground"
                      )}>
                        {statusLabel(v.status)}
                      </span>
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <Button size="sm" variant="ghost" asChild>
                      <Link href={`/listings/${v.listingId}`}>
                        <ArrowRight className="h-4 w-4" />
                      </Link>
                    </Button>
                    {v.status === "pending" && (
                      <Button
                        size="sm"
                        variant="ghost"
                        className="text-muted-foreground hover:text-destructive"
                        onClick={() => handleCancel(v.id)}
                      >
                        <X className="h-4 w-4" />
                      </Button>
                    )}
                  </div>
                </div>
              </CardContent>
            </Card>
          ))}
        </div>
      )}
    </div>
  )
}

export default function ViewingsPage() {
  return (
    <PrivateRoute>
      <ViewingsContent />
    </PrivateRoute>
  )
}
