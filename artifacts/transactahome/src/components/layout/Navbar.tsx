import * as React from "react"
import { Link, useLocation } from "wouter"
import { useAuth } from "@/hooks/use-auth"
import { useMode, type AppMode } from "@/hooks/use-mode"
import { useAddCapability } from "@/hooks/use-capabilities"
import { useGetNotifications, useMarkNotificationRead } from "@workspace/api-client-react"
import { Button } from "@/components/ui/button"
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet"
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel,
  DropdownMenuSeparator, DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import {
  Home, Menu, User, Bell, LogOut, ArrowRight, Search,
  Building2, FileText, Heart, ShieldCheck, Settings,
  Calendar, Briefcase, LayoutDashboard, Tag, X, Sparkles, CheckCircle2, ShieldAlert,
  Landmark as LandmarkIcon, TrendingUp as TrendingUpIcon
} from "lucide-react"
import { cn } from "@/lib/utils"
import { useToast } from "@/hooks/use-toast"

// ─── Notification Bell ────────────────────────────────────────────────────────

function NotificationBell({ userId }: { userId?: string }) {
  const [, setLocation] = useLocation()
  const { data: notifications = [], refetch } = useGetNotifications(
    {},
    { query: { enabled: !!userId, refetchInterval: 30000 } as any }
  )
  const markRead = useMarkNotificationRead()
  const unread = (notifications as any[]).filter((n: any) => !n.readAt).length

  async function handleClick(n: any) {
    if (!n.readAt) { await markRead.mutateAsync({ notificationId: n.id }); refetch() }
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
        {(notifications as any[]).length === 0 ? (
          <div className="py-6 text-center text-sm text-muted-foreground">No notifications yet</div>
        ) : (
          (notifications as any[]).slice(0, 8).map((n: any) => (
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
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

// ─── Mode toggle pill (desktop header) ────────────────────────────────────────

function ModeToggle() {
  const { mode, setMode, availableModes, hasSeller } = useMode()
  const { user } = useAuth()
  if (!user) return null

  return (
    <div className="hidden sm:flex items-center gap-0.5 rounded-full border bg-muted/50 p-0.5">
      {availableModes.map(m => (
        <button
          key={m}
          onClick={() => setMode(m)}
          className={cn(
            "px-3 py-1 rounded-full text-xs font-semibold transition-all capitalize",
            mode === m
              ? "bg-background text-primary shadow-sm"
              : "text-muted-foreground hover:text-foreground"
          )}
        >
          {m}
        </button>
      ))}
      {/* If no seller cap yet, show a subtle "Sell" hint */}
      {!hasSeller && (
        <Link
          href="/listings/new"
          className="px-3 py-1 rounded-full text-xs font-semibold text-muted-foreground hover:text-primary transition-all flex items-center gap-1"
        >
          <Sparkles className="h-3 w-3" />
          Sell
        </Link>
      )}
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
        active ? "bg-primary/10 text-primary" : "text-muted-foreground hover:bg-muted hover:text-foreground"
      )}
    >
      <span className="h-4 w-4 shrink-0">{icon}</span>
      {label}
    </Link>
  )
}

// Mode switcher button inside the drawer
function DrawerModeButton({
  m, current, onClick
}: { m: AppMode; current: AppMode; onClick: () => void }) {
  const labels: Record<AppMode, string> = { buying: "Buying", selling: "Selling", professional: "Professional" }
  const icons: Record<AppMode, React.ReactNode> = {
    buying: <Search className="h-5 w-5" />,
    selling: <Home className="h-5 w-5" />,
    professional: <Briefcase className="h-5 w-5" />,
  }
  return (
    <button
      onClick={onClick}
      className={cn(
        "flex flex-col items-center gap-1.5 p-3 rounded-lg border-2 text-xs font-semibold transition-all flex-1",
        current === m
          ? "border-primary bg-primary/5 text-primary"
          : "border-border text-muted-foreground hover:border-primary/30 hover:text-foreground"
      )}
    >
      {icons[m]}
      {labels[m]}
    </button>
  )
}

function NavDrawer({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { user, logout } = useAuth()
  const { mode, setMode, availableModes, hasSeller, isProfessional, isIndividual } = useMode()
  const { addCapability, isPending: activatingCap } = useAddCapability()
  const [location] = useLocation()
  const { toast } = useToast()

  function close() { onClose() }

  function handleModeSwitch(m: AppMode) {
    setMode(m)
    close()
  }

  async function handleActivateSelling() {
    const result = await addCapability("seller")
    if (result.ok) {
      setMode("selling")
      close()
      toast({ title: "Selling mode activated!", description: "You can now list properties and receive offers." })
    } else {
      toast({ variant: "destructive", title: "Couldn't activate selling", description: result.error })
    }
  }

  const initials = user
    ? `${user.firstName?.[0] ?? ""}${user.lastName?.[0] ?? ""}`.toUpperCase()
    : "?"

  const caps: string[] = user?.capabilities ?? ["buyer"]

  return (
    <Sheet open={open} onOpenChange={(v) => { if (!v) onClose() }}>
      <SheetContent side="left" className="w-[300px] sm:w-[320px] flex flex-col p-0 gap-0">
        {/* ── User header ── */}
        <div className="p-5 border-b bg-muted/30">
          <SheetHeader className="text-left p-0">
            <SheetTitle className="sr-only">Navigation</SheetTitle>
          </SheetHeader>
          {user ? (
            <div className="flex items-start gap-3">
              <div className="h-10 w-10 rounded-full bg-primary/15 flex items-center justify-center font-bold text-primary text-sm shrink-0">
                {initials}
              </div>
              <div className="min-w-0 flex-1">
                <p className="font-semibold text-sm leading-tight truncate">{user.firstName} {user.lastName}</p>
                <p className="text-xs text-muted-foreground truncate">{user.email}</p>
                {/* Capability badges */}
                <div className="flex flex-wrap gap-1 mt-1.5">
                  {caps.includes("buyer") && (
                    <span className="inline-flex items-center gap-0.5 rounded-full bg-blue-50 text-blue-700 border border-blue-200 text-[10px] font-semibold px-1.5 py-0.5">
                      <CheckCircle2 className="h-2.5 w-2.5" />Buyer
                    </span>
                  )}
                  {caps.includes("seller") && (
                    <span className="inline-flex items-center gap-0.5 rounded-full bg-green-50 text-green-700 border border-green-200 text-[10px] font-semibold px-1.5 py-0.5">
                      <CheckCircle2 className="h-2.5 w-2.5" />Seller
                    </span>
                  )}
                  {caps.some(c => ["transfer_attorney", "bond_attorney", "bond_originator"].includes(c)) && (
                    <span className="inline-flex items-center gap-0.5 rounded-full bg-purple-50 text-purple-700 border border-purple-200 text-[10px] font-semibold px-1.5 py-0.5">
                      <Briefcase className="h-2.5 w-2.5" />Pro
                    </span>
                  )}
                </div>
              </div>
            </div>
          ) : (
            <div className="space-y-2">
              <p className="text-sm text-muted-foreground">Sign in to access your account</p>
              <div className="flex gap-2">
                <Button size="sm" variant="outline" asChild onClick={close}><Link href="/login">Sign in</Link></Button>
                <Button size="sm" asChild onClick={close}><Link href="/register">Sign up</Link></Button>
              </div>
            </div>
          )}
        </div>

        {/* ── Mode switcher ── */}
        {user && (
          <div className="px-4 py-3 border-b space-y-2">
            <p className="text-[11px] font-semibold text-muted-foreground uppercase tracking-wider">Mode</p>

            {/* Available modes */}
            {availableModes.length > 0 && (
              <div className="flex gap-2">
                {availableModes.map(m => (
                  <DrawerModeButton key={m} m={m} current={mode} onClick={() => handleModeSwitch(m)} />
                ))}
              </div>
            )}

            {/* Activate selling CTA (when seller cap not yet active) */}
            {!hasSeller && (
              <button
                onClick={handleActivateSelling}
                disabled={activatingCap}
                className="w-full flex items-center justify-center gap-2 px-3 py-2 rounded-lg border-2 border-dashed border-primary/30 text-sm text-primary font-medium hover:border-primary hover:bg-primary/5 transition-all disabled:opacity-50"
              >
                <Sparkles className="h-4 w-4" />
                {activatingCap ? "Activating…" : "Activate selling"}
              </button>
            )}
          </div>
        )}

        {/* ── Navigation links — contextual by mode ── */}
        <nav className="flex-1 overflow-y-auto px-3 py-3 space-y-0.5">
          <NavLink href="/dashboard" icon={<LayoutDashboard />} label="Dashboard" onClick={close} active={location === "/dashboard"} />

          {/* Buying section — always shown */}
          <div className="pt-2 pb-1">
            <p className="px-3 text-[10px] font-semibold text-muted-foreground uppercase tracking-wider">Buying</p>
          </div>
          <NavLink href="/listings" icon={<Search />} label="Browse Properties" onClick={close} active={location === "/listings"} />
          <NavLink href="/favorites" icon={<Heart />} label="Favourites" onClick={close} active={location === "/favorites"} />

          {user && (
            <>
              <NavLink href="/viewings" icon={<Calendar />} label="My Viewings" onClick={close} active={location === "/viewings"} />
              <NavLink href="/offers" icon={<Tag />} label="My Offers" onClick={close} active={location === "/offers"} />
            </>
          )}

          {/* Selling section — shown when user has seller capability */}
          {user && hasSeller && (
            <>
              <div className="pt-2 pb-1">
                <p className="px-3 text-[10px] font-semibold text-muted-foreground uppercase tracking-wider">Selling</p>
              </div>
              <NavLink href="/listings/new" icon={<Building2 />} label="New Listing" onClick={close} active={location === "/listings/new"} />
              <NavLink href="/dashboard" icon={<LayoutDashboard />} label="My Listings" onClick={() => { setMode("selling"); close() }} />
            </>
          )}

          {/* Professional section */}
          {user && isProfessional && (
            <>
              <div className="pt-2 pb-1">
                <p className="px-3 text-[10px] font-semibold text-muted-foreground uppercase tracking-wider">Professional</p>
              </div>
              <NavLink href="/cases" icon={<FileText />} label="My Cases" onClick={close} active={location.startsWith("/cases")} />
            </>
          )}

          <NavLink href="/market-insights" icon={<TrendingUpIcon />} label="Market Insights" onClick={close} active={location.startsWith("/market-insights")} />

          {user && <LenderNavSection close={close} location={location} />}

          {/* Transactions section — shown to all logged-in users */}
          {user && (
            <>
              <div className="pt-2 pb-1">
                <p className="px-3 text-[10px] font-semibold text-muted-foreground uppercase tracking-wider">Transactions</p>
              </div>
              <NavLink href="/cases" icon={<FileText />} label="All Cases" onClick={close} active={location.startsWith("/cases")} />
            </>
          )}

          {/* Admin section */}
          {user?.role === "admin" && (
            <>
              <div className="pt-2 pb-1">
                <p className="px-3 text-[10px] font-semibold text-muted-foreground uppercase tracking-wider">Admin</p>
              </div>
              <NavLink href="/admin/cases" icon={<ShieldAlert />} label="Case Health" onClick={close} active={location === "/admin/cases"} />
            </>
          )}

          {/* Account section */}
          {user && (
            <>
              <div className="pt-2 pb-1">
                <p className="px-3 text-[10px] font-semibold text-muted-foreground uppercase tracking-wider">Account</p>
              </div>
              <NavLink href="/verify-identity" icon={<ShieldCheck />} label="Verification" onClick={close} active={location === "/verify-identity"} />
              <NavLink href="/profile" icon={<Settings />} label="Profile &amp; Settings" onClick={close} active={location === "/profile"} />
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

          {/* Centre: mode toggle pill (shows available modes) */}
          {isAuthenticated && <ModeToggle />}

          {/* Right: desktop links + bell + avatar */}
          <div className="flex items-center gap-2">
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
                    <DropdownMenuItem asChild><Link href="/dashboard" className="cursor-pointer">Dashboard</Link></DropdownMenuItem>
                    <DropdownMenuItem asChild><Link href="/cases" className="cursor-pointer">My Cases</Link></DropdownMenuItem>
                    <DropdownMenuItem asChild><Link href="/listings/new" className="cursor-pointer">List a Property</Link></DropdownMenuItem>
                    <DropdownMenuItem asChild><Link href="/favorites" className="cursor-pointer">Favourites</Link></DropdownMenuItem>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem asChild><Link href="/profile" className="cursor-pointer">Settings</Link></DropdownMenuItem>
                    {user?.role === "admin" && (
                      <>
                        <DropdownMenuSeparator />
                        <DropdownMenuItem asChild>
                          <Link href="/admin/cases" className="cursor-pointer flex items-center gap-2">
                            <ShieldAlert className="h-3.5 w-3.5 text-red-500" />
                            Case Health
                          </Link>
                        </DropdownMenuItem>
                      </>
                    )}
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


/**
 * Bank workspace link — rendered only for accounts mapped to a lender
 * (server-side lender_users mapping; /api/lender/me reports it).
 */
function LenderNavSection({ close, location }: { close: () => void; location: string }) {
  const [bank, setBank] = React.useState<string | null>(null)
  React.useEffect(() => {
    const token = localStorage.getItem("transactahome_token")
    if (!token) return
    fetch("/api/lender/me", { headers: { Authorization: `Bearer ${token}` } })
      .then(response => response.ok ? response.json() : null)
      .then(data => setBank(data?.bankName ?? null))
      .catch(() => setBank(null))
  }, [])
  if (!bank) return null
  return (
    <>
      <div className="pt-2 pb-1">
        <p className="px-3 text-[10px] font-semibold text-muted-foreground uppercase tracking-wider">{bank}</p>
      </div>
      <NavLink href="/lender" icon={<LandmarkIcon />} label="Bond Desk" onClick={close} active={location.startsWith("/lender")} />
    </>
  )
}
