import { Link } from "wouter"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { Search, Home, FileText, CheckCircle2, ShieldCheck, ArrowRight } from "lucide-react"

export default function HomePage() {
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
            Sell your home. <span className="text-secondary">Keep your equity.</span>
          </h1>
          <p className="text-lg md:text-xl text-primary-foreground/80 max-w-2xl mb-10">
            Everything an estate agent does, done better, for a fraction of the cost. 
            List for free, find verified buyers, and navigate the transaction with our digital conveyancing cockpit.
          </p>
          <div className="flex flex-col sm:flex-row gap-4 w-full sm:w-auto">
            <Button size="lg" className="bg-secondary text-secondary-foreground hover:bg-secondary/90 h-14 px-8 text-base" asChild>
              <Link href="/register?role=seller">List Your Property Free</Link>
            </Button>
            <Button size="lg" variant="outline" className="border-primary-foreground/20 text-primary hover:bg-primary-foreground/10 h-14 px-8 text-base bg-white" asChild>
              <Link href="/listings">
                <Search className="mr-2 h-5 w-5" />
                Browse Properties
              </Link>
            </Button>
          </div>
        </div>
      </section>

      {/* Value Prop Section */}
      <section className="py-20 bg-muted/50">
        <div className="container mx-auto px-4">
          <div className="text-center mb-16">
            <h2 className="font-display text-3xl md:text-4xl font-bold text-foreground mb-4">Why pay 7% commission?</h2>
            <p className="text-muted-foreground text-lg max-w-2xl mx-auto">
              We've digitized the entire property transaction process. You get expert guidance and legal compliance without the hefty agent fees.
            </p>
          </div>

          <div className="grid md:grid-cols-3 gap-8">
            <Card className="border-none shadow-sm hover:shadow-md transition-shadow">
              <CardContent className="pt-8 flex flex-col items-center text-center">
                <div className="h-14 w-14 rounded-full bg-primary/10 flex items-center justify-center mb-6">
                  <Home className="h-7 w-7 text-primary" />
                </div>
                <h3 className="text-xl font-bold font-display mb-3">Total Control</h3>
                <p className="text-muted-foreground">
                  Manage viewings on your schedule. Chat directly with buyers. Review and sign offers instantly from your dashboard.
                </p>
              </CardContent>
            </Card>

            <Card className="border-none shadow-sm hover:shadow-md transition-shadow">
              <CardContent className="pt-8 flex flex-col items-center text-center">
                <div className="h-14 w-14 rounded-full bg-secondary/20 flex items-center justify-center mb-6">
                  <ShieldCheck className="h-7 w-7 text-secondary-foreground" />
                </div>
                <h3 className="text-xl font-bold font-display mb-3">Verified Buyers</h3>
                <p className="text-muted-foreground">
                  No more time-wasters. We verify buyer identities (POPIA compliant) and proof of funds before they can even request a viewing.
                </p>
              </CardContent>
            </Card>

            <Card className="border-none shadow-sm hover:shadow-md transition-shadow">
              <CardContent className="pt-8 flex flex-col items-center text-center">
                <div className="h-14 w-14 rounded-full bg-primary/10 flex items-center justify-center mb-6">
                  <FileText className="h-7 w-7 text-primary" />
                </div>
                <h3 className="text-xl font-bold font-display mb-3">Automated Compliance</h3>
                <p className="text-muted-foreground">
                  FICA, Electrical, Beetle, and Gas certificates. Our system tells you exactly what you need, when you need it, and who provides it.
                </p>
              </CardContent>
            </Card>
          </div>
        </div>
      </section>

      {/* How it Works */}
      <section className="py-24 bg-background">
        <div className="container mx-auto px-4">
          <div className="flex flex-col md:flex-row gap-16 items-center">
            <div className="flex-1 space-y-8">
              <h2 className="font-display text-3xl md:text-4xl font-bold text-foreground">
                A seamless transaction, step by step.
              </h2>
              
              <div className="space-y-6">
                <div className="flex gap-4">
                  <div className="flex-shrink-0 h-8 w-8 rounded-full bg-primary text-primary-foreground flex items-center justify-center font-bold">1</div>
                  <div>
                    <h4 className="text-lg font-bold mb-1">Create your listing</h4>
                    <p className="text-muted-foreground">Upload photos, set your price, and describe your property. Our wizard guides you through every detail.</p>
                  </div>
                </div>
                <div className="flex gap-4">
                  <div className="flex-shrink-0 h-8 w-8 rounded-full bg-primary text-primary-foreground flex items-center justify-center font-bold">2</div>
                  <div>
                    <h4 className="text-lg font-bold mb-1">Approve viewings</h4>
                    <p className="text-muted-foreground">Receive requests from verified buyers only. Accept times that work for you.</p>
                  </div>
                </div>
                <div className="flex gap-4">
                  <div className="flex-shrink-0 h-8 w-8 rounded-full bg-primary text-primary-foreground flex items-center justify-center font-bold">3</div>
                  <div>
                    <h4 className="text-lg font-bold mb-1">Negotiate and sign</h4>
                    <p className="text-muted-foreground">Receive digital offers. Counter or accept with a click. Generate legally binding OTPs automatically.</p>
                  </div>
                </div>
                <div className="flex gap-4">
                  <div className="flex-shrink-0 h-8 w-8 rounded-full bg-primary text-primary-foreground flex items-center justify-center font-bold">4</div>
                  <div>
                    <h4 className="text-lg font-bold mb-1">Track to transfer</h4>
                    <p className="text-muted-foreground">Watch the progress as conveyancers and bond originators complete their tasks in your dashboard.</p>
                  </div>
                </div>
              </div>
            </div>
            
            <div className="flex-1 w-full">
              <div className="relative rounded-xl overflow-hidden shadow-2xl border bg-card">
                <div className="absolute top-0 w-full h-12 bg-muted/50 border-b flex items-center px-4">
                  <div className="flex space-x-2">
                    <div className="w-3 h-3 rounded-full bg-destructive/60"></div>
                    <div className="w-3 h-3 rounded-full bg-secondary/60"></div>
                    <div className="w-3 h-3 rounded-full bg-primary/60"></div>
                  </div>
                  <div className="mx-auto bg-background rounded-md h-6 w-1/2 border text-[10px] flex items-center justify-center text-muted-foreground">
                    transactahome.co.za/dashboard
                  </div>
                </div>
                <div className="pt-16 p-6 pb-0">
                  <div className="flex items-center justify-between mb-6">
                    <h3 className="font-bold text-lg">Case Tracker: 42 Ocean View</h3>
                    <span className="text-xs font-medium px-2 py-1 bg-primary/10 text-primary rounded-full">OTP Signed</span>
                  </div>
                  
                  <div className="space-y-4 mb-6">
                    <div className="p-3 border rounded-lg flex items-center justify-between bg-muted/20">
                      <div className="flex items-center gap-3">
                        <CheckCircle2 className="text-primary h-5 w-5" />
                        <span className="text-sm font-medium">Offer Accepted</span>
                      </div>
                      <span className="text-xs text-muted-foreground">Oct 12</span>
                    </div>
                    <div className="p-3 border rounded-lg flex items-center justify-between bg-muted/20">
                      <div className="flex items-center gap-3">
                        <CheckCircle2 className="text-primary h-5 w-5" />
                        <span className="text-sm font-medium">OTP Signed by both parties</span>
                      </div>
                      <span className="text-xs text-muted-foreground">Oct 14</span>
                    </div>
                    <div className="p-3 border-2 border-primary/20 rounded-lg flex items-center justify-between bg-primary/5">
                      <div className="flex items-center gap-3">
                        <div className="h-5 w-5 rounded-full border-2 border-primary flex items-center justify-center">
                          <div className="h-2 w-2 bg-primary rounded-full"></div>
                        </div>
                        <span className="text-sm font-bold text-primary">Bond Application</span>
                      </div>
                      <span className="text-xs font-medium text-primary">In Progress</span>
                    </div>
                    <div className="p-3 border rounded-lg flex items-center justify-between opacity-50">
                      <div className="flex items-center gap-3">
                        <div className="h-5 w-5 rounded-full border-2 border-muted-foreground"></div>
                        <span className="text-sm font-medium">Compliance Certificates</span>
                      </div>
                      <span className="text-xs">Pending</span>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* CTA Section */}
      <section className="py-24 bg-primary text-primary-foreground text-center">
        <div className="container mx-auto px-4 max-w-3xl">
          <h2 className="font-display text-3xl md:text-5xl font-bold mb-6">Ready to take control of your sale?</h2>
          <p className="text-xl text-primary-foreground/80 mb-10">
            Join thousands of South Africans who have sold their homes faster and kept their hard-earned equity.
          </p>
          <Button size="lg" className="bg-secondary text-secondary-foreground hover:bg-secondary/90 h-14 px-8 text-lg" asChild>
            <Link href="/register?role=seller">
              Start Your Free Listing
              <ArrowRight className="ml-2 h-5 w-5" />
            </Link>
          </Button>
        </div>
      </section>
    </div>
  )
}
