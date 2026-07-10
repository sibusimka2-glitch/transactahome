import { useState, useEffect } from "react"
import { useLocation } from "wouter"
import { useAuth } from "@/hooks/use-auth"
import { PrivateRoute } from "@/components/auth/PrivateRoute"
import { useCreateListing, useGetSuburbStats } from "@workspace/api-client-react"
import type { ListingFeatures } from "@workspace/api-client-react"
import { uploadListingPhoto } from "@/lib/upload-utils"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { Checkbox } from "@/components/ui/checkbox"
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select"
import { Card, CardContent } from "@/components/ui/card"
import { ChevronRight, ChevronLeft, CheckCircle2, Upload, X, Loader2, Home, TrendingUp, Info } from "lucide-react"
import { cn } from "@/lib/utils"

// ─── Step types ───────────────────────────────────────────────────────────────

interface WizardData {
  // Step 1 – property basics
  streetAddress: string
  suburb: string
  city: string
  province: string
  propertyType: string
  erfSize: string
  floorSize: string
  beds: string
  baths: string
  garages: string
  isSectionalTitle: boolean
  // Step 2 – features & pricing
  features: ListingFeatures
  askingPrice: string       // ZAR whole rands (user input)
  monthlyRates: string
  monthlyLevy: string
  maritalStatus: string
  // Step 3 – description & photos
  description: string
  photoFiles: File[]
}

const INITIAL: WizardData = {
  streetAddress: "", suburb: "", city: "", province: "Gauteng",
  propertyType: "freehold", erfSize: "", floorSize: "",
  beds: "3", baths: "2", garages: "1", isSectionalTitle: false,
  features: {},
  askingPrice: "", monthlyRates: "", monthlyLevy: "",
  maritalStatus: "single",
  description: "", photoFiles: [],
}

const STEPS = ["Property basics", "Pricing & features", "Description & photos", "Review & submit"]

const PROPERTY_TYPES = [
  { value: "freehold", label: "Freehold" },
  { value: "sectional_title", label: "Sectional title" },
  { value: "cluster", label: "Cluster" },
  { value: "townhouse", label: "Townhouse" },
  { value: "estate", label: "Estate" },
  { value: "smallholding", label: "Smallholding / Farm" },
]

const MARITAL_STATUSES = [
  { value: "single", label: "Single / Never married" },
  { value: "married_cop", label: "Married in community of property" },
  { value: "married_anc", label: "Married out of community of property (ANC)" },
  { value: "married_accrual", label: "Married out of community — accrual system" },
  { value: "divorced", label: "Divorced" },
  { value: "widowed", label: "Widowed" },
]

// Single source of truth: backend field name → wizard step index
const FIELD_TO_STEP: Partial<Record<string, number>> = {
  streetAddress: 0, suburb: 0, city: 0, propertyType: 0,
  erfSize: 0, floorSize: 0, beds: 0, baths: 0, garages: 0,
  askingPrice: 1, monthlyRates: 1, monthlyLevy: 1, maritalStatus: 1, features: 1,
  description: 2,
}

const FEATURE_LIST: { key: keyof ListingFeatures; label: string }[] = [
  { key: "pool", label: "Swimming pool" },
  { key: "solar", label: "Solar panels / inverter" },
  { key: "borehole", label: "Borehole" },
  { key: "prepaidMeter", label: "Prepaid electricity meter" },
  { key: "fibre", label: "Fibre-ready" },
  { key: "electricFence", label: "Electric fencing" },
  { key: "braai", label: "Built-in braai" },
  { key: "studyRoom", label: "Study / home office" },
  { key: "domesticQuarters", label: "Domestic quarters" },
  { key: "jacuzzi", label: "Jacuzzi / hot tub" },
]

// ZAR formatting helpers
function formatZar(raw: string): string {
  const digits = raw.replace(/\D/g, "")
  if (!digits) return ""
  return Number(digits).toLocaleString("en-ZA")
}
function parseZarToCents(formatted: string): number {
  const n = parseInt(formatted.replace(/\D/g, ""), 10)
  return isNaN(n) ? 0 : n * 100
}

// ─── Main component ───────────────────────────────────────────────────────────

