import { useState } from "react"
import { useParams, useLocation, Link } from "wouter"
import { useAuth } from "@/hooks/use-auth"
import { PrivateRoute } from "@/components/auth/PrivateRoute"
import { useGetListing, useSubmitOffer } from "@workspace/api-client-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { Checkbox } from "@/components/ui/checkbox"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group"
import { useToast } from "@/hooks/use-toast"
import { Loader2, Home, AlertCircle, ChevronLeft, Info } from "lucide-react"
import { cn } from "@/lib/utils"

function zarToInput(cents: number) {
  return (cents / 100).toLocaleString("en-ZA", { maximumFractionDigits: 0 })
}
function inputToCents(raw: string) {
  return Math.round(parseFloat(raw.replace(/\s|,/g, "")) * 100) || 0
}
function parseZar(val: string): number {
  return inputToCents(val)
}

function ZarInput({ id, label, value, onChange, required, hint }: {
  id: string; label: string; value: string; onChange: (v: string) => void
  required?: boolean; hint?: string
}) {
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id}>{label}{required && <span className="text-destructive ml-1">*</span>}</Label>
      <div className="relative">
        <span className="absolute left-3 top-2.5 text-muted-foreground font-medium text-sm">R</span>
        <Input
          id={id}
          className="pl-7"
          value={value}
          onChange={e => onChange(e.target.value)}
          placeholder="0"
          inputMode="numeric"
        />
      </div>
      {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
    </div>
  )
}

interface SuspensiveConditions {
  bondApproval: boolean
  bondApprovalDate: string
  saleOfProperty: boolean
  salePropertyDate: string
  other: boolean
  otherText: string
}

