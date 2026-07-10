import { Link } from "wouter"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { Search, Home, FileText, CheckCircle2, ShieldCheck, ArrowRight, Building2, LayoutDashboard, Sparkles } from "lucide-react"
import { useAuth } from "@/hooks/use-auth"
import { useMode } from "@/hooks/use-mode"

// ─── Logged-in landing ─────────────────────────────────────────────────────────

function LoggedInHome() {
  const { user } = useAuth()
  const { mode, setMode, hasSeller, availableModes } = useMode()

  return (
    <div className="flex flex-col w-full">
      {/* Personalised hero */}
      <section className="bg-primary text-primary-foreground py-16 md:py-20">
        <div className="container mx-auto px-4">
          <p className="text-primary-foreground/70 text-sm font-medium mb-2">
            Welcome back
          </p>
          <h1 className="font-display text-3xl md:text-4xl font-bold mb-4">
            {user?.firstName} {user?.lastName}
          </h1>
          <p className="text-primary-foreground/70 text-base mb-8 max-w-lg">
            You have buyer access by default. Switch modes in the menu to view your listings, offers, and cases.
          </p>
          <div className="flex flex-wrap gap-3">
            <Button size="lg" asChild className="bg-secondary text-secondary-foreground hover:bg-secondary/90">
              <Link href="/dashboard">
                <LayoutDashboard className="mr-2 h-5 w-5" />
                Go to Dashboard
              </Link>
            </Button>
            <Button size="lg" variant="outline" asChild className="border-primary-foreground/20 bg-white text-primary hover:bg-primary-foreground/10">
              <Link href="/listings">
                <Search className="mr-2 h-5 w-5" />
                Browse Properties
              </Link>
            </Button>
            {!hasSeller && (
              <Button size="lg" variant="outline" asChild className="border-primary-foreground/20 bg-transparent text-primary-foreground hover:bg-primary-foreground/10">
                <Link href="/listings/new">
                  <Sparkles className="mr-2 h-4 w-4" />
                  List a property
                </Link>
              </Button>
            )}
          </div>
        </div>
      </section>

      {/* Active contexts */}
      <section className="py-12 bg-muted/30">
        <div className="container mx-auto px-4">
          <h2 className="font-display text-xl font-bold mb-6">Your active modes</h2>
          <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {/* Buying card */}
            <Link href="/dashboard" onClick={() => setMode("buying")} className="group block">
              <Card className="border hover:border-primary/30 hover:shadow-md transition-all cursor-pointer">
                <CardContent className="pt-6 pb-5">
                  <div className="flex items-start gap-4">
                    <div className="h-10 w-10 rounded-lg bg-blue-50 flex items-center justify-center shrink-0 group-hover:bg-blue-100 transition-colors">
                      <Search className="h-5 w-5 text-blue-600" />
                    </div>
                    <div>
                      <div className="flex items-center gap-2 mb-1">
                        <h3 className="font-semibold text-base">Buying</h3>
                        <CheckCircle2 className="h-4 w-4 text-green-500" />
                      </div>
                      <p className="text-sm text-muted-foreground">Browse listings, viewings, offers &amp; cases</p>
                    </div>
                  </div>
                </CardContent>
              </Card>
            </Link>

            {/* Selling card */}
            {hasSeller ? (
              <Link href="/dashboard" onClick={() => setMode("selling")} className="group block">
                <Card className="border hover:border-primary/30 hover:shadow-md transition-all cursor-pointer">
                  <CardContent className="pt-6 pb-5">
                    <div className="flex items-start gap-4">
                      <div className="h-10 w-10 rounded-lg bg-green-50 flex items-center justify-center shrink-0 group-hover:bg-green-100 transition-colors">
                        <Home className="h-5 w-5 text-green-600" />
                      </div>
                      <div>
                        <div className="flex items-center gap-2 mb-1">
                          <h3 className="font-semibold text-base">Selling</h3>
                          <CheckCircle2 className="h-4 w-4 text-green-500" />
                        </div>
                        <p className="text-sm text-muted-foreground">Listings, offers received, compliance</p>
                      </div>
                    </div>
                  </CardContent>
                </Card>
              </Link>
            ) : (
              <Link href="/listings/new" className="group block">
                <Card className="border border-dashed border-muted-foreground/30 hover:border-primary/40 hover:shadow-md transition-all cursor-pointer">
                  <CardContent className="pt-6 pb-5">
                    <div className="flex items-start gap-4">
                      <div className="h-10 w-10 rounded-lg bg-muted flex items-center justify-center shrink-0 group-hover:bg-primary/10 transition-colors">
                        <Sparkles className="h-5 w-5 text-muted-foreground group-hover:text-primary" />
                      </div>
                      <div>
                        <div className="flex items-center gap-2 mb-1">
                          <h3 className="font-semibold text-base text-muted-foreground group-hover:text-foreground">Selling</h3>
                          <span className="text-[10px] font-semibold text-muted-foreground border rounded-full px-1.5 py-0.5">Not active</span>
                        </div>
                        <p className="text-sm text-muted-foreground">Create a listing to activate seller mode</p>
                      </div>
                    </div>
                  </CardContent>
                </Card>
              </Link>
            )}

            {/* Professional card (if applicable) */}
            {availableModes.includes("professional") && (
              <Link href="/dashboard" onClick={() => setMode("professional")} className="group block">
                <Card className="border hover:border-purple-300 hover:shadow-md transition-all cursor-pointer">
                  <CardContent className="pt-6 pb-5">
                    <div className="flex items-start gap-4">
                      <div className="h-10 w-10 rounded-lg bg-purple-50 flex items-center justify-center shrink-0">
                        <Building2 className="h-5 w-5 text-purple-600" />
                      </div>
                      <div>
                        <div className="flex items-center gap-2 mb-1">
                          <h3 className="font-semibold text-base">Professional</h3>
                          <CheckCircle2 className="h-4 w-4 text-green-500" />
                        </div>
                        <p className="text-sm text-muted-foreground">Cases, tasks, and client work</p>
                      </div>
                    </div>
                  </CardContent>
                </Card>
              </Link>
            )}
          </div>
        </div>
      </section>

      {/* Quick actions */}
      <section className="py-10 bg-background border-t">
        <div className="container mx-auto px-4">
          <h2 className="font-display text-xl font-bold mb-5">Quick actions</h2>
          <div className="flex flex-wrap gap-3">
            <Button variant="outline" asChild><Link href="/listings">Browse properties</Link></Button>
            <Button variant="outline" asChild><Link href="/cases">My cases</Link></Button>
            <Button variant="outline" asChild><Link href="/offers">My offers</Link></Button>
            <Button variant="outline" asChild><Link href="/listings/new">List a property</Link></Button>
            <Button variant="outline" asChild><Link href="/favorites">Favourites</Link></Button>
          </div>
        </div>
      </section>
    </div>
  )
}

