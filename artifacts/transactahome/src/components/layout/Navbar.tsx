import * as React from "react"
import { Link, useLocation } from "wouter"
import { useAuth } from "@/hooks/use-auth"
import { useMode, type AppMode } from "@/hooks/use-mode"
import { useGetNotifications, useMarkNotificationRead } from "@workspace/api-client-react"
import { Button } from "@/components/ui/button"
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet"
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel,
  DropdownMenuSeparator, DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { Badge } from "@/components/ui/badge"
import {
  Home, Menu, User, Bell, LogOut, ArrowRight, Search,
  Building2, FileText, Heart, ShieldCheck, Settings,
  Calendar, Briefcase, LayoutDashboard, Tag, X,
} from "lucide-react"
import { cn } from "@/lib/utils"

// ─── Notification Bell ────────────────────────────────────────────────────────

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

// ─── Mode Toggle (header) ─────────────────────────────────────────────────────

function ModeToggle() {
  const { mode, setMode, isProfessional, isIndividual } = useMode()

  if (!isIndividual) return null

  return (
    <div className="hidden sm:flex items-center gap-0.5 rounded-full border bg-muted/50 p-0.5">
      <button
        onClick={() => setMode("buying")}
        className={cn(
          "px-3 py-1 rounded-full text-xs font-semibold transition-all",
          mode === "buying"
            ? "bg-background text-primary shadow-sm"
            : "text-muted-foreground hover:text-foreground"
        )}
      >
        Buying
      </button>
      <button
        onClick={() => setMode("selling")}
        className={cn(
          "px-3 py-1 rounded-full text-xs font-semibold transition-all",
          mode === "selling"
            ? "bg-background text-primary shadow-sm"
            : "text-muted-foreground hover:text-foreground"
        )}
      >
        Selling
      </button>
    </div>
  )
}

// ─── Nav Drawer ───────────────────────────────────────────────────────────────

interface NavLinkProps {
  href: string
  icon: React.ReactNode
  label: string
  onClick: () => void
  active?: boolean
}

function NavLink({ href, icon, label, onClick, active }: NavLinkProps) {
  return (
    <Link
      href={href}
      onClick={onClick}
      className={cn(
        "flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm font-medium transition-colors",
        active
          ? "bg-primary/10 text-primary"
          : "text-muted-foreground hover:bg-muted hover:text-foreground"
      )}
    >
      <span className="h-4 w-4 shrink-0">{icon}</span>
      {label}
    </Link>
  )
}

