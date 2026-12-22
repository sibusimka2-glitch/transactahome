import { useRef, useState } from "react"
import { useParams, Link } from "wouter"
import {
  useGetListing, useGetListingPhotos, useGetComparables,
  useRequestViewing, useAddFavorite, useRemoveFavorite, useGetFavorites,
} from "@workspace/api-client-react"
import { useAuth } from "@/hooks/use-auth"
import { useToast } from "@/hooks/use-toast"
import { useQueryClient } from "@tanstack/react-query"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog"
import {
  MapPin, BedDouble, Bath, CarFront, Check, ShieldCheck, Home,
  ShieldAlert, ArrowRight, Heart, Calendar, Clock, CheckCircle2, Loader2, TrendingUp, Info,
} from "lucide-react"
import { cn } from "@/lib/utils"
import { VirtualTourViewer } from "@/components/listings/VirtualTourViewer"
import { useVirtualTour } from "@/lib/virtual-tour"
import { SplatTourViewer } from "@/components/listings/SplatTourViewer"
import { useTour3d } from "@/lib/tour3d"
import { PropertyMap } from "@/components/listings/PropertyMap"
import { trackEvent } from "@/lib/analytics"

// ── Time slot options (8 am – 6 pm, 30 min steps) ─────────────────────────────
const TIME_SLOTS = Array.from({ length: 20 }, (_, i) => {
  const totalMins = 8 * 60 + i * 30
  const h = Math.floor(totalMins / 60)
  const m = totalMins % 60
  const label = `${h > 12 ? h - 12 : h}:${m === 0 ? "00" : m} ${h >= 12 ? "PM" : "AM"}`
  const value = `${String(h).padStart(2, "0")}:${m === 0 ? "00" : m}`
  return { label, value }
})

// Today in YYYY-MM-DD (min date for date picker)
const TODAY = new Date().toISOString().split("T")[0]

function fmt(cents: number) {
  return `R ${Math.round(cents / 100).toLocaleString("en-ZA")}`
}

// ── Viewing request dialog ─────────────────────────────────────────────────────
function ViewingDialog({
  listingId, open, onClose,
}: { listingId: string; open: boolean; onClose: () => void }) {
  const { toast } = useToast()
  const requestViewing = useRequestViewing()
  const [date, setDate] = useState("")
  const [time, setTime] = useState(TIME_SLOTS[4].value) // default 10:00
  const [message, setMessage] = useState("")
  const [done, setDone] = useState(false)
  const [submitting, setSubmitting] = useState(false)

  async function submit() {
    if (!date) { toast({ variant: "destructive", title: "Please select a date" }); return }
    setSubmitting(true)
    try {
      await requestViewing.mutateAsync({
        listingId,
        data: { preferredDate: date, preferredTime: time, message: message || undefined } as any,
      })
      setDone(true)
    } catch (e: any) {
      toast({ variant: "destructive", title: "Request failed", description: e?.message ?? "Please try again" })
    } finally { setSubmitting(false) }
  }

  function handleClose() {
    if (!submitting) { onClose(); setTimeout(() => setDone(false), 300) }
  }

  return (
    <Dialog open={open} onOpenChange={handleClose}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>{done ? "Viewing requested!" : "Request a Viewing"}</DialogTitle>
        </DialogHeader>

        {done ? (
          <div className="text-center py-4 space-y-3">
            <div className="h-14 w-14 bg-primary/10 rounded-full flex items-center justify-center mx-auto">
              <CheckCircle2 className="h-8 w-8 text-primary" />
            </div>
            <p className="text-muted-foreground text-sm">
              Your request has been sent to the seller. You'll be notified when they confirm a time.
            </p>
            <Button className="w-full" onClick={handleClose}>Close</Button>
          </div>
        ) : (
          <div className="space-y-4 py-1">
            <div className="space-y-1.5">
              <Label className="flex items-center gap-1.5 text-sm font-semibold">
                <Calendar className="h-4 w-4" /> Preferred date
              </Label>
              <Input type="date" min={TODAY} value={date} onChange={e => setDate(e.target.value)} />
            </div>
            <div className="space-y-1.5">
              <Label className="flex items-center gap-1.5 text-sm font-semibold">
                <Clock className="h-4 w-4" /> Preferred time
              </Label>
              <select
                className="w-full h-10 rounded-md border bg-background px-3 py-2 text-sm"
                value={time}
                onChange={e => setTime(e.target.value)}
              >
                {TIME_SLOTS.map(s => (
                  <option key={s.value} value={s.value}>{s.label}</option>
                ))}
              </select>
            </div>
            <div className="space-y-1.5">
              <Label className="text-sm font-semibold">Message (optional)</Label>
              <Textarea
                placeholder="Introduce yourself or mention specific questions about the property…"
                rows={3}
                value={message}
                onChange={e => setMessage(e.target.value)}
              />
            </div>
            <DialogFooter className="gap-2 pt-1">
              <Button variant="outline" onClick={handleClose}>Cancel</Button>
              <Button onClick={submit} disabled={submitting || !date}>
                {submitting ? <Loader2 className="h-4 w-4 animate-spin mr-1.5" /> : null}
                Send Request
              </Button>
            </DialogFooter>
          </div>
        )}
      </DialogContent>
    </Dialog>
  )
}

