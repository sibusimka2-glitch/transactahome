/**
 * SplatTourViewer — walks a buyer through the video-sourced 3D Gaussian splat
 * scenes of a listing. Free navigation (orbit/pan/zoom), room switching, and a
 * live compass when a scene carries a north heading, so the interior view can
 * be mentally aligned with the exterior map view.
 */
import { useCallback, useEffect, useRef, useState } from "react"
import * as SPLAT from "gsplat"
import { Loader2, Compass, Maximize2, RefreshCcw } from "lucide-react"
import { Button } from "@/components/ui/button"
import { useAuth } from "@/hooks/use-auth"

export interface Tour3dScene {
  id: string
  roomName: string
  sortOrder: number
  isStart: boolean
  status: string
  northHeading: number | null
  cameraPath: { p: [number, number, number]; f: [number, number, number] }[] | null
  errorMessage: string | null
  splatUrl: string | null
}

/**
 * A gaussian splat only renders correctly from viewpoints near the filming
 * path, so when the worker supplies the path we start the buyer standing on
 * it, looking at the centre of the walked loop — which for a room scan is
 * the middle of the room. gsplat's OrbitControls places the camera at
 * target + R*(sin(a)cos(b), -sin(b), -cos(a)cos(b)); solving for
 * camera == pose position and target == path centroid:
 */
/** nerfstudio exports scenes Z-up; the viewer's orbit is Y-up. Rotate
 * -90° about X: (x, y, z) → (x, z, -y). Applied to the splat object and
 * to the filming-path coordinates alike so they stay in lockstep. */
const Z_UP_TO_Y_UP = SPLAT.Quaternion.FromAxisAngle(new SPLAT.Vector3(1, 0, 0), -Math.PI / 2)
// When a capture's orientation fooled the solver's auto-levelling the whole
// scene comes out inverted; +90° about X is the upside-down counterpart.
const Z_UP_TO_Y_UP_FLIPPED = SPLAT.Quaternion.FromAxisAngle(new SPLAT.Vector3(1, 0, 0), Math.PI / 2)
const toYUp = (v: [number, number, number], flipped: boolean): [number, number, number] =>
  flipped ? [v[0], -v[2], v[1]] : [v[0], v[2], -v[1]]

function orbitParamsForPath(
  rawPath: { p: [number, number, number]; f: [number, number, number] }[],
  flipped: boolean,
) {
  const path = rawPath.map(e => ({ p: toYUp(e.p, flipped), f: toYUp(e.f, flipped) }))
  const n = path.length
  const c = path.reduce(
    (acc, e) => [acc[0] + e.p[0] / n, acc[1] + e.p[1] / n, acc[2] + e.p[2] / n],
    [0, 0, 0],
  )
  // Stand at the pose farthest from the centre — the widest, most
  // room-revealing vantage on the walked loop.
  let pose = path[0]
  let best = -1
  for (const e of path) {
    const d = (e.p[0] - c[0]) ** 2 + (e.p[1] - c[1]) ** 2 + (e.p[2] - c[2]) ** 2
    if (d > best) { best = d; pose = e }
  }
  const off = [pose.p[0] - c[0], pose.p[1] - c[1], pose.p[2] - c[2]]
  const radius = Math.max(0.3, Math.hypot(off[0], off[1], off[2]))
  const alpha = Math.atan2(off[0], -off[2])
  const beta = Math.asin(Math.max(-1, Math.min(1, -off[1] / radius)))
  const target = new SPLAT.Vector3(c[0], c[1], c[2])
  return { alpha, beta, radius, target }
}

function authHeaders(): HeadersInit {
  const token = localStorage.getItem("transactahome_token")
  return token ? { Authorization: `Bearer ${token}` } : {}
}

