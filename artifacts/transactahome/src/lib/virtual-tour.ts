import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"

export interface TourHotspot {
  id: string
  yaw: number
  pitch?: number
  targetRoomId: string
  label?: string | null
}

export interface TourRoom {
  id: string
  name: string
  panoramaUrl: string
  thumbnailUrl?: string | null
  sortOrder: number
  isStart?: boolean
  hotspots: TourHotspot[]
}

export interface VirtualTour {
  id?: string
  startRoomId?: string | null
  rooms: TourRoom[]
}

const key = (listingId: string) => ["/api/listings", listingId, "virtual-tour"] as const
const base = (listingId: string) => `/api/listings/${listingId}/tour`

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
  return response.status === 204 ? undefined as T : response.json() as Promise<T>
}

function normalize(value: any): VirtualTour {
  const raw = value?.tour ?? value ?? {}
  return {
    id: raw.id,
    startRoomId: raw.startRoomId,
    rooms: (raw.rooms ?? []).map((room: any, index: number) => ({
      id: room.id,
      name: room.name ?? room.label ?? `Room ${index + 1}`,
      panoramaUrl: room.panoramaUrl ?? room.url,
      thumbnailUrl: room.thumbnailUrl ?? room.panoramaUrl ?? room.url,
      sortOrder: room.sortOrder ?? index,
      isStart: room.isStart ?? raw.startRoomId === room.id,
      hotspots: room.hotspots ?? [],
    })),
  }
}

export function useVirtualTour(listingId: string, enabled = true) {
  return useQuery({
    queryKey: key(listingId),
    queryFn: async () => normalize(await request<unknown>(base(listingId))),
    enabled: enabled && !!listingId,
  })
}

export function useVirtualTourActions(listingId: string) {
  const client = useQueryClient()
  const refresh = () => client.invalidateQueries({ queryKey: key(listingId) })
  return {
    uploadRoom: useMutation({
      mutationFn: async ({ file, name }: { file: File; name: string }) => {
        const body = new FormData()
        body.append("file", file)
        body.append("roomLabel", name)
        const asset = await request<{ id: string }>(`${base(listingId)}/panorama`, { method: "POST", body })
        return request(`${base(listingId)}/rooms`, {
          method: "POST",
          body: JSON.stringify({ name, panoramaAssetId: asset.id }),
        })
      }, onSuccess: refresh,
    }),
    updateRoom: useMutation({
      mutationFn: ({ roomId, data }: { roomId: string; data: Partial<Pick<TourRoom, "name" | "isStart">> }) =>
        request(`${base(listingId)}/rooms/${roomId}`, { method: "PATCH", body: JSON.stringify(data) }),
      onSuccess: refresh,
    }),
    deleteRoom: useMutation({
      mutationFn: (roomId: string) => request(`${base(listingId)}/rooms/${roomId}`, { method: "DELETE" }),
      onSuccess: refresh,
    }),
    reorderRooms: useMutation({
      mutationFn: ({ roomIds, startRoomId }: { roomIds: string[]; startRoomId?: string }) =>
        request(`${base(listingId)}/rooms`, { method: "PATCH", body: JSON.stringify({ roomIds, startRoomId }) }),
      onSuccess: refresh,
    }),
    addHotspot: useMutation({
      mutationFn: ({ roomId, ...data }: { roomId: string; yaw: number; pitch?: number; targetRoomId: string; label?: string }) =>
        request(`${base(listingId)}/rooms/${roomId}/hotspots`, { method: "POST", body: JSON.stringify(data) }),
      onSuccess: refresh,
    }),
    deleteHotspot: useMutation({
      mutationFn: ({ roomId, hotspotId }: { roomId: string; hotspotId: string }) =>
        request(`${base(listingId)}/rooms/${roomId}/hotspots/${hotspotId}`, { method: "DELETE" }),
      onSuccess: refresh,
    }),
  }
}