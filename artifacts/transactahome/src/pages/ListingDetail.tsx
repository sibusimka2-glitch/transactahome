import { useEffect } from "react"
import { useParams, Link } from "wouter"
import { useGetListing, useGetListingPhotos } from "@workspace/api-client-react"
import { Card, CardContent } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { MapPin, BedDouble, Bath, CarFront, Check, Info, ShieldCheck, Home } from "lucide-react"
import { useAuth } from "@/hooks/use-auth"

export default function ListingDetail() {
  const { id } = useParams()
  const { isAuthenticated } = useAuth()
  
  const { data: listing, isLoading: isListingLoading } = useGetListing(id as string, {
    query: {
      enabled: !!id
    }
  })

  const { data: photos, isLoading: isPhotosLoading } = useGetListingPhotos(id as string, {
    query: {
      enabled: !!id
    }
  })

  if (isListingLoading) {
    return (
      <div className="container py-20 flex justify-center">
        <div className="h-8 w-8 rounded-full border-4 border-primary border-t-transparent animate-spin"></div>
      </div>
    )
  }

  if (!listing) {
    return (
      <div className="container py-20 text-center">
        <h1 className="text-2xl font-bold mb-4">Property Not Found</h1>
        <Button asChild>
          <Link href="/listings">Back to Listings</Link>
        </Button>
      </div>
    )
  }

  const coverPhoto = listing.coverPhotoUrl || (photos && photos.length > 0 ? photos[0].url : null)
  const isTier1 = listing.viewerTier && listing.viewerTier >= 1

  return (
    <div className="container py-8">
      {/* Header */}
      <div className="mb-6 flex flex-col md:flex-row justify-between items-start md:items-end gap-4">
        <div>
          <div className="flex items-center gap-2 mb-2">
            <span className="px-2.5 py-1 bg-muted rounded text-xs font-semibold uppercase tracking-wider">
              {listing.propertyType.replace('_', ' ')}
            </span>
            <span className="px-2.5 py-1 bg-primary/10 text-primary rounded text-xs font-semibold uppercase tracking-wider">
              FSBO No Commission
            </span>
          </div>
          <h1 className="text-3xl md:text-4xl font-display font-bold text-foreground">
            {isTier1 && listing.streetAddress ? listing.streetAddress : `${listing.suburb}, ${listing.city}`}
          </h1>
          {!isTier1 && (
            <p className="text-muted-foreground flex items-center mt-2">
              <MapPin className="h-4 w-4 mr-1" />
              Exact address hidden. Verify identity to unlock.
            </p>
          )}
        </div>
        <div className="text-right">
          <div className="text-3xl md:text-4xl font-bold text-primary mb-2">
            R {listing.askingPrice.toLocaleString().replace(/,/g, ' ')}
          </div>
        </div>
      </div>

      {/* Gallery placeholder */}
      <div className="grid grid-cols-1 md:grid-cols-4 gap-2 mb-8 h-[400px] md:h-[500px] rounded-xl overflow-hidden">
        <div className="md:col-span-3 bg-muted h-full relative group">
          {coverPhoto ? (
            <img src={coverPhoto} alt="Cover" className="w-full h-full object-cover" />
          ) : (
            <div className="w-full h-full flex items-center justify-center">
              <Home className="h-16 w-16 text-muted-foreground/30" />
            </div>
          )}
        </div>
        <div className="hidden md:grid grid-rows-2 gap-2 h-full">
          <div className="bg-muted h-full relative">
            {photos && photos.length > 1 ? (
              <img src={photos[1].url} alt="Gallery 1" className="w-full h-full object-cover" />
            ) : null}
          </div>
          <div className="bg-muted h-full relative">
            {photos && photos.length > 2 ? (
              <img src={photos[2].url} alt="Gallery 2" className="w-full h-full object-cover" />
            ) : null}
            <div className="absolute inset-0 bg-black/40 flex items-center justify-center cursor-pointer hover:bg-black/50 transition-colors">
              <span className="text-white font-medium">View all {listing.photoCount || 0} photos</span>
            </div>
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-8">
        <div className="lg:col-span-2 space-y-8">
          {/* Key Specs */}
          <div className="flex flex-wrap gap-6 py-4 border-y">
            <div className="flex items-center gap-3">
              <div className="bg-muted p-2 rounded-full">
                <BedDouble className="h-6 w-6 text-foreground" />
              </div>
              <div>
                <div className="font-bold text-xl">{listing.beds}</div>
                <div className="text-xs text-muted-foreground font-medium uppercase tracking-wider">Bedrooms</div>
              </div>
            </div>
            <div className="flex items-center gap-3">
              <div className="bg-muted p-2 rounded-full">
                <Bath className="h-6 w-6 text-foreground" />
              </div>
              <div>
                <div className="font-bold text-xl">{listing.baths}</div>
                <div className="text-xs text-muted-foreground font-medium uppercase tracking-wider">Bathrooms</div>
              </div>
            </div>
            <div className="flex items-center gap-3">
              <div className="bg-muted p-2 rounded-full">
                <CarFront className="h-6 w-6 text-foreground" />
              </div>
              <div>
                <div className="font-bold text-xl">{listing.garages}</div>
                <div className="text-xs text-muted-foreground font-medium uppercase tracking-wider">Garages</div>
              </div>
            </div>
            <div className="flex items-center gap-3 ml-auto pr-4">
              <div className="text-right">
                <div className="font-bold text-xl">{listing.erfSize}</div>
                <div className="text-xs text-muted-foreground font-medium uppercase tracking-wider">ERF (m²)</div>
              </div>
            </div>
          </div>

          {/* Description */}
          <section>
            <h2 className="text-2xl font-display font-bold mb-4">About this property</h2>
            <div className="prose max-w-none text-muted-foreground">
              {listing.description ? (
                <p className="whitespace-pre-line leading-relaxed">{listing.description}</p>
              ) : (
                <p>No description provided.</p>
              )}
            </div>
          </section>

          {/* Features */}
          {listing.features && (
            <section>
              <h2 className="text-2xl font-display font-bold mb-4">Features</h2>
              <div className="grid grid-cols-2 md:grid-cols-3 gap-3">
                {Object.entries(listing.features).map(([key, value]) => {
                  if (!value) return null;
                  // Format camelCase to Title Case
                  const formattedKey = key.replace(/([A-Z])/g, ' $1').replace(/^./, str => str.toUpperCase());
                  return (
                    <div key={key} className="flex items-center gap-2">
                      <Check className="h-5 w-5 text-primary" />
                      <span className="text-foreground">{formattedKey}</span>
                    </div>
                  );
                })}
              </div>
            </section>
          )}
        </div>

        {/* Sidebar */}
        <div className="lg:col-span-1 space-y-6">
          <Card className="sticky top-24 border-primary/20 shadow-lg">
            <CardContent className="p-6">
              {!isAuthenticated ? (
                <div className="space-y-4">
                  <h3 className="font-bold text-xl font-display">Interested?</h3>
                  <p className="text-sm text-muted-foreground">Create an account to book a viewing or contact the seller directly.</p>
                  <Button className="w-full" asChild>
                    <Link href="/register?role=buyer">Sign Up to View</Link>
                  </Button>
                </div>
              ) : !isTier1 ? (
                <div className="space-y-4">
                  <div className="flex items-start gap-3 bg-secondary/10 p-4 rounded-lg text-secondary-foreground">
                    <ShieldCheck className="h-6 w-6 text-secondary shrink-0 mt-0.5" />
                    <div>
                      <h4 className="font-bold text-sm">Verification Required</h4>
                      <p className="text-xs mt-1 opacity-90">To protect sellers, we require buyers to verify their identity before booking viewings or seeing exact addresses.</p>
                    </div>
                  </div>
                  <Button className="w-full bg-secondary text-secondary-foreground hover:bg-secondary/90" asChild>
                    <Link href="/verify-identity">Verify Identity Now</Link>
                  </Button>
                </div>
              ) : (
                <div className="space-y-4">
                  <h3 className="font-bold text-xl font-display">Book a Viewing</h3>
                  <p className="text-sm text-muted-foreground">You are verified and can request a viewing directly with the seller.</p>
                  <Button className="w-full">Request Viewing</Button>
                  <Button variant="outline" className="w-full">Make an Offer</Button>
                </div>
              )}

              <div className="mt-6 pt-6 border-t space-y-3">
                <div className="flex justify-between text-sm">
                  <span className="text-muted-foreground">Est. Bond Repayment</span>
                  <span className="font-semibold">R {Math.round((listing.askingPrice * 0.0105)).toLocaleString().replace(/,/g, ' ')} /mo</span>
                </div>
                {listing.monthlyLevy && (
                  <div className="flex justify-between text-sm">
                    <span className="text-muted-foreground">Monthly Levy</span>
                    <span className="font-semibold">R {listing.monthlyLevy.toLocaleString()}</span>
                  </div>
                )}
                {listing.monthlyRates && (
                  <div className="flex justify-between text-sm">
                    <span className="text-muted-foreground">Rates & Taxes</span>
                    <span className="font-semibold">R {listing.monthlyRates.toLocaleString()}</span>
                  </div>
                )}
              </div>
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  )
}
