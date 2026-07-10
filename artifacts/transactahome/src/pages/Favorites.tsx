import { Link } from "wouter"
import { useAuth } from "@/hooks/use-auth"
import { PrivateRoute } from "@/components/auth/PrivateRoute"
import { useGetFavorites, useRemoveFavorite } from "@workspace/api-client-react"
import { useQueryClient } from "@tanstack/react-query"
import { Card, CardContent } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { useToast } from "@/hooks/use-toast"
import { Heart, Home, ArrowRight, Loader2, Trash2 } from "lucide-react"

function centsToZar(cents: number) {
  return `R ${Math.round(cents / 100).toLocaleString("en-ZA")}`
}

function FavoritesContent() {
  const { isAuthenticated } = useAuth()
  const { toast } = useToast()
  const queryClient = useQueryClient()
  const removeFavorite = useRemoveFavorite()

  const { data: favorites = [], isLoading, refetch } = useGetFavorites({
    query: { enabled: isAuthenticated } as any,
  })

  async function handleRemove(listingId: string) {
    try {
      await removeFavorite.mutateAsync({ listingId })
      toast({ title: "Removed from favourites" })
      refetch()
    } catch {
      toast({ variant: "destructive", title: "Could not remove favourite" })
    }
  }

  return (
    <div className="container py-8 space-y-6">
      <div>
        <h1 className="text-3xl font-display font-bold flex items-center gap-3">
          <Heart className="h-7 w-7 text-primary" />
          Saved Properties
        </h1>
        <p className="text-muted-foreground mt-1">Properties you've bookmarked for later.</p>
      </div>

      {isLoading ? (
        <div className="flex items-center justify-center py-20">
          <Loader2 className="h-6 w-6 animate-spin text-primary" />
        </div>
      ) : favorites.length === 0 ? (
        <Card>
          <CardContent className="p-16 text-center">
            <Heart className="h-14 w-14 mx-auto text-muted-foreground/20 mb-4" />
            <h2 className="text-xl font-bold mb-2">No saved properties</h2>
            <p className="text-muted-foreground mb-6">
              Browse listings and tap the heart icon to save properties you like.
            </p>
            <Button asChild>
              <Link href="/listings">Browse Properties</Link>
            </Button>
          </CardContent>
        </Card>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {(favorites as any[]).map((l: any) => (
            <Card key={l.id} className="overflow-hidden hover:border-primary/40 transition-colors">
              <div className="h-40 bg-muted relative">
                {l.coverPhotoUrl ? (
                  <img src={l.coverPhotoUrl} alt={l.suburb} className="w-full h-full object-cover" />
                ) : (
                  <div className="w-full h-full flex items-center justify-center">
                    <Home className="h-10 w-10 text-muted-foreground/20" />
                  </div>
                )}
                <button
                  onClick={() => handleRemove(l.id)}
                  className="absolute top-2 right-2 h-8 w-8 rounded-full bg-background/90 flex items-center justify-center hover:bg-destructive/10 transition-colors"
                  title="Remove from favourites"
                >
                  <Trash2 className="h-4 w-4 text-destructive" />
                </button>
              </div>
              <CardContent className="p-4">
                <h3 className="font-bold">{l.suburb}, {l.city}</h3>
                <p className="text-sm text-muted-foreground capitalize">
                  {l.propertyType?.replace(/_/g, " ")} · {l.beds} bed · {l.baths} bath
                </p>
                <p className="font-bold text-primary mt-1">{centsToZar(l.askingPrice)}</p>
                <Button size="sm" className="w-full mt-3" asChild>
                  <Link href={`/listings/${l.id}`}>
                    View listing <ArrowRight className="ml-1 h-3.5 w-3.5" />
                  </Link>
                </Button>
              </CardContent>
            </Card>
          ))}
        </div>
      )}
    </div>
  )
}

export default function FavoritesPage() {
  return (
    <PrivateRoute>
      <FavoritesContent />
    </PrivateRoute>
  )
}
