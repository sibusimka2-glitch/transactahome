import { useEffect } from "react"
import { useLocation, Link } from "wouter"
import { useAuth } from "@/hooks/use-auth"
import { useGetBuyerDashboard } from "@workspace/api-client-react"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Search, Home, FileText, ShieldCheck, Heart, ArrowRight, Eye, ShieldAlert } from "lucide-react"

export default function BuyerDashboard() {
  const { user, isAuthenticated, isLoading: isAuthLoading } = useAuth()
  const [location, setLocation] = useLocation()
  
  useEffect(() => {
    if (!isAuthLoading && !isAuthenticated) {
      setLocation('/login')
    } else if (user && user.role !== 'buyer' && user.role !== 'admin') {
      setLocation('/')
    }
  }, [isAuthenticated, isAuthLoading, user, setLocation])

  const { data: dashboard, isLoading } = useGetBuyerDashboard({
    query: {
      enabled: isAuthenticated && user?.role === 'buyer'
    }
  })

  if (isAuthLoading || isLoading) {
    return (
      <div className="container py-10 flex flex-col items-center justify-center min-h-[50vh]">
        <div className="h-8 w-8 rounded-full border-4 border-secondary border-t-transparent animate-spin"></div>
        <p className="mt-4 text-muted-foreground">Loading your dashboard...</p>
      </div>
    )
  }

  const isVerified = dashboard?.verificationStatus?.tier && dashboard.verificationStatus.tier > 0

  return (
    <div className="container py-8 space-y-8">
      <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-4">
        <div>
          <h1 className="text-3xl font-display font-bold text-foreground">Welcome back, {user?.firstName}</h1>
          <p className="text-muted-foreground mt-1">Manage your property search and offers.</p>
        </div>
        <Button asChild className="shrink-0">
          <Link href="/listings">
            <Search className="mr-2 h-4 w-4" />
            Search Properties
          </Link>
        </Button>
      </div>

      {!isVerified && (
        <Card className="border-secondary bg-secondary/5 shadow-sm">
          <CardContent className="p-6 flex flex-col md:flex-row items-center gap-6 justify-between">
            <div className="flex items-center gap-4">
              <div className="h-12 w-12 rounded-full bg-secondary/20 flex items-center justify-center shrink-0">
                <ShieldAlert className="h-6 w-6 text-secondary-foreground" />
              </div>
              <div>
                <h3 className="font-bold text-lg mb-1">Verify your identity to unlock features</h3>
                <p className="text-sm text-muted-foreground">
                  Verified buyers get access to exact street addresses, 3D tours, and the ability to book viewings and submit offers.
                </p>
              </div>
            </div>
            <Button className="shrink-0 bg-secondary text-secondary-foreground hover:bg-secondary/90" asChild>
              <Link href="/verify-identity">Complete Verification</Link>
            </Button>
          </CardContent>
        </Card>
      )}

      {isVerified && (
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <Card className="bg-primary text-primary-foreground border-none">
            <CardHeader className="pb-2">
              <CardDescription className="text-primary-foreground/80">Saved Properties</CardDescription>
              <CardTitle className="text-3xl font-display">{dashboard?.savedListings?.length || 0}</CardTitle>
            </CardHeader>
          </Card>
          
          <Card>
            <CardHeader className="pb-2">
              <CardDescription>Pending Viewings</CardDescription>
              <CardTitle className="text-3xl font-display">{dashboard?.pendingViewings?.length || 0}</CardTitle>
            </CardHeader>
          </Card>
          
          <Card className={dashboard?.pendingTasks && dashboard.pendingTasks.length > 0 ? "border-secondary/50 bg-secondary/5" : ""}>
            <CardHeader className="pb-2">
              <CardDescription>Active Cases</CardDescription>
              <CardTitle className="text-3xl font-display">{dashboard?.activeCases?.length || 0}</CardTitle>
            </CardHeader>
          </Card>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-8">
        <div className="col-span-1 lg:col-span-2 space-y-6">
          <div className="flex items-center justify-between">
            <h2 className="text-xl font-bold font-display">Saved Properties</h2>
            <Link href="/favorites" className="text-sm font-medium text-primary hover:underline">View all</Link>
          </div>

          {!dashboard?.savedListings || dashboard.savedListings.length === 0 ? (
            <Card className="border-dashed bg-muted/30">
              <CardContent className="flex flex-col items-center justify-center p-12 text-center">
                <div className="h-16 w-16 rounded-full bg-muted flex items-center justify-center mb-4">
                  <Heart className="h-8 w-8 text-muted-foreground" />
                </div>
                <h3 className="text-xl font-semibold mb-2">No saved properties</h3>
                <p className="text-muted-foreground max-w-md mb-6">
                  Save properties you like to compare them and get updates when their status changes.
                </p>
                <Button variant="outline" asChild>
                  <Link href="/listings">Browse Listings</Link>
                </Button>
              </CardContent>
            </Card>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              {dashboard.savedListings.slice(0, 4).map((listing) => (
                <Card key={listing.id} className="overflow-hidden hover:shadow-md transition-shadow group">
                  <div className="h-48 bg-muted relative">
                    {listing.coverPhotoUrl ? (
                      <img src={listing.coverPhotoUrl} alt={listing.suburb} className="w-full h-full object-cover" />
                    ) : (
                      <div className="w-full h-full flex items-center justify-center">
                        <Home className="h-8 w-8 text-muted-foreground/50" />
                      </div>
                    )}
                    <Button 
                      size="icon" 
                      variant="secondary" 
                      className="absolute top-2 right-2 h-8 w-8 rounded-full opacity-0 group-hover:opacity-100 transition-opacity bg-white text-destructive hover:bg-white/90"
                    >
                      <Heart className="h-4 w-4 fill-current" />
                    </Button>
                    <div className="absolute bottom-0 left-0 w-full bg-gradient-to-t from-black/60 to-transparent p-4 pt-12">
                      <span className="font-bold text-white text-lg">
                        R {listing.askingPrice.toLocaleString().replace(/,/g, ' ')}
                      </span>
                    </div>
                  </div>
                  <div className="p-4">
                    <h3 className="font-bold font-display mb-1">{listing.suburb}, {listing.city}</h3>
                    <div className="text-xs text-muted-foreground flex gap-2 mb-4">
                      <span>{listing.beds} Beds</span>
                      <span>•</span>
                      <span>{listing.baths} Baths</span>
                      <span>•</span>
                      <span>{listing.propertyType.replace('_', ' ')}</span>
                    </div>
                    <Button variant="outline" className="w-full" asChild>
                      <Link href={`/listings/${listing.id}`}>View Details</Link>
                    </Button>
                  </div>
                </Card>
              ))}
            </div>
          )}
        </div>

        <div className="space-y-6">
          <h2 className="text-xl font-bold font-display">Active Cases</h2>
          
          {!dashboard?.activeCases || dashboard.activeCases.length === 0 ? (
            <Card>
              <CardContent className="p-6 text-center text-muted-foreground">
                <FileText className="h-10 w-10 mx-auto text-muted-foreground/50 mb-3" />
                <p>No active purchases yet.</p>
              </CardContent>
            </Card>
          ) : (
            <div className="space-y-4">
              {dashboard.activeCases.map((case_) => (
                <Card key={case_.id} className="cursor-pointer hover:border-primary/50 transition-colors" onClick={() => setLocation(`/cases/${case_.id}`)}>
                  <CardContent className="p-5">
                    <div className="flex items-center gap-2 mb-2">
                      <span className="text-xs font-semibold px-2 py-0.5 bg-primary/10 text-primary rounded-full uppercase tracking-wider">
                        {case_.stage.replace('_', ' ')}
                      </span>
                    </div>
                    <h3 className="font-bold mb-1">{case_.listingSuburb}</h3>
                    <p className="text-sm text-muted-foreground mb-4">Your Offer: R {case_.offerPrice?.toLocaleString().replace(/,/g, ' ')}</p>
                    
                    <div className="flex items-center justify-between mt-4 text-sm font-medium text-primary">
                      <span>View case details</span>
                      <ArrowRight className="h-4 w-4" />
                    </div>
                  </CardContent>
                </Card>
              ))}
            </div>
          )}
          
          {dashboard?.pendingViewings && dashboard.pendingViewings.length > 0 && (
            <div className="mt-8 space-y-4">
              <h2 className="text-xl font-bold font-display">Upcoming Viewings</h2>
              {dashboard.pendingViewings.map((viewing) => (
                <Card key={viewing.id} className="border-l-4 border-l-secondary">
                  <CardContent className="p-4">
                    <div className="flex items-center justify-between mb-2">
                      <span className="font-semibold">{viewing.preferredDate}</span>
                      <span className="text-xs bg-muted px-2 py-1 rounded">{viewing.preferredTime}</span>
                    </div>
                    <div className="flex items-center justify-between mt-3">
                      <span className="text-sm text-muted-foreground capitalize">{viewing.status}</span>
                      <Button variant="link" size="sm" className="h-auto p-0" asChild>
                        <Link href={`/listings/${viewing.listingId}`}>View Listing</Link>
                      </Button>
                    </div>
                  </CardContent>
                </Card>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
