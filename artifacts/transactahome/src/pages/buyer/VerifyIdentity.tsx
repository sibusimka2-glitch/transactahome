import { useState, useEffect, useRef } from "react";
import { Link, useLocation } from "wouter";
import { useAuth } from "@/hooks/use-auth";
import { useSubmitIdentityDocuments, IdentityDocumentInputDocumentType } from "@workspace/api-client-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { ShieldCheck, UploadCloud, CheckCircle2, Loader2 } from "lucide-react";
import { useToast } from "@/hooks/use-toast";

export default function VerifyIdentity() {
  const { user, isAuthenticated, refetchUser } = useAuth();
  const [, setLocation] = useLocation();
  const { toast } = useToast();

  const [step, setStep] = useState(1);
  const [docType, setDocType] = useState<IdentityDocumentInputDocumentType>("sa_id");
  const [docNumber, setDocNumber] = useState("");
  const [isUploading, setIsUploading] = useState(false);

  // Polling state
  const [polling, setPolling] = useState(false);
  const [tierUpgraded, setTierUpgraded] = useState(false);
  const pollRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const pollCount = useRef(0);

  const submitDocMutation = useSubmitIdentityDocuments();

  // Redirect if not authenticated
  useEffect(() => {
    if (!isAuthenticated) { setLocation("/login"); }
  }, [isAuthenticated]);

  // Reactive: detect tier upgrade while polling
  useEffect(() => {
    if (polling && (user?.verificationTier ?? 0) >= 1) {
      setTierUpgraded(true);
      setPolling(false);
      if (pollRef.current) clearInterval(pollRef.current);
    }
  }, [user?.verificationTier, polling]);

  // Interval runner: poll every 3 s while active
  useEffect(() => {
    if (!polling) return;
    pollCount.current = 0;
    pollRef.current = setInterval(() => {
      pollCount.current += 1;
      refetchUser(); // updates user in AuthContext → triggers tier-watch effect above
      if (pollCount.current >= 20) {
        setPolling(false);
        clearInterval(pollRef.current!);
      }
    }, 3000);
    return () => { if (pollRef.current) clearInterval(pollRef.current); };
  }, [polling, refetchUser]);

  const handleNext = () => {
    if (step === 1 && docType) setStep(2);
    else if (step === 2 && docNumber.length > 5) setStep(3);
  };

  const handleSubmit = async () => {
    setIsUploading(true);
    try {
      await submitDocMutation.mutateAsync({
        data: {
          documentType: docType,
          documentNumber: docNumber,
          idFileKey: "simulated_id_key",
          selfieFileKey: "simulated_selfie_key",
        },
      });
      setIsUploading(false);
      setStep(4);
      pollCount.current = 0;
      setPolling(true); // begin polling for tier upgrade
    } catch {
      setIsUploading(false);
      toast({
        variant: "destructive",
        title: "Verification failed",
        description: "There was an error submitting your documents.",
      });
    }
  };

  return (
    <div className="container py-12 max-w-2xl">
      <div className="mb-8 text-center">
        <h1 className="text-3xl font-display font-bold">Verify Your Identity</h1>
        <p className="text-muted-foreground mt-2">
          We need to verify who you are before you can view exact addresses or book viewings.
        </p>
      </div>

      <Card className="border-border shadow-md">
        <CardHeader className="bg-muted/30 border-b">
          <div className="flex items-center justify-between">
            <CardTitle className="text-lg">Verification Steps</CardTitle>
            <div className="text-sm font-medium text-muted-foreground">Step {Math.min(step, 3)} of 3</div>
          </div>
          <div className="w-full bg-muted h-2 rounded-full mt-4 overflow-hidden">
            <div
              className="bg-primary h-full transition-all duration-500"
              style={{ width: `${(Math.min(step, 4) / 4) * 100}%` }}
            />
          </div>
        </CardHeader>

        <CardContent className="p-6">
          {/* Step 1: Document type */}
          {step === 1 && (
            <div className="space-y-6 animate-in fade-in slide-in-from-right-4">
              <h3 className="font-semibold text-lg">What kind of ID do you have?</h3>
              <RadioGroup value={docType} onValueChange={(v) => setDocType(v as IdentityDocumentInputDocumentType)} className="space-y-3">
                <label className="flex items-center gap-3 border p-4 rounded-lg hover:bg-muted/50 cursor-pointer">
                  <RadioGroupItem value="sa_id" id="sa_id" />
                  <Label htmlFor="sa_id" className="cursor-pointer font-medium flex-1">South African ID</Label>
                </label>
                <label className="flex items-center gap-3 border p-4 rounded-lg hover:bg-muted/50 cursor-pointer">
                  <RadioGroupItem value="passport" id="passport" />
                  <Label htmlFor="passport" className="cursor-pointer font-medium flex-1">Passport (Foreign Nationals)</Label>
                </label>
              </RadioGroup>
              <div className="bg-secondary/10 p-4 rounded-lg flex gap-3">
                <ShieldCheck className="h-5 w-5 text-secondary shrink-0 mt-0.5" />
                <p className="text-sm">Your data is securely encrypted and processed in accordance with POPIA.</p>
              </div>
              <Button className="w-full" onClick={handleNext}>Continue</Button>
            </div>
          )}

          {/* Step 2: ID number */}
          {step === 2 && (
            <div className="space-y-6 animate-in fade-in slide-in-from-right-4">
              <div className="space-y-2">
                <Label htmlFor="docNumber">
                  Enter your {docType === "sa_id" ? "ID Number" : "Passport Number"}
                </Label>
                <Input
                  id="docNumber"
                  value={docNumber}
                  onChange={e => setDocNumber(e.target.value)}
                  placeholder={docType === "sa_id" ? "YYMMDDXXXXXXX" : "A00000000"}
                  className="text-lg py-6"
                />
              </div>
              <div className="flex gap-3">
                <Button variant="outline" className="w-1/3" onClick={() => setStep(1)}>Back</Button>
                <Button className="w-2/3" onClick={handleNext} disabled={docNumber.length < 6}>Continue</Button>
              </div>
            </div>
          )}

          {/* Step 3: Upload docs */}
          {step === 3 && (
            <div className="space-y-6 animate-in fade-in slide-in-from-right-4">
              <div className="space-y-4">
                <div className="border-2 border-dashed border-border rounded-lg p-8 text-center hover:bg-muted/30 transition-colors">
                  <UploadCloud className="h-10 w-10 text-muted-foreground mx-auto mb-3" />
                  <h4 className="font-semibold mb-1">Upload ID Document</h4>
                  <p className="text-sm text-muted-foreground">
                    Clear photo of your {docType === "sa_id" ? "ID card or book" : "passport"}
                  </p>
                </div>
                <div className="border-2 border-dashed border-border rounded-lg p-8 text-center hover:bg-muted/30 transition-colors">
                  <UploadCloud className="h-10 w-10 text-muted-foreground mx-auto mb-3" />
                  <h4 className="font-semibold mb-1">Take a Selfie</h4>
                  <p className="text-sm text-muted-foreground">To match with your ID document</p>
                </div>
              </div>
              <div className="flex gap-3">
                <Button variant="outline" className="w-1/3" onClick={() => setStep(2)} disabled={isUploading}>Back</Button>
                <Button className="w-2/3" onClick={handleSubmit} disabled={isUploading}>
                  {isUploading ? <><Loader2 className="mr-2 h-4 w-4 animate-spin" />Submitting…</> : "Submit for Verification"}
                </Button>
              </div>
            </div>
          )}

          {/* Step 4: Submitted — poll for upgrade */}
          {step === 4 && (
            <div className="text-center py-8 animate-in fade-in zoom-in-95 space-y-6">
              {tierUpgraded ? (
                <>
                  <div className="h-20 w-20 bg-green-100 rounded-full flex items-center justify-center mx-auto">
                    <CheckCircle2 className="h-10 w-10 text-green-600" />
                  </div>
                  <div>
                    <h3 className="text-2xl font-bold font-display mb-2">Identity Verified!</h3>
                    <p className="text-muted-foreground max-w-sm mx-auto">
                      You're now Tier 1 verified. You can see exact addresses and book viewings on any listing.
                    </p>
                  </div>
                  <div className="flex flex-col gap-3 max-w-sm mx-auto">
                    <Button asChild className="w-full">
                      <Link href="/listings">Browse properties</Link>
                    </Button>
                    <Button variant="outline" asChild className="w-full">
                      <Link href="/buyer-dashboard">Go to dashboard</Link>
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
                  <div>
                    <h3 className="text-2xl font-bold font-display mb-2">Documents Submitted</h3>
                    <p className="text-muted-foreground mb-1 max-w-md mx-auto">
                      {polling
                        ? "Verifying your identity… This usually takes less than 30 seconds."
                        : "Your documents are under review. We'll notify you once verified."}
                    </p>
                    {polling && (
                      <p className="text-xs text-muted-foreground">This page will update automatically.</p>
                    )}
                  </div>
                  {!polling && (
                    <Button asChild className="w-full max-w-sm">
                      <Link href="/buyer-dashboard">Return to Dashboard</Link>
                    </Button>
                  )}
                </>
              )}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
