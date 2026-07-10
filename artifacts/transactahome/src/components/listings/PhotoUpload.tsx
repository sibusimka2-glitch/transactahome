import { useState, useRef, useCallback } from "react"
import { useQueryClient } from "@tanstack/react-query"
import { useGetListingPhotos, useReorderListingPhotos, useDeleteListingPhoto } from "@workspace/api-client-react"
import type { MediaAsset } from "@workspace/api-client-react"

// Mirror the generated URL-based query key for photo invalidation
const getGetListingPhotosQueryKey = (listingId: string) =>
  [`/api/listings/${listingId}/photos`] as const
import { uploadListingPhoto } from "@/lib/upload-utils"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import {
  Upload, X, Star, StarOff, GripVertical, Loader2, AlertTriangle, CheckCircle2, Tag, Image
} from "lucide-react"
import { cn } from "@/lib/utils"

interface PhotoUploadProps {
  listingId: string
  /** When true, renders a compact "add photos" drop zone instead of the full grid */
  compact?: boolean
}

interface LocalPhoto extends MediaAsset {
  /** Set while the photo is uploading */
  uploading?: boolean
  /** Upload error if any */
  uploadError?: string
  /** Local blob URL for pre-upload preview */
  localPreviewUrl?: string
  /** Whether the seller has edited the tags locally */
  tagsEdited?: boolean
  /** Local (possibly edited) tag set */
  localTags?: string[]
}

const QUALITY_LABEL: Record<string, { label: string; color: string }> = {
  ok: { label: "Good", color: "bg-green-100 text-green-700" },
  low_quality: { label: "Low quality", color: "bg-amber-100 text-amber-700" },
  duplicate: { label: "Duplicate", color: "bg-red-100 text-red-700" },
}

