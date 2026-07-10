import { useEffect } from "react"
import { useAuth } from "@/hooks/use-auth"
import { useMode } from "@/hooks/use-mode"
import { PrivateRoute } from "@/components/auth/PrivateRoute"
import { SellerDashboardContent } from "./SellerDashboard"
import { BuyerDashboardContent } from "./BuyerDashboard"
import ProDashboard from "./ProDashboard"
import { useGetSellerDashboard } from "@workspace/api-client-react"
import { Home, Search } from "lucide-react"
import { cn } from "@/lib/utils"

function DashboardContent() {
  const { user, isAuthenticated } = useAuth()
  const { mode, setMode, isProfessional, hasStoredPreference } = useMode()

  // If no stored mode preference yet and the user has live listings,
  // auto-default to selling mode on first visit
  const { data: sellerData } = useGetSellerDashboard({
    query: {
      enabled: isAuthenticated && !isProfessional && !hasStoredPreference,
    } as any,
  })

  useEffect(() => {
    if (
      !hasStoredPreference &&
      !isProfessional &&
      sellerData &&
      (sellerData as any).listings?.length > 0
    ) {
      setMode("selling")
    }
  }, [sellerData, hasStoredPreference, isProfessional, setMode])

  if (isProfessional) {
    return <ProDashboard />
  }

  return (
    <div>
      {/* Compact mode switcher strip */}
      <div className="border-b bg-muted/30">
        <div className="container">
          <div className="flex items-center gap-1 py-1">
            <button
              onClick={() => setMode("buying")}
              className={cn(
                "flex items-center gap-2 px-4 py-2 text-sm font-medium border-b-2 transition-colors",
                mode === "buying"
                  ? "border-primary text-primary"
                  : "border-transparent text-muted-foreground hover:text-foreground"
              )}
            >
              <Search className="h-3.5 w-3.5" />
              Buying
            </button>
            <button
              onClick={() => setMode("selling")}
              className={cn(
                "flex items-center gap-2 px-4 py-2 text-sm font-medium border-b-2 transition-colors",
                mode === "selling"
                  ? "border-primary text-primary"
                  : "border-transparent text-muted-foreground hover:text-foreground"
              )}
            >
              <Home className="h-3.5 w-3.5" />
              Selling
            </button>
          </div>
        </div>
      </div>

      {mode === "selling" ? <SellerDashboardContent /> : <BuyerDashboardContent />}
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