function NewListingContent() {
  const { user } = useAuth()
  const [, setLocation] = useLocation()
  const [step, setStep] = useState(0)
  const [data, setData] = useState<WizardData>(INITIAL)
  const [errors, setErrors] = useState<Partial<Record<keyof WizardData, string>>>({})
  const [submitError, setSubmitError] = useState("")
  const [photoPreviews, setPhotoPreviews] = useState<{ file: File; url: string }[]>([])

  const createListing = useCreateListing()

  // Sync isSectionalTitle with property type
  useEffect(() => {
    setData((d) => ({
      ...d,
      isSectionalTitle: ["sectional_title", "townhouse"].includes(d.propertyType),
    }))
  }, [data.propertyType])

  const set = <K extends keyof WizardData>(key: K, value: WizardData[K]) =>
    setData((d) => ({ ...d, [key]: value }))

  const setFeature = (key: keyof ListingFeatures, val: boolean) =>
    setData((d) => ({ ...d, features: { ...d.features, [key]: val } }))

  // ── Validation ──────────────────────────────────────────────────────────────

  const VALID_PROPERTY_TYPE_VALUES = PROPERTY_TYPES.map((t) => t.value)

  const validateStep = (s: number, d: WizardData): Partial<Record<keyof WizardData, string>> => {
    const errs: Partial<Record<keyof WizardData, string>> = {}
    if (s === 0) {
      if (!d.streetAddress.trim()) errs.streetAddress = "Required"
      if (!d.suburb.trim()) errs.suburb = "Required"
      if (!d.city.trim()) errs.city = "Required"
      if (!d.propertyType || !VALID_PROPERTY_TYPE_VALUES.includes(d.propertyType))
        errs.propertyType = "Select a property type"
      // erfSize is required for freehold types; sectional title requires floorSize instead
      const isSectional = d.isSectionalTitle || d.propertyType === "sectional_title" || d.propertyType === "townhouse"
      if (!isSectional && (!d.erfSize || Number(d.erfSize) <= 0)) errs.erfSize = "Required — enter erf/land size in m²"
      if (isSectional && (!d.floorSize || Number(d.floorSize) <= 0)) errs.floorSize = "Required — enter floor size in m² for sectional title"
      if (d.beds === "" || isNaN(Number(d.beds)) || Number(d.beds) < 0) errs.beds = "Enter number of bedrooms"
      if (d.baths === "" || isNaN(Number(d.baths)) || Number(d.baths) < 0) errs.baths = "Enter number of bathrooms"
    }
    if (s === 1) {
      const cents = parseInt(d.askingPrice.replace(/\D/g, ""), 10)
      if (!d.askingPrice.replace(/\D/g, "") || isNaN(cents) || cents <= 0)
        errs.askingPrice = "Required — enter the asking price"
    }
    return errs
  }

  // Validate current step; merge result with existing errors from other steps
  const validate = (): boolean => {
    const stepErrs = validateStep(step, data)
    setErrors((prev) => {
      // Remove any previous errors that belong to this step, then add the new ones
      const filtered = Object.fromEntries(
        Object.entries(prev).filter(([f]) => (FIELD_TO_STEP[f] ?? -1) !== step)
      ) as Partial<Record<keyof WizardData, string>>
      return { ...filtered, ...stepErrs }
    })
    return Object.keys(stepErrs).length === 0
  }

  // Full pre-submit validation across all steps
  const validateAll = (): { errs: Partial<Record<keyof WizardData, string>>; firstStep: number } => {
    const allErrs = { ...validateStep(0, data), ...validateStep(1, data) }
    const firstStep = Math.min(
      ...Object.keys(allErrs).map((f) => FIELD_TO_STEP[f] ?? 99).filter((n) => n < 99)
    )
    return { errs: allErrs, firstStep: isFinite(firstStep) ? firstStep : 0 }
  }

  const next = () => { if (validate()) setStep((s) => Math.min(s + 1, STEPS.length - 1)) }
  const back = () => setStep((s) => Math.max(s - 1, 0))

  // ── Photo file selection ────────────────────────────────────────────────────

  const addPhotos = (files: FileList | null) => {
    if (!files) return
    const added = Array.from(files).filter((f) => f.type.startsWith("image/"))
    const previews = added.map((f) => ({ file: f, url: URL.createObjectURL(f) }))
    setData((d) => ({ ...d, photoFiles: [...d.photoFiles, ...added] }))
    setPhotoPreviews((p) => [...p, ...previews])
  }

  const removePhoto = (idx: number) => {
    URL.revokeObjectURL(photoPreviews[idx].url)
    setData((d) => ({ ...d, photoFiles: d.photoFiles.filter((_, i) => i !== idx) }))
    setPhotoPreviews((p) => p.filter((_, i) => i !== idx))
  }

  // ── Submit ──────────────────────────────────────────────────────────────────

  const submit = async () => {
    setSubmitError("")

    // Full pre-submit validation across all steps
    const { errs, firstStep } = validateAll()
    if (Object.keys(errs).length > 0) {
      setErrors(errs)
      setStep(firstStep)
      return
    }

    try {
      const listing = await createListing.mutateAsync({
        data: {
          streetAddress: data.streetAddress || undefined,
          suburb: data.suburb,
          city: data.city,
          province: data.province || "Gauteng",
          propertyType: data.propertyType as any,
          erfSize: (data.isSectionalTitle || data.propertyType === "sectional_title" || data.propertyType === "townhouse") ? (0 as any) : (Number(data.erfSize) || (0 as any)),
          floorSize: data.floorSize ? Number(data.floorSize) : undefined,
          beds: Number(data.beds),
          baths: Number(data.baths),
          garages: Number(data.garages) || 0,
          askingPrice: parseZarToCents(data.askingPrice),
          monthlyRates: data.monthlyRates ? parseZarToCents(data.monthlyRates) : undefined,
          monthlyLevy: data.monthlyLevy ? parseZarToCents(data.monthlyLevy) : undefined,
          description: data.description || undefined,
          features: data.features,
          maritalStatus: data.maritalStatus as any,
          isSectionalTitle: data.isSectionalTitle,
        },
      })

      // Upload queued photos in sequence
      for (const file of data.photoFiles) {
        try {
          await uploadListingPhoto(listing.id, file)
        } catch (_e) {
          // Non-fatal — seller can add more photos from manage page
        }
      }

      setLocation(`/listings/${listing.id}/manage`)
    } catch (e: any) {
      // Try to extract structured field errors from the 400 response
      const apiData = (e as any)?.data
      if (apiData?.fields && typeof apiData.fields === "object") {
        const backendErrs: Partial<Record<keyof WizardData, string>> = {}
        let lowestStep = 99
        for (const [field, reason] of Object.entries(apiData.fields)) {
          backendErrs[field as keyof WizardData] = reason as string
          const s = FIELD_TO_STEP[field] ?? 99
          if (s < lowestStep) lowestStep = s
        }
        setErrors(backendErrs)
        setStep(lowestStep < 99 ? lowestStep : 0)
        setSubmitError("Some fields need attention — please review the highlighted fields below.")
      } else {
        setSubmitError(e?.message ?? "Could not create listing. Please try again.")
      }
    }
  }

  // ─── Render ─────────────────────────────────────────────────────────────────

  return (
    <div className="container py-8 max-w-2xl">
      {/* Header */}
      <div className="mb-8">
        <h1 className="text-3xl font-display font-bold text-foreground">List your property</h1>
        <p className="text-muted-foreground mt-1">Complete the steps below to create your free listing.</p>
      </div>

      {/* Step indicator */}
      <div className="flex items-center gap-0 mb-8 overflow-x-auto pb-1">
        {STEPS.map((label, i) => (
          <div key={i} className="flex items-center flex-1 min-w-0">
            <div className="flex flex-col items-center gap-1 flex-shrink-0">
              <div
                className={cn(
                  "h-8 w-8 rounded-full flex items-center justify-center text-sm font-bold transition-colors",
                  i < step ? "bg-primary text-primary-foreground" :
                  i === step ? "bg-secondary text-secondary-foreground ring-2 ring-secondary/50" :
                  "bg-muted text-muted-foreground",
                )}
              >
                {i < step ? <CheckCircle2 className="h-4 w-4" /> : i + 1}
              </div>
              <span className={cn(
                "text-[10px] font-medium hidden sm:block text-center leading-tight",
                i === step ? "text-foreground" : "text-muted-foreground"
              )}>
                {label}
              </span>
            </div>
            {i < STEPS.length - 1 && (
              <div className={cn("h-0.5 flex-1 mx-1 transition-colors", i < step ? "bg-primary" : "bg-muted")} />
            )}
          </div>
        ))}
      </div>

      {/* Step content */}
      <Card>
        <CardContent className="p-6 space-y-5">
          {step === 0 && <Step1 data={data} errors={errors} set={set} />}
          {step === 1 && <Step2 data={data} errors={errors} set={set} setFeature={setFeature} />}
          {step === 2 && <Step3 data={data} set={set} photoPreviews={photoPreviews} addPhotos={addPhotos} removePhoto={removePhoto} />}
          {step === 3 && <Step4 data={data} photoPreviews={photoPreviews} submitError={submitError} fieldErrors={errors} onGoToStep={setStep} isSubmitting={createListing.isPending} />}
        </CardContent>
      </Card>

      {/* Navigation */}
      <div className="flex justify-between mt-6">
        <Button variant="outline" onClick={back} disabled={step === 0}>
          <ChevronLeft className="h-4 w-4 mr-1" /> Back
        </Button>
        {step < STEPS.length - 1 ? (
          <Button onClick={next}>
            Next <ChevronRight className="h-4 w-4 ml-1" />
          </Button>
        ) : (
          <Button onClick={submit} disabled={createListing.isPending} className="min-w-[160px]">
            {createListing.isPending
              ? <><Loader2 className="h-4 w-4 mr-2 animate-spin" /> Creating listing…</>
              : "Submit as Draft"}
          </Button>
        )}
      </div>
    </div>
  )
}

