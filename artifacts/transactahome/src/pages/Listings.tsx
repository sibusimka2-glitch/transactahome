import { useState, useEffect, useRef } from "react"
import { useLocation } from "wouter"
import { useSearchListings } from "@workspace/api-client-react"
import { Card, CardContent } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Badge } from "@/components/ui/badge"
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetFooter } from "@/components/ui/sheet"
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select"
import {
  Home, MapPin, BedDouble, Bath, CarFront, SlidersHorizontal, X, Search, ChevronDown,
} from "lucide-react"
import { cn } from "@/lib/utils"
import { BrowseMap } from "@/components/listings/BrowseMap"
import { SavedSearchesControl, type SavedSearch } from "@/components/listings/SavedSearches"
import { Map as MapIcon, LayoutGrid } from "lucide-react"

// ── Constants ──────────────────────────────────────────────────────────────────

// Sentinel "any" value is used internally; mapped to undefined before API calls
const PROPERTY_TYPE_OPTIONS = [
  { value: "any", label: "Any type" },
  { value: "freehold", label: "Freehold" },
  { value: "sectional_title", label: "Sectional title" },
  { value: "cluster", label: "Cluster" },
  { value: "townhouse", label: "Townhouse" },
  { value: "estate", label: "Estate" },
  { value: "smallholding", label: "Smallholding / Farm" },
]

const BEDS_OPTIONS = [
  { value: "any", label: "Any beds" },
  { value: "1", label: "1+ bed" },
  { value: "2", label: "2+ beds" },
  { value: "3", label: "3+ beds" },
  { value: "4", label: "4+ beds" },
  { value: "5", label: "5+ beds" },
]

const SORT_OPTIONS = [
  { value: "newest", label: "Newest first" },
  { value: "price_asc", label: "Price: low to high" },
  { value: "price_desc", label: "Price: high to low" },
  { value: "size_desc", label: "Largest first" },
]

function formatZarInput(raw: string): string {
  const digits = raw.replace(/\D/g, "")
  if (!digits) return ""
  return Number(digits).toLocaleString("en-ZA")
}

// ── Filter state ───────────────────────────────────────────────────────────────

interface Filters {
  suburb: string
  priceMinRaw: string   // formatted ZAR string e.g. "1 200 000"
  priceMaxRaw: string
  bedsMin: string       // "any" = no filter
  propertyType: string  // "any" = no filter
  sort: string
}

const DEFAULT_FILTERS: Filters = {
  suburb: "", priceMinRaw: "", priceMaxRaw: "", bedsMin: "any", propertyType: "any", sort: "newest",
}

function countActiveFilters(f: Filters): number {
  let n = 0
  if (f.suburb) n++
  if (f.priceMinRaw) n++
  if (f.priceMaxRaw) n++
  if (f.bedsMin) n++
  if (f.propertyType) n++
  return n
}

// ── Listing card ───────────────────────────────────────────────────────────────

function ListingCard({ listing, onClick }: { listing: any; onClick: () => void }) {
  return (
    <Card
      className="overflow-hidden hover:shadow-md transition-all cursor-pointer group border-border/60 hover:border-primary/30"
      onClick={onClick}
    >
      <div className="aspect-[4/3] bg-muted relative overflow-hidden">
        {listing.coverPhotoUrl ? (
          <img
            src={listing.coverPhotoUrl}
            alt={listing.suburb}
            className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-500"
          />
        ) : (
          <div className="w-full h-full flex items-center justify-center bg-secondary/10">
            <Home className="h-10 w-10 text-secondary" />
          </div>
        )}

        <div className="absolute top-3 left-3 px-2.5 py-1 bg-background/95 backdrop-blur-sm rounded text-xs font-semibold border shadow-sm">
          {listing.propertyType.replace(/_/g, " ")}
        </div>

        {listing.hasTour && (
          <div className="absolute top-3 right-3 px-2 py-1 bg-primary/90 text-primary-foreground rounded text-[10px] font-bold tracking-wider">
            VIRTUAL TOUR · 360°
          </div>
        )}
      </div>

      <CardContent className="p-4">
        <div className="font-bold text-xl text-primary mb-1">
          R {Math.round(listing.askingPrice / 100).toLocaleString("en-ZA")}
        </div>
        <h3 className="font-bold font-display text-foreground mb-0.5 line-clamp-1">
          {(listing as any).title || `${listing.beds}-bed ${listing.propertyType.replace(/_/g, " ")} in ${listing.suburb}`}
        </h3>
        <p className="text-xs text-muted-foreground mb-2.5 flex items-center gap-1">
          <MapPin className="h-3.5 w-3.5 shrink-0" />
          {listing.suburb}, {listing.city}
        </p>
        <div className="flex items-center gap-4 text-sm text-muted-foreground">
          <span className="flex items-center gap-1"><BedDouble className="h-4 w-4" />{listing.beds}</span>
          <span className="flex items-center gap-1"><Bath className="h-4 w-4" />{listing.baths}</span>
          {(listing.garages ?? 0) > 0 && (
            <span className="flex items-center gap-1"><CarFront className="h-4 w-4" />{listing.garages}</span>
          )}
          {((listing as any).floorSize || listing.erfSize) && (
            <span className="ml-auto font-mono text-xs">
              {(listing as any).floorSize ? `${(listing as any).floorSize} m² floor` : `${listing.erfSize} m² erf`}
            </span>
          )}
        </div>
      </CardContent>
    </Card>
  )
}

