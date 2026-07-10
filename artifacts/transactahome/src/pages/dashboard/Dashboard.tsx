import { useEffect } from "react"
import { Link } from "wouter"
import { useAuth } from "@/hooks/use-auth"
import { useMode, type AppMode } from "@/hooks/use-mode"
import { useAddCapability } from "@/hooks/use-capabilities"
import { PrivateRoute } from "@/components/auth/PrivateRoute"
import { SellerDashboardContent } from "./SellerDashboard"
import { BuyerDashboardContent } from "./BuyerDashboard"
import ProDashboard from "./ProDashboard"
import { useGetSellerDashboard } from "@workspace/api-client-react"
import { Home, Search, Briefcase, Sparkles, ArrowRight, TrendingUp } from "lucide-react"
import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"
import { useToast } from "@/hooks/use-toast"

// ─── Mode tab config ───────────────────────────────────────────────────────────

const MODE_CONFIG: Record<AppMode, { label: string; icon: React.ReactNode; description: string }> = {
  buying: {
    label: "Buying",
    icon: <Search className="h-3.5 w-3.5" />,
    description: "Browse properties, manage viewings and offers",
  },
  selling: {
    label: "Selling",
    icon: <Home className="h-3.5 w-3.5" />,
    description: "Your listings, offers received, compliance",
  },
  professional: {
    label: "Professional",
    icon: <Briefcase className="h-3.5 w-3.5" />,
    description: "Cases, tasks, and client work",
  },
}

// ─── Activate selling banner ───────────────────────────────────────────────────

function ActivateSellingPrompt() {
  const { addCapability, isPending } = useAddCapability()
  const { setMode } = useMode()
  const { toast } = useToast()

  async function handleActivate() {
    const result = await addCapability("seller")
    if (result.ok) {
      setMode("selling")
      toast({ title: "Selling mode activated!", description: "You can now create listings and receive offers." })
    } else {
      toast({ variant: "destructive", title: "Error", description: result.error })
    }
  }

  return (
    <div className="container py-16 flex flex-col items-center text-center">
      <div className="h-16 w-16 rounded-2xl bg-primary/10 flex items-center justify-center mb-6">
        <TrendingUp className="h-8 w-8 text-primary" />
      </div>
      <h2 className="text-2xl font-display font-bold mb-2">Start selling on TransactaHome</h2>
      <p className="text-muted-foreground text-base max-w-md mb-8">
        Activate your seller account to list properties, manage viewings, receive offers, and track your transaction to transfer — commission-free.
      </p>
      <div className="flex flex-col sm:flex-row gap-3">
        <Button size="lg" onClick={handleActivate} disabled={isPending}>
          <Sparkles className="mr-2 h-4 w-4" />
          {isPending ? "Activating…" : "Activate selling"}
        </Button>
        <Button size="lg" variant="outline" asChild>
          <Link href="/listings/new">
            List a property <ArrowRight className="ml-2 h-4 w-4" />
          </Link>
        </Button>
      </div>
      <p className="text-xs text-muted-foreground mt-4">
        Seller capability activates automatically when you create your first listing.
      </p>
    </div>
  )
}

// ─── Main dashboard content ────────────────────────────────────────────────────

function DashboardContent() {
  const { isAuthenticated } = useAuth()
  const { mode, setMode, availableModes, hasSeller, hasStoredPreference } = useMode()

  // Auto-default to selling if user has listings but no stored preference
  const { data: sellerData } = useGetSellerDashboard({
    query: {
      enabled: isAuthenticated && !hasStoredPreference && hasSeller,
    } as any,
  })

  useEffect(() => {
    if (!hasStoredPreference && hasSeller && sellerData && (sellerData as any).listings?.length > 0) {
      setMode("selling")
    }
  }, [sellerData, hasStoredPreference, hasSeller, setMode])

  const showPro = mode === "professional"

  if (showPro) {
    return <ProDashboard />
  }

  return (
    <div>
      {/* ── Mode tab strip ── */}
      <div className="border-b bg-muted/30">
        <div className="container">
          <div className="flex items-center gap-0 overflow-x-auto">
            {/* Tabs for available modes */}
            {availableModes.map((m) => {
              const cfg = MODE_CONFIG[m]
              return (
                <button
                  key={m}
                  onClick={() => setMode(m)}
                  className={cn(
                    "flex items-center gap-2 px-4 py-3 text-sm font-medium border-b-2 transition-colors shrink-0",
                    mode === m
                      ? "border-primary text-primary"
                      : "border-transparent text-muted-foreground hover:text-foreground"
                  )}
                >
                  {cfg.icon}
                  {cfg.label}
                </button>
              )
            })}

            {/* "Start selling" shortcut — shown when user hasn't activated seller yet */}
            {!hasSeller && !availableModes.includes("selling") && (
              <Link
                href="/listings/new"
                className="ml-auto flex items-center gap-1.5 px-4 py-3 text-sm font-medium text-primary hover:text-primary/80 border-b-2 border-transparent shrink-0"
              >
                <Sparkles className="h-3.5 w-3.5" />
                Start selling
              </Link>
            )}
          </div>
        </div>
      </div>

      {/* ── Mode content ── */}
      {mode === "selling" && hasSeller && <SellerDashboardContent />}
      {mode === "selling" && !hasSeller && <ActivateSellingPrompt />}
      {mode === "buying" && <BuyerDashboardContent />}
    </div>
  )
}

export default function Dashboard() {
  return (
    <PrivateRoute>
      <DashboardContent />
    </PrivateRoute>
  )
}