function VirtualTourDialog({ listingId, open, onClose }: { listingId: string; open: boolean; onClose: () => void }) {
  const { data: tour, isLoading, isError, refetch } = useVirtualTour(listingId, open)
  const trackRoomChange = (roomId: string, source: "room_list" | "hotspot") => {
    trackEvent(source === "hotspot" ? "virtual_tour_hotspot_used" : "virtual_tour_room_selected", {
      listing_id: listingId,
      room_id: roomId,
      room_position: Math.max(0, (tour?.rooms ?? []).findIndex(room => room.id === roomId)),
    })
  }

  return (
    <Dialog open={open} onOpenChange={(value) => !value && onClose()}>
      <DialogContent className="max-w-5xl p-0 overflow-hidden">
        <DialogHeader className="p-5 pb-0"><DialogTitle className="flex items-center gap-2">360° Virtual Tour</DialogTitle></DialogHeader>
        <div className="p-5 pt-3">
          {isLoading ? <div className="h-[50vh] flex items-center justify-center text-muted-foreground"><Loader2 className="h-6 w-6 animate-spin mr-2" /> Loading virtual tour…</div>
            : isError ? <div className="h-56 flex flex-col items-center justify-center gap-3 text-muted-foreground">This virtual tour could not be loaded.<Button variant="outline" onClick={() => refetch()}>Try again</Button></div>
              : <VirtualTourViewer rooms={tour?.rooms ?? []} startRoomId={tour?.startRoomId} onRoomChange={trackRoomChange} />}
        </div>
      </DialogContent>
    </Dialog>
  )
}

// ── Location map + video-sourced 3D tour (aligned exterior ↔ interior) ─────────
function LocationAndTour3dSection({
  listingId, isTier1, latitude, longitude, locationIsApproximate, suburb,
}: {
  listingId: string
  isTier1: boolean
  latitude: number | null
  longitude: number | null
  locationIsApproximate: boolean
  suburb: string
}) {
  const { data: tour3d } = useTour3d(listingId, isTier1)
  const tourSectionRef = useRef<HTMLDivElement>(null)
  const readyScenes = (tour3d?.scenes ?? []).filter(scene => scene.status === "ready")
  const hasSplatTour = readyScenes.length > 0

  if (latitude === null || longitude === null) {
    if (!hasSplatTour) return null
  }

  return (
    <section className="space-y-4">
      <h2 className="text-xl font-semibold">Location {hasSplatTour ? "& 3D Tour" : ""}</h2>
      {latitude !== null && longitude !== null && (
        <PropertyMap
          latitude={latitude}
          longitude={longitude}
          approximate={locationIsApproximate || !isTier1}
          suburb={suburb}
          hasTour={hasSplatTour}
          onEnterTour={() => {
            trackEvent("tour3d_entered_from_map", { listing_id: listingId })
            tourSectionRef.current?.scrollIntoView({ behavior: "smooth", block: "center" })
          }}
        />
      )}
      {isTier1 ? (
        hasSplatTour && (
          <div ref={tourSectionRef}>
            <SplatTourViewer scenes={readyScenes} startSceneId={tour3d?.startSceneId} />
          </div>
        )
      ) : (
        <div className="rounded-lg border border-dashed px-4 py-6 text-center text-sm text-muted-foreground">
          Verify your identity to unlock the exact location and the free-walk 3D tour of this property.
        </div>
      )}
    </section>
  )
}