// ── Filters panel (inside Sheet) ───────────────────────────────────────────────

function FiltersPanel({
  draft, setDraft, onApply, onClear,
}: {
  draft: Filters
  setDraft: (f: Filters) => void
  onApply: () => void
  onClear: () => void
}) {
  function set<K extends keyof Filters>(key: K, val: Filters[K]) {
    setDraft({ ...draft, [key]: val })
  }

  return (
    <div className="flex flex-col gap-5 py-2">
      <div className="space-y-1.5">
        <Label className="text-sm font-semibold">Suburb or city</Label>
        <div className="relative">
          <Search className="absolute left-3 top-2.5 h-4 w-4 text-muted-foreground" />
          <Input
            className="pl-9"
            placeholder="e.g. Sandton"
            value={draft.suburb}
            onChange={e => set("suburb", e.target.value)}
          />
        </div>
      </div>

      <div className="space-y-1.5">
        <Label className="text-sm font-semibold">Price range (ZAR)</Label>
        <div className="grid grid-cols-2 gap-2">
          <div className="relative">
            <span className="absolute left-3 top-2.5 text-muted-foreground text-sm font-medium">R</span>
            <Input
              className="pl-7"
              placeholder="Min"
              value={draft.priceMinRaw}
              onChange={e => set("priceMinRaw", formatZarInput(e.target.value))}
            />
          </div>
          <div className="relative">
            <span className="absolute left-3 top-2.5 text-muted-foreground text-sm font-medium">R</span>
            <Input
              className="pl-7"
              placeholder="Max"
              value={draft.priceMaxRaw}
              onChange={e => set("priceMaxRaw", formatZarInput(e.target.value))}
            />
          </div>
        </div>
      </div>

      <div className="space-y-1.5">
        <Label className="text-sm font-semibold">Minimum bedrooms</Label>
        <Select value={draft.bedsMin} onValueChange={v => set("bedsMin", v)}>
          <SelectTrigger><SelectValue placeholder="Any beds" /></SelectTrigger>
          <SelectContent>
            {BEDS_OPTIONS.map(o => <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>)}
          </SelectContent>
        </Select>
      </div>

      <div className="space-y-1.5">
        <Label className="text-sm font-semibold">Property type</Label>
        <Select value={draft.propertyType} onValueChange={v => set("propertyType", v)}>
          <SelectTrigger><SelectValue placeholder="Any type" /></SelectTrigger>
          <SelectContent>
            {PROPERTY_TYPE_OPTIONS.map(o => <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>)}
          </SelectContent>
        </Select>
      </div>

      <div className="space-y-1.5">
        <Label className="text-sm font-semibold">Sort by</Label>
        <Select value={draft.sort} onValueChange={v => set("sort", v)}>
          <SelectTrigger><SelectValue /></SelectTrigger>
          <SelectContent>
            {SORT_OPTIONS.map(o => <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>)}
          </SelectContent>
        </Select>
      </div>
    </div>
  )
}

// ── Active filter chips ────────────────────────────────────────────────────────