// ─── Main export ───────────────────────────────────────────────────────────────

export default function HomePage() {
  const { isAuthenticated } = useAuth()

  if (isAuthenticated) {
    return <LoggedInHome />
  }

  return (
    <div className="flex flex-col w-full">
      {/* Hero Section */}
      <section className="relative overflow-hidden bg-primary text-primary-foreground py-24 md:py-32">
        <div className="absolute inset-0 z-0 bg-[url('https://images.unsplash.com/photo-1600596542815-ffad4c1539a9?q=80&w=2075&auto=format&fit=crop')] opacity-10 mix-blend-overlay bg-cover bg-center" />
        <div className="container relative z-10 mx-auto flex flex-col items-center text-center px-4">
          <div className="inline-flex items-center rounded-full border border-secondary/30 bg-secondary/10 px-3 py-1 text-sm font-medium text-secondary mb-8">
            <ShieldCheck className="mr-2 h-4 w-4" />
            South Africa's Trusted FSBO Platform
          </div>
          <h1 className="font-display text-4xl md:text-6xl lg:text-7xl font-bold tracking-tight max-w-4xl leading-tight mb-6">
            Buy or sell your home. <span className="text-secondary">Keep your equity.</span>
          </h1>
          <p className="text-lg md:text-xl text-primary-foreground/80 max-w-2xl mb-10">
            One account, both sides of the deal. List your property for free, find verified buyers, and manage the entire transaction — or browse thousands of FSBO listings and make offers directly.
          </p>
          <div className="flex flex-col sm:flex-row gap-4 w-full sm:w-auto">
            <Button size="lg" className="bg-secondary text-secondary-foreground hover:bg-secondary/90 h-14 px-8 text-base font-semibold" asChild>
              <Link href="/register">
                <Home className="mr-2 h-5 w-5" />
                Sell Your Property
              </Link>
            </Button>
            <Button size="lg" variant="outline" className="border-primary-foreground/20 text-primary hover:bg-primary-foreground/10 h-14 px-8 text-base bg-white font-semibold" asChild>
              <Link href="/listings">
                <Search className="mr-2 h-5 w-5" />
                Browse Properties
              </Link>
            </Button>
          </div>
          <p className="mt-6 text-sm text-primary-foreground/60">
            One account for buying and selling.{" "}
            <Link href="/register" className="underline text-primary-foreground/80 hover:text-primary-foreground">
              Sign up free
            </Link>
          </p>
        </div>
      </section>

      {/* Value Props */}
      <section className="py-20 bg-muted/50">
        <div className="container mx-auto px-4">
          <div className="text-center mb-16">
            <h2 className="font-display text-3xl md:text-4xl font-bold text-foreground mb-4">One account. Full access.</h2>
            <p className="text-muted-foreground text-lg max-w-2xl mx-auto">
              Whether you're selling your current home or buying your next one — your TransactaHome account does both. No separate logins. No switching accounts.
            </p>
          </div>
          <div className="grid md:grid-cols-3 gap-8">
            <Card className="border-none shadow-sm hover:shadow-md transition-shadow">
              <CardContent className="pt-8 flex flex-col items-center text-center">
                <div className="h-14 w-14 rounded-full bg-primary/10 flex items-center justify-center mb-6">
                  <Home className="h-7 w-7 text-primary" />
                </div>
                <h3 className="text-xl font-bold font-display mb-3">Sell without an agent</h3>
                <p className="text-muted-foreground">List your property, manage viewings, review offers, and sign digitally — all from your dashboard. Save the 7% commission.</p>
              </CardContent>
            </Card>
            <Card className="border-none shadow-sm hover:shadow-md transition-shadow">
              <CardContent className="pt-8 flex flex-col items-center text-center">
                <div className="h-14 w-14 rounded-full bg-secondary/20 flex items-center justify-center mb-6">
                  <ShieldCheck className="h-7 w-7 text-secondary-foreground" />
                </div>
                <h3 className="text-xl font-bold font-display mb-3">Buy with confidence</h3>
                <p className="text-muted-foreground">Browse verified listings, request viewings instantly, and submit legally binding offers — all with POPIA-compliant identity verification.</p>
              </CardContent>
            </Card>
            <Card className="border-none shadow-sm hover:shadow-md transition-shadow">
              <CardContent className="pt-8 flex flex-col items-center text-center">
                <div className="h-14 w-14 rounded-full bg-primary/10 flex items-center justify-center mb-6">
                  <FileText className="h-7 w-7 text-primary" />
                </div>
                <h3 className="text-xl font-bold font-display mb-3">Manage the transaction</h3>
                <p className="text-muted-foreground">FICA, Electrical, Beetle, and Gas certificates. Bond applications. Transfer attorneys. Our cockpit tracks every step from offer to registration.</p>
              </CardContent>
            </Card>
          </div>
        </div>
      </section>

      {/* How It Works */}
      <section className="py-20 bg-background">
        <div className="container mx-auto px-4">
          <div className="text-center mb-16">
            <h2 className="font-display text-3xl md:text-4xl font-bold text-foreground mb-4">How it works</h2>
            <p className="text-muted-foreground text-lg max-w-xl mx-auto">From listing to keys handed over, we handle the process.</p>
          </div>
          <div className="grid md:grid-cols-2 gap-x-16 gap-y-8 max-w-4xl mx-auto">
            {[
              { step: "1", title: "Create your account", body: "One sign-up gives you full buyer access immediately. Add selling capability any time — no new account needed." },
              { step: "2", title: "List or browse", body: "Add your property in minutes, or search thousands of FSBO listings. Switch between buying and selling from the menu." },
              { step: "3", title: "Make and receive offers", body: "Digital offers to purchase, counters, and acceptance — all legally binding, all tracked in your case dashboard." },
              { step: "4", title: "Transaction managed to transfer", body: "Bond applications, compliance certificates, Deeds Office registration — we guide every party to the finish line." },
            ].map(({ step, title, body }) => (
              <div key={step} className="flex gap-5">
                <div className="flex-shrink-0 h-10 w-10 rounded-full bg-primary text-primary-foreground flex items-center justify-center font-bold text-base">{step}</div>
                <div>
                  <h3 className="font-semibold text-lg font-display mb-1">{title}</h3>
                  <p className="text-muted-foreground text-sm leading-relaxed">{body}</p>
                </div>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* CTA Banner */}
      <section className="py-16 bg-primary text-primary-foreground">
        <div className="container mx-auto px-4 text-center">
          <h2 className="font-display text-3xl md:text-4xl font-bold mb-4">Ready to transact the smart way?</h2>
          <p className="text-primary-foreground/80 text-lg mb-8 max-w-xl mx-auto">
            Join thousands of South Africans saving on commission and completing property transactions with total control.
          </p>
          <div className="flex flex-col sm:flex-row gap-4 justify-center">
            <Button size="lg" className="bg-secondary text-secondary-foreground hover:bg-secondary/90 h-12 px-8 text-base" asChild>
              <Link href="/register">Get started free <ArrowRight className="ml-2 h-5 w-5" /></Link>
            </Button>
            <Button size="lg" variant="outline" className="border-primary-foreground/20 text-primary bg-white hover:bg-primary-foreground/10 h-12 px-8 text-base" asChild>
              <Link href="/listings">Browse listings</Link>
            </Button>
          </div>
        </div>
      </section>
    </div>
  )
}
