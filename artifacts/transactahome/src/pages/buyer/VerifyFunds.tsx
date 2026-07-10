import { useState, useEffect, useRef } from "react"
import { useLocation, Link } from "wouter"
import { useAuth } from "@/hooks/use-auth"
import { useSubmitProofOfFunds } from "@workspace/api-client-react"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Label } from "@/components/ui/label"
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group"
import { useToast } from "@/hooks/use-toast"
import { ShieldCheck, UploadCloud, CheckCircle2, Loader2, FileText, Info } from "lucide-react"
import { uploadFile } from "@/lib/upload-utils"

const DOC_TYPES = [
  { value: "bank_statement",        label: "Bank statement (last 3 months)" },
  { value: "pre_approval_letter",   label: "Mortgage pre-approval letter" },
  { value: "investment_statement",  label: "Investment / savings statement" },
  { value: "gift_letter",           label: "Gift letter with proof of funds" },
]

export default function VerifyFunds() {
  const { user, isAuthenticated, refetchUser } = useAuth()
  const [, setLocation] = useLocation()
  const { toast } = useToast()

  const [docType, setDocType] = useState("bank_statement")
  const [file, setFile] = useState<File | null>(null)
  const [step, setStep] = useState(1)          // 1=form, 2=submitted, 3=approved
  const [uploading, setUploading] = useState(false)
  const [polling, setPolling] = useState(false)
  const pollRef = useRef<ReturnType<typeof setInterval> | null>(null)
  const pollCount = useRef(0)

  const submitMutation = useSubmitProofOfFunds()

  // Redirect if not authenticated
  useEffect(() => {
    if (!isAuthenticated) setLocation("/login")
  }, [isAuthenticated])

  // Already Tier 2?
  useEffect(() => {
    if ((user?.verificationTier ?? 0) >= 2 && step !== 3) {
      setStep(3)
      setPolling(false)
    }
  }, [user?.verificationTier])

  // Polling loop — checks every 3 s for up to 60 s
  useEffect(() => {
    if (!polling) return
    pollCount.current = 0
    pollRef.current = setInterval(() => {
      pollCount.current += 1
      refetchUser()
      if (pollCount.current >= 20) {
        setPolling(false)
        clearInterval(pollRef.current!)
      }
    }, 3000)
    return () => { if (pollRef.current) clearInterval(pollRef.current) }
  }, [polling, refetchUser])

  async function handleSubmit() {
    if (!file) { toast({ variant: "destructive", title: "Please select a document to upload" }); return }
    setUploading(true)
    try {
      const uploaded = await uploadFile(file)
      await submitMutation.mutateAsync({ data: { documentType: docType, fileKey: uploaded.fileKey } as any })
      setStep(2)
      setPolling(true)
      toast({ title: "Proof of funds submitted", description: "Our team will review your document shortly." })
    } catch {
      toast({ variant: "destructive", title: "Submission failed", description: "Please try again." })
    } finally {
      setUploading(false)
    }
  }

  if (step === 3 || (user?.verificationTier ?? 0) >= 2) {
    return (
      <div className="container py-16 flex flex-col items-center text-center max-w-md">
        <div className="h-20 w-20 rounded-full bg-green-100 flex items-center justify-center mb-6">
          <CheckCircle2 className="h-10 w-10 text-green-600" />
        </div>
        <h2 className="text-2xl font-display font-bold mb-2">Tier 2 Verified</h2>
        <p className="text-muted-foreground mb-8">
          Your proof of funds has been verified. You can now make offers on properties.
        </p>
        <Button asChild><Link href="/listings">Browse Properties</Link></Button>
      </div>
    )
  }

  if (step === 2) {
    return (
      <div className="container py-16 flex flex-col items-center text-center max-w-md">
        <div className="h-20 w-20 rounded-full bg-primary/10 flex items-center justify-center mb-6">
          {polling ? <Loader2 className="h-10 w-10 text-primary animate-spin" /> : <FileText className="h-10 w-10 text-primary" />}
        </div>
        <h2 className="text-2xl font-display font-bold mb-2">Under review</h2>
        <p className="text-muted-foreground mb-4">
          Your proof of funds document is being reviewed. This typically takes a few minutes in our demo environment.
        </p>
        {polling && <p className="text-sm text-primary animate-pulse">Checking for approval…</p>}
        <Button variant="outline" className="mt-6" asChild>
          <Link href="/dashboard">Back to Dashboard</Link>
        </Button>
      </div>
    )
  }

  return (
    <div className="container py-8 max-w-xl">
      <div className="mb-8">
        <h1 className="text-3xl font-display font-bold flex items-center gap-3">
          <ShieldCheck className="h-7 w-7 text-primary" />
          Tier 2 Verification
        </h1>
        <p className="text-muted-foreground mt-1">Upload proof of funds to unlock the ability to make offers.</p>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Upload your document</CardTitle>
        </CardHeader>
        <CardContent className="space-y-6">
          {/* Info */}
          <div className="rounded-lg bg-blue-50 border border-blue-200 p-4 flex gap-3">
            <Info className="h-5 w-5 text-blue-600 shrink-0 mt-0.5" />
            <p className="text-sm text-blue-800">
              Accepted documents include bank statements, pre-approval letters, and investment statements. Your documents are encrypted and handled in accordance with POPIA.
            </p>
          </div>

          {/* Document type */}
          <div className="space-y-2">
            <Label className="text-sm font-medium">Document type</Label>
            <RadioGroup value={docType} onValueChange={setDocType} className="space-y-2">
              {DOC_TYPES.map(d => (
                <div key={d.value} className="flex items-center gap-3 p-3 rounded-lg border hover:bg-muted/30 cursor-pointer">
                  <RadioGroupItem value={d.value} id={d.value} />
                  <Label htmlFor={d.value} className="cursor-pointer text-sm">{d.label}</Label>
                </div>
              ))}
            </RadioGroup>
          </div>

          {/* File upload */}
          <div className="space-y-2">
            <Label className="text-sm font-medium">Upload document <span className="text-destructive">*</span></Label>
            <label className="flex flex-col items-center justify-center h-36 rounded-xl border-2 border-dashed border-primary/30 bg-primary/5 cursor-pointer hover:bg-primary/10 transition-colors">
              <UploadCloud className="h-8 w-8 text-primary/60 mb-2" />
              <span className="text-sm font-medium text-muted-foreground">
                {file ? file.name : "Click to upload PDF or image"}
              </span>
              <span className="text-xs text-muted-foreground mt-1">PDF, JPG, PNG · max 10 MB</span>
              <input
                type="file"
                accept=".pdf,.jpg,.jpeg,.png"
                className="sr-only"
                onChange={e => setFile(e.target.files?.[0] ?? null)}
              />
            </label>
          </div>

          <Button className="w-full" onClick={handleSubmit} disabled={uploading || !file}>
            {uploading ? (
              <><Loader2 className="mr-2 h-4 w-4 animate-spin" />Uploading…</>
            ) : (
              <><ShieldCheck className="mr-2 h-4 w-4" />Submit for review</>
            )}
          </Button>
        </CardContent>
      </Card>
    </div>
  )
}