function ActiveChips({ filters, onRemove }: { filters: Filters; onRemove: (key: keyof Filters) => void }) {
  const chips: { key: keyof Filters; label: string }[] = []
  if (filters.suburb) chips.push({ key: "suburb", label: `"${filters.suburb}"` })
  if (filters.priceMinRaw) chips.push({ key: "priceMinRaw", label: `From R ${filters.priceMinRaw}` })
  if (filters.priceMaxRaw) chips.push({ key: "priceMaxRaw", label: `To R ${filters.priceMaxRaw}` })
  if (filters.bedsMin) chips.push({ key: "bedsMin", label: BEDS_OPTIONS.find(o => o.value === filters.bedsMin)?.label ?? "" })
  if (filters.propertyType) chips.push({ key: "propertyType", label: PROPERTY_TYPE_OPTIONS.find(o => o.value === filters.propertyType)?.label ?? "" })

  if (chips.length === 0) return null
  return (
    <div className="flex flex-wrap gap-2">
      {chips.map(c => (
        <Badge key={c.key} variant="secondary" className="gap-1 cursor-pointer pr-1" onClick={() => onRemove(c.key)}>
          {c.label}
          <X className="h-3 w-3 ml-0.5 text-muted-foreground hover:text-foreground" />
        </Badge>
      ))}
    </div>
  )
}

// ── Main page ──────────────────────────────────────────────────────────────────