// ─── Step 1: Property basics ──────────────────────────────────────────────────

function Step1({ data, errors, set }: {
  data: WizardData
  errors: Partial<Record<keyof WizardData, string>>
  set: <K extends keyof WizardData>(k: K, v: WizardData[K]) => void
}) {
  return (
    <>
      <h2 className="text-xl font-display font-bold">Property basics</h2>

      <Field label="Street address" error={errors.streetAddress} required>
        <Input
          placeholder="12 Oak Street"
          value={data.streetAddress}
          onChange={(e) => set("streetAddress", e.target.value)}
        />
      </Field>

      <div className="grid grid-cols-2 gap-4">
        <Field label="Suburb" error={errors.suburb} required>
          <Input placeholder="Alberton" value={data.suburb} onChange={(e) => set("suburb", e.target.value)} />
        </Field>
        <Field label="City / Municipality" error={errors.city} required>
          <Input placeholder="Ekurhuleni" value={data.city} onChange={(e) => set("city", e.target.value)} />
        </Field>
      </div>

      <Field label="Province">
        <Select value={data.province} onValueChange={(v) => set("province", v)}>
          <SelectTrigger><SelectValue /></SelectTrigger>
          <SelectContent>
            {["Gauteng","Western Cape","KwaZulu-Natal","Eastern Cape","Limpopo","Mpumalanga","North West","Free State","Northern Cape"].map((p) => (
              <SelectItem key={p} value={p}>{p}</SelectItem>
            ))}
          </SelectContent>
        </Select>
      </Field>

      <Field label="Property type">
        <Select value={data.propertyType} onValueChange={(v) => set("propertyType", v)}>
          <SelectTrigger><SelectValue /></SelectTrigger>
          <SelectContent>
            {PROPERTY_TYPES.map((t) => <SelectItem key={t.value} value={t.value}>{t.label}</SelectItem>)}
          </SelectContent>
        </Select>
      </Field>

      <div className="grid grid-cols-2 gap-4">
        <Field label="Erf size (m²)" error={errors.erfSize} required>
          <Input type="number" min={1} placeholder="600" value={data.erfSize} onChange={(e) => set("erfSize", e.target.value)} />
        </Field>
        <Field label="Floor size (m²)">
          <Input type="number" placeholder="180" value={data.floorSize} onChange={(e) => set("floorSize", e.target.value)} />
        </Field>
      </div>

      <div className="grid grid-cols-3 gap-4">
        <Field label="Bedrooms" error={errors.beds} required>
          <Input type="number" min={0} max={20} value={data.beds} onChange={(e) => set("beds", e.target.value)} />
        </Field>
        <Field label="Bathrooms" error={errors.baths} required>
          <Input type="number" min={0} max={20} step={0.5} value={data.baths} onChange={(e) => set("baths", e.target.value)} />
        </Field>
        <Field label="Garages">
          <Input type="number" min={0} max={10} value={data.garages} onChange={(e) => set("garages", e.target.value)} />
        </Field>
      </div>
    </>
  )
}

