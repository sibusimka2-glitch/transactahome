/**
 * SavedSearches — save the current filter set with alerts, list saved
 * searches, apply or delete them. Backend has carried these for months; this
 * is the missing UI.
 */
import { useState } from "react"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { BookmarkPlus, Bookmark, Trash2, Loader2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel,
  DropdownMenuSeparator, DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { useAuth } from "@/hooks/use-auth"

export interface SavedSearch {
  id: string
  name: string
  suburb: string | null
  priceMin: number | null
  priceMax: number | null
  bedsMin: number | null
  propertyType: string | null
  alertsEnabled: boolean
}

export interface SearchCriteria {
  suburb?: string
  priceMin?: number
  priceMax?: number
  bedsMin?: number
  propertyType?: string
}

function headers(): HeadersInit {
  const token = localStorage.getItem("transactahome_token")
  return { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) }
}

export function SavedSearchesControl({
  current, onApply,
}: {
  current: SearchCriteria
  onApply: (search: SavedSearch) => void
}) {
  const { user } = useAuth()
  const queryClient = useQueryClient()
  const [naming, setNaming] = useState(false)
  const [name, setName] = useState("")

  const { data: searches } = useQuery<SavedSearch[]>({
    queryKey: ["/api/saved-searches"],
    enabled: !!user,
    queryFn: async () => {
      const response = await fetch("/api/saved-searches", { headers: headers() })
      if (!response.ok) throw new Error("Could not load saved searches")
      return response.json()
    },
  })

  const save = useMutation({
    mutationFn: async (searchName: string) => {
      const response = await fetch("/api/saved-searches", {
        method: "POST",
        headers: headers(),
        body: JSON.stringify({ name: searchName, ...current, alertsEnabled: true }),
      })
      if (!response.ok) throw new Error((await response.json().catch(() => ({})))?.error ?? "Save failed")
      return response.json()
    },
    onSuccess: () => {
      setNaming(false)
      setName("")
      void queryClient.invalidateQueries({ queryKey: ["/api/saved-searches"] })
    },
  })

  const remove = useMutation({
    mutationFn: async (searchId: string) => {
      await fetch(`/api/saved-searches/${searchId}`, { method: "DELETE", headers: headers() })
    },
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ["/api/saved-searches"] }),
  })

  if (!user) return null

  return (
    <div className="flex items-center gap-2">
      {naming ? (
        <div className="flex items-center gap-1.5">
          <Input
            autoFocus
            className="h-8 w-44 text-sm"
            placeholder="Name this search…"
            value={name}
            onChange={event => setName(event.target.value)}
            onKeyDown={event => { if (event.key === "Enter" && name.trim()) save.mutate(name.trim()) }}
            data-testid="saved-search-name"
          />
          <Button size="sm" className="h-8" disabled={!name.trim() || save.isPending} onClick={() => save.mutate(name.trim())}>
            {save.isPending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : "Save"}
          </Button>
          <Button size="sm" variant="ghost" className="h-8" onClick={() => setNaming(false)}>Cancel</Button>
        </div>
      ) : (
        <Button size="sm" variant="outline" className="h-8 gap-1.5" onClick={() => setNaming(true)} data-testid="save-search">
          <BookmarkPlus className="h-3.5 w-3.5" /> Save search
        </Button>
      )}

      {(searches ?? []).length > 0 && (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button size="sm" variant="outline" className="h-8 gap-1.5" data-testid="saved-searches-menu">
              <Bookmark className="h-3.5 w-3.5" /> Saved ({searches!.length})
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-64">
            <DropdownMenuLabel>Saved searches — alerts on new matches</DropdownMenuLabel>
            <DropdownMenuSeparator />
            {searches!.map(search => (
              <DropdownMenuItem key={search.id} className="flex items-center justify-between gap-2"
                onSelect={() => onApply(search)}>
                <span className="truncate">{search.name}</span>
                <button
                  className="shrink-0 text-muted-foreground hover:text-red-600"
                  onClick={event => { event.stopPropagation(); remove.mutate(search.id) }}
                  aria-label={`Delete ${search.name}`}
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      )}
    </div>
  )
}