export function SplatTourViewer({ scenes, startSceneId }: { scenes: Tour3dScene[]; startSceneId?: string | null }) {
  const readyScenes = scenes.filter(scene => scene.status === "ready" && scene.splatUrl)
  const [activeSceneId, setActiveSceneId] = useState<string | null>(
    startSceneId ?? readyScenes[0]?.id ?? null,
  )
  const [loading, setLoading] = useState(false)
  const [progress, setProgress] = useState(0)
  const [error, setError] = useState<string | null>(null)
  const [compassDeg, setCompassDeg] = useState<number | null>(null)
  const [flipped, setFlipped] = useState(false)
  const containerRef = useRef<HTMLDivElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const cleanupRef = useRef<(() => void) | null>(null)

  const activeScene = readyScenes.find(scene => scene.id === activeSceneId) ?? readyScenes[0] ?? null

  const loadScene = useCallback(async (scene: Tour3dScene) => {
    const canvas = canvasRef.current
    if (!canvas || !scene.splatUrl) return
    cleanupRef.current?.()
    setLoading(true)
    setProgress(0)
    setError(null)
    try {
      const response = await fetch(scene.splatUrl, { headers: authHeaders() })
      if (!response.ok) {
        const body = await response.json().catch(() => ({}))
        throw new Error(body.error ?? `Could not load the scene (${response.status})`)
      }
      const buffer = await response.arrayBuffer()
      setProgress(80)

      const renderer = new SPLAT.WebGLRenderer(canvas)
      const splatScene = new SPLAT.Scene()
      const camera = new SPLAT.Camera()
      const path = scene.cameraPath ?? []
      const controls = path.length
        ? (() => {
            const { alpha, beta, radius, target } = orbitParamsForPath(path, flipped)
            const c = new SPLAT.OrbitControls(camera, canvas, alpha, beta, radius, true, target)
            // Standing inside a room: keep zoom close so the buyer can't fly
            // out through the walls into the "shattered" outside view.
            c.minZoom = 0.05
            c.maxZoom = Math.max(2, radius * 2.5)
            return c
          })()
        : new SPLAT.OrbitControls(camera, canvas, 0.4, 0.3, 4.5)
      const splat = SPLAT.Loader.LoadFromArrayBuffer(buffer, splatScene)
      if (path.length) splat.rotation = flipped ? Z_UP_TO_Y_UP_FLIPPED : Z_UP_TO_Y_UP

      const resize = () => {
        const parent = canvas.parentElement
        if (parent) renderer.setSize(parent.clientWidth, parent.clientHeight)
      }
      resize()
      window.addEventListener("resize", resize)

      let disposed = false
      let frameId = 0
      const heading = scene.northHeading
      const frame = () => {
        if (disposed) return
        controls.update()
        renderer.render(splatScene, camera)
        if (heading !== null) {
          try {
            const yawRad = camera.rotation.toEuler().y
            const yawDeg = (yawRad * 180) / Math.PI
            // Compass needle: where north sits relative to the current view
            setCompassDeg(((heading - yawDeg) % 360 + 360) % 360)
          } catch {
            /* compass is a nicety — never let it break rendering */
          }
        }
        frameId = requestAnimationFrame(frame)
      }
      frameId = requestAnimationFrame(frame)
      setLoading(false)
      setProgress(100)

      cleanupRef.current = () => {
        disposed = true
        cancelAnimationFrame(frameId)
        window.removeEventListener("resize", resize)
        controls.dispose()
        renderer.dispose()
      }
    } catch (loadError) {
      setLoading(false)
      setError(loadError instanceof Error ? loadError.message : "Could not load the 3D scene")
    }
  }, [flipped])

  useEffect(() => {
    if (activeScene) void loadScene(activeScene)
    return () => {
      cleanupRef.current?.()
      cleanupRef.current = null
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeScene?.id, flipped])

  const goFullscreen = () => {
    void containerRef.current?.requestFullscreen?.().catch(() => {})
  }

  if (readyScenes.length === 0) {
    return (
      <div className="h-56 flex items-center justify-center text-muted-foreground text-sm">
        The 3D tour for this property is still being prepared.
      </div>
    )
  }

  return (
    <div ref={containerRef} className="relative bg-black rounded-lg overflow-hidden">
      <div className="h-[55vh] min-h-[320px] w-full">
        <canvas ref={canvasRef} className="h-full w-full touch-none" data-testid="splat-canvas" />
      </div>

      {loading && (
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-black/70 text-white">
          <Loader2 className="h-6 w-6 animate-spin" />
          <span className="text-sm">Loading 3D scene… {progress > 0 ? `${progress}%` : ""}</span>
        </div>
      )}
      {error && (
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-black/80 text-white text-sm px-6 text-center">
          {error}
          {activeScene && <Button size="sm" variant="secondary" onClick={() => void loadScene(activeScene)}>Try again</Button>}
        </div>
      )}

      {compassDeg !== null && !loading && !error && (
        <div
          className="absolute top-3 right-14 h-10 w-10 rounded-full bg-black/60 flex items-center justify-center"
          title="North, relative to your current view — matches the map's north-up orientation"
          data-testid="tour-compass"
        >
          <Compass className="h-6 w-6 text-white" style={{ transform: `rotate(${compassDeg}deg)` }} />
        </div>
      )}
      <button
        onClick={goFullscreen}
        className="absolute top-3 right-3 h-10 w-10 rounded-full bg-black/60 flex items-center justify-center text-white"
        title="Fullscreen"
      >
        <Maximize2 className="h-4 w-4" />
      </button>
      {(activeScene?.cameraPath?.length ?? 0) > 0 && (
        <button
          onClick={() => setFlipped(f => !f)}
          className="absolute top-3 right-16 h-10 w-10 rounded-full bg-black/60 flex items-center justify-center text-white"
          title="Flip view upright"
          data-testid="flip-tour-view"
        >
          <RefreshCcw className="h-4 w-4" />
        </button>
      )}

      <div className="absolute bottom-3 left-3 right-3 flex gap-2 overflow-x-auto">
        {readyScenes.map(scene => (
          <button
            key={scene.id}
            onClick={() => setActiveSceneId(scene.id)}
            className={`px-3 py-1.5 rounded-full text-xs whitespace-nowrap transition ${
              scene.id === activeScene?.id ? "bg-white text-black" : "bg-black/60 text-white hover:bg-black/40"
            }`}
            data-testid={`tour-room-${scene.id}`}
          >
            {scene.roomName}
          </button>
        ))}
      </div>

      <div className="absolute top-3 left-3 rounded bg-black/60 text-white/90 text-[11px] px-2 py-1">
        Drag to look around · scroll to zoom · right-drag to move
      </div>

      <ViewerWatermark />
    </div>
  )
}

/**
 * Viewer-identity watermark: faint, repeated, non-interactive. The tour shows
 * someone's actual home — tying every session visibly to the verified viewer
 * deters screen-recording and redistribution.
 */
function ViewerWatermark() {
  const { user } = useAuth()
  if (!user) return null
  const stamp = `${user.firstName ?? ""} ${user.lastName ?? ""}`.trim() || user.email
  const line = `Private viewing · ${stamp} · ${new Date().toLocaleDateString("en-ZA")}`
  return (
    <div className="pointer-events-none select-none absolute inset-0 overflow-hidden" aria-hidden data-testid="tour-watermark">
      {[18, 50, 82].map(top => (
        <p
          key={top}
          className="absolute left-1/2 whitespace-nowrap text-white/[0.13] text-sm font-medium"
          style={{ top: `${top}%`, transform: "translateX(-50%) rotate(-18deg)" }}
        >
          {line} · {line}
        </p>
      ))}
    </div>
  )
}