export default function ListingsPage() {
  const [, setLocation] = useLocation()

  // Applied filters (what the query uses)
  const [filters, setFilters] = useState<Filters>(DEFAULT_FILTERS)
  // Draft filters (while sheet is open)
  const [draft, setDraft] = useState<Filters>(DEFAULT_FILTERS)
  const [sheetOpen, setSheetOpen] = useState(false)
  const [view, setView] = useState<"list" | "map">("list")

  // Convert formatted ZAR strings to cents for the API
  const priceMinCents = filters.priceMinRaw ? parseInt(filters.priceMinRaw.replace(/\D/g, ""), 10) * 100 : undefined
  const priceMaxCents = filters.priceMaxRaw ? parseInt(filters.priceMaxRaw.replace(/\D/g, ""), 10) * 100 : undefined

  const { data, isLoading } = useSearchListings({
    suburb: filters.suburb || undefined,
    priceMin: priceMinCents,
    priceMax: priceMaxCents,
    bedsMin: filters.bedsMin && filters.bedsMin !== "any" ? parseInt(filters.bedsMin, 10) : undefined,
    propertyType: filters.propertyType && filters.propertyType !== "any" ? filters.propertyType : undefined,
    limit: 48,
  })

  // Client-side sort
  const rawListings = data?.listings ?? []
  const listings = [...rawListings].sort((a, b) => {
    if (filters.sort === "price_asc") return a.askingPrice - b.askingPrice
    if (filters.sort === "price_desc") return b.askingPrice - a.askingPrice
    if (filters.sort === "size_desc") return (b.erfSize ?? 0) - (a.erfSize ?? 0)
    return 0 // newest = API default
  })

  const activeCount = countActiveFilters(filters)

  function openSheet() {
    setDraft({ ...filters })
    setSheetOpen(true)
  }

  function applyDraft() {
    setFilters({ ...draft })
    setSheetOpen(false)
  }

  function clearAll() {
    const cleared = DEFAULT_FILTERS
    setDraft(cleared)
    setFilters(cleared)
    setSheetOpen(false)
  }

  function removeChip(key: keyof Filters) {
    setFilters(f => ({ ...f, [key]: DEFAULT_FILTERS[key] }))
  }

  return (
    <div className="container py-8 space-y-6">
      {/* Header */}
      <div>
        <h1 className="text-3xl font-display font-bold text-foreground">Properties for Sale</h1>
        <p className="text-muted-foreground mt-1">Direct from owners. No commission.</p>
      </div>

      {/* Search bar + filter button */}
      <div className="flex gap-3 bg-muted/50 p-3 rounded-xl border">
        <div className="flex-1 relative">
          <Search className="absolute left-3 top-2.5 h-4 w-4 text-muted-foreground" />
          <Input
            placeholder="Search by suburb or city…"
            className="pl-9 bg-background"
            value={draft.suburb}
            onChange={e => setDraft(d => ({ ...d, suburb: e.target.value }))}
            onKeyDown={e => { if (e.key === "Enter") setFilters(f => ({ ...f, suburb: draft.suburb })) }}
          />
        </div>
        <Button
          variant="outline"
          className={cn("bg-background shrink-0 gap-1.5", activeCount > 0 && "border-primary text-primary")}
          onClick={openSheet}
        >
          <SlidersHorizontal className="h-4 w-4" />
          Filters
          {activeCount > 0 && (
            <span className="ml-0.5 bg-primary text-primary-foreground text-[10px] font-bold rounded-full h-4 w-4 flex items-center justify-center">
              {activeCount}
            </span>
          )}
        </Button>
        <Button
          className="shrink-0"
          onClick={() => setFilters(f => ({ ...f, suburb: draft.suburb }))}
        >
          Search
        </Button>
      </div>

      {/* Active filter chips */}
      <ActiveChips filters={filters} onRemove={removeChip} />

      {/* Sort + count row */}
      <div className="flex items-center justify-between gap-4">
        <p className="text-sm text-muted-foreground">
          {isLoading ? "Loading…" : `${data?.total ?? 0} properties`}
        </p>
        <div className="flex items-center gap-2">
          <SavedSearchesControl
            current={{
              suburb: filters.suburb || undefined,
              priceMin: priceMinCents,
              priceMax: priceMaxCents,
              bedsMin: filters.bedsMin && filters.bedsMin !== "any" ? parseInt(filters.bedsMin, 10) : undefined,
              propertyType: filters.propertyType && filters.propertyType !== "any" ? filters.propertyType : undefined,
            }}
            onApply={(saved: SavedSearch) => {
              const applied = {
                ...DEFAULT_FILTERS,
                suburb: saved.suburb ?? "",
                priceMinRaw: saved.priceMin ? String(Math.round(saved.priceMin / 100)) : "",
                priceMaxRaw: saved.priceMax ? String(Math.round(saved.priceMax / 100)) : "",
                bedsMin: saved.bedsMin ? String(saved.bedsMin) : "any",
                propertyType: saved.propertyType ?? "any",
              }
              setFilters(applied)
              setDraft(applied)
            }}
          />
          <div className="flex rounded-md border overflow-hidden">
            <button
              className={cn("px-2.5 py-1.5", view === "list" ? "bg-primary text-primary-foreground" : "bg-background")}
              onClick={() => setView("list")} aria-label="List view" data-testid="view-list"
            ><LayoutGrid className="h-4 w-4" /></button>
            <button
              className={cn("px-2.5 py-1.5", view === "map" ? "bg-primary text-primary-foreground" : "bg-background")}
              onClick={() => setView("map")} aria-label="Map view" data-testid="view-map"
            ><MapIcon className="h-4 w-4" /></button>
          </div>
          <span className="text-sm text-muted-foreground hidden sm:block">Sort:</span>
          <Select value={filters.sort} onValueChange={v => setFilters(f => ({ ...f, sort: v }))}>
            <SelectTrigger className="w-[160px] h-8 text-sm">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {SORT_OPTIONS.map(o => <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>)}
            </SelectContent>
          </Select>
        </div>
      </div>

      {/* Results — grid or map */}
      {isLoading ? (
        <div className="py-20 flex justify-center">
          <div className="h-8 w-8 rounded-full border-4 border-primary border-t-transparent animate-spin" />
        </div>
      ) : view === "map" ? (
        <BrowseMap listings={listings as any} />
      ) : listings.length === 0 ? (
        <Card className="border-dashed bg-muted/30">
          <CardContent className="flex flex-col items-center justify-center p-16 text-center">
            <Home className="h-12 w-12 text-muted-foreground/50 mb-4" />
            <h3 className="text-xl font-semibold mb-2">No properties found</h3>
            <p className="text-muted-foreground max-w-md">
              Try adjusting your filters or search term.
            </p>
            {activeCount > 0 && (
              <Button variant="outline" className="mt-4" onClick={clearAll}>
                Clear all filters
              </Button>
            )}
          </CardContent>
        </Card>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-5">
          {listings.map(listing => (
            <ListingCard
              key={listing.id}
              listing={listing}
              onClick={() => setLocation(`/listings/${listing.id}`)}
            />
          ))}
        </div>
      )}

      {/* Filters sheet (bottom drawer on mobile, side on desktop) */}
      <Sheet open={sheetOpen} onOpenChange={setSheetOpen}>
        <SheetContent side="right" className="w-full sm:w-[380px] flex flex-col">
          <SheetHeader className="pb-2">
            <SheetTitle>Filter properties</SheetTitle>
          </SheetHeader>

          <div className="flex-1 overflow-y-auto pr-1">
            <FiltersPanel
              draft={draft}
              setDraft={setDraft}
              onApply={applyDraft}
              onClear={clearAll}
            />
          </div>

          <SheetFooter className="flex gap-2 pt-4 border-t">
            <Button variant="outline" className="flex-1" onClick={clearAll}>
              Clear all
            </Button>
            <Button className="flex-1" onClick={applyDraft}>
              Show results
            </Button>
          </SheetFooter>
        </SheetContent>
      </Sheet>
    </div>
  )
}
