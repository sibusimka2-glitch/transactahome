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

  if (allowedRoles && user && !allowedRoles.includes(user.role)) {
    const defaultMsg = wrongRoleMessage ?? "You don't have permission to access this page."
    const dashboardHref = user.role === "seller" ? "/dashboard" : "/buyer-dashboard"
    return (
      <div className="container py-20 text-center space-y-4">
        <ShieldX className="h-16 w-16 text-muted-foreground mx-auto" />
        <h2 className="text-2xl font-bold">{defaultMsg}</h2>
        <Button asChild>
          <Link href={dashboardHref}>Go to Dashboard</Link>
        </Button>
      </div>
    )
  }

  return <>{children}</>
}