function MakeOfferContent() {
  const { id: listingId } = useParams<{ id: string }>()
  const { user, isAuthenticated } = useAuth()
  const [, setLocation] = useLocation()
  const { toast } = useToast()

  const { data: listing, isLoading: listingLoading } = useGetListing(listingId ?? "", {
    query: { enabled: !!listingId && isAuthenticated } as any,
  })

  const submitOffer = useSubmitOffer()

  const [offerPrice, setOfferPrice] = useState("")
  const [depositAmount, setDepositAmount] = useState("")
  const [financeType, setFinanceType] = useState<"cash" | "bonded">("bonded")
  const [bondAmount, setBondAmount] = useState("")
  const [occupationDate, setOccupationDate] = useState("")
  const [occupationalRent, setOccupationalRent] = useState("")
  const [suspensive, setSuspensive] = useState<SuspensiveConditions>({
    bondApproval: false, bondApprovalDate: "",
    saleOfProperty: false, salePropertyDate: "",
    other: false, otherText: "",
  })
  const [fixturesList, setFixturesList] = useState("")
  const [has72Hour, setHas72Hour] = useState(false)
  const [message, setMessage] = useState("")
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [submitting, setSubmitting] = useState(false)

  if (listingLoading) {
    return (
      <div className="container py-20 flex justify-center">
        <Loader2 className="h-8 w-8 animate-spin text-primary" />
      </div>
    )
  }

  if (!listing) {
    return (
      <div className="container py-16 text-center">
        <Home className="h-12 w-12 mx-auto text-muted-foreground/40 mb-4" />
        <p className="text-muted-foreground">Listing not found.</p>
        <Button variant="outline" className="mt-4" asChild>
          <Link href="/listings">Browse Listings</Link>
        </Button>
      </div>
    )
  }

  // Tier gate — Tier 0 buyers should have been redirected at ListingDetail
  const tier = user?.verificationTier ?? listing.viewerTier ?? 0
  if (tier < 1) {
    return (
      <div className="container py-16 max-w-lg mx-auto text-center space-y-4">
        <AlertCircle className="h-12 w-12 mx-auto text-amber-500" />
        <h2 className="text-xl font-bold">Identity verification required</h2>
        <p className="text-muted-foreground">
          Verify your identity (Tier 1) before making an offer. Tier 2 proof of funds
          must also be on file before your offer can be sent.
        </p>
        <Button asChild>
          <Link href={`/listings/${listingId}/qualify`}>Complete Verification</Link>
        </Button>
      </div>
    )
  }

  function validate() {
    const e: Record<string, string> = {}
    if (!offerPrice || inputToCents(offerPrice) < 10000) e.offerPrice = "Enter a valid offer price"
    if (!depositAmount || inputToCents(depositAmount) < 100) e.depositAmount = "Enter a deposit amount"
    if (financeType === "bonded" && inputToCents(bondAmount) < 100) e.bondAmount = "Enter the bond amount"
    if (!occupationDate) e.occupationDate = "Select an occupation date"
    if (suspensive.bondApproval && !suspensive.bondApprovalDate) e.bondApprovalDate = "Enter bond approval deadline"
    if (suspensive.saleOfProperty && !suspensive.salePropertyDate) e.salePropertyDate = "Enter sale deadline"
    if (suspensive.other && !suspensive.otherText.trim()) e.otherText = "Describe the condition"
    setErrors(e)
    return Object.keys(e).length === 0
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    if (!validate()) return
    setSubmitting(true)

    const sc: Record<string, any> = {}
    if (suspensive.bondApproval) sc.bondApproval = { deadline: suspensive.bondApprovalDate }
    if (suspensive.saleOfProperty) sc.saleOfProperty = { deadline: suspensive.salePropertyDate }
    if (suspensive.other) sc.other = { description: suspensive.otherText }

    try {
      const result = await submitOffer.mutateAsync({
        listingId: listingId!,
        data: {
          offerPrice: inputToCents(offerPrice),
          depositAmount: inputToCents(depositAmount),
          financeType,
          bondAmount: financeType === "bonded" ? inputToCents(bondAmount) : undefined,
          occupationDate,
          occupationalRent: occupationalRent ? inputToCents(occupationalRent) : undefined,
          suspensiveConditions: Object.keys(sc).length > 0 ? sc : undefined,
          fixturesList: fixturesList.trim() || undefined,
          has72HourClause: has72Hour,
          message: message.trim() || undefined,
        } as any,
      })
      toast({ title: "Offer submitted!", description: "The seller will be notified and has 48 hours to respond." })
      if (result.caseId) {
        setLocation(`/cases/${result.caseId}`)
      } else {
        setLocation("/buyer-dashboard")
      }
    } catch (err: any) {
      toast({ variant: "destructive", title: "Failed to submit offer", description: err?.message ?? "Please try again." })
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <div className="container py-8 max-w-2xl">
      <div className="mb-6">
        <Button variant="ghost" size="sm" className="px-2" asChild>
          <Link href={`/listings/${listingId}`}>
            <ChevronLeft className="h-4 w-4 mr-1" />Back to listing
          </Link>
        </Button>
      </div>

      {/* Property summary */}
      <Card className="mb-6 border-primary/20 bg-primary/5">
        <CardContent className="p-5 flex items-center gap-4">
          {listing.coverPhotoUrl ? (
            <img src={listing.coverPhotoUrl} className="h-16 w-24 rounded object-cover shrink-0" alt="" />
          ) : (
            <div className="h-16 w-24 rounded bg-muted flex items-center justify-center shrink-0">
              <Home className="h-6 w-6 text-muted-foreground/40" />
            </div>
          )}
          <div>
            <p className="font-bold text-lg">{listing.streetAddress ?? `${listing.suburb}, ${listing.city}`}</p>
            <p className="text-muted-foreground text-sm capitalize">
              {listing.propertyType?.replace("_", " ")} · Asking R {(listing.askingPrice / 100).toLocaleString("en-ZA")}
            </p>
          </div>
        </CardContent>
      </Card>

      <h1 className="text-2xl font-display font-bold mb-6">Make an Offer</h1>

      <form onSubmit={handleSubmit} className="space-y-8">
        {/* Offer price */}
        <Card>
          <CardHeader><CardTitle className="text-base">Offer Details</CardTitle></CardHeader>
          <CardContent className="space-y-5">
            <ZarInput id="offerPrice" label="Offer price" value={offerPrice} onChange={setOfferPrice} required
              hint={`Asking price: R ${(listing.askingPrice / 100).toLocaleString("en-ZA")}`} />
            {errors.offerPrice && <p className="text-xs text-destructive">{errors.offerPrice}</p>}

            <ZarInput id="depositAmount" label="Deposit amount" value={depositAmount} onChange={setDepositAmount} required
              hint="Payable to the conveyancing attorney on acceptance" />
            {errors.depositAmount && <p className="text-xs text-destructive">{errors.depositAmount}</p>}

            <div className="space-y-1.5">
              <Label>Finance type <span className="text-destructive">*</span></Label>
              <RadioGroup value={financeType} onValueChange={v => setFinanceType(v as any)} className="flex gap-6">
                <div className="flex items-center gap-2">
                  <RadioGroupItem value="cash" id="cash" />
                  <Label htmlFor="cash" className="cursor-pointer font-normal">Cash purchase</Label>
                </div>
                <div className="flex items-center gap-2">
                  <RadioGroupItem value="bonded" id="bonded" />
                  <Label htmlFor="bonded" className="cursor-pointer font-normal">Bond / mortgage</Label>
                </div>
              </RadioGroup>
            </div>

            {financeType === "bonded" && (
              <>
                <ZarInput id="bondAmount" label="Bond / loan amount" value={bondAmount} onChange={setBondAmount} required />
                {errors.bondAmount && <p className="text-xs text-destructive">{errors.bondAmount}</p>}
              </>
            )}
          </CardContent>
        </Card>

        {/* Occupation */}
        <Card>
          <CardHeader><CardTitle className="text-base">Occupation</CardTitle></CardHeader>
          <CardContent className="space-y-5">
            <div className="space-y-1.5">
              <Label htmlFor="occDate">Desired occupation date <span className="text-destructive">*</span></Label>
              <Input id="occDate" type="date" value={occupationDate} onChange={e => setOccupationDate(e.target.value)} />
              {errors.occupationDate && <p className="text-xs text-destructive">{errors.occupationDate}</p>}
            </div>
            <ZarInput id="occRent" label="Occupational rent (if occupying before registration)" value={occupationalRent} onChange={setOccupationalRent}
              hint="Monthly rent payable if you occupy before transfer is registered" />
          </CardContent>
        </Card>

        {/* Suspensive conditions */}
        <Card>
          <CardHeader>
            <CardTitle className="text-base flex items-center gap-2">
              Suspensive Conditions
              <span className="text-xs font-normal text-muted-foreground">(optional)</span>
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="flex items-start gap-3">
              <Checkbox id="sc-bond" checked={suspensive.bondApproval}
                onCheckedChange={v => setSuspensive(p => ({ ...p, bondApproval: !!v }))} />
              <div className="flex-1">
                <Label htmlFor="sc-bond" className="cursor-pointer font-normal">
                  Subject to bond approval
                </Label>
                {suspensive.bondApproval && (
                  <div className="mt-2 space-y-1">
                    <Label htmlFor="bondDate" className="text-xs text-muted-foreground">Bond approval deadline</Label>
                    <Input id="bondDate" type="date" value={suspensive.bondApprovalDate}
                      onChange={e => setSuspensive(p => ({ ...p, bondApprovalDate: e.target.value }))} />
                    {errors.bondApprovalDate && <p className="text-xs text-destructive">{errors.bondApprovalDate}</p>}
                  </div>
                )}
              </div>
            </div>

            <div className="flex items-start gap-3">
              <Checkbox id="sc-sale" checked={suspensive.saleOfProperty}
                onCheckedChange={v => setSuspensive(p => ({ ...p, saleOfProperty: !!v }))} />
              <div className="flex-1">
                <Label htmlFor="sc-sale" className="cursor-pointer font-normal">
                  Subject to sale of buyer's property
                </Label>
                {suspensive.saleOfProperty && (
                  <div className="mt-2 space-y-1">
                    <Label htmlFor="saleDate" className="text-xs text-muted-foreground">Sale deadline</Label>
                    <Input id="saleDate" type="date" value={suspensive.salePropertyDate}
                      onChange={e => setSuspensive(p => ({ ...p, salePropertyDate: e.target.value }))} />
                    {errors.salePropertyDate && <p className="text-xs text-destructive">{errors.salePropertyDate}</p>}
                  </div>
                )}
              </div>
            </div>

            <div className="flex items-start gap-3">
              <Checkbox id="sc-other" checked={suspensive.other}
                onCheckedChange={v => setSuspensive(p => ({ ...p, other: !!v }))} />
              <div className="flex-1">
                <Label htmlFor="sc-other" className="cursor-pointer font-normal">Other condition</Label>
                {suspensive.other && (
                  <div className="mt-2">
                    <Textarea placeholder="Describe the condition…" value={suspensive.otherText}
                      onChange={e => setSuspensive(p => ({ ...p, otherText: e.target.value }))} rows={3} />
                    {errors.otherText && <p className="text-xs text-destructive">{errors.otherText}</p>}
                  </div>
                )}
              </div>
            </div>
          </CardContent>
        </Card>

        {/* Fixtures & 72-hour */}
        <Card>
          <CardHeader><CardTitle className="text-base">Additional Terms</CardTitle></CardHeader>
          <CardContent className="space-y-5">
            <div className="space-y-1.5">
              <Label htmlFor="fixtures">Fixtures & exclusions notes</Label>
              <Textarea id="fixtures" placeholder="Items included / excluded from the sale…"
                value={fixturesList} onChange={e => setFixturesList(e.target.value)} rows={3} />
            </div>

            <div className="flex items-start gap-3 p-4 rounded-lg border">
              <Checkbox id="clause72" checked={has72Hour}
                onCheckedChange={v => setHas72Hour(!!v)} className="mt-0.5" />
              <div>
                <Label htmlFor="clause72" className="cursor-pointer font-normal">
                  Include 72-hour clause
                </Label>
                <p className="text-xs text-muted-foreground mt-1">
                  Allows the seller to continue marketing. If a better offer is received, you have 72 hours to waive suspensive conditions or withdraw.
                </p>
              </div>
            </div>
          </CardContent>
        </Card>

        {/* Message */}
        <Card>
          <CardHeader><CardTitle className="text-base">Message to Seller <span className="text-xs font-normal text-muted-foreground">(optional)</span></CardTitle></CardHeader>
          <CardContent>
            <Textarea placeholder="Introduce yourself or explain your offer…" value={message} onChange={e => setMessage(e.target.value)} rows={4} />
          </CardContent>
        </Card>

        <div className="flex flex-col gap-3 pb-8">
          <div className="flex items-start gap-2 text-xs text-muted-foreground p-3 rounded-lg bg-muted">
            <Info className="h-4 w-4 shrink-0 mt-0.5" />
            <span>
              Submitting this offer creates a legally binding Offer to Purchase once accepted and signed by both parties.
              Ensure you have spoken with your bank or bond originator before proceeding.
            </span>
          </div>
          <Button type="submit" size="lg" disabled={submitting} className="w-full">
            {submitting ? <><Loader2 className="mr-2 h-4 w-4 animate-spin" />Submitting…</> : "Submit Offer"}
          </Button>
          <Button type="button" variant="outline" asChild className="w-full">
            <Link href={`/listings/${listingId}`}>Cancel</Link>
          </Button>
        </div>
      </form>
    </div>
  )
}

export default function MakeOffer() {
  return (
    <PrivateRoute allowedRoles={["buyer", "admin"]}>
      <MakeOfferContent />
    </PrivateRoute>
  )
}