// ── Comparables section ────────────────────────────────────────────────────────
function ComparablesSection({ listingId }: { listingId: string }) {
  const { data: comps, isLoading } = useGetComparables(listingId, {
    query: { enabled: !!listingId } as any,
  })

  if (isLoading) return (
    <div className="flex items-center gap-2 text-sm text-muted-foreground">
      <Loader2 className="h-4 w-4 animate-spin" /> Loading market data…
    </div>
  )
  if (!comps) return null

  return (
    <section>
      <h2 className="text-2xl font-display font-bold mb-4 flex items-center gap-2">
        <TrendingUp className="h-5 w-5 text-primary" />
        Market context
      </h2>

      {/* Price band */}
      <div className="bg-primary/5 border border-primary/20 rounded-xl p-5 mb-5">
        <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wider mb-3">
          Indicative price band — {comps.suburb}
        </p>
        <div className="flex items-end gap-3">
          <div>
            <p className="text-xs text-muted-foreground">Low</p>
            <p className="text-xl font-bold text-foreground">{fmt(comps.priceBandLow)}</p>
          </div>
          <div className="h-px flex-1 border-t-2 border-dashed border-primary/30 mb-2.5" />
          <div className="text-right">
            <p className="text-xs text-muted-foreground">High</p>
            <p className="text-xl font-bold text-primary">{fmt(comps.priceBandHigh)}</p>
          </div>
        </div>
      </div>

      {/* Comparable sales */}
      <div className="space-y-2 mb-4">
        <p className="text-sm font-semibold text-muted-foreground">Recent similar sales</p>
        {comps.comparables.slice(0, 3).map((c: any, i: number) => (
          <div key={i} className="flex items-center justify-between text-sm border rounded-lg px-4 py-2.5">
            <div>
              <span className="font-medium">{c.suburb}</span>
              <span className="text-muted-foreground"> · {c.beds} bed · {c.erfSize} m²</span>
            </div>
            <div className="text-right">
              <p className="font-semibold">{fmt(c.salePrice)}</p>
              <p className="text-xs text-muted-foreground">{new Date(c.saleDate).toLocaleDateString("en-ZA", { month: "short", year: "numeric" })}</p>
            </div>
          </div>
        ))}
      </div>

      <div className="flex items-start gap-2 text-xs text-muted-foreground bg-muted/50 rounded-lg p-3">
        <Info className="h-3.5 w-3.5 shrink-0 mt-0.5" />
        <p>{comps.disclaimer}</p>
      </div>
    </section>
  )
}