// ─── Step 2: Pricing & features ───────────────────────────────────────────────

function Step2({ data, errors, set, setFeature }: {
  data: WizardData
  errors: Partial<Record<keyof WizardData, string>>
  set: <K extends keyof WizardData>(k: K, v: WizardData[K]) => void
  setFeature: (key: keyof ListingFeatures, val: boolean) => void
}) {
  const suburb = data.suburb.trim()
  const { data: marketStats } = useGetSuburbStats(suburb, {
    query: { enabled: !!suburb } as any,
  })

  return (
    <>
      <h2 className="text-xl font-display font-bold">Pricing & features</h2>

      {/* Price guidance banner */}
      {marketStats && (
        <div className="rounded-xl bg-primary/5 border border-primary/20 p-4 space-y-3">
          <div className="flex items-center gap-1.5 text-xs font-semibold text-primary uppercase tracking-wider">
            <TrendingUp className="h-3.5 w-3.5" />
            {suburb} market insight
          </div>
          <div className="flex items-end gap-3">
            <div>
              <p className="text-[10px] text-muted-foreground uppercase">Typical low</p>
              <p className="text-lg font-bold text-foreground">
                R {Math.round((marketStats as any).medianSalePrice * 0.9 / 100).toLocaleString("en-ZA")}
              </p>
            </div>
            <div className="flex-1 h-px border-t-2 border-dashed border-primary/30 mb-2" />
            <div className="text-right">
              <p className="text-[10px] text-muted-foreground uppercase">Typical high</p>
              <p className="text-lg font-bold text-primary">
                R {Math.round((marketStats as any).medianSalePrice * 1.1 / 100).toLocaleString("en-ZA")}
              </p>
            </div>
          </div>
          <div className="text-xs text-muted-foreground grid grid-cols-3 gap-3 pt-1 border-t border-primary/10">
            <div>
              <p className="font-medium text-foreground">{(marketStats as any).avgDaysOnMarket}d</p>
              <p>Avg. days to sell</p>
            </div>
            <div>
              <p className="font-medium text-foreground">{(marketStats as any).totalSales}</p>
              <p>Recent sales</p>
            </div>
            <div>
              <p className="font-medium text-foreground">{(marketStats as any).priceGrowthPct > 0 ? "+" : ""}{((marketStats as any).priceGrowthPct ?? 0).toFixed(1)}%</p>
              <p>YoY growth</p>
            </div>
          </div>
          <div className="flex items-start gap-1.5 text-[10px] text-muted-foreground">
            <Info className="h-3 w-3 shrink-0 mt-0.5" />
            Indicative estimates based on recent comparable sales. Not a formal valuation.
          </div>
        </div>
      )}

      <Field label="Asking price (ZAR)" error={errors.askingPrice} required hint="Enter the full amount in rands — e.g. 1 500 000">
        <div className="relative">
          <span className="absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground font-medium">R</span>
          <Input
            className="pl-7"
            placeholder="1 500 000"
            value={data.askingPrice}
            onChange={(e) => set("askingPrice", formatZar(e.target.value))}
          />
        </div>
      </Field>

      <div className="grid grid-cols-2 gap-4">
        <Field label="Monthly rates (ZAR)" hint="Municipal rates estimate">
          <div className="relative">
            <span className="absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground font-medium">R</span>
            <Input
              className="pl-7"
              placeholder="1 200"
              value={data.monthlyRates}
              onChange={(e) => set("monthlyRates", formatZar(e.target.value))}
            />
          </div>
        </Field>
        {data.isSectionalTitle && (
          <Field label="Monthly levy (ZAR)" hint="Body corporate levy">
            <div className="relative">
              <span className="absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground font-medium">R</span>
              <Input
                className="pl-7"
                placeholder="2 500"
                value={data.monthlyLevy}
                onChange={(e) => set("monthlyLevy", formatZar(e.target.value))}
              />
            </div>
          </Field>
        )}
      </div>

      <Field label="Marital status" hint="Affects how the property can be sold legally">
        <Select value={data.maritalStatus} onValueChange={(v) => set("maritalStatus", v)}>
          <SelectTrigger><SelectValue /></SelectTrigger>
          <SelectContent>
            {MARITAL_STATUSES.map((s) => <SelectItem key={s.value} value={s.value}>{s.label}</SelectItem>)}
          </SelectContent>
        </Select>
      </Field>

      <div>
        <Label className="text-sm font-semibold mb-3 block">Property features</Label>
        <div className="grid grid-cols-2 gap-2">
          {FEATURE_LIST.map(({ key, label }) => (
            <label key={key} className="flex items-center gap-2 cursor-pointer p-2 rounded-lg hover:bg-muted/50 transition-colors">
              <Checkbox
                checked={!!data.features[key]}
                onCheckedChange={(v) => setFeature(key, !!v)}
              />
              <span className="text-sm">{label}</span>
            </label>
          ))}
        </div>
      </div>
    </>
  )
}