function NavDrawer({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { user, logout } = useAuth()
  const { mode, setMode, isProfessional, isIndividual } = useMode()
  const [location] = useLocation()

  function close() { onClose() }

  function handleModeSwitch(m: AppMode) {
    setMode(m)
    close()
  }

  const initials = user
    ? `${user.firstName?.[0] ?? ""}${user.lastName?.[0] ?? ""}`.toUpperCase()
    : "?"

  return (
    <Sheet open={open} onOpenChange={(v) => { if (!v) onClose() }}>
      <SheetContent side="left" className="w-[300px] sm:w-[320px] flex flex-col p-0 gap-0">
        {/* ── User header ── */}
        <div className="p-5 border-b bg-muted/30">
          <SheetHeader className="text-left p-0">
            <SheetTitle className="sr-only">Navigation</SheetTitle>
          </SheetHeader>
          {user ? (
            <div className="flex items-center gap-3">
              <div className="h-10 w-10 rounded-full bg-primary/15 flex items-center justify-center font-bold text-primary text-sm shrink-0">
                {initials}
              </div>
              <div className="min-w-0">
                <p className="font-semibold text-sm leading-tight truncate">
                  {user.firstName} {user.lastName}
                </p>
                <p className="text-xs text-muted-foreground truncate">{user.email}</p>
              </div>
            </div>
          ) : (
            <div className="space-y-2">
              <p className="text-sm text-muted-foreground">Sign in to access your account</p>
              <div className="flex gap-2">
                <Button size="sm" variant="outline" asChild onClick={close}>
                  <Link href="/login">Sign in</Link>
                </Button>
                <Button size="sm" asChild onClick={close}>
                  <Link href="/register">Sign up</Link>
                </Button>
              </div>
            </div>
          )}
        </div>

        {/* ── Mode switcher ── */}
        {user && isIndividual && (
          <div className="px-4 py-3 border-b">
            <p className="text-[11px] font-semibold text-muted-foreground uppercase tracking-wider mb-2">Current mode</p>
            <div className="grid grid-cols-2 gap-2">
              <button
                onClick={() => handleModeSwitch("buying")}
                className={cn(
                  "flex flex-col items-center gap-1.5 p-3 rounded-lg border-2 text-xs font-semibold transition-all",
                  mode === "buying"
                    ? "border-primary bg-primary/5 text-primary"
                    : "border-border text-muted-foreground hover:border-primary/30 hover:text-foreground"
                )}
              >
                <Search className="h-5 w-5" />
                Buying
              </button>
              <button
                onClick={() => handleModeSwitch("selling")}
                className={cn(
                  "flex flex-col items-center gap-1.5 p-3 rounded-lg border-2 text-xs font-semibold transition-all",
                  mode === "selling"
                    ? "border-primary bg-primary/5 text-primary"
                    : "border-border text-muted-foreground hover:border-primary/30 hover:text-foreground"
                )}
              >
                <Home className="h-5 w-5" />
                Selling
              </button>
            </div>
          </div>
        )}

        {user && isProfessional && (
          <div className="px-4 py-3 border-b">
            <div className="flex items-center gap-2 p-2.5 rounded-lg bg-purple-50 border border-purple-200">
              <Briefcase className="h-4 w-4 text-purple-600 shrink-0" />
              <span className="text-xs font-semibold text-purple-700 capitalize">
                Professional Account
              </span>
            </div>
          </div>
        )}

        {/* ── Navigation links ── */}
        <nav className="flex-1 overflow-y-auto px-3 py-3 space-y-0.5">
          <NavLink href="/dashboard" icon={<LayoutDashboard />} label="Dashboard" onClick={close} active={location === "/dashboard"} />

          <div className="pt-2 pb-1">
            <p className="px-3 text-[10px] font-semibold text-muted-foreground uppercase tracking-wider">Browse & Buy</p>
          </div>
          <NavLink href="/listings" icon={<Search />} label="Browse Properties" onClick={close} active={location === "/listings"} />
          <NavLink href="/favorites" icon={<Heart />} label="Favourites" onClick={close} active={location === "/favorites"} />

          {user && (
            <>
              <div className="pt-2 pb-1">
                <p className="px-3 text-[10px] font-semibold text-muted-foreground uppercase tracking-wider">Selling</p>
              </div>
              <NavLink href="/listings/new" icon={<Building2 />} label="List a Property" onClick={close} active={location === "/listings/new"} />

              <div className="pt-2 pb-1">
                <p className="px-3 text-[10px] font-semibold text-muted-foreground uppercase tracking-wider">Transactions</p>
              </div>
              <NavLink href="/cases" icon={<FileText />} label="My Cases" onClick={close} active={location.startsWith("/cases")} />
              <NavLink href="/viewings" icon={<Calendar />} label="Viewings" onClick={close} active={location === "/viewings"} />
              <NavLink href="/offers" icon={<Tag />} label="My Offers" onClick={close} active={location === "/offers"} />

              <div className="pt-2 pb-1">
                <p className="px-3 text-[10px] font-semibold text-muted-foreground uppercase tracking-wider">Account</p>
              </div>
              <NavLink href="/verify-identity" icon={<ShieldCheck />} label="Verification" onClick={close} active={location === "/verify-identity"} />
              <NavLink href="/profile" icon={<Settings />} label="Profile & Settings" onClick={close} active={location === "/profile"} />
            </>
          )}
        </nav>

        {/* ── Logout ── */}
        {user && (
          <div className="p-3 border-t">
            <button
              onClick={() => { close(); logout() }}
              className="flex items-center gap-3 w-full px-3 py-2.5 rounded-lg text-sm font-medium text-destructive hover:bg-destructive/10 transition-colors"
            >
              <LogOut className="h-4 w-4 shrink-0" />
              Sign out
            </button>
          </div>
        )}
      </SheetContent>
    </Sheet>
  )
}

// ─── Navbar ───────────────────────────────────────────────────────────────────

export function Navbar() {
  const { user, isAuthenticated } = useAuth()
  const [drawerOpen, setDrawerOpen] = React.useState(false)

  return (
    <>
      <header className="sticky top-0 z-50 w-full border-b bg-background/95 backdrop-blur supports-[backdrop-filter]:bg-background/60">
        <div className="container flex h-16 items-center justify-between gap-4">
          {/* Left: burger + logo */}
          <div className="flex items-center gap-3">
            <Button
              variant="ghost"
              size="icon"
              onClick={() => setDrawerOpen(true)}
              aria-label="Open navigation menu"
              className="text-muted-foreground hover:text-primary shrink-0"
            >
              <Menu className="h-5 w-5" />
            </Button>

            <Link href="/" className="flex items-center space-x-2">
              <div className="bg-primary text-primary-foreground p-1.5 rounded-md">
                <Home className="h-5 w-5" />
              </div>
              <span className="font-display font-bold text-xl hidden sm:inline-block tracking-tight text-primary">
                TransactaHome
              </span>
            </Link>
          </div>

          {/* Centre: mode toggle (logged-in individuals only) */}
          {isAuthenticated && <ModeToggle />}

          {/* Right: desktop nav links + bell + avatar */}
          <div className="flex items-center gap-2">
            {/* Desktop quick links (logged-out) */}
            {!isAuthenticated && (
              <nav className="hidden md:flex gap-4 mr-2">
                <Link href="/listings" className="text-sm font-medium text-muted-foreground hover:text-primary transition-colors">
                  Browse Properties
                </Link>
              </nav>
            )}

            {isAuthenticated ? (
              <>
                <NotificationBell userId={user?.id} />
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
                      <Link href="/dashboard" className="cursor-pointer">Dashboard</Link>
                    </DropdownMenuItem>
                    <DropdownMenuItem asChild>
                      <Link href="/cases" className="cursor-pointer">My Cases</Link>
                    </DropdownMenuItem>
                    <DropdownMenuItem asChild>
                      <Link href="/listings/new" className="cursor-pointer">List a Property</Link>
                    </DropdownMenuItem>
                    <DropdownMenuItem asChild>
                      <Link href="/favorites" className="cursor-pointer">Favourites</Link>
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
          </div>
        </div>
      </header>

      <NavDrawer open={drawerOpen} onClose={() => setDrawerOpen(false)} />
    </>
  )
}
