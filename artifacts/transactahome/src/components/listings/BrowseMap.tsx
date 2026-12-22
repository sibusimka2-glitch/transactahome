/**
 * BrowseMap — map view of the current search results. Positions are
 * area-level (server-fuzzed to ~1.1 km); the exact location of a home only
 * unlocks on the detail page after identity verification.
 */
import { useEffect, useRef } from "react"
import L from "leaflet"
import "leaflet/dist/leaflet.css"
import { useLocation } from "wouter"

export interface MappableListing {
  id: string
  suburb: string
  city: string
  beds: number
  askingPrice: number
  hasTour?: boolean
  latitude?: number | null
  longitude?: number | null
}

const ZAR_M = (cents: number) => {
  const rands = cents / 100
  return rands >= 1_000_000 ? `R${(rands / 1_000_000).toFixed(2)}M` : `R${Math.round(rands / 1000)}k`
}

export function BrowseMap({ listings }: { listings: MappableListing[] }) {
  const mapRef = useRef<HTMLDivElement>(null)
  const leafletRef = useRef<L.Map | null>(null)
  const markersRef = useRef<L.LayerGroup | null>(null)
  const [, setLocation] = useLocation()

  useEffect(() => {
    if (!mapRef.current || leafletRef.current) return
    const map = L.map(mapRef.current).setView([-26.22, 28.14], 11)
    L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
      maxZoom: 18, attribution: "© OpenStreetMap",
    }).addTo(map)
    leafletRef.current = map
    markersRef.current = L.layerGroup().addTo(map)
    return () => { map.remove(); leafletRef.current = null; markersRef.current = null }
  }, [])

  useEffect(() => {
    const map = leafletRef.current
    const layer = markersRef.current
    if (!map || !layer) return
    layer.clearLayers()
    const located = listings.filter(listing => listing.latitude != null && listing.longitude != null)
    for (const listing of located) {
      const marker = L.marker([listing.latitude!, listing.longitude!], {
        icon: L.divIcon({
          className: "",
          html: `<div style="background:#111827;color:#fff;border-radius:9999px;padding:3px 10px;font-size:12px;font-weight:600;white-space:nowrap;box-shadow:0 2px 6px rgba(0,0,0,.3)">${ZAR_M(listing.askingPrice)}</div>`,
          iconSize: [0, 0],
          iconAnchor: [30, 12],
        }),
      })
      marker.bindPopup(
        `<strong>${listing.beds}-bed in ${listing.suburb}</strong><br/>${ZAR_M(listing.askingPrice)} · ${listing.city}${listing.hasTour ? "<br/>🏠 3D tour available" : ""}<br/><em>Approximate area — exact location after verification</em>`,
      )
      marker.on("popupopen", () => {
        const popupElement = marker.getPopup()?.getElement()
        popupElement?.addEventListener("dblclick", () => setLocation(`/listings/${listing.id}`))
      })
      marker.on("click", () => marker.openPopup())
      marker.on("dblclick", () => setLocation(`/listings/${listing.id}`))
      layer.addLayer(marker)
    }
    if (located.length > 0) {
      map.fitBounds(L.latLngBounds(located.map(listing => [listing.latitude!, listing.longitude!])), { padding: [40, 40], maxZoom: 14 })
    }
  }, [listings, setLocation])

  return (
    <div className="space-y-2" data-testid="browse-map">
      <div ref={mapRef} className="h-[60vh] min-h-[380px] w-full rounded-xl overflow-hidden border z-0" />
      <p className="text-xs text-muted-foreground">
        Pins show the approximate area only. Double-click a pin to open the listing — the exact address unlocks after identity verification.
      </p>
    </div>
  )
}