// ─── Step 3: Description & photos ────────────────────────────────────────────

function Step3({ data, set, photoPreviews, addPhotos, removePhoto }: {
  data: WizardData
  set: <K extends keyof WizardData>(k: K, v: WizardData[K]) => void
  photoPreviews: { file: File; url: string }[]
  addPhotos: (files: FileList | null) => void
  removePhoto: (idx: number) => void
}) {
  return (
    <>
      <h2 className="text-xl font-display font-bold">Description & photos</h2>

      <Field label="Property description" hint="Describe the home, the neighbourhood, and what makes it special">
        <Textarea
          placeholder="Charming freehold home in a quiet cul-de-sac…"
          rows={5}
          value={data.description}
          onChange={(e) => set("description", e.target.value)}
          className="resize-none"
        />
      </Field>

      <div>
        <Label className="text-sm font-semibold mb-1 block">Photos</Label>
        <p className="text-xs text-muted-foreground mb-3">
          Upload up to 20 photos now. You can add, reorder, and delete photos from the listing management page after creation.
        </p>

        {/* Drop zone */}
        <label className="border-2 border-dashed rounded-xl flex flex-col items-center justify-center gap-2 p-8 cursor-pointer hover:border-primary/60 hover:bg-primary/5 transition-colors">
          <Upload className="h-6 w-6 text-muted-foreground" />
          <span className="text-sm font-medium">Click to add photos</span>
          <span className="text-xs text-muted-foreground">JPEG, PNG, WebP · Max 20 MB each</span>
          <input
            type="file"
            accept="image/jpeg,image/png,image/webp"
            multiple
            className="hidden"
            onChange={(e) => addPhotos(e.target.files)}
          />
        </label>

        {/* Preview grid */}
        {photoPreviews.length > 0 && (
          <div className="grid grid-cols-3 gap-2 mt-4">
            {photoPreviews.map((p, i) => (
              <div key={i} className="relative aspect-[4/3] rounded-lg overflow-hidden bg-muted">
                <img src={p.url} alt="" className="w-full h-full object-cover" />
                {i === 0 && (
                  <span className="absolute top-1 left-1 text-[10px] bg-secondary text-secondary-foreground font-bold px-1.5 rounded uppercase tracking-wider">
                    Cover
                  </span>
                )}
                <button
                  onClick={() => removePhoto(i)}
                  className="absolute top-1 right-1 bg-black/50 hover:bg-black/70 rounded-full p-0.5 transition-colors"
                >
                  <X className="h-3 w-3 text-white" />
                </button>
              </div>
            ))}
          </div>
        )}
      </div>
    </>
  )
}

