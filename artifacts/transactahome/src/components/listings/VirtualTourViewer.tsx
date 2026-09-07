import { useEffect, useRef, useState } from "react"
import { ChevronLeft, ChevronRight, Compass, Loader2, MoveHorizontal, Rotate3D } from "lucide-react"
import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"
import type { TourRoom } from "@/lib/virtual-tour"

interface VirtualTourViewerProps {
  rooms: TourRoom[]
  startRoomId?: string | null
  activeRoomId?: string
  onRoomChange?: (roomId: string, source: "room_list" | "hotspot") => void
  onPlaceHotspot?: (position: { yaw: number; pitch: number }) => void
  className?: string
}

const signedAngle = (angle: number) => ((angle + 540) % 360) - 180

export const hotspotPlacement = (hotspot: { yaw: number; pitch?: number | null }, yaw: number, pitch: number) => {
  const horizontalDelta = signedAngle(hotspot.yaw - yaw)
  const verticalDelta = (hotspot.pitch ?? 0) - pitch
  return {
    visible: Math.abs(horizontalDelta) <= 55 && Math.abs(verticalDelta) <= 50,
    left: `${50 + horizontalDelta}%`,
    top: `${50 - verticalDelta / 0.9}%`,
  }
}

export function VirtualTourViewer({ rooms, startRoomId, activeRoomId, onRoomChange, onPlaceHotspot, className }: VirtualTourViewerProps) {
  const initial = activeRoomId ?? startRoomId ?? rooms.find(room => room.isStart)?.id ?? rooms[0]?.id
  const [selectedId, setSelectedId] = useState(initial)
  const [yaw, setYaw] = useState(0)
  const [pitch, setPitch] = useState(0)
  const [loading, setLoading] = useState(true)
  const [failed, setFailed] = useState(false)
  const drag = useRef<{ x: number; y: number; yaw: number; pitch: number; moved: boolean } | null>(null)
  const room = rooms.find(item => item.id === (activeRoomId ?? selectedId)) ?? rooms[0]

  useEffect(() => {
    if (activeRoomId) setSelectedId(activeRoomId)
  }, [activeRoomId])
  useEffect(() => { setYaw(0); setPitch(0); setLoading(true); setFailed(false) }, [room?.id])

  const select = (roomId: string, source: "room_list" | "hotspot") => {
    setSelectedId(roomId)
    onRoomChange?.(roomId, source)
  }
  const pointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    drag.current = { x: event.clientX, y: event.clientY, yaw, pitch, moved: false }
    event.currentTarget.setPointerCapture(event.pointerId)
  }
  const pointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
    if (!drag.current) return
    const deltaX = event.clientX - drag.current.x
    const deltaY = event.clientY - drag.current.y
    if (Math.abs(deltaX) > 4 || Math.abs(deltaY) > 4) drag.current.moved = true
    setYaw(drag.current.yaw - deltaX * 0.22)
    setPitch(Math.max(-45, Math.min(45, drag.current.pitch + deltaY * 0.15)))
  }
  const pointerUp = (event: React.PointerEvent<HTMLDivElement>) => {
    const state = drag.current
    drag.current = null
    if (!state || state.moved || !onPlaceHotspot) return
    const box = event.currentTarget.getBoundingClientRect()
    onPlaceHotspot({
      yaw: signedAngle(yaw + ((event.clientX - box.left) / box.width - .5) * 100),
      pitch: Math.round(Math.max(-90, Math.min(90, pitch + (.5 - (event.clientY - box.top) / box.height) * 90))),
    })
  }

  if (!room) return (
    <div className={cn("rounded-xl border border-dashed p-12 text-center text-muted-foreground", className)} data-testid="empty-virtual-tour">
      <Rotate3D className="h-10 w-10 mx-auto mb-3 opacity-40" />
      <p className="font-medium">No virtual tour available</p>
    </div>
  )

  return (
    <div className={cn("overflow-hidden rounded-xl border bg-black shadow-sm", className)} data-testid="virtual-tour-viewer">
      <div
        className={cn("relative aspect-video overflow-hidden touch-none select-none cursor-grab active:cursor-grabbing", onPlaceHotspot && "cursor-crosshair")}
        onPointerDown={pointerDown} onPointerMove={pointerMove} onPointerUp={pointerUp}
        data-testid="viewer-panorama"
      >
        {[-360, 0, 360].map(offset => (
          <div key={offset} className="absolute w-[360%] h-[200%] transition-[left,top,opacity] duration-150" style={{
            backgroundImage: `url("${room.panoramaUrl}")`,
            backgroundSize: "100% 100%",
            backgroundRepeat: "no-repeat",
            left: `calc(50% - ${yaw + 180 - offset}%)`,
            top: `calc(50% - ${(90 - pitch) / 90 * 100}%)`,
            opacity: loading || failed ? 0 : 1,
          }} />
        ))}
        <img src={room.panoramaUrl} alt="" className="hidden" onLoad={() => setLoading(false)} onError={() => { setLoading(false); setFailed(true) }} />
        {loading && <div className="absolute inset-0 flex items-center justify-center text-white bg-black/40"><Loader2 className="h-7 w-7 animate-spin" /></div>}
        {failed && <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 text-white bg-black/60"><p>Panorama could not be loaded.</p><Button variant="secondary" size="sm" onClick={() => { setLoading(true); setFailed(false) }}>Try again</Button></div>}
        {!loading && !failed && room.hotspots.map(hotspot => {
          const target = rooms.find(candidate => candidate.id === hotspot.targetRoomId)
          if (!target) return null
          const placement = hotspotPlacement(hotspot, yaw, pitch)
          if (!placement.visible) return null
          return <button key={hotspot.id} onClick={(event) => { event.stopPropagation(); select(hotspot.targetRoomId, "hotspot") }}
            style={{ left: placement.left, top: placement.top }}
            className="absolute -translate-x-1/2 -translate-y-1/2 h-10 w-10 rounded-full bg-primary text-primary-foreground border-2 border-white/90 shadow-lg flex items-center justify-center animate-pulse"
            aria-label={`Go to ${target?.name ?? "connected room"}`} data-testid={`button-tour-hotspot-${hotspot.id}`}>
            <ChevronRight className="h-5 w-5" />
          </button>
        })}
        <div className="absolute left-3 bottom-3 rounded bg-black/55 px-2.5 py-1.5 text-xs text-white flex items-center gap-1.5 pointer-events-none"><MoveHorizontal className="h-3.5 w-3.5" /> Drag to look around</div>
        <div className="absolute right-3 top-3 rounded bg-black/55 px-2.5 py-1.5 text-xs text-white flex items-center gap-1.5"><Compass className="h-3.5 w-3.5" /> 360°</div>
      </div>
      <div className="bg-background p-3 flex gap-2 overflow-x-auto" data-testid="tour-room-list">
        {rooms.slice().sort((a, b) => a.sortOrder - b.sortOrder).map(item => (
          <button key={item.id} onClick={() => select(item.id, "room_list")} data-testid={`button-tour-room-${item.id}`}
            className={cn("relative shrink-0 w-24 rounded-md overflow-hidden border-2 text-left", item.id === room.id ? "border-primary" : "border-transparent opacity-70 hover:opacity-100")}>
            <img src={item.thumbnailUrl ?? item.panoramaUrl} alt="" className="h-14 w-full object-cover" />
            <span className="block p-1 text-[11px] truncate font-medium">{item.name}</span>
          </button>
        ))}
      </div>
    </div>
  )
}