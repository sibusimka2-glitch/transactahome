import { useRef, useState } from "react"
import { GripVertical, ImagePlus, Loader2, Rotate3D, Star, Trash2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { useToast } from "@/hooks/use-toast"
import { useVirtualTour, useVirtualTourActions } from "@/lib/virtual-tour"
import { VirtualTourViewer } from "@/components/listings/VirtualTourViewer"

const hasPanoramaAspectRatio = ({ width, height }: { width: number; height: number }) => {
  const ratio = width / height
  return ratio >= 1.9 && ratio <= 2.1
}

const getImageDimensions = async (file: File) => {
  const bitmap = await createImageBitmap(file)
  const dimensions = { width: bitmap.width, height: bitmap.height }
  bitmap.close()
  return dimensions
}

export function VirtualTourEditor({ listingId }: { listingId: string }) {
  const { toast } = useToast()
  const input = useRef<HTMLInputElement>(null)
  const [name, setName] = useState("")
  const [selectedId, setSelectedId] = useState<string>()
  const [pendingPosition, setPendingPosition] = useState<{ yaw: number; pitch: number }>()
  const [targetId, setTargetId] = useState("")
  const { data: tour, isLoading, isError, error, refetch } = useVirtualTour(listingId)
  const actions = useVirtualTourActions(listingId)
  const rooms = tour?.rooms ?? []
  const selected = rooms.find(room => room.id === selectedId) ?? rooms[0]

  const upload = async (files: FileList | null) => {
    const file = files?.[0]
    if (!file) return
    if (!file.type.startsWith("image/")) { toast({ variant: "destructive", title: "Please choose an image panorama" }); return }
    try {
      const dimensions = await getImageDimensions(file)
      if (!hasPanoramaAspectRatio(dimensions)) {
        toast({
          variant: "destructive",
          title: "This image is not a 360° panorama",
          description: `${dimensions.width}×${dimensions.height} images will look distorted. Choose an equirectangular image that is approximately twice as wide as it is tall (2:1).`,
        })
        return
      }
      await actions.uploadRoom.mutateAsync({ file, name: name.trim() || file.name.replace(/\.[^.]+$/, "") })
      setName("")
      toast({ title: "Panorama added" })
    } catch (cause: any) { toast({ variant: "destructive", title: "Upload failed", description: cause.message }) }
  }
  const move = (roomId: string, direction: -1 | 1) => {
    const sorted = [...rooms].sort((a, b) => a.sortOrder - b.sortOrder)
    const index = sorted.findIndex(room => room.id === roomId)
    if (index + direction < 0 || index + direction >= sorted.length) return
    ;[sorted[index], sorted[index + direction]] = [sorted[index + direction], sorted[index]]
    actions.reorderRooms.mutate({ roomIds: sorted.map(room => room.id), startRoomId: tour?.startRoomId ?? undefined })
  }
  const addHotspot = async () => {
    if (!selected || !pendingPosition || !targetId) return
    try {
      await actions.addHotspot.mutateAsync({ roomId: selected.id, ...pendingPosition, targetRoomId: targetId })
      setPendingPosition(undefined); setTargetId("")
    } catch (cause: any) { toast({ variant: "destructive", title: "Could not add hotspot", description: cause.message }) }
  }

  if (isLoading) return <div className="py-10 flex justify-center text-muted-foreground" data-testid="loading-tour-editor"><Loader2 className="h-5 w-5 animate-spin mr-2" /> Loading virtual tour…</div>
  if (isError) return <div className="rounded-lg border border-destructive/30 bg-destructive/5 p-4 text-sm" data-testid="error-tour-editor">Could not load the virtual tour. {error instanceof Error ? error.message : ""}<Button variant="outline" size="sm" className="ml-3" onClick={() => refetch()}>Retry</Button></div>

  return <div className="space-y-5">
    <div className="rounded-lg border border-dashed p-4 sm:flex sm:items-end gap-3">
      <div className="flex-1 space-y-1.5"><Label htmlFor="tour-room-name">Room name</Label><Input id="tour-room-name" data-testid="input-tour-room-name" value={name} onChange={event => setName(event.target.value)} placeholder="e.g. Main lounge" /></div>
      <Button className="mt-3 sm:mt-0" onClick={() => input.current?.click()} disabled={actions.uploadRoom.isPending} data-testid="button-upload-panorama">
        {actions.uploadRoom.isPending ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : <ImagePlus className="h-4 w-4 mr-2" />} Upload panorama
      </Button>
      <input ref={input} className="hidden" type="file" accept="image/jpeg,image/png,image/webp" onChange={event => { upload(event.target.files); event.target.value = "" }} />
    </div>
    {rooms.length === 0 ? <div className="py-8 text-center text-muted-foreground" data-testid="empty-tour-editor"><Rotate3D className="h-10 w-10 mx-auto mb-2 opacity-40" /><p className="font-medium">No rooms in this tour yet</p><p className="text-sm">Upload an equirectangular (2:1) image to get started.</p></div> : <>
      <VirtualTourViewer rooms={rooms} startRoomId={tour?.startRoomId} activeRoomId={selected?.id} onRoomChange={setSelectedId} onPlaceHotspot={setPendingPosition} />
      <div className="rounded-lg bg-muted/50 p-3 text-sm">
        {pendingPosition ? <div className="flex flex-col sm:flex-row sm:items-center gap-2"><span className="font-medium">Hotspot placed — link it to:</span><Select value={targetId} onValueChange={setTargetId}><SelectTrigger className="bg-background sm:w-52" data-testid="select-hotspot-target"><SelectValue placeholder="Select room" /></SelectTrigger><SelectContent>{rooms.filter(room => room.id !== selected?.id).map(room => <SelectItem key={room.id} value={room.id}>{room.name}</SelectItem>)}</SelectContent></Select><Button size="sm" onClick={addHotspot} disabled={!targetId || actions.addHotspot.isPending} data-testid="button-save-hotspot">Save hotspot</Button><Button size="sm" variant="ghost" onClick={() => setPendingPosition(undefined)}>Cancel</Button></div> : <p>Click anywhere in the panorama to place a navigation hotspot, then choose its destination.</p>}
      </div>
      <div className="space-y-2" data-testid="tour-author-room-list">
        {rooms.slice().sort((a, b) => a.sortOrder - b.sortOrder).map((room, index) => <div className="flex items-center gap-2 rounded-lg border p-2" key={room.id}>
          <GripVertical className="h-4 w-4 text-muted-foreground" /><img src={room.thumbnailUrl ?? room.panoramaUrl} alt="" className="h-10 w-14 object-cover rounded" />
          <Input
            key={`${room.id}-${room.name}`}
            defaultValue={room.name}
            aria-label={`Name for ${room.name}`}
            className="flex-1 h-8 text-sm"
            onFocus={() => setSelectedId(room.id)}
            onBlur={(event) => {
              const nextName = event.target.value.trim()
              if (nextName && nextName !== room.name) actions.updateRoom.mutate({ roomId: room.id, data: { name: nextName } })
            }}
            data-testid={`input-tour-room-name-${room.id}`}
          />
          <Button variant="ghost" size="sm" disabled={index === 0} onClick={() => move(room.id, -1)} aria-label={`Move ${room.name} earlier`}>↑</Button>
          <Button variant="ghost" size="sm" disabled={index === rooms.length - 1} onClick={() => move(room.id, 1)} aria-label={`Move ${room.name} later`}>↓</Button>
          <Button variant={room.id === tour?.startRoomId || room.isStart ? "secondary" : "ghost"} size="sm" onClick={() => actions.updateRoom.mutate({ roomId: room.id, data: { isStart: true } })} data-testid={`button-start-tour-room-${room.id}`}><Star className="h-3.5 w-3.5 mr-1" />Start</Button>
          <Button variant="ghost" size="icon" onClick={() => actions.deleteRoom.mutate(room.id)} aria-label={`Delete ${room.name}`} data-testid={`button-delete-tour-room-${room.id}`}><Trash2 className="h-4 w-4 text-destructive" /></Button>
        </div>)}
      </div>
      {selected && selected.hotspots.length > 0 && <div className="space-y-2"><p className="text-sm font-semibold">Hotspots in {selected.name}</p>{selected.hotspots.map(hotspot => <div key={hotspot.id} className="flex items-center justify-between rounded border px-3 py-2 text-sm"><span>Links to {rooms.find(room => room.id === hotspot.targetRoomId)?.name ?? "removed room"}</span><Button size="sm" variant="ghost" onClick={() => actions.deleteHotspot.mutate({ roomId: selected.id, hotspotId: hotspot.id })} data-testid={`button-delete-hotspot-${hotspot.id}`}>Remove</Button></div>)}</div>}
    </>}
  </div>
}