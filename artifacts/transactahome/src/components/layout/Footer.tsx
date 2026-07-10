import { Link } from "wouter"
import { Home } from "lucide-react"

export function Footer() {
  return (
    <footer className="border-t bg-background py-8 md:py-12 mt-auto">
      <div className="container grid grid-cols-1 md:grid-cols-4 gap-8">
        <div className="col-span-1 md:col-span-1 flex flex-col gap-4">
          <Link href="/" className="flex items-center space-x-2">
            <div className="bg-primary text-primary-foreground p-1 rounded-md">
              <Home className="h-4 w-4" />
            </div>
            <span className="font-display font-bold text-lg tracking-tight text-primary">
              TransactaHome
            </span>
          </Link>
          <p className="text-sm text-muted-foreground">
            The serious alternative to estate agents. Efficient, transparent, and trustworthy property transactions for South Africa.
          </p>
        </div>
        
        <div>
          <h4 className="font-semibold mb-4 text-foreground">For Sellers</h4>
          <ul className="space-y-2 text-sm text-muted-foreground">
            <li><Link href="/how-it-works" className="hover:text-primary transition-colors">How it works</Link></li>
            <li><Link href="/pricing" className="hover:text-primary transition-colors">Pricing</Link></li>
            <li><Link href="/register?role=seller" className="hover:text-primary transition-colors">List your property</Link></li>
            <li><Link href="/compliance" className="hover:text-primary transition-colors">Compliance guide</Link></li>
          </ul>
        </div>
        
        <div>
          <h4 className="font-semibold mb-4 text-foreground">For Buyers</h4>
          <ul className="space-y-2 text-sm text-muted-foreground">
            <li><Link href="/listings" className="hover:text-primary transition-colors">Browse listings</Link></li>
            <li><Link href="/register?role=buyer" className="hover:text-primary transition-colors">Sign up</Link></li>
            <li><Link href="/buyer-guide" className="hover:text-primary transition-colors">Buyer's guide</Link></li>
            <li><Link href="/bond-calculator" className="hover:text-primary transition-colors">Bond calculator</Link></li>
          </ul>
        </div>

        <div>
          <h4 className="font-semibold mb-4 text-foreground">Legal & Support</h4>
          <ul className="space-y-2 text-sm text-muted-foreground">
            <li><Link href="/contact" className="hover:text-primary transition-colors">Contact us</Link></li>
            <li><Link href="/faq" className="hover:text-primary transition-colors">FAQ</Link></li>
            <li><Link href="/terms" className="hover:text-primary transition-colors">Terms of Service</Link></li>
            <li><Link href="/privacy" className="hover:text-primary transition-colors">Privacy Policy & POPIA</Link></li>
          </ul>
        </div>
      </div>
      <div className="container mt-12 pt-8 border-t text-center text-sm text-muted-foreground flex flex-col md:flex-row justify-between items-center">
        <p>© {new Date().getFullYear()} TransactaHome. All rights reserved.</p>
        <p className="mt-2 md:mt-0">Proudly built for South Africa.</p>
      </div>
    </footer>
  )
}
