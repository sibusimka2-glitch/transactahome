/**
 * PropertyMap — the exterior half of the aligned map ↔ 3D tour experience.
 *
 * North-up aerial/street map of the property. For Tier 1+ viewers the exact
 * position is shown with a "Step inside in 3D" action that opens the interior
 * tour; the tour's compass (driven by each scene's north heading) then keeps
 * the two views mentally aligned. Tier 0 viewers see an approximate area
 * circle — the map counterpart of the hidden street address.
 */
import { useEffect, useRef } from "react"
import L from "leaflet"
import "leaflet/dist/leaflet.css"
import { Button } from "@/components/ui/button"
import { Box, MapPin } from "lucide-react"

const STREET_TILES = "https://tile.openstreetmap.org/{z}/{x}/{y}.png"
const AERIAL_TILES = "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}"

export function PropertyMap({
  latitude, longitude, approximate, suburb, hasTour, onEnterTour,
}: {
  latitude: number
  longitude: number
  approximate: boolean
  suburb: string
  hasTour: boolean
  onEnterTour?: () => void
}) {
  const mapRef = useRef<HTMLDivElement>(null)
  const leafletRef = useRef<L.Map | null>(null)

  useEffect(() => {
    if (!mapRef.current || leafletRef.current) return

    const map = L.map(mapRef.current, { scrollWheelZoom: false }).setView([latitude, longitude], approximate ? 14 : 17)
    leafletRef.current = map

    const street = L.tileLayer(STREET_TILES, { maxZoom: 19, attribution: "© OpenStreetMap" })
    const aerial = L.tileLayer(AERIAL_TILES, { maxZoom: 19, attribution: "© Esri" })
    aerial.addTo(map)
    L.control.layers({ "Aerial": aerial, "Street": street }, {}, { position: "topright" }).addTo(map)

    if (approximate) {
      L.circle([latitude, longitude], {
        radius: 600, color: "#2563eb", fillColor: "#3b82f6", fillOpacity: 0.15, weight: 1.5,
      }).addTo(map).bindPopup(`Approximate area in ${suburb} — verify your identity to see the exact location.`)
    } else {
      const marker = L.marker([latitude, longitude], {
        icon: L.divIcon({
          className: "",
          html: `<div style="background:#16a34a;color:#fff;border-radius:9999px;width:34px;height:34px;display:flex;align-items:center;justify-content:center;box-shadow:0 2px 8px rgba(0,0,0,.35);font-size:18px">⌂</div>`,
          iconSize: [34, 34],
          iconAnchor: [17, 17],
        }),
      }).addTo(map)
      marker.bindPopup(hasTour
        ? "This is the property — use “Step inside in 3D” below to continue the view indoors."
        : "This is the property.")
    }

    return () => {
      map.remove()
      leafletRef.current = null
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [latitude, longitude, approximate])

  return (
    <div className="space-y-2" data-testid="property-map">
      <div ref={mapRef} className="h-72 w-full rounded-lg overflow-hidden border z-0" />
      <div className="flex items-center justify-between gap-3">
        <p className="text-xs text-muted-foreground flex items-center gap-1">
          <MapPin className="h-3 w-3" />
          {approximate
            ? `Approximate location in ${suburb} — exact position unlocks with identity verification`
            : "Map is north-up; the 3D tour's compass shows the same north"}
        </p>
        {!approximate && hasTour && onEnterTour && (
          <Button size="sm" onClick={onEnterTour} data-testid="enter-tour-from-map">
            <Box className="h-4 w-4 mr-1" /> Step inside in 3D
          </Button>
        )}
      </div>
    </div>
  )
}
