/**
 * VideoTourManager — the seller's video-to-3D tour workflow on ManageListing.
 * Guided capture instructions, one walkthrough video per room, live processing
 * status (queued → processing → ready), preview, rename/start-room controls,
 * and an optional compass heading so the tour aligns with the map view.
 */
import { useRef, useState } from "react"
import { Loader2, Video, Camera, Trash2, CheckCircle2, AlertTriangle, Clock, Compass, Play } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { useQuery } from "@tanstack/react-query"
import { useTour3d, useUploadTourVideo, useUpdateTourScene, useDeleteTourScene } from "@/lib/tour3d"
import { SplatTourViewer } from "@/components/listings/SplatTourViewer"

const STATUS_BADGES: Record<string, { label: string; className: string; icon: typeof Clock }> = {
  queued: { label: "Queued", className: "bg-amber-100 text-amber-800", icon: Clock },
  processing: { label: "Generating 3D scene…", className: "bg-blue-100 text-blue-800", icon: Loader2 },
  ready: { label: "Ready", className: "bg-green-100 text-green-800", icon: CheckCircle2 },
  failed: { label: "Failed", className: "bg-red-100 text-red-800", icon: AlertTriangle },
}

const CAPTURE_TIPS = [
  "Use your phone's ultra-wide (0.5×) camera in standard video mode — switch HDR and cinematic modes off.",
  "Record 2–4 minutes per room: walk slowly along the walls, then through the middle, keeping the phone at chest height.",
  "Open doors and curtains, switch all lights on, and approach mirrors and windows at an angle.",
  "Avoid fast panning — turn your whole body slowly rather than swinging the phone.",
  "Optional: note which compass direction you face at the start of the video (your phone's compass app) to align the tour with the map.",
]

