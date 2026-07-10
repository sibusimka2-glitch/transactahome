import { useState } from "react"
import { useLocation } from "wouter"
import { useSearchListings } from "@workspace/api-client-react"
import { Card, CardContent } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Home, MapPin, Search, Filter, BedDouble, Bath, CarFront, SlidersHorizontal } from "lucide-react"

export default function ListingsPage() {
  const [location, setLocation] = useLocation()
  const [searchTerm, setSearchTerm] = useState("")
  
  // Use a debounced search term in a real app, keeping simple here
  const { data, isLoading } = useSearchListings({
    suburb: searchTerm || undefined,
    limit: 12
  })

  const listings = data?.listings || []

  return (
    <div className="container py-8 space-y-6">
      <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-4">
        <div>
          <h1 className="text-3xl font-display font-bold text-foreground">Properties for Sale</h1>
          <p className="text-muted-foreground mt-1">Direct from owners. No commission.</p>
        </div>
      </div>

      <div className="flex flex-col md:flex-row gap-4 bg-muted/50 p-4 rounded-lg border">
        <div className="flex-1 relative">
          <Search className="absolute left-3 top-3 h-4 w-4 text-muted-foreground" />
          <Input 
            placeholder="Search by suburb or city..." 
            className="pl-10 bg-background"
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
          />
        </div>
        <div className="flex gap-2">
          <Button variant="outline" className="bg-background">
            <SlidersHorizontal className="mr-2 h-4 w-4" />
            Filters
          </Button>
          <Button className="bg-primary text-primary-foreground hover:bg-primary/90">
            Search
          </Button>
        </div>
      </div>

      {isLoading ? (
        <div className="py-20 flex justify-center">
          <div className="h-8 w-8 rounded-full border-4 border-primary border-t-transparent animate-spin"></div>
        </div>
      ) : listings.length === 0 ? (
        <Card className="border-dashed bg-muted/30">
          <CardContent className="flex flex-col items-center justify-center p-16 text-center">
            <Home className="h-12 w-12 text-muted-foreground/50 mb-4" />
            <h3 className="text-xl font-semibold mb-2">No properties found</h3>
            <p className="text-muted-foreground max-w-md">
              We couldn't find any properties matching your criteria. Try adjusting your search or filters.
            </p>
          </CardContent>
        </Card>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-6">
          {listings.map((listing) => (
            <Card 
              key={listing.id} 
              className="overflow-hidden hover:shadow-md transition-all cursor-pointer group border-border/60 hover:border-primary/30"
              onClick={() => setLocation(`/listings/${listing.id}`)}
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
                  {listing.propertyType.replace('_', ' ')}
                </div>
                
                {listing.hasTour && (
                  <div className="absolute top-3 right-3 px-2 py-1 bg-primary/90 text-primary-foreground rounded text-[10px] font-bold tracking-wider">
                    3D TOUR
                  </div>
                )}
              </div>
              
              <CardContent className="p-4">
                <div className="font-bold text-xl text-primary mb-1">
                  R {listing.askingPrice.toLocaleString().replace(/,/g, ' ')}
                </div>
                
                <h3 className="font-bold font-display text-foreground mb-3 truncate flex items-center">
                  <MapPin className="h-4 w-4 mr-1 text-muted-foreground shrink-0" />
                  {listing.suburb}, {listing.city}
                </h3>
                
                <div className="flex items-center gap-4 text-sm text-muted-foreground">
                  <div className="flex items-center">
                    <BedDouble className="h-4 w-4 mr-1.5" />
                    <span>{listing.beds}</span>
                  </div>
                  <div className="flex items-center">
                    <Bath className="h-4 w-4 mr-1.5" />
                    <span>{listing.baths}</span>
                  </div>
                  {(listing.garages ?? 0) > 0 && (
                    <div className="flex items-center">
                      <CarFront className="h-4 w-4 mr-1.5" />
                      <span>{listing.garages}</span>
                    </div>
                  )}
                  {listing.erfSize && (
                    <div className="ml-auto font-mono text-xs">
                      {listing.erfSize} m²
                    </div>
                  )}
                </div>
              </CardContent>
            </Card>
          ))}
        </div>
      )}
    </div>
  )
}
