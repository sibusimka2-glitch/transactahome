import { Link } from "wouter"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { Search, Home, FileText, CheckCircle2, ShieldCheck, ArrowRight } from "lucide-react"
import { useAuth } from "@/hooks/use-auth"

export default function HomePage() {
  const { isAuthenticated } = useAuth()

  return (
    <div className="flex flex-col w-full">
      {/* Hero Section */}
      <section className="relative overflow-hidden bg-primary text-primary-foreground py-24 md:py-32">
        <div className="absolute inset-0 z-0 bg-[url('https://images.unsplash.com/photo-1600596542815-ffad4c1539a9?q=80&w=2075&auto=format&fit=crop')] opacity-10 mix-blend-overlay bg-cover bg-center"></div>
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
              <Link href={isAuthenticated ? "/listings/new" : "/register"}>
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
          {!isAuthenticated && (
            <p className="mt-6 text-sm text-primary-foreground/60">
              One account for buying and selling.{" "}
              <Link href="/register" className="underline text-primary-foreground/80 hover:text-primary-foreground">
                Sign up free
              </Link>
            </p>
          )}
        </div>
      </section>

      {/* Value Prop Section */}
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
                <p className="text-muted-foreground">
                  List your property, manage viewings, review offers, and sign digitally — all from your dashboard. Save the 7% commission.
                </p>
              </CardContent>
            </Card>

            <Card className="border-none shadow-sm hover:shadow-md transition-shadow">
              <CardContent className="pt-8 flex flex-col items-center text-center">
                <div className="h-14 w-14 rounded-full bg-secondary/20 flex items-center justify-center mb-6">
                  <ShieldCheck className="h-7 w-7 text-secondary-foreground" />
                </div>
                <h3 className="text-xl font-bold font-display mb-3">Buy with confidence</h3>
                <p className="text-muted-foreground">
                  Browse verified listings, request viewings instantly, and submit legally binding offers — all with POPIA-compliant identity verification.
                </p>
              </CardContent>
            </Card>

            <Card className="border-none shadow-sm hover:shadow-md transition-shadow">
              <CardContent className="pt-8 flex flex-col items-center text-center">
                <div className="h-14 w-14 rounded-full bg-primary/10 flex items-center justify-center mb-6">
                  <FileText className="h-7 w-7 text-primary" />
                </div>
                <h3 className="text-xl font-bold font-display mb-3">Manage the transaction</h3>
                <p className="text-muted-foreground">
                  FICA, Electrical, Beetle, and Gas certificates. Bond applications. Transfer attorneys. Our cockpit tracks every step from offer to registration.
                </p>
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
            <p className="text-muted-foreground text-lg max-w-xl mx-auto">
              From listing to keys handed over, we handle the process.
            </p>
          </div>

          <div className="grid md:grid-cols-2 gap-x-16 gap-y-8 max-w-4xl mx-auto">
            {[
              { step: "1", title: "Create your account", body: "One sign-up gives you a full buyer and seller profile. Verify your identity to unlock offers and viewings." },
              { step: "2", title: "List or browse", body: "Add your property in minutes, or search thousands of FSBO listings. Switch between buying and selling in one tap." },
              { step: "3", title: "Make and receive offers", body: "Digital offers to purchase, counters, and acceptance — all legally binding, all tracked in your case dashboard." },
              { step: "4", title: "Transaction managed to transfer", body: "Bond applications, compliance certificates, Deeds Office registration — we guide every party to the finish line." },
            ].map(({ step, title, body }) => (
              <div key={step} className="flex gap-5">
                <div className="flex-shrink-0 h-10 w-10 rounded-full bg-primary text-primary-foreground flex items-center justify-center font-bold text-base">
                  {step}
                </div>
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
              <Link href={isAuthenticated ? "/dashboard" : "/register"}>
                {isAuthenticated ? "Go to Dashboard" : "Get started free"}
                <ArrowRight className="ml-2 h-5 w-5" />
              </Link>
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