// ─── Step 4: Review & submit ──────────────────────────────────────────────────

// field name → human-readable label for error display
const FIELD_LABELS: Partial<Record<string, string>> = {
  streetAddress: "Street address", suburb: "Suburb", city: "City",
  propertyType: "Property type", erfSize: "Erf size", floorSize: "Floor size",
  beds: "Bedrooms", baths: "Bathrooms", garages: "Garages",
  askingPrice: "Asking price", monthlyRates: "Monthly rates",
  monthlyLevy: "Monthly levy", maritalStatus: "Marital status",
  description: "Description",
}

const FIELD_TO_STEP_LABEL: Record<number, string> = {
  0: "Property basics", 1: "Pricing & features", 2: "Description & photos",
}

function Step4({ data, photoPreviews, submitError, fieldErrors, onGoToStep, isSubmitting }: {
  data: WizardData
  photoPreviews: { file: File; url: string }[]
  submitError: string
  fieldErrors: Partial<Record<keyof WizardData, string>>
  onGoToStep: (s: number) => void
  isSubmitting: boolean
}) {
  const selectedFeatures = FEATURE_LIST.filter(({ key }) => data.features[key])
  const propertyTypeLabel = PROPERTY_TYPES.find((t) => t.value === data.propertyType)?.label ?? data.propertyType

  // Group field errors by step (uses module-level FIELD_TO_STEP)
  const errorsByStep: Record<number, Array<{ field: string; reason: string }>> = {}
  for (const [field, reason] of Object.entries(fieldErrors)) {
    if (!reason) continue
    const s = FIELD_TO_STEP[field] ?? 0
    if (!errorsByStep[s]) errorsByStep[s] = []
    errorsByStep[s].push({ field, reason })
  }
  const hasFieldErrors = Object.keys(errorsByStep).length > 0

  return (
    <>
      <h2 className="text-xl font-display font-bold">Review & submit</h2>
      <p className="text-sm text-muted-foreground">
        Your listing will be saved as a <strong>Draft</strong>. You can complete compliance documents and go live from the management page.
      </p>

      {/* Field-level error summary */}
      {hasFieldErrors && (
        <div className="rounded-lg border border-destructive/40 bg-destructive/5 p-4 space-y-3">
          <p className="text-sm font-semibold text-destructive">
            Please fix the following before submitting:
          </p>
          {Object.entries(errorsByStep).sort(([a], [b]) => Number(a) - Number(b)).map(([stepIdx, errs]) => (
            <div key={stepIdx}>
              <button
                type="button"
                onClick={() => onGoToStep(Number(stepIdx))}
                className="text-xs font-bold text-primary underline underline-offset-2 mb-1 block hover:text-primary/80"
              >
                Step {Number(stepIdx) + 1}: {FIELD_TO_STEP_LABEL[Number(stepIdx)]} →
              </button>
              <ul className="space-y-0.5 pl-3">
                {errs.map(({ field, reason }) => (
                  <li key={field} className="text-xs text-destructive">
                    <span className="font-medium">{FIELD_LABELS[field] ?? field}:</span> {reason}
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      )}

      <div className="space-y-4 bg-muted/40 rounded-xl p-4">
        <ReviewRow label="Address" value={`${data.streetAddress}, ${data.suburb}, ${data.city}`} />
        <ReviewRow label="Type" value={propertyTypeLabel} />
        <ReviewRow label="Size" value={[data.erfSize && `${data.erfSize} m² erf`, data.floorSize && `${data.floorSize} m² floor`].filter(Boolean).join(" · ") || "—"} />
        <ReviewRow label="Rooms" value={`${data.beds} bed · ${data.baths} bath · ${data.garages || 0} garage`} />
        <ReviewRow
          label="Asking price"
          value={data.askingPrice ? `R ${data.askingPrice}` : "—"}
          highlight
        />
        {data.monthlyRates && <ReviewRow label="Monthly rates" value={`R ${data.monthlyRates} / month`} />}
        {data.monthlyLevy && <ReviewRow label="Monthly levy" value={`R ${data.monthlyLevy} / month`} />}
        {selectedFeatures.length > 0 && (
          <ReviewRow label="Features" value={selectedFeatures.map((f) => f.label).join(", ")} />
        )}
        <ReviewRow label="Photos queued" value={`${photoPreviews.length} photo${photoPreviews.length !== 1 ? "s" : ""} will be uploaded`} />
      </div>

      {submitError && !hasFieldErrors && (
        <div className="p-3 rounded-lg bg-destructive/10 text-destructive text-sm">
          {submitError}
        </div>
      )}

      {isSubmitting && (
        <div className="flex items-center gap-2 text-sm text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin" />
          Creating listing and uploading photos…
        </div>
      )}
    </>
  )
}

// ─── Shared helpers ───────────────────────────────────────────────────────────

function Field({ label, error, hint, required, children }: {
  label: string
  error?: string
  hint?: string
  required?: boolean
  children: React.ReactNode
}) {
  return (
    <div className="space-y-1.5">
      <Label className="text-sm font-semibold">
        {label} {required && <span className="text-destructive">*</span>}
      </Label>
      {hint && <p className="text-xs text-muted-foreground -mt-0.5">{hint}</p>}
      {children}
      {error && <p className="text-xs text-destructive">{error}</p>}
    </div>
  )
}

function ReviewRow({ label, value, highlight }: { label: string; value: string; highlight?: boolean }) {
  return (
    <div className="flex justify-between gap-4 text-sm">
      <span className="text-muted-foreground shrink-0">{label}</span>
      <span className={cn("font-medium text-right", highlight && "text-primary font-bold text-base")}>{value}</span>
    </div>
  )
}

export default function NewListing() {
  return (
    <PrivateRoute allowedRoles={["seller", "admin"]} wrongRoleMessage="Only sellers can create listings. Switch to a seller account or register as a seller.">
      <NewListingContent />
    </PrivateRoute>
  )
}