export function VideoTourManager({ listingId }: { listingId: string }) {
  const { data: tour, isLoading } = useTour3d(listingId)
  const upload = useUploadTourVideo(listingId)
  const update = useUpdateTourScene(listingId)
  const remove = useDeleteTourScene(listingId)
  const fileRef = useRef<HTMLInputElement>(null)
  const cameraRef = useRef<HTMLInputElement>(null)
  const [roomName, setRoomName] = useState("")
  const [northHeading, setNorthHeading] = useState("")
  const [uploadError, setUploadError] = useState<string | null>(null)
  const [previewOpen, setPreviewOpen] = useState(false)

  const { data: viewStats } = useQuery<{ totalViews: number; uniqueViewers: number; viewers: Array<{ name: string; tier: number; views: number }> }>({
    queryKey: ["/api/listings", listingId, "tour3d-views"],
    queryFn: async () => {
      const token = localStorage.getItem("transactahome_token")
      const response = await fetch(`/api/listings/${listingId}/tour3d/views`, {
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      })
      if (!response.ok) throw new Error("views unavailable")
      return response.json()
    },
  })

  const scenes = tour?.scenes ?? []
  const readyScenes = scenes.filter(scene => scene.status === "ready")
  const processingCount = scenes.filter(scene => scene.status === "queued" || scene.status === "processing").length

  const onUpload = async (file: File) => {
    setUploadError(null)
    const heading = northHeading.trim() === "" ? null : Number(northHeading)
    if (heading !== null && (Number.isNaN(heading) || heading < 0 || heading >= 360)) {
      setUploadError("Compass heading must be between 0 and 359 degrees")
      return
    }
    try {
      await upload.mutateAsync({ file, roomName: roomName.trim() || "Room", northHeading: heading })
      setRoomName("")
      setNorthHeading("")
    } catch (error) {
      setUploadError(error instanceof Error ? error.message : "Upload failed")
    }
  }

  return (
    <div className="space-y-4" data-testid="video-tour-manager">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h3 className="font-semibold flex items-center gap-2"><Video className="h-4 w-4" /> 3D Video Tour</h3>
          <p className="text-sm text-muted-foreground mt-1">
            Record a slow walkthrough video of each room — we turn it into a free-walk 3D scene that
            verified buyers can explore. {processingCount > 0 && `${processingCount} scene(s) generating now…`}
          </p>
          {viewStats && viewStats.totalViews > 0 && (
            <p className="text-xs text-muted-foreground mt-1" data-testid="tour-view-stats">
              👁 {viewStats.totalViews} view{viewStats.totalViews === 1 ? "" : "s"} by {viewStats.uniqueViewers} verified buyer{viewStats.uniqueViewers === 1 ? "" : "s"}
              {viewStats.viewers.slice(0, 3).map(viewer => ` · ${viewer.name}`).join("")}
            </p>
          )}
        </div>
        {readyScenes.length > 0 && (
          <Button size="sm" variant="outline" onClick={() => setPreviewOpen(true)} data-testid="preview-3d-tour">
            <Play className="h-4 w-4 mr-1" /> Preview tour
          </Button>
        )}
      </div>

      <details className="rounded-md border px-4 py-3 text-sm">
        <summary className="cursor-pointer font-medium">How to film a room (takes 3 minutes)</summary>
        <ul className="mt-2 space-y-1.5 list-disc pl-5 text-muted-foreground">
          {CAPTURE_TIPS.map(tip => <li key={tip}>{tip}</li>)}
        </ul>
      </details>

      <div className="rounded-md border p-4 space-y-3">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <Input
            placeholder="Room name (e.g. Main bedroom)"
            value={roomName}
            onChange={event => setRoomName(event.target.value)}
            data-testid="tour-room-name"
          />
          <div className="relative">
            <Compass className="h-4 w-4 absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
            <Input
              className="pl-9"
              placeholder="Facing direction at start, 0-359° (optional)"
              value={northHeading}
              onChange={event => setNorthHeading(event.target.value)}
              data-testid="tour-north-heading"
            />
          </div>
        </div>
        <input
          ref={fileRef}
          type="file"
          accept="video/mp4,video/quicktime,video/webm"
          className="hidden"
          onChange={event => {
            const file = event.target.files?.[0]
            if (file) void onUpload(file)
            event.target.value = ""
          }}
        />
        {/* capture="environment" opens the rear camera directly on phones;
            on desktop browsers it behaves like a normal file picker. */}
        <input
          ref={cameraRef}
          type="file"
          accept="video/*"
          capture="environment"
          className="hidden"
          onChange={event => {
            const file = event.target.files?.[0]
            if (file) void onUpload(file)
            event.target.value = ""
          }}
        />
        <div className="rounded-md border bg-muted/40 px-3 py-2 text-sm text-muted-foreground space-y-1" data-testid="capture-tips">
          <p className="font-medium text-foreground">Filming tips — these make or break the 3D result:</p>
          <ul className="list-disc pl-5 space-y-0.5">
            <li><span className="font-medium">Walk, don't just turn</span> — move slowly around the room's edge for 60–90 seconds</li>
            <li>Film in <span className="font-medium">daylight</span> with curtains open; switch the TV off</li>
            <li>Keep furniture and doorways in frame — don't let blank walls or mirrors fill the screen</li>
          </ul>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button
            onClick={() => cameraRef.current?.click()}
            disabled={upload.isPending}
            data-testid="record-tour-video"
          >
            {upload.isPending ? <><Loader2 className="h-4 w-4 mr-2 animate-spin" /> Uploading…</> : <><Camera className="h-4 w-4 mr-2" /> Record room now</>}
          </Button>
          <Button
            variant="outline"
            onClick={() => fileRef.current?.click()}
            disabled={upload.isPending}
            data-testid="upload-tour-video"
          >
            <Video className="h-4 w-4 mr-2" /> Upload existing video
          </Button>
        </div>
        {uploadError && <p className="text-sm text-red-600">{uploadError}</p>}
      </div>

      {isLoading ? (
        <div className="py-6 flex justify-center"><Loader2 className="h-5 w-5 animate-spin text-muted-foreground" /></div>
      ) : scenes.length > 0 && (
        <ul className="space-y-2">
          {scenes.map(scene => {
            const badge = STATUS_BADGES[scene.status] ?? STATUS_BADGES.queued
            const BadgeIcon = badge.icon
            return (
              <li key={scene.id} className="flex items-center gap-3 rounded-md border px-3 py-2" data-testid={`tour-scene-${scene.id}`}>
                <span className="font-medium text-sm flex-1 truncate">
                  {scene.roomName}
                  {scene.isStart && <span className="ml-2 text-xs text-muted-foreground">(tour starts here)</span>}
                </span>
                {scene.northHeading !== null && (
                  <span className="text-xs text-muted-foreground flex items-center gap-1"><Compass className="h-3 w-3" />{Math.round(scene.northHeading)}°</span>
                )}
                <span className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs ${badge.className}`}>
                  <BadgeIcon className={`h-3 w-3 ${scene.status === "processing" ? "animate-spin" : ""}`} />
                  {badge.label}
                </span>
                {scene.status === "failed" && scene.errorMessage && (
                  <span className="text-xs text-red-600">{scene.errorMessage}</span>
                )}
                {!scene.isStart && scene.status === "ready" && (
                  <Button size="sm" variant="ghost" className="text-xs"
                    onClick={() => update.mutate({ sceneId: scene.id, isStart: true })}>
                    Make start room
                  </Button>
                )}
                <Button size="sm" variant="ghost" onClick={() => remove.mutate(scene.id)} data-testid={`delete-scene-${scene.id}`}>
                  <Trash2 className="h-4 w-4 text-muted-foreground" />
                </Button>
              </li>
            )
          })}
        </ul>
      )}

      <Dialog open={previewOpen} onOpenChange={setPreviewOpen}>
        <DialogContent className="max-w-5xl p-0 overflow-hidden">
          <DialogHeader className="p-5 pb-0"><DialogTitle>3D Tour Preview</DialogTitle></DialogHeader>
          <div className="p-5 pt-3">
            <SplatTourViewer scenes={readyScenes} startSceneId={tour?.startSceneId} />
          </div>
        </DialogContent>
      </Dialog>
    </div>
  )
}