// ── Main page ──────────────────────────────────────────────────────────────────
export default function ListingDetail() {
  const { id } = useParams<{ id: string }>()
  const { user, isAuthenticated } = useAuth()
  const { toast } = useToast()
  const queryClient = useQueryClient()
  const [viewingOpen, setViewingOpen] = useState(false)
  const [tourOpen, setTourOpen] = useState(false)

  const { data: listing, isLoading: isListingLoading } = useGetListing(id as string, {
    query: { enabled: !!id } as any,
  })
  const { data: photos } = useGetListingPhotos(id as string, {
    query: { enabled: !!id } as any,
  })

  // Favorites — only fetch when authenticated
  const { data: favorites } = useGetFavorites({
    query: { enabled: isAuthenticated } as any,
  })
  const addFav = useAddFavorite()
  const removeFav = useRemoveFavorite()
  const isFavorited = favorites?.some((f: any) => f.id === id) ?? false

  async function toggleFav() {
    if (!isAuthenticated) { toast({ title: "Sign in to save properties" }); return }
    try {
      if (isFavorited) {
        await removeFav.mutateAsync({ listingId: id! })
      } else {
        await addFav.mutateAsync({ data: { listingId: id! } })
      }
      queryClient.invalidateQueries({ queryKey: ["/api/favorites"] })
      queryClient.invalidateQueries({ queryKey: ["/api/dashboard/buyer"] })
    } catch {
      toast({ variant: "destructive", title: "Could not update saved listings" })
    }
  }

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
  const userTier = user?.verificationTier ?? 0
  const hasTour = Boolean((listing as any).hasTour)
  const openTour = (entryPoint: "listing_badge" | "photo_gallery") => {
    setTourOpen(true)
    trackEvent("virtual_tour_opened", {
      listing_id: id!,
      entry_point: entryPoint,
    })
  }

  return (
    <div className="container py-8">
      {/* Viewing dialog */}
      <ViewingDialog listingId={id!} open={viewingOpen} onClose={() => setViewingOpen(false)} />
      <VirtualTourDialog listingId={id!} open={tourOpen} onClose={() => setTourOpen(false)} />

      {/* Header */}
      <div className="mb-6 flex flex-col md:flex-row justify-between items-start md:items-end gap-4">
        <div>
          <div className="flex items-center gap-2 mb-2">
            <span className="px-2.5 py-1 bg-muted rounded text-xs font-semibold uppercase tracking-wider">
              {listing.propertyType.replace(/_/g, " ")}
            </span>
            <span className="px-2.5 py-1 bg-primary/10 text-primary rounded text-xs font-semibold uppercase tracking-wider">
              FSBO No Commission
            </span>
            {hasTour && <button onClick={() => openTour("listing_badge")} className="px-2.5 py-1 bg-primary text-primary-foreground rounded text-xs font-semibold uppercase tracking-wider" data-testid="button-open-virtual-tour">Virtual Tour · 360°</button>}
          </div>
          <h1 className="text-3xl md:text-4xl font-display font-bold">
            {isTier1 && listing.streetAddress ? listing.streetAddress : `${listing.suburb}, ${listing.city}`}
          </h1>
          {!isTier1 && (
            <p className="text-muted-foreground flex items-center mt-2">
              <MapPin className="h-4 w-4 mr-1" />
              Exact address hidden. Verify identity to unlock.
            </p>
          )}
        </div>
        <div className="flex items-center gap-3">
          <div className="text-right">
            <div className="text-3xl md:text-4xl font-bold text-primary mb-1">
              R {(listing.askingPrice / 100).toLocaleString("en-ZA")}
            </div>
          </div>
          {/* Heart / save button */}
          <button
            onClick={toggleFav}
            className={cn(
              "h-10 w-10 rounded-full border flex items-center justify-center transition-colors",
              isFavorited
                ? "bg-red-50 border-red-200 text-red-500 hover:bg-red-100"
                : "bg-background border-border text-muted-foreground hover:text-red-500 hover:border-red-200"
            )}
            aria-label={isFavorited ? "Remove from saved" : "Save property"}
          >
            <Heart className={cn("h-5 w-5", isFavorited && "fill-current")} />
          </button>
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
          {hasTour && <Button size="sm" className="absolute bottom-4 left-4 shadow-lg" onClick={() => openTour("photo_gallery")} data-testid="button-open-tour-gallery">View 360° Virtual Tour</Button>}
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
        {/* Main content */}
        <div className="lg:col-span-2 space-y-8">
          {/* Key specs */}
          <div className="flex flex-wrap gap-6 py-4 border-y">
            {[
              { Icon: BedDouble, val: listing.beds, label: "Bedrooms" },
              { Icon: Bath, val: listing.baths, label: "Bathrooms" },
              { Icon: CarFront, val: listing.garages, label: "Garages" },
            ].map(({ Icon, val, label }) => (
              <div key={label} className="flex items-center gap-3">
                <div className="bg-muted p-2 rounded-full"><Icon className="h-6 w-6" /></div>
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
              {listing.description
                ? <p className="whitespace-pre-line leading-relaxed">{listing.description}</p>
                : <p>No description provided.</p>}
            </div>
          </section>

          {/* Features */}
          {listing.features && Object.values(listing.features).some(Boolean) && (
            <section>
              <h2 className="text-2xl font-display font-bold mb-4">Features</h2>
              <div className="grid grid-cols-2 md:grid-cols-3 gap-3">
                {Object.entries(listing.features).map(([key, value]) => {
                  if (!value) return null
                  const label = key.replace(/([A-Z])/g, " $1").replace(/^./, s => s.toUpperCase())
                  return (
                    <div key={key} className="flex items-center gap-2">
                      <Check className="h-5 w-5 text-primary" />
                      <span>{label}</span>
                    </div>
                  )
                })}
              </div>
            </section>
          )}

          {/* 3D video tour + aligned location map */}
          <LocationAndTour3dSection
            listingId={id!}
            isTier1={isTier1}
            latitude={(listing as any).latitude ?? null}
            longitude={(listing as any).longitude ?? null}
            locationIsApproximate={Boolean((listing as any).locationIsApproximate)}
            suburb={listing.suburb}
          />

          {/* Market comparables — always shown */}
          <ComparablesSection listingId={id!} />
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
              ) : userTier < 1 ? (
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

              /* Tier 1+ — can view, may or may not be able to offer */
              ) : (
                <div className="space-y-4">
                  <div className="flex items-center gap-2 mb-1">
                    <ShieldCheck className="h-4 w-4 text-primary" />
                    <span className="text-xs font-medium text-primary">Identity Verified</span>
                  </div>
                  <h3 className="font-bold text-xl font-display">Ready to proceed?</h3>

                  {/* Request viewing button */}
                  <Button className="w-full" onClick={() => setViewingOpen(true)}>
                    <Calendar className="mr-2 h-4 w-4" /> Request a Viewing
                  </Button>

                  {/* Offer button — Tier 2 required */}
                  {userTier >= 2 ? (
                    <Button variant="outline" className="w-full" asChild>
                      <Link href={`/listings/${id}/offer`}>
                        Make an Offer <ArrowRight className="ml-1.5 h-4 w-4" />
                      </Link>
                    </Button>
                  ) : (
                    <div className="space-y-2">
                      <Button variant="outline" className="w-full" asChild>
                        <Link href={`/listings/${id}/qualify`}>
                          Qualify to Make an Offer <ArrowRight className="ml-1.5 h-4 w-4" />
                        </Link>
                      </Button>
                      <p className="text-xs text-center text-muted-foreground">Upload proof of funds to unlock offers</p>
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
                {listing.monthlyLevy ? (
                  <div className="flex justify-between text-sm">
                    <span className="text-muted-foreground">Monthly Levy</span>
                    <span className="font-semibold">R {(listing.monthlyLevy / 100).toLocaleString("en-ZA")}</span>
                  </div>
                ) : null}
                {listing.monthlyRates ? (
                  <div className="flex justify-between text-sm">
                    <span className="text-muted-foreground">Rates & Taxes</span>
                    <span className="font-semibold">R {(listing.monthlyRates / 100).toLocaleString("en-ZA")}</span>
                  </div>
                ) : null}
              </div>
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  )
}
