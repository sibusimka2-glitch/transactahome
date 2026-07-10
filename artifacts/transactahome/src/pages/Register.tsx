import { useState } from "react"
import { useLocation } from "wouter"
import { zodResolver } from "@hookform/resolvers/zod"
import { useForm } from "react-hook-form"
import { z } from "zod"
import { Eye, EyeOff, Mail, Lock, User, Home, UserCheck, ChevronRight, Briefcase, Building2 } from "lucide-react"
import { useRegister } from "@workspace/api-client-react"
import { useAuth } from "@/hooks/use-auth"

import { Button } from "@/components/ui/button"
import { Card, CardContent, CardFooter, CardHeader, CardTitle, CardDescription } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { useToast } from "@/hooks/use-toast"
import { Checkbox } from "@/components/ui/checkbox"
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group"
import { cn } from "@/lib/utils"

// ─── Schema & types ───────────────────────────────────────────────────────────

const PROFESSIONAL_ROLES = ["transfer_attorney", "bond_attorney", "bond_originator"] as const
type ProfessionalRole = (typeof PROFESSIONAL_ROLES)[number]

// The step-1 grouping; "professional" expands into a sub-selection
type RoleGroup = "seller" | "buyer" | "professional"

const registerSchema = z.object({
  firstName: z.string().min(2, "First name is required"),
  lastName: z.string().min(2, "Last name is required"),
  email: z.string().email("Please enter a valid email address"),
  password: z.string().min(8, "Password must be at least 8 characters"),
  role: z.string().min(1, "Select a role"),
  firmName: z.string().optional(),
  popiaConsent: z.boolean().refine(val => val === true, {
    message: "You must agree to the POPIA consent to register",
  }),
})

type RegisterFormValues = z.infer<typeof registerSchema>

const PROFESSIONAL_ROLE_LABELS: Record<ProfessionalRole, string> = {
  transfer_attorney: "Transfer Attorney",
  bond_attorney: "Bond Attorney",
  bond_originator: "Bond Originator",
}

const PROFESSIONAL_ROLE_DESCRIPTIONS: Record<ProfessionalRole, string> = {
  transfer_attorney: "I handle property transfers at the Deeds Office.",
  bond_attorney: "I register mortgage bonds on behalf of banks.",
  bond_originator: "I originate home loans for buyers.",
}

function dashboardPath(role: string): string {
  if (role === "seller") return "/dashboard"
  if (role === "buyer") return "/buyer-dashboard"
  return "/pro-dashboard"
}

// ─── Component ────────────────────────────────────────────────────────────────

