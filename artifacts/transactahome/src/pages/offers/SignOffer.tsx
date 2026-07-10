import { useState } from "react"
import { useParams, useLocation, Link } from "wouter"
import { useAuth } from "@/hooks/use-auth"
import { PrivateRoute } from "@/components/auth/PrivateRoute"
import { useGetOffer, useSignOtp } from "@workspace/api-client-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { useToast } from "@/hooks/use-toast"
import { Loader2, PenLine, CheckCircle2, AlertCircle, ChevronLeft, Shield } from "lucide-react"
import { cn } from "@/lib/utils"

function fmt(cents: number) {
  return `R ${(cents / 100).toLocaleString("en-ZA")}`
}

function SignOfferContent() {
  const { id: offerId } = useParams<{ id: string }>()
  const { user, isAuthenticated } = useAuth()
  const [, setLocation] = useLocation()
  const { toast } = useToast()

  const { data: offer, isLoading } = useGetOffer(offerId ?? "", {
    query: { enabled: !!offerId && isAuthenticated } as any,
  })

  const signOtp = useSignOtp()

  const [confirmName, setConfirmName] = useState("")
  const [signing, setSigning] = useState(false)
  const [signed, setSigned] = useState(false)
  const [error, setError] = useState("")

  if (isLoading) {
    return (
      <div className="container py-20 flex justify-center">
        <Loader2 className="h-8 w-8 animate-spin text-primary" />
      </div>
    )
  }

  if (!offer) {
    return (
      <div className="container py-16 text-center">
        <p className="text-muted-foreground">Offer not found.</p>
      </div>
    )
  }

  const isBuyer = offer.buyerId === user?.id
  const isSeller = offer.sellerId === user?.id
  const alreadySigned = (isBuyer && offer.status === "signed_buyer") || (isSeller && offer.status === "signed_seller")
  const expectedName = `${user?.firstName ?? ""} ${user?.lastName ?? ""}`.trim()

  if (!isBuyer && !isSeller) {
    return (
      <div className="container py-16 text-center">
        <AlertCircle className="h-12 w-12 text-muted-foreground mx-auto mb-4" />
        <p className="text-muted-foreground">You are not a party to this offer.</p>
      </div>
    )
  }

  if (alreadySigned || signed) {
    return (
      <div className="container py-20 max-w-lg mx-auto text-center space-y-4">
        <CheckCircle2 className="h-20 w-20 text-primary mx-auto" />
        <h2 className="text-2xl font-bold">Signed successfully</h2>
        <p className="text-muted-foreground">
          Your signature has been recorded. Once both parties have signed, the Offer to Purchase becomes legally binding.
        </p>
        {offer.caseId && (
          <Button asChild>
            <Link href={`/cases/${offer.caseId}`}>View Case</Link>
          </Button>
        )}
      </div>
    )
  }

  async function handleSign(e: React.FormEvent) {
    e.preventDefault()
    const trimmed = confirmName.trim()
    if (trimmed.toLowerCase() !== expectedName.toLowerCase()) {
      setError(`Please type your full name exactly as shown: "${expectedName}"`)
      return
    }
    setSigning(true)
    setError("")
    try {
      await signOtp.mutateAsync({
        offerId: offerId!,
        data: { signatureMethod: "esign" },
      })
      setSigned(true)
      toast({ title: "OTP signed", description: "Your e-signature has been recorded." })
    } catch (err: any) {
      setError(err?.message ?? "Signing failed. Please try again.")
    } finally {
      setSigning(false)
    }
  }

  return (
    <div className="container py-8 max-w-xl">
      <div className="mb-6">
        {offer.caseId && (
          <Button variant="ghost" size="sm" className="px-2" asChild>
            <Link href={`/cases/${offer.caseId}`}>
              <ChevronLeft className="h-4 w-4 mr-1" />Back to case
            </Link>
          </Button>
        )}
      </div>

      <div className="flex items-center gap-3 mb-6">
        <div className="bg-primary/10 p-3 rounded-full">
          <PenLine className="h-6 w-6 text-primary" />
        </div>
        <div>
          <h1 className="text-2xl font-display font-bold">Sign Offer to Purchase</h1>
          <p className="text-sm text-muted-foreground">You are signing as the <strong>{isBuyer ? "buyer" : "seller"}</strong></p>
        </div>
      </div>

      {/* Offer summary */}
      <Card className="mb-6 border-primary/20">
        <CardHeader><CardTitle className="text-base">Offer Summary</CardTitle></CardHeader>
        <CardContent className="space-y-2 text-sm">
          <div className="flex justify-between">
            <span className="text-muted-foreground">Offer price</span>
            <span className="font-bold text-primary text-base">{fmt(offer.offerPrice)}</span>
          </div>
          <div className="flex justify-between">
            <span className="text-muted-foreground">Deposit</span>
            <span className="font-semibold">{fmt(offer.depositAmount)}</span>
          </div>
          <div className="flex justify-between">
            <span className="text-muted-foreground">Finance type</span>
            <span className="font-semibold capitalize">{offer.financeType}</span>
          </div>
          {offer.bondAmount && (
            <div className="flex justify-between">
              <span className="text-muted-foreground">Bond amount</span>
              <span className="font-semibold">{fmt(offer.bondAmount)}</span>
            </div>
          )}
          <div className="flex justify-between">
            <span className="text-muted-foreground">Occupation date</span>
            <span className="font-semibold">
              {offer.occupationDate ? new Date(offer.occupationDate).toLocaleDateString("en-ZA", { day: "numeric", month: "long", year: "numeric" }) : "—"}
            </span>
          </div>
          {offer.has72HourClause && (
            <div className="mt-2 text-xs text-amber-700 bg-amber-50 p-2 rounded">72-hour clause included</div>
          )}
          <div className="flex justify-between pt-2 border-t">
            <span className="text-muted-foreground">OTP version</span>
            <span className="font-semibold">v{offer.version}</span>
          </div>
        </CardContent>
      </Card>

      {/* Signature */}
      <Card>
        <CardHeader>
          <CardTitle className="text-base flex items-center gap-2">
            <Shield className="h-4 w-4 text-primary" />
            Electronic Signature
          </CardTitle>
        </CardHeader>
        <CardContent>
          <form onSubmit={handleSign} className="space-y-5">
            <div className="p-4 bg-muted/60 rounded-lg text-sm space-y-2">
              <p>By typing your full name below and clicking <strong>Sign</strong>, you confirm:</p>
              <ul className="list-disc list-inside space-y-1 text-muted-foreground">
                <li>You have read and understood the full Offer to Purchase</li>
                <li>You agree to the terms as summarised above</li>
                <li>Your typed name constitutes a legally binding electronic signature</li>
              </ul>
            </div>

            <div className="space-y-2">
              <Label htmlFor="sigName">
                Type your full name to sign: <span className="font-mono font-bold text-primary">{expectedName}</span>
              </Label>
              <Input
                id="sigName"
                value={confirmName}
                onChange={e => { setConfirmName(e.target.value); setError("") }}
                placeholder={expectedName}
                autoComplete="off"
              />
              {error && (
                <p className="text-xs text-destructive flex items-center gap-1">
                  <AlertCircle className="h-3 w-3" />{error}
                </p>
              )}
            </div>

            <p className="text-xs text-muted-foreground">
              Signed at {new Date().toLocaleString("en-ZA")} from this device. IP address logged.
            </p>

            <Button type="submit" size="lg" className="w-full" disabled={!confirmName.trim() || signing}>
              {signing ? <><Loader2 className="mr-2 h-4 w-4 animate-spin" />Signing…</> : <><PenLine className="mr-2 h-4 w-4" />Sign Offer to Purchase</>}
            </Button>
          </form>
        </CardContent>
      </Card>
    </div>
  )
}

export default function SignOffer() {
  return (
    <PrivateRoute>
      <SignOfferContent />
    </PrivateRoute>
  )
}