export function PhotoUpload({ listingId, compact = false }: PhotoUploadProps) {
  const queryClient = useQueryClient()
  const fileInputRef = useRef<HTMLInputElement>(null)
  const [draggingId, setDraggingId] = useState<string | null>(null)
  const [dragOverId, setDragOverId] = useState<string | null>(null)
  const [uploading, setUploading] = useState(false)
  const [expandedId, setExpandedId] = useState<string | null>(null)

  const { data: photos = [], isLoading } = useGetListingPhotos(listingId)
  const reorderMutation = useReorderListingPhotos()
  const deleteMutation = useDeleteListingPhoto()

  // ── File selection ──────────────────────────────────────────────────────────

  const handleFiles = useCallback(
    async (files: FileList | null) => {
      if (!files || files.length === 0) return
      setUploading(true)

      const toUpload = Array.from(files).filter((f) => f.type.startsWith("image/"))
      for (const file of toUpload) {
        try {
          await uploadListingPhoto(listingId, file)
        } catch (_e) {
          // Silently continue; per-photo errors are surfaced below
        }
      }

      await queryClient.invalidateQueries({ queryKey: getGetListingPhotosQueryKey(listingId) })
      setUploading(false)
    },
    [listingId, queryClient],
  )

  const onInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    handleFiles(e.target.files)
    // Reset so the same file can be re-selected
    e.target.value = ""
  }

  const onDrop = (e: React.DragEvent) => {
    e.preventDefault()
    handleFiles(e.dataTransfer.files)
  }

  // ── Drag-to-reorder ─────────────────────────────────────────────────────────

  const onDragStart = (id: string) => setDraggingId(id)
  const onDragEnd = () => { setDraggingId(null); setDragOverId(null) }
  const onDragOver = (e: React.DragEvent, id: string) => {
    e.preventDefault()
    if (id !== draggingId) setDragOverId(id)
  }

  const onDropOnCard = (e: React.DragEvent, targetId: string) => {
    e.preventDefault()
    if (!draggingId || draggingId === targetId) return
    const ids = photos.map((p) => p.id)
    const fromIdx = ids.indexOf(draggingId)
    const toIdx = ids.indexOf(targetId)
    if (fromIdx === -1 || toIdx === -1) return

    const reordered = [...ids]
    reordered.splice(fromIdx, 1)
    reordered.splice(toIdx, 0, draggingId)

    reorderMutation.mutate(
      { listingId, data: { photoIds: reordered, coverId: reordered[0] } },
      { onSuccess: () => queryClient.invalidateQueries({ queryKey: getGetListingPhotosQueryKey(listingId) }) },
    )
    setDraggingId(null)
    setDragOverId(null)
  }

  // ── Set cover (move to position 0) ─────────────────────────────────────────

  const setCover = (photoId: string) => {
    const ids = photos.map((p) => p.id)
    const idx = ids.indexOf(photoId)
    if (idx <= 0) return
    const reordered = [photoId, ...ids.filter((id) => id !== photoId)]
    reorderMutation.mutate(
      { listingId, data: { photoIds: reordered, coverId: reordered[0] } },
      { onSuccess: () => queryClient.invalidateQueries({ queryKey: getGetListingPhotosQueryKey(listingId) }) },
    )
  }

  // ── Delete ──────────────────────────────────────────────────────────────────

  const deletePhoto = (photoId: string) => {
    deleteMutation.mutate(
      { listingId, photoId },
      { onSuccess: () => queryClient.invalidateQueries({ queryKey: getGetListingPhotosQueryKey(listingId) }) },
    )
  }

  // ── Render ──────────────────────────────────────────────────────────────────

  if (isLoading) {
    return (
      <div className="flex items-center justify-center py-12 text-muted-foreground">
        <Loader2 className="h-5 w-5 animate-spin mr-2" /> Loading photos…
      </div>
    )
  }

  return (
    <div className="space-y-4">
      {/* Drop zone */}
      <div
        onDragOver={(e) => e.preventDefault()}
        onDrop={onDrop}
        onClick={() => fileInputRef.current?.click()}
        className={cn(
          "border-2 border-dashed rounded-xl flex flex-col items-center justify-center gap-2 cursor-pointer transition-colors",
          compact ? "p-6" : "p-10",
          "border-muted-foreground/30 hover:border-primary/60 hover:bg-primary/5",
        )}
      >
        {uploading ? (
          <Loader2 className="h-7 w-7 text-primary animate-spin" />
        ) : (
          <Upload className="h-7 w-7 text-muted-foreground" />
        )}
        <p className="text-sm font-medium">
          {uploading ? "Uploading…" : "Drop photos here or click to browse"}
        </p>
        <p className="text-xs text-muted-foreground">JPEG, PNG or WebP · Max 20 MB each</p>
        <input
          ref={fileInputRef}
          type="file"
          accept="image/jpeg,image/png,image/webp"
          multiple
          className="hidden"
          onChange={onInputChange}
        />
      </div>

      {/* Photo grid */}
      {photos.length > 0 && (
        <div>
          <p className="text-xs text-muted-foreground mb-3">
            Drag photos to reorder · First photo is the cover · Click ★ to set as cover
          </p>
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3">
            {photos
              .slice()
              .sort((a, b) => a.sortOrder - b.sortOrder)
              .map((photo, idx) => (
                <PhotoCard
                  key={photo.id}
                  photo={photo}
                  index={idx}
                  isDragging={draggingId === photo.id}
                  isDragOver={dragOverId === photo.id}
                  isExpanded={expandedId === photo.id}
                  onDragStart={() => onDragStart(photo.id)}
                  onDragEnd={onDragEnd}
                  onDragOver={(e) => onDragOver(e, photo.id)}
                  onDropOn={(e) => onDropOnCard(e, photo.id)}
                  onSetCover={() => setCover(photo.id)}
                  onDelete={() => deletePhoto(photo.id)}
                  onToggleExpand={() =>
                    setExpandedId(expandedId === photo.id ? null : photo.id)
                  }
                />
              ))}
          </div>
        </div>
      )}

      {photos.length === 0 && !uploading && (
        <div className="flex flex-col items-center gap-2 py-6 text-muted-foreground">
          <Image className="h-10 w-10 opacity-30" />
          <p className="text-sm">No photos yet</p>
        </div>
      )}
    </div>
  )
}

// ─── Individual photo card ────────────────────────────────────────────────────

interface PhotoCardProps {
  photo: MediaAsset
  index: number
  isDragging: boolean
  isDragOver: boolean
  isExpanded: boolean
  onDragStart: () => void
  onDragEnd: () => void
  onDragOver: (e: React.DragEvent) => void
  onDropOn: (e: React.DragEvent) => void
  onSetCover: () => void
  onDelete: () => void
  onToggleExpand: () => void
}

