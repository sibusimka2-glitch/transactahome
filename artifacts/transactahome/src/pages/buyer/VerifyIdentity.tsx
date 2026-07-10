import { useState } from "react";
import { Link, useLocation } from "wouter";
import { useAuth } from "@/hooks/use-auth";
import { useSubmitIdentityDocuments, IdentityDocumentInputDocumentType } from "@workspace/api-client-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { ShieldCheck, UploadCloud, CheckCircle2 } from "lucide-react";
import { useToast } from "@/hooks/use-toast";

export default function VerifyIdentity() {
  const { user, isAuthenticated, refetchUser } = useAuth();
  const [location, setLocation] = useLocation();
  const { toast } = useToast();
  
  const [step, setStep] = useState(1);
  const [docType, setDocType] = useState<IdentityDocumentInputDocumentType>("sa_id");
  const [docNumber, setDocNumber] = useState("");
  const [isUploading, setIsUploading] = useState(false);
  
  // In a real app we'd upload files and get keys, here we simulate it
  const submitDocMutation = useSubmitIdentityDocuments();

  if (!isAuthenticated) {
    setLocation('/login');
    return null;
  }

  const handleNext = () => {
    if (step === 1 && docType) {
      setStep(2);
    } else if (step === 2 && docNumber.length > 5) {
      setStep(3);
    }
  };

  const handleSubmit = async () => {
    setIsUploading(true);
    // Simulate upload delay
    setTimeout(async () => {
      try {
        await submitDocMutation.mutateAsync({
          data: {
            documentType: docType,
            documentNumber: docNumber,
            idFileKey: "simulated_id_key",
            selfieFileKey: "simulated_selfie_key"
          }
        });
        
        setIsUploading(false);
        setStep(4);
        refetchUser(); // Refresh to update tier status
        
      } catch (error) {
        setIsUploading(false);
        toast({
          variant: "destructive",
          title: "Verification failed",
          description: "There was an error submitting your documents."
        });
      }
    }, 1500);
  };

  return (
    <div className="container py-12 max-w-2xl">
      <div className="mb-8 text-center">
        <h1 className="text-3xl font-display font-bold text-foreground">Verify Your Identity</h1>
        <p className="text-muted-foreground mt-2">
          We need to verify who you are before you can view exact addresses or book viewings.
        </p>
      </div>

      <Card className="border-border shadow-md">
        <CardHeader className="bg-muted/30 border-b">
          <div className="flex items-center justify-between">
            <CardTitle className="text-lg">Verification Steps</CardTitle>
            <div className="text-sm font-medium text-muted-foreground">Step {step} of 3</div>
          </div>
          {/* Progress bar */}
          <div className="w-full bg-muted h-2 rounded-full mt-4 overflow-hidden">
            <div 
              className="bg-primary h-full transition-all duration-300" 
              style={{ width: `${(step / 4) * 100}%` }}
            />
          </div>
        </CardHeader>
        
        <CardContent className="p-6">
          {step === 1 && (
            <div className="space-y-6 animate-in fade-in slide-in-from-right-4">
              <div>
                <h3 className="font-semibold text-lg mb-4">What kind of ID do you have?</h3>
                <RadioGroup 
                  value={docType} 
                  onValueChange={(v) => setDocType(v as IdentityDocumentInputDocumentType)}
                  className="space-y-3"
                >
                  <div className="flex items-center space-x-2 border p-4 rounded-lg hover:bg-muted/50 cursor-pointer">
                    <RadioGroupItem value="sa_id" id="sa_id" />
                    <Label htmlFor="sa_id" className="flex-1 cursor-pointer font-medium">South African ID</Label>
                  </div>
                  <div className="flex items-center space-x-2 border p-4 rounded-lg hover:bg-muted/50 cursor-pointer">
                    <RadioGroupItem value="passport" id="passport" />
                    <Label htmlFor="passport" className="flex-1 cursor-pointer font-medium">Passport (Foreign Nationals)</Label>
                  </div>
                </RadioGroup>
              </div>
              <div className="bg-secondary/10 p-4 rounded-lg flex gap-3 text-secondary-foreground">
                <ShieldCheck className="h-5 w-5 text-secondary shrink-0" />
                <p className="text-sm">Your data is securely encrypted and processed in accordance with POPIA. We only use this to verify your identity.</p>
              </div>
              <Button className="w-full" onClick={handleNext} disabled={!docType}>Continue</Button>
            </div>
          )}

          {step === 2 && (
            <div className="space-y-6 animate-in fade-in slide-in-from-right-4">
              <div className="space-y-2">
                <Label htmlFor="docNumber">Enter your {docType === 'sa_id' ? 'ID Number' : 'Passport Number'}</Label>
                <Input 
                  id="docNumber" 
                  value={docNumber} 
                  onChange={(e) => setDocNumber(e.target.value)} 
                  placeholder={docType === 'sa_id' ? 'YYMMDDXXXXXXX' : 'A00000000'}
                  className="text-lg py-6"
                />
              </div>
              <div className="flex gap-3">
                <Button variant="outline" className="w-1/3" onClick={() => setStep(1)}>Back</Button>
                <Button className="w-2/3" onClick={handleNext} disabled={docNumber.length < 6}>Continue</Button>
              </div>
            </div>
          )}

          {step === 3 && (
            <div className="space-y-6 animate-in fade-in slide-in-from-right-4">
              <div className="space-y-4">
                <div className="border-2 border-dashed border-border rounded-lg p-8 text-center hover:bg-muted/30 transition-colors cursor-pointer">
                  <UploadCloud className="h-10 w-10 text-muted-foreground mx-auto mb-3" />
                  <h4 className="font-semibold mb-1">Upload ID Document</h4>
                  <p className="text-sm text-muted-foreground">Clear photo of your {docType === 'sa_id' ? 'ID card or book' : 'passport'}</p>
                </div>
                
                <div className="border-2 border-dashed border-border rounded-lg p-8 text-center hover:bg-muted/30 transition-colors cursor-pointer">
                  <UploadCloud className="h-10 w-10 text-muted-foreground mx-auto mb-3" />
                  <h4 className="font-semibold mb-1">Take a Selfie</h4>
                  <p className="text-sm text-muted-foreground">To match with your ID document</p>
                </div>
              </div>
              <div className="flex gap-3">
                <Button variant="outline" className="w-1/3" onClick={() => setStep(2)} disabled={isUploading}>Back</Button>
                <Button className="w-2/3" onClick={handleSubmit} disabled={isUploading}>
                  {isUploading ? "Submitting..." : "Submit for Verification"}
                </Button>
              </div>
            </div>
          )}

          {step === 4 && (
            <div className="text-center py-8 animate-in fade-in zoom-in-95">
              <div className="h-20 w-20 bg-primary/10 rounded-full flex items-center justify-center mx-auto mb-6">
                <CheckCircle2 className="h-10 w-10 text-primary" />
              </div>
              <h3 className="text-2xl font-bold font-display mb-2">Documents Submitted</h3>
              <p className="text-muted-foreground mb-8 max-w-md mx-auto">
                Thank you! Our automated system is reviewing your documents. This usually takes less than 2 minutes. We'll notify you once verified.
              </p>
              <Button asChild className="w-full max-w-sm">
                <Link href="/buyer-dashboard">Return to Dashboard</Link>
              </Button>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