export default function RegisterPage() {
  const [, setLocation] = useLocation()
  const { refetchUser } = useAuth()
  const { toast } = useToast()

  const [step, setStep] = useState<1 | 2>(1)
  const [roleGroup, setRoleGroup] = useState<RoleGroup>("seller")
  const [professionalRole, setProfessionalRole] = useState<ProfessionalRole>("transfer_attorney")
  const [showProfSub, setShowProfSub] = useState(false)
  const [showPassword, setShowPassword] = useState(false)

  const registerMutation = useRegister()

  const form = useForm<RegisterFormValues>({
    resolver: zodResolver(registerSchema),
    defaultValues: { firstName: "", lastName: "", email: "", password: "", role: "seller", popiaConsent: false },
  })

  const { watch, setValue, trigger, handleSubmit, register: formRegister, formState: { errors } } = form

  function resolvedRole(): string {
    if (roleGroup === "professional") return professionalRole
    return roleGroup
  }

  function handleRoleGroupChange(group: RoleGroup) {
    setRoleGroup(group)
    if (group === "professional") {
      setShowProfSub(true)
      setValue("role", professionalRole)
    } else {
      setShowProfSub(false)
      setValue("role", group)
    }
  }

  async function handleNextStep() {
    setValue("role", resolvedRole())
    const isValid = await trigger("role")
    if (isValid) setStep(2)
  }

  async function onSubmit(data: RegisterFormValues) {
    try {
      const finalRole = resolvedRole()
      const response = await registerMutation.mutateAsync({
        data: {
          ...data,
          role: finalRole as any,
          firmName: PROFESSIONAL_ROLES.includes(finalRole as ProfessionalRole) ? data.firmName : undefined,
        } as any,
      })
      localStorage.setItem("transactahome_token", response.token)
      refetchUser()
      toast({ title: "Registration successful", description: "Welcome to TransactaHome!" })
      setLocation(dashboardPath(finalRole))
    } catch (error: any) {
      const msg = error?.data?.error ?? error?.message ?? "An error occurred during registration."
      toast({ variant: "destructive", title: "Registration failed", description: msg })
    }
  }

  const isProfessional = PROFESSIONAL_ROLES.includes(resolvedRole() as ProfessionalRole)

  return (
    <div className="container flex items-center justify-center min-h-[calc(100vh-4rem)] py-12">
      <Card className="w-full max-w-lg shadow-lg border-muted">
        <CardHeader className="space-y-2 text-center pb-8">
          <CardTitle className="text-3xl font-display font-bold tracking-tight text-primary">
            {step === 1 ? "Choose your path" : "Create your account"}
          </CardTitle>
          <CardDescription className="text-base">
            {step === 1
              ? "Are you buying, selling, or a property professional?"
              : "Join the modern way to transact property."}
          </CardDescription>
        </CardHeader>

        <CardContent>
          <form onSubmit={handleSubmit(onSubmit)} className="space-y-6">

            {/* ── Step 1: role selection ── */}
            {step === 1 && (
              <div className="space-y-5">
                <RadioGroup
                  value={roleGroup}
                  onValueChange={(val) => handleRoleGroupChange(val as RoleGroup)}
                  className="grid grid-cols-1 gap-3"
                >
                  {/* Seller */}
                  <div>
                    <RadioGroupItem value="seller" id="role-seller" className="peer sr-only" />
                    <Label
                      htmlFor="role-seller"
                      className="flex items-center gap-4 rounded-md border-2 border-muted bg-popover p-4 hover:bg-accent hover:text-accent-foreground peer-data-[state=checked]:border-primary [&:has([data-state=checked])]:border-primary cursor-pointer transition-all"
                    >
                      <Home className="h-6 w-6 text-primary shrink-0" />
                      <div>
                        <div className="font-semibold">I am a Seller</div>
                        <p className="text-sm text-muted-foreground font-normal">List my property and find buyers.</p>
                      </div>
                    </Label>
                  </div>

                  {/* Buyer */}
                  <div>
                    <RadioGroupItem value="buyer" id="role-buyer" className="peer sr-only" />
                    <Label
                      htmlFor="role-buyer"
                      className="flex items-center gap-4 rounded-md border-2 border-muted bg-popover p-4 hover:bg-accent hover:text-accent-foreground peer-data-[state=checked]:border-primary [&:has([data-state=checked])]:border-primary cursor-pointer transition-all"
                    >
                      <UserCheck className="h-6 w-6 text-secondary shrink-0" />
                      <div>
                        <div className="font-semibold">I am a Buyer</div>
                        <p className="text-sm text-muted-foreground font-normal">Find and purchase a home.</p>
                      </div>
                    </Label>
                  </div>

                  {/* Property Professional */}
                  <div>
                    <RadioGroupItem value="professional" id="role-professional" className="peer sr-only" />
                    <Label
                      htmlFor="role-professional"
                      className="flex items-center gap-4 rounded-md border-2 border-muted bg-popover p-4 hover:bg-accent hover:text-accent-foreground peer-data-[state=checked]:border-primary [&:has([data-state=checked])]:border-primary cursor-pointer transition-all"
                    >
                      <Briefcase className="h-6 w-6 text-purple-600 shrink-0" />
                      <div>
                        <div className="font-semibold">I am a Property Professional</div>
                        <p className="text-sm text-muted-foreground font-normal">Transfer attorney, bond attorney, or bond originator.</p>
                      </div>
                    </Label>
                  </div>
                </RadioGroup>

                {/* Professional sub-selection */}
                {roleGroup === "professional" && (
                  <div className="ml-4 space-y-2 animate-in slide-in-from-top-2 fade-in duration-200">
                    <p className="text-sm font-medium text-muted-foreground">Select your professional role:</p>
                    <RadioGroup
                      value={professionalRole}
                      onValueChange={(val) => {
                        const r = val as ProfessionalRole
                        setProfessionalRole(r)
                        setValue("role", r)
                      }}
                      className="space-y-2"
                    >
                      {PROFESSIONAL_ROLES.map(pr => (
                        <div key={pr}>
                          <RadioGroupItem value={pr} id={`prof-${pr}`} className="peer sr-only" />
                          <Label
                            htmlFor={`prof-${pr}`}
                            className="flex items-center gap-3 rounded border border-muted bg-muted/40 px-3 py-2.5 hover:bg-accent hover:text-accent-foreground peer-data-[state=checked]:border-purple-500 peer-data-[state=checked]:bg-purple-50/50 cursor-pointer transition-all"
                          >
                            <Building2 className="h-4 w-4 text-purple-500 shrink-0" />
                            <div>
                              <span className="font-medium text-sm">{PROFESSIONAL_ROLE_LABELS[pr]}</span>
                              <p className="text-xs text-muted-foreground">{PROFESSIONAL_ROLE_DESCRIPTIONS[pr]}</p>
                            </div>
                          </Label>
                        </div>
                      ))}
                    </RadioGroup>
                  </div>
                )}

                <Button type="button" className="w-full" size="lg" onClick={handleNextStep}>
                  Continue <ChevronRight className="ml-2 h-4 w-4" />
                </Button>
              </div>
            )}

            {/* ── Step 2: account details ── */}
            {step === 2 && (
              <div className="space-y-5 animate-in slide-in-from-right-4 fade-in duration-300">
                {/* Role badge recap */}
                <div className="flex items-center gap-2 p-2.5 bg-muted/50 rounded-md text-sm">
                  {isProfessional ? <Briefcase className="h-4 w-4 text-purple-600" /> : roleGroup === "seller" ? <Home className="h-4 w-4 text-primary" /> : <UserCheck className="h-4 w-4 text-secondary" />}
                  <span className="text-muted-foreground">Registering as:</span>
                  <span className="font-semibold capitalize">{isProfessional ? PROFESSIONAL_ROLE_LABELS[resolvedRole() as ProfessionalRole] : roleGroup}</span>
                </div>

                <div className="grid grid-cols-2 gap-4">
                  <div className="space-y-2">
                    <Label htmlFor="firstName">First Name</Label>
                    <div className="relative">
                      <User className="absolute left-3 top-3 h-4 w-4 text-muted-foreground" />
                      <Input id="firstName" placeholder="Jane" className="pl-10" {...formRegister("firstName")} />
                    </div>
                    {errors.firstName && <p className="text-sm font-medium text-destructive">{errors.firstName.message}</p>}
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="lastName">Last Name</Label>
                    <Input id="lastName" placeholder="Smith" {...formRegister("lastName")} />
                    {errors.lastName && <p className="text-sm font-medium text-destructive">{errors.lastName.message}</p>}
                  </div>
                </div>

                {/* Firm name — required for professionals */}
                {isProfessional && (
                  <div className="space-y-2">
                    <Label htmlFor="firmName">Firm / Practice Name <span className="text-destructive">*</span></Label>
                    <div className="relative">
                      <Building2 className="absolute left-3 top-3 h-4 w-4 text-muted-foreground" />
                      <Input id="firmName" placeholder="e.g. Smith Attorneys Inc." className="pl-10" {...formRegister("firmName")} />
                    </div>
                    {errors.firmName && <p className="text-sm font-medium text-destructive">{errors.firmName.message}</p>}
                    <p className="text-xs text-muted-foreground">Your firm name will be visible to clients on cases you are party to.</p>
                  </div>
                )}

                <div className="space-y-2">
                  <Label htmlFor="email">Email</Label>
                  <div className="relative">
                    <Mail className="absolute left-3 top-3 h-4 w-4 text-muted-foreground" />
                    <Input id="email" type="email" placeholder="jane@example.com" className="pl-10" {...formRegister("email")} />
                  </div>
                  {errors.email && <p className="text-sm font-medium text-destructive">{errors.email.message}</p>}
                </div>

                <div className="space-y-2">
                  <Label htmlFor="password">Password</Label>
                  <div className="relative">
                    <Lock className="absolute left-3 top-3 h-4 w-4 text-muted-foreground" />
                    <Input
                      id="password"
                      type={showPassword ? "text" : "password"}
                      className="pl-10 pr-10"
                      {...formRegister("password")}
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword(!showPassword)}
                      className="absolute right-3 top-3 text-muted-foreground hover:text-foreground focus:outline-none"
                      tabIndex={-1}
                    >
                      {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                    </button>
                  </div>
                  {errors.password && <p className="text-sm font-medium text-destructive">{errors.password.message}</p>}
                </div>

                <div className="bg-muted/50 p-4 rounded-lg border border-border">
                  <div className="flex items-start space-x-3">
                    <Checkbox
                      id="popiaConsent"
                      className="mt-1 border-primary text-primary"
                      checked={watch("popiaConsent")}
                      onCheckedChange={(checked) => setValue("popiaConsent", checked === true)}
                    />
                    <div className="space-y-1 leading-none">
                      <Label htmlFor="popiaConsent" className="text-sm font-medium">POPIA Consent & Privacy</Label>
                      <p className="text-xs text-muted-foreground leading-relaxed">
                        I consent to TransactaHome processing my personal information in accordance with the Protection of Personal Information Act (POPIA). My details will only be shared with verified parties necessary for the transaction.
                      </p>
                    </div>
                  </div>
                  {errors.popiaConsent && (
                    <p className="text-sm font-medium text-destructive mt-2 pl-7">{errors.popiaConsent.message}</p>
                  )}
                </div>

                <div className="flex gap-4 pt-2">
                  <Button type="button" variant="outline" className="w-1/3" onClick={() => setStep(1)}>Back</Button>
                  <Button type="submit" className="w-2/3" disabled={registerMutation.isPending}>
                    {registerMutation.isPending ? "Creating Account…" : "Create Account"}
                  </Button>
                </div>
              </div>
            )}
          </form>
        </CardContent>

        <CardFooter className="flex flex-col items-center justify-center space-y-4 pt-4 border-t mt-4">
          <div className="text-sm text-muted-foreground text-center">
            Already have an account?{" "}
            <a href="/login" className="font-medium text-primary hover:underline">Sign in</a>
          </div>
        </CardFooter>
      </Card>
    </div>
  )
}