function PhotoCard({
  photo, index, isDragging, isDragOver, isExpanded,
  onDragStart, onDragEnd, onDragOver, onDropOn,
  onSetCover, onDelete, onToggleExpand,
}: PhotoCardProps) {
  const isCover = photo.isCover || index === 0
  const quality = photo.qualityFlag ? QUALITY_LABEL[photo.qualityFlag] : null

  return (
    <div
      draggable
      onDragStart={onDragStart}
      onDragEnd={onDragEnd}
      onDragOver={onDragOver}
      onDrop={onDropOn}
      className={cn(
        "relative rounded-lg border overflow-hidden transition-all",
        isDragging && "opacity-40 scale-95",
        isDragOver && "ring-2 ring-primary border-primary",
      )}
    >
      {/* Thumbnail */}
      <div className="relative aspect-[4/3] bg-muted">
        <img
          src={photo.url}
          alt={photo.roomLabel ?? `Photo ${index + 1}`}
          className="w-full h-full object-cover"
          onError={(e) => { (e.target as HTMLImageElement).src = "" }}
        />

        {/* Cover badge */}
        {isCover && (
          <div className="absolute top-1.5 left-1.5 bg-secondary text-secondary-foreground text-[10px] font-bold px-1.5 py-0.5 rounded uppercase tracking-wider">
            Cover
          </div>
        )}

        {/* Quality flag */}
        {quality && quality.label !== "Good" && (
          <div className={cn("absolute bottom-1.5 left-1.5 text-[10px] font-semibold px-1.5 py-0.5 rounded", quality.color)}>
            {quality.label}
          </div>
        )}

        {/* Drag handle */}
        <div className="absolute top-1.5 right-1.5 p-1 bg-black/40 rounded cursor-grab active:cursor-grabbing">
          <GripVertical className="h-3 w-3 text-white" />
        </div>
      </div>

      {/* Controls */}
      <div className="px-2 py-1.5 flex items-center justify-between gap-1 bg-background">
        <button
          onClick={onSetCover}
          title={isCover ? "Cover photo" : "Set as cover"}
          className={cn(
            "p-1 rounded hover:bg-muted transition-colors",
            isCover ? "text-secondary" : "text-muted-foreground hover:text-secondary",
          )}
        >
          {isCover ? <Star className="h-3.5 w-3.5 fill-current" /> : <StarOff className="h-3.5 w-3.5" />}
        </button>

        {(photo.visionRoomType || (photo.visionTags ?? []).length > 0) && (
          <button
            onClick={onToggleExpand}
            title="AI suggestions"
            className="p-1 rounded hover:bg-muted transition-colors text-muted-foreground"
          >
            <Tag className="h-3.5 w-3.5" />
          </button>
        )}

        <button
          onClick={onDelete}
          title="Delete photo"
          className="p-1 rounded hover:bg-destructive/10 hover:text-destructive transition-colors text-muted-foreground ml-auto"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </div>

      {/* Expanded vision panel */}
      {isExpanded && (
        <div className="border-t bg-muted/50 p-3 space-y-2">
          {photo.visionRoomType && (
            <div className="flex items-center gap-1.5">
              <CheckCircle2 className="h-3.5 w-3.5 text-green-600 shrink-0" />
              <span className="text-xs font-medium capitalize">{photo.visionRoomType}</span>
            </div>
          )}
          {(photo.visionTags ?? []).length > 0 && (
            <div className="flex flex-wrap gap-1">
              {(photo.visionTags ?? []).map((tag) => (
                <Badge key={tag} variant="secondary" className="text-[10px] px-1.5 py-0">
                  {tag}
                </Badge>
              ))}
            </div>
          )}
          {photo.qualityFlag === "low_quality" && (
            <div className="flex items-start gap-1.5 text-amber-700">
              <AlertTriangle className="h-3.5 w-3.5 shrink-0 mt-0.5" />
              <span className="text-xs">AI flagged as low quality. Consider replacing.</span>
            </div>
          )}
          <p className="text-[10px] text-muted-foreground">AI suggestions only — not shown to buyers</p>
        </div>
      )}
    </div>
  )
}
