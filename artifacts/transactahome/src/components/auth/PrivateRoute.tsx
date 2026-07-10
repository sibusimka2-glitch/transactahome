import { useLocation } from "wouter"
import { useAuth } from "@/hooks/use-auth"
import { Loader2, ShieldX } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Link } from "wouter"

interface PrivateRouteProps {
  children: React.ReactNode
  /** If provided, only these roles may access the route */
  allowedRoles?: string[]
  /** Custom message shown to users with the wrong role */
  wrongRoleMessage?: string
}

/**
 * Returns true if the user's account role satisfies the required role list.
 *
 * Individuals (role="individual", and legacy "buyer"/"seller") can act as both
 * buyer and seller — so they pass any check that includes "buyer" or "seller".
 * Professional roles are only matched explicitly.
 */
function roleAllowed(userRole: string, allowedRoles: string[]): boolean {
  if (allowedRoles.includes(userRole)) return true
  // "admin" can access everything
  if (userRole === "admin") return true
  // Individual/legacy accounts pass buyer or seller restricted routes
  const isIndividual = userRole === "individual" || userRole === "buyer" || userRole === "seller"
  if (isIndividual && (allowedRoles.includes("buyer") || allowedRoles.includes("seller"))) {
    return true
  }
  return false
}

/**
 * Drop-in guard for authenticated routes.
 * – Shows a spinner while the /me query is in-flight (prevents flash-redirect)
 * – Redirects to /login?redirect=<current-path> when unauthenticated
 * – Shows a clear message (not a silent redirect) for wrong-role access
 */
export function PrivateRoute({ children, allowedRoles, wrongRoleMessage }: PrivateRouteProps) {
  const { user, isAuthenticated, isLoading } = useAuth()
  const [location, setLocation] = useLocation()

  if (isLoading) {
    return (
      <div className="flex items-center justify-center min-h-[40vh]">
        <Loader2 className="h-8 w-8 animate-spin text-primary" />
      </div>
    )
  }

  if (!isAuthenticated) {
    // Guard against redirect loops: never redirect to /login if we're already there
    const sanitized = location.startsWith("/login") ? "/" : location
    const redirectUrl = `/login?redirect=${encodeURIComponent(sanitized)}`
    setLocation(redirectUrl)
    return null
  }

  if (allowedRoles && user && !roleAllowed(user.role, allowedRoles)) {
    const defaultMsg = wrongRoleMessage ?? "You don't have permission to access this page."
    return (
      <div className="container py-20 text-center space-y-4">
        <ShieldX className="h-16 w-16 text-muted-foreground mx-auto" />
        <h2 className="text-2xl font-bold">{defaultMsg}</h2>
        <Button asChild>
          <Link href="/dashboard">Go to Dashboard</Link>
        </Button>
      </div>
    )
  }

  return <>{children}</>
}
