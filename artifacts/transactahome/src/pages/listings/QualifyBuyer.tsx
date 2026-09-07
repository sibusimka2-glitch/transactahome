import { useState, useEffect, useRef } from "react"
import { useParams, useLocation, Link } from "wouter"
import { useAuth } from "@/hooks/use-auth"
import { PrivateRoute } from "@/components/auth/PrivateRoute"
import { useSubmitProofOfFunds } from "@workspace/api-client-react"
import { uploadFile } from "@/lib/upload-utils"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group"
import { Label } from "@/components/ui/label"
import { useToast } from "@/hooks/use-toast"
import { Loader2, ShieldCheck, ChevronLeft, Upload, CheckCircle2, AlertCircle } from "lucide-react"
import { cn } from "@/lib/utils"

const DOCUMENT_TYPES = [
  {
    value: "proof_of_funds",
    label: "Proof of Funds",
    description: "Bank statement (last 3 months) or investment account statement showing available funds",
  },
  {
    value: "bond_pre_approval",
    label: "Bond Pre-Approval Letter",
    description: "Letter from a bank or TransactaHome confirming you qualify for a home loan",
  },
  {
    value: "other",
    label: "Other Financial Document",
    description: "Any other document confirming your financial ability to purchase",
  },
]

function QualifyBuyerContent() {
  const { id: listingId } = useParams<{ id: string }>()
  const { user, refetchUser } = useAuth()
  const [, setLocation] = useLocation()
  const { toast } = useToast()

  const submitProof = useSubmitProofOfFunds()

  const [step, setStep] = useState<"info" | "upload" | "done">("info")
  const [docType, setDocType] = useState("bond_pre_approval")
  const [file, setFile] = useState<File | null>(null)
  const [uploading, setUploading] = useState(false)
  const [error, setError] = useState("")

  // Polling for Tier 2 upgrade after submission
  const [polling, setPolling] = useState(false)
  const [tierUpgraded, setTierUpgraded] = useState(false)
  const pollRef = useRef<ReturnType<typeof setInterval> | null>(null)
  const pollCount = useRef(0)

  const tier = user?.verificationTier ?? 0

  // React to tier upgrade while polling
  useEffect(() => {
    if (polling && (user?.verificationTier ?? 0) >= 2) {
      setTierUpgraded(true)
      setPolling(false)
      if (pollRef.current) clearInterval(pollRef.current)
    }
  }, [user?.verificationTier, polling])

  // Start polling once we enter "done" state
  useEffect(() => {
    if (step !== "done") return
    if (tier >= 2) { setTierUpgraded(true); return }

    pollCount.current = 0
    setPolling(true)
  }, [step])

  // Interval: fires every 3 s while polling is active
  useEffect(() => {
    if (!polling) return
    pollRef.current = setInterval(() => {
      pollCount.current += 1
      refetchUser() // triggers re-render which fires the tier-watch useEffect above
      if (pollCount.current >= 20) {
        setPolling(false)
        clearInterval(pollRef.current!)
      }
    }, 3000)
    return () => { if (pollRef.current) clearInterval(pollRef.current) }
  }, [polling, refetchUser])

  if (tier >= 2 && !tierUpgraded) {
    return (
      <div className="container py-20 max-w-lg mx-auto text-center space-y-4">
        <CheckCircle2 className="h-16 w-16 text-primary mx-auto" />
        <h2 className="text-2xl font-bold">You're already Tier 2 verified</h2>
        <p className="text-muted-foreground">Your proof of funds is on file. You can make offers directly.</p>
        <Button asChild>
          <Link href={listingId ? `/listings/${listingId}/offer` : "/listings"}>
            {listingId ? "Make an Offer" : "Browse Listings"}
          </Link>
        </Button>
      </div>
    )
  }

  async function handleUpload() {
    if (!file) { setError("Please select a file"); return }
    setUploading(true)
    setError("")
    try {
      const uploaded = await uploadFile(file)
      await submitProof.mutateAsync({
        data: {
          documentType: docType as any,
          fileKey: uploaded.fileKey,
        },
      })
      setStep("done")
      toast({ title: "Proof of funds submitted", description: "Verifying your documents…" })
    } catch (err: any) {
      setError(err?.message ?? "Upload failed. Please try again.")
    } finally {
      setUploading(false)
    }
  }

  if (step === "done") {
    return (
      <div className="container py-20 max-w-lg mx-auto text-center space-y-4">
        {tierUpgraded ? (
          <>
            <div className="h-20 w-20 bg-green-100 rounded-full flex items-center justify-center mx-auto">
              <CheckCircle2 className="h-10 w-10 text-green-600" />
            </div>
            <h2 className="text-2xl font-bold">Tier 2 Unlocked!</h2>
            <p className="text-muted-foreground">
              You're financially verified. You can now make offers on any listing.
            </p>
            <div className="flex flex-col gap-3 max-w-sm mx-auto">
              {listingId && (
                <Button asChild>
                  <Link href={`/listings/${listingId}/offer`}>Make an Offer</Link>
                </Button>
              )}
              <Button variant="outline" asChild>
                <Link href="/buyer-dashboard">Go to Dashboard</Link>
              </Button>
            </div>
          </>
        ) : (
          <>
            <div className="h-20 w-20 bg-primary/10 rounded-full flex items-center justify-center mx-auto">
              {polling ? (
                <Loader2 className="h-10 w-10 text-primary animate-spin" />
              ) : (
                <CheckCircle2 className="h-10 w-10 text-primary" />
              )}
            </div>
            <h2 className="text-2xl font-bold">Document Submitted!</h2>
            <p className="text-muted-foreground">
              {polling
                ? "Reviewing your proof of funds… This usually takes less than 30 seconds."
                : "Your proof of funds is under review. You'll be upgraded to Tier 2 within 1 business day."}
            </p>
            {polling && <p className="text-xs text-muted-foreground">This page will update automatically.</p>}
            {!polling && (
              <div className="flex flex-col gap-3 max-w-sm mx-auto">
                {listingId && (
                  <Button variant="outline" asChild>
                    <Link href={`/listings/${listingId}`}>Back to Listing</Link>
                  </Button>
                )}
                <Button asChild>
                  <Link href="/buyer-dashboard">Go to Dashboard</Link>
                </Button>
              </div>
            )}
          </>
        )}
      </div>
    )
  }

  return (
    <div className="container py-8 max-w-xl">
      <div className="mb-6">
        <Button variant="ghost" size="sm" className="px-2" asChild>
          <Link href={listingId ? `/listings/${listingId}` : "/buyer-dashboard"}>
            <ChevronLeft className="h-4 w-4 mr-1" />Back
          </Link>
        </Button>
      </div>

      <h1 className="text-2xl font-display font-bold mb-2">Qualify to Make Offers</h1>
      <p className="text-muted-foreground mb-8">
        Upload proof of funds or a bond pre-approval letter to unlock the Make an Offer button. TransactaHome can manage your lender application after an offer is signed.
      </p>

      {step === "info" && (
        <div className="space-y-6">
          <div className="grid grid-cols-1 gap-4">
            {[
              { tier: "Tier 0", label: "Public", description: "Browse listings, see approximate location", done: tier >= 0, current: tier === 0 },
              { tier: "Tier 1", label: "Identity Verified", description: "See street addresses, book viewings", done: tier >= 1, current: tier === 1 },
              { tier: "Tier 2", label: "Financially Verified", description: "Make offers on properties", done: tier >= 2, current: tier === 2 },
            ].map(t => (
              <div key={t.tier} className={cn(
                "flex items-center gap-4 p-4 rounded-lg border",
                t.current && "border-primary bg-primary/5",
                t.done && !t.current && "opacity-60"
              )}>
                <div className={cn(
                  "h-8 w-8 rounded-full flex items-center justify-center shrink-0 text-sm font-bold",
                  t.done ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground"
                )}>
                  {t.done ? <CheckCircle2 className="h-4 w-4" /> : t.tier.split(" ")[1]}
                </div>
                <div>
                  <p className="font-semibold text-sm">{t.tier} — {t.label}</p>
                  <p className="text-xs text-muted-foreground">{t.description}</p>
                </div>
              </div>
            ))}
          </div>

          {tier < 1 && (
            <Card className="border-amber-200 bg-amber-50">
              <CardContent className="p-4 flex items-start gap-3">
                <AlertCircle className="h-5 w-5 text-amber-600 shrink-0 mt-0.5" />
                <div>
                  <p className="font-semibold text-amber-900 text-sm">Identity verification required first</p>
                  <p className="text-xs text-amber-700 mt-1">Complete Tier 1 verification before uploading proof of funds.</p>
                  <Button size="sm" className="mt-3" asChild>
                    <Link href="/verify-identity">Verify Identity (Tier 1)</Link>
                  </Button>
                </div>
              </CardContent>
            </Card>
          )}

          {tier >= 1 && (
            <Button className="w-full" onClick={() => setStep("upload")}>
              <ShieldCheck className="mr-2 h-4 w-4" />
              Upload Proof of Funds
            </Button>
          )}
        </div>
      )}

      {step === "upload" && (
        <div className="space-y-6">
          <Card>
            <CardHeader><CardTitle className="text-base">Select document type</CardTitle></CardHeader>
            <CardContent>
              <RadioGroup value={docType} onValueChange={setDocType} className="space-y-3">
                {DOCUMENT_TYPES.map(dt => (
                  <div key={dt.value} className={cn(
                    "flex items-start gap-3 p-3 rounded-lg border cursor-pointer transition-colors",
                    docType === dt.value ? "border-primary bg-primary/5" : "hover:bg-muted/50"
                  )} onClick={() => setDocType(dt.value)}>
                    <RadioGroupItem value={dt.value} id={dt.value} className="mt-0.5" />
                    <div>
                      <Label htmlFor={dt.value} className="cursor-pointer font-medium">{dt.label}</Label>
                      <p className="text-xs text-muted-foreground mt-0.5">{dt.description}</p>
                    </div>
                  </div>
                ))}
              </RadioGroup>
            </CardContent>
          </Card>

          <Card>
            <CardHeader><CardTitle className="text-base">Upload document</CardTitle></CardHeader>
            <CardContent>
              <label
                htmlFor="proof-file"
                className={cn(
                  "flex flex-col items-center justify-center w-full h-36 border-2 border-dashed rounded-lg cursor-pointer transition-colors",
                  file ? "border-primary bg-primary/5" : "border-muted-foreground/30 hover:border-primary/50 hover:bg-muted/30"
                )}
              >
                {file ? (
                  <>
                    <CheckCircle2 className="h-8 w-8 text-primary mb-2" />
                    <p className="font-medium text-sm">{file.name}</p>
                    <p className="text-xs text-muted-foreground">{(file.size / 1024 / 1024).toFixed(1)} MB</p>
                  </>
                ) : (
                  <>
                    <Upload className="h-8 w-8 text-muted-foreground/40 mb-2" />
                    <p className="text-sm text-muted-foreground">Click to select PDF, JPG, or PNG</p>
                    <p className="text-xs text-muted-foreground/60">Max 10 MB</p>
                  </>
                )}
                <input
                  id="proof-file"
                  type="file"
                  accept=".pdf,.jpg,.jpeg,.png"
                  className="hidden"
                  onChange={e => {
                    const f = e.target.files?.[0]
                    if (f && f.size <= 10 * 1024 * 1024) setFile(f)
                    else if (f) setError("File must be under 10 MB")
                  }}
                />
              </label>
              {error && <p className="text-xs text-destructive mt-2 flex items-center gap-1"><AlertCircle className="h-3 w-3" />{error}</p>}
            </CardContent>
          </Card>

          <div className="flex gap-3">
            <Button variant="outline" className="flex-1" onClick={() => setStep("info")}>Back</Button>
            <Button className="flex-1" onClick={handleUpload} disabled={!file || uploading}>
              {uploading ? <><Loader2 className="mr-2 h-4 w-4 animate-spin" />Uploading…</> : "Submit for Review"}
            </Button>
          </div>
        </div>
      )}
    </div>
  )
}

export default function QualifyBuyer() {
  return (
    <PrivateRoute>
      <QualifyBuyerContent />
    </PrivateRoute>
  )
}
