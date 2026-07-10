import * as React from "react"
import { Link, useLocation } from "wouter"
import { useAuth } from "@/hooks/use-auth"
import { useGetNotifications, useMarkNotificationRead } from "@workspace/api-client-react"
import { Button } from "@/components/ui/button"
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel,
  DropdownMenuSeparator, DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { Home, Menu, User, Bell, LogOut, ArrowRight } from "lucide-react"
import { cn } from "@/lib/utils"

function NotificationBell({ userId }: { userId?: string }) {
  const [, setLocation] = useLocation()
  const { data: notifications = [], refetch } = useGetNotifications(
    {},
    { query: { enabled: !!userId, refetchInterval: 30000 } as any }
  )
  const markRead = useMarkNotificationRead()

  const unread = notifications.filter((n: any) => !n.readAt).length

  async function handleClick(n: any) {
    if (!n.readAt) {
      await markRead.mutateAsync({ notificationId: n.id })
      refetch()
    }
    if (n.actionUrl) setLocation(n.actionUrl)
  }

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="icon" className="relative text-muted-foreground hover:text-primary">
          <Bell className="h-5 w-5" />
          {unread > 0 && (
            <span className="absolute -top-0.5 -right-0.5 h-4 w-4 rounded-full bg-destructive text-[10px] font-bold text-white flex items-center justify-center">
              {unread > 9 ? "9+" : unread}
            </span>
          )}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent className="w-80" align="end">
        <DropdownMenuLabel className="flex items-center justify-between">
          <span>Notifications</span>
          {unread > 0 && <span className="text-xs font-normal text-muted-foreground">{unread} unread</span>}
        </DropdownMenuLabel>
        <DropdownMenuSeparator />
        {notifications.length === 0 ? (
          <div className="py-6 text-center text-sm text-muted-foreground">No notifications yet</div>
        ) : (
          notifications.slice(0, 8).map((n: any) => (
            <DropdownMenuItem
              key={n.id}
              className={cn("flex flex-col items-start gap-0.5 cursor-pointer py-3", !n.readAt && "bg-primary/5")}
              onClick={() => handleClick(n)}
            >
              <div className="flex items-start justify-between gap-2 w-full">
                <span className={cn("text-sm leading-tight", !n.readAt && "font-semibold")}>{n.title}</span>
                {n.actionUrl && <ArrowRight className="h-3.5 w-3.5 text-muted-foreground shrink-0 mt-0.5" />}
              </div>
              <span className="text-xs text-muted-foreground leading-snug">{n.message}</span>
              <span className="text-[10px] text-muted-foreground/60 mt-0.5">
                {new Date(n.createdAt).toLocaleDateString("en-ZA", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}
              </span>
            </DropdownMenuItem>
          ))
        )}
        {notifications.length > 8 && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem className="text-center text-xs text-primary justify-center">
              View all notifications
            </DropdownMenuItem>
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

export function Navbar() {
  const { user, isAuthenticated, logout } = useAuth()
  const [location] = useLocation()

  return (
    <header className="sticky top-0 z-50 w-full border-b bg-background/95 backdrop-blur supports-[backdrop-filter]:bg-background/60">
      <div className="container flex h-16 items-center justify-between">
        <div className="flex items-center gap-6 md:gap-10">
          <Link href="/" className="flex items-center space-x-2">
            <div className="bg-primary text-primary-foreground p-1.5 rounded-md">
              <Home className="h-5 w-5" />
            </div>
            <span className="font-display font-bold text-xl hidden sm:inline-block tracking-tight text-primary">
              TransactaHome
            </span>
          </Link>
          <nav className="hidden md:flex gap-6">
            <Link href="/listings" className={cn("text-sm font-medium transition-colors hover:text-primary", location === "/listings" ? "text-primary" : "text-muted-foreground")}>
              Browse Properties
            </Link>
            <Link href="/how-it-works" className={cn("text-sm font-medium transition-colors hover:text-primary", location === "/how-it-works" ? "text-primary" : "text-muted-foreground")}>
              How It Works
            </Link>
          </nav>
        </div>

        <div className="flex items-center gap-2">
          {isAuthenticated ? (
            <>
              <div className="hidden md:flex">
                <NotificationBell userId={user?.id} />
              </div>
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button variant="ghost" className="relative h-9 w-9 rounded-full bg-primary/10">
                    <User className="h-5 w-5 text-primary" />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent className="w-56" align="end" forceMount>
                  <DropdownMenuLabel className="font-normal">
                    <div className="flex flex-col space-y-1">
                      <p className="text-sm font-medium leading-none">{user?.firstName} {user?.lastName}</p>
                      <p className="text-xs leading-none text-muted-foreground">{user?.email}</p>
                    </div>
                  </DropdownMenuLabel>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem asChild>
                    <Link href={user?.role === "seller" ? "/dashboard" : "/buyer-dashboard"} className="cursor-pointer">
                      Dashboard
                    </Link>
                  </DropdownMenuItem>
                  <DropdownMenuItem asChild>
                    <Link href="/cases" className="cursor-pointer">My Cases</Link>
                  </DropdownMenuItem>
                  {user?.role === "seller" && (
                    <DropdownMenuItem asChild>
                      <Link href="/listings/new" className="cursor-pointer">List a Property</Link>
                    </DropdownMenuItem>
                  )}
                  {user?.role === "buyer" && (
                    <DropdownMenuItem asChild>
                      <Link href="/favorites" className="cursor-pointer">Saved Properties</Link>
                    </DropdownMenuItem>
                  )}
                  <DropdownMenuSeparator />
                  <DropdownMenuItem onClick={logout} className="text-destructive cursor-pointer">
                    <LogOut className="mr-2 h-4 w-4" />Log out
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            </>
          ) : (
            <div className="hidden md:flex gap-2">
              <Button variant="ghost" asChild><Link href="/login">Log in</Link></Button>
              <Button variant="default" asChild><Link href="/register">Sign up</Link></Button>
            </div>
          )}

          <Button variant="ghost" size="icon" className="md:hidden">
            <Menu className="h-5 w-5" />
          </Button>
        </div>
      </div>
    </header>
  )
}
