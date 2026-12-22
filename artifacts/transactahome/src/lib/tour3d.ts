/**
 * Video-sourced 3D tour (Gaussian splat) hooks.
 * Raw fetch rather than the generated client: the upload is multipart and the
 * scene list is polled while scenes are processing.
 */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import type { Tour3dScene } from "@/components/listings/SplatTourViewer"

export interface Tour3d {
  listingId: string
  startSceneId: string | null
  scenes: Tour3dScene[]
}

const key = (listingId: string) => ["/api/listings", listingId, "tour3d"] as const

function headers(json = true): HeadersInit {
  const token = localStorage.getItem("transactahome_token")
  return { ...(json ? { "Content-Type": "application/json" } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}) }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(path, { ...init, headers: { ...headers(!(init?.body instanceof FormData)), ...init?.headers } })
  if (!response.ok) {
    const body = await response.json().catch(() => ({}))
    throw new Error(body.error ?? body.message ?? `Request failed (${response.status})`)
  }
  return response.json() as Promise<T>
}

/** Scene list; polls every 4 s while any scene is still queued/processing. */
export function useTour3d(listingId: string | undefined, enabled = true) {
  return useQuery<Tour3d>({
    queryKey: key(listingId ?? ""),
    enabled: !!listingId && enabled,
    queryFn: () => request<Tour3d>(`/api/listings/${listingId}/tour3d`),
    refetchInterval: query => {
      const scenes = query.state.data?.scenes ?? []
      return scenes.some(scene => scene.status === "queued" || scene.status === "processing") ? 4000 : false
    },
  })
}

export function useUploadTourVideo(listingId: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async ({ file, roomName, northHeading }: { file: File; roomName: string; northHeading?: number | null }) => {
      const form = new FormData()
      form.append("file", file)
      form.append("roomName", roomName)
      if (northHeading !== undefined && northHeading !== null) form.append("northHeading", String(northHeading))
      return request<{ scene: Tour3dScene; message: string }>(
        `/api/listings/${listingId}/tour3d/videos`,
        { method: "POST", body: form },
      )
    },
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: key(listingId) }),
  })
}

export function useUpdateTourScene(listingId: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: ({ sceneId, ...updates }: { sceneId: string; roomName?: string; sortOrder?: number; isStart?: boolean; northHeading?: number | null }) =>
      request<Tour3dScene>(`/api/listings/${listingId}/tour3d/scenes/${sceneId}`, {
        method: "PATCH",
        body: JSON.stringify(updates),
      }),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: key(listingId) }),
  })
}

export function useDeleteTourScene(listingId: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (sceneId: string) =>
      request<{ success: boolean }>(`/api/listings/${listingId}/tour3d/scenes/${sceneId}`, { method: "DELETE" }),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: key(listingId) }),
  })
}
