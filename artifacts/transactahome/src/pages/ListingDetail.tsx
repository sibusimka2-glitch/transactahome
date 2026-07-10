import { useParams, Link } from "wouter"
import { useGetListing, useGetListingPhotos } from "@workspace/api-client-react"
import { Card, CardContent } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { MapPin, BedDouble, Bath, CarFront, Check, ShieldCheck, Home, ShieldAlert, ArrowRight } from "lucide-react"
import { useAuth } from "@/hooks/use-auth"

export default function ListingDetail() {
  const { id } = useParams()
  const { user, isAuthenticated } = useAuth()

  const { data: listing, isLoading: isListingLoading } = useGetListing(id as string, {
    query: { enabled: !!id } as any,
  })

  const { data: photos } = useGetListingPhotos(id as string, {
    query: { enabled: !!id } as any,
  })

  if (isListingLoading) {
    return (
      <div className="container py-20 flex justify-center">
        <div className="h-8 w-8 rounded-full border-4 border-primary border-t-transparent animate-spin" />
      </div>
    )
  }

  if (!listing) {
    return (
      <div className="container py-20 text-center">
        <h1 className="text-2xl font-bold mb-4">Property Not Found</h1>
        <Button asChild><Link href="/listings">Back to Listings</Link></Button>
      </div>
    )
  }

  const coverPhoto = listing.coverPhotoUrl || (photos && photos.length > 0 ? photos[0].url : null)
  const viewerTier = (listing as any).viewerTier ?? 0
  const isTier1 = viewerTier >= 1
  const isTier2 = viewerTier >= 2
  const userTier = user?.verificationTier ?? 0

  return (
    <div className="container py-8">
      {/* Header */}
      <div className="mb-6 flex flex-col md:flex-row justify-between items-start md:items-end gap-4">
        <div>
          <div className="flex items-center gap-2 mb-2">
            <span className="px-2.5 py-1 bg-muted rounded text-xs font-semibold uppercase tracking-wider">
              {listing.propertyType.replace("_", " ")}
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
            R {(listing.askingPrice / 100).toLocaleString("en-ZA")}
          </div>
        </div>
      </div>

      {/* Gallery */}
      <div className="grid grid-cols-1 md:grid-cols-4 gap-2 mb-8 h-[400px] md:h-[500px] rounded-xl overflow-hidden">
        <div className="md:col-span-3 bg-muted h-full">
          {coverPhoto ? (
            <img src={coverPhoto} alt="Cover" className="w-full h-full object-cover" />
          ) : (
            <div className="w-full h-full flex items-center justify-center">
              <Home className="h-16 w-16 text-muted-foreground/30" />
            </div>
          )}
        </div>
        <div className="hidden md:grid grid-rows-2 gap-2 h-full">
          <div className="bg-muted h-full">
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
            {[
              { Icon: BedDouble, val: listing.beds, label: "Bedrooms" },
              { Icon: Bath, val: listing.baths, label: "Bathrooms" },
              { Icon: CarFront, val: listing.garages, label: "Garages" },
            ].map(({ Icon, val, label }) => (
              <div key={label} className="flex items-center gap-3">
                <div className="bg-muted p-2 rounded-full"><Icon className="h-6 w-6 text-foreground" /></div>
                <div>
                  <div className="font-bold text-xl">{val}</div>
                  <div className="text-xs text-muted-foreground font-medium uppercase tracking-wider">{label}</div>
                </div>
              </div>
            ))}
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
                  if (!value) return null
                  const label = key.replace(/([A-Z])/g, " $1").replace(/^./, s => s.toUpperCase())
                  return (
                    <div key={key} className="flex items-center gap-2">
                      <Check className="h-5 w-5 text-primary" />
                      <span className="text-foreground">{label}</span>
                    </div>
                  )
                })}
              </div>
            </section>
          )}
        </div>

        {/* Sidebar */}
        <div className="lg:col-span-1 space-y-6">
          <Card className="sticky top-24 border-primary/20 shadow-lg">
            <CardContent className="p-6">
              {/* Not logged in */}
              {!isAuthenticated ? (
                <div className="space-y-4">
                  <h3 className="font-bold text-xl font-display">Interested?</h3>
                  <p className="text-sm text-muted-foreground">Create an account to book a viewing or contact the seller.</p>
                  <Button className="w-full" asChild>
                    <Link href={`/register?role=buyer&redirect=/listings/${id}/qualify`}>Sign Up to Buy</Link>
                  </Button>
                  <Button variant="outline" className="w-full" asChild>
                    <Link href={`/login?redirect=/listings/${id}`}>Log In</Link>
                  </Button>
                </div>

              /* Tier 0 — needs identity verification */
              ) : !isTier1 ? (
                <div className="space-y-4">
                  <div className="flex items-start gap-3 bg-amber-50 border border-amber-200 p-4 rounded-lg">
                    <ShieldAlert className="h-6 w-6 text-amber-600 shrink-0 mt-0.5" />
                    <div>
                      <h4 className="font-bold text-sm text-amber-900">Identity Verification Required</h4>
                      <p className="text-xs mt-1 text-amber-700">Verify your identity to see exact addresses and book viewings.</p>
                    </div>
                  </div>
                  <Button className="w-full" asChild>
                    <Link href="/verify-identity">Verify Identity (Free)</Link>
                  </Button>
                </div>

              /* Tier 1 — can view, needs Tier 2 to offer */
              ) : (
                <div className="space-y-4">
                  <div className="flex items-center gap-2 mb-1">
                    <ShieldCheck className="h-4 w-4 text-primary" />
                    <span className="text-xs font-medium text-primary">Identity Verified</span>
                  </div>
                  <h3 className="font-bold text-xl font-display">Ready to proceed?</h3>
                  <p className="text-sm text-muted-foreground">You can book a viewing or make an offer on this property.</p>
                  <Button className="w-full">Request Viewing</Button>

                  {/* Offer button — Tier 2 required */}
                  {userTier >= 2 ? (
                    <Button variant="outline" className="w-full" asChild>
                      <Link href={`/listings/${id}/offer`}>
                        Make an Offer
                        <ArrowRight className="ml-1.5 h-4 w-4" />
                      </Link>
                    </Button>
                  ) : (
                    <div className="space-y-2">
                      <Button variant="outline" className="w-full" asChild>
                        <Link href={`/listings/${id}/qualify`}>
                          Qualify to Make an Offer
                          <ArrowRight className="ml-1.5 h-4 w-4" />
                        </Link>
                      </Button>
                      <p className="text-xs text-center text-muted-foreground">
                        Upload proof of funds to unlock offers
                      </p>
                    </div>
                  )}
                </div>
              )}

              {/* Financial summary */}
              <div className="mt-6 pt-6 border-t space-y-3">
                <div className="flex justify-between text-sm">
                  <span className="text-muted-foreground">Est. Bond Repayment</span>
                  <span className="font-semibold">R {Math.round(listing.askingPrice * 0.0105 / 100).toLocaleString("en-ZA")} /mo</span>
                </div>
                {listing.monthlyLevy && (
                  <div className="flex justify-between text-sm">
                    <span className="text-muted-foreground">Monthly Levy</span>
                    <span className="font-semibold">R {(listing.monthlyLevy / 100).toLocaleString("en-ZA")}</span>
                  </div>
                )}
                {listing.monthlyRates && (
                  <div className="flex justify-between text-sm">
                    <span className="text-muted-foreground">Rates & Taxes</span>
                    <span className="font-semibold">R {(listing.monthlyRates / 100).toLocaleString("en-ZA")}</span>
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
