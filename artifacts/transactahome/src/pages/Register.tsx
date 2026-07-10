import { useState } from "react"
import { useLocation } from "wouter"
import { zodResolver } from "@hookform/resolvers/zod"
import { useForm } from "react-hook-form"
import { z } from "zod"
import { Eye, EyeOff, Mail, Lock, User, Home, UserCheck, ChevronRight } from "lucide-react"
import { useRegister, RegisterInputRole } from "@workspace/api-client-react"
import { useAuth } from "@/hooks/use-auth"

import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { useToast } from "@/hooks/use-toast"
import { Checkbox } from "@/components/ui/checkbox"
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group"

const registerSchema = z.object({
  firstName: z.string().min(2, "First name is required"),
  lastName: z.string().min(2, "Last name is required"),
  email: z.string().email("Please enter a valid email address"),
  password: z.string().min(8, "Password must be at least 8 characters"),
  role: z.enum([RegisterInputRole.seller, RegisterInputRole.buyer]),
  popiaConsent: z.boolean().refine(val => val === true, {
    message: "You must agree to the POPIA consent to register"
  })
})

type RegisterFormValues = z.infer<typeof registerSchema>

export default function RegisterPage() {
  const [location, setLocation] = useLocation()
  const { refetchUser } = useAuth()
  const { toast } = useToast()
  
  // Extract role from query params if available
  const searchParams = new URLSearchParams(window.location.search)
  const defaultRole = searchParams.get('role') as RegisterInputRole || RegisterInputRole.seller

  const [step, setStep] = useState<1 | 2>(1)
  const [showPassword, setShowPassword] = useState(false)
  
  const registerMutation = useRegister()

  const form = useForm<RegisterFormValues>({
    resolver: zodResolver(registerSchema),
    defaultValues: {
      firstName: "",
      lastName: "",
      email: "",
      password: "",
      role: defaultRole,
      popiaConsent: false
    },
  })

  const { watch, setValue, trigger } = form
  const selectedRole = watch("role")

  const handleNextStep = async () => {
    const isRoleValid = await trigger("role")
    if (isRoleValid) {
      setStep(2)
    }
  }

  async function onSubmit(data: RegisterFormValues) {
    try {
      const response = await registerMutation.mutateAsync({ data })
      localStorage.setItem("transactahome_token", response.token)
      refetchUser()
      
      toast({
        title: "Registration successful",
        description: "Welcome to TransactaHome!",
      })
      
      if (data.role === 'seller') {
        setLocation('/dashboard')
      } else {
        setLocation('/buyer-dashboard')
      }
    } catch (error) {
      toast({
        variant: "destructive",
        title: "Registration failed",
        description: "An error occurred during registration. Please try again.",
      })
    }
  }

  return (
    <div className="container flex items-center justify-center min-h-[calc(100vh-4rem)] py-12">
      <Card className="w-full max-w-lg shadow-lg border-muted">
        <CardHeader className="space-y-2 text-center pb-8">
          <CardTitle className="text-3xl font-display font-bold tracking-tight text-primary">
            {step === 1 ? "Choose your path" : "Create your account"}
          </CardTitle>
          <CardDescription className="text-base">
            {step === 1 ? "Are you selling a property or looking to buy?" : "Join the modern way to transact property."}
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-6">
            
            {step === 1 && (
              <div className="space-y-6">
                <RadioGroup 
                  defaultValue={selectedRole}
                  onValueChange={(val) => setValue("role", val as RegisterInputRole)}
                  className="grid grid-cols-1 md:grid-cols-2 gap-4"
                >
                  <div>
                    <RadioGroupItem value="seller" id="role-seller" className="peer sr-only" />
                    <Label
                      htmlFor="role-seller"
                      className="flex flex-col items-center justify-between rounded-md border-2 border-muted bg-popover p-6 hover:bg-accent hover:text-accent-foreground peer-data-[state=checked]:border-primary [&:has([data-state=checked])]:border-primary cursor-pointer transition-all"
                    >
                      <Home className="mb-4 h-8 w-8 text-primary" />
                      <div className="font-semibold text-lg text-center mb-1">I am a Seller</div>
                      <p className="text-sm text-center text-muted-foreground font-normal">
                        I want to list my property and find buyers.
                      </p>
                    </Label>
                  </div>
                  <div>
                    <RadioGroupItem value="buyer" id="role-buyer" className="peer sr-only" />
                    <Label
                      htmlFor="role-buyer"
                      className="flex flex-col items-center justify-between rounded-md border-2 border-muted bg-popover p-6 hover:bg-accent hover:text-accent-foreground peer-data-[state=checked]:border-primary [&:has([data-state=checked])]:border-primary cursor-pointer transition-all"
                    >
                      <UserCheck className="mb-4 h-8 w-8 text-secondary" />
                      <div className="font-semibold text-lg text-center mb-1">I am a Buyer</div>
                      <p className="text-sm text-center text-muted-foreground font-normal">
                        I want to find and purchase a home.
                      </p>
                    </Label>
                  </div>
                </RadioGroup>

                <Button 
                  type="button" 
                  className="w-full" 
                  size="lg"
                  onClick={handleNextStep}
                >
                  Continue <ChevronRight className="ml-2 h-4 w-4" />
                </Button>
              </div>
            )}

            {step === 2 && (
              <div className="space-y-5 animate-in slide-in-from-right-4 fade-in duration-300">
                <div className="grid grid-cols-2 gap-4">
                  <div className="space-y-2">
                    <Label htmlFor="firstName">First Name</Label>
                    <div className="relative">
                      <User className="absolute left-3 top-3 h-4 w-4 text-muted-foreground" />
                      <Input
                        id="firstName"
                        placeholder="John"
                        className="pl-10"
                        {...form.register("firstName")}
                      />
                    </div>
                    {form.formState.errors.firstName && (
                      <p className="text-sm font-medium text-destructive">{form.formState.errors.firstName.message}</p>
                    )}
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="lastName">Last Name</Label>
                    <Input
                      id="lastName"
                      placeholder="Doe"
                      {...form.register("lastName")}
                    />
                    {form.formState.errors.lastName && (
                      <p className="text-sm font-medium text-destructive">{form.formState.errors.lastName.message}</p>
                    )}
                  </div>
                </div>

                <div className="space-y-2">
                  <Label htmlFor="email">Email</Label>
                  <div className="relative">
                    <Mail className="absolute left-3 top-3 h-4 w-4 text-muted-foreground" />
                    <Input
                      id="email"
                      type="email"
                      placeholder="john@example.com"
                      className="pl-10"
                      {...form.register("email")}
                    />
                  </div>
                  {form.formState.errors.email && (
                    <p className="text-sm font-medium text-destructive">{form.formState.errors.email.message}</p>
                  )}
                </div>
                
                <div className="space-y-2">
                  <Label htmlFor="password">Password</Label>
                  <div className="relative">
                    <Lock className="absolute left-3 top-3 h-4 w-4 text-muted-foreground" />
                    <Input
                      id="password"
                      type={showPassword ? "text" : "password"}
                      className="pl-10 pr-10"
                      {...form.register("password")}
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
                  {form.formState.errors.password && (
                    <p className="text-sm font-medium text-destructive">{form.formState.errors.password.message}</p>
                  )}
                </div>

                <div className="bg-muted/50 p-4 rounded-lg border border-border mt-6">
                  <div className="flex items-start space-x-3">
                    <Checkbox 
                      id="popiaConsent" 
                      className="mt-1 border-primary text-primary"
                      checked={watch("popiaConsent")}
                      onCheckedChange={(checked) => setValue("popiaConsent", checked === true)}
                    />
                    <div className="space-y-1 leading-none">
                      <Label htmlFor="popiaConsent" className="text-sm font-medium">
                        POPIA Consent & Privacy
                      </Label>
                      <p className="text-xs text-muted-foreground leading-relaxed">
                        I consent to TransactaHome processing my personal information in accordance with the Protection of Personal Information Act (POPIA). My details will only be shared with verified parties necessary for the transaction.
                      </p>
                    </div>
                  </div>
                  {form.formState.errors.popiaConsent && (
                    <p className="text-sm font-medium text-destructive mt-2 pl-7">{form.formState.errors.popiaConsent.message}</p>
                  )}
                </div>

                <div className="flex gap-4 pt-2">
                  <Button 
                    type="button" 
                    variant="outline" 
                    className="w-1/3"
                    onClick={() => setStep(1)}
                  >
                    Back
                  </Button>
                  <Button 
                    type="submit" 
                    className="w-2/3"
                    disabled={registerMutation.isPending}
                  >
                    {registerMutation.isPending ? "Creating Account..." : "Create Account"}
                  </Button>
                </div>
              </div>
            )}
          </form>
        </CardContent>
        <CardFooter className="flex flex-col items-center justify-center space-y-4 pt-4 border-t mt-4">
          <div className="text-sm text-muted-foreground text-center">
            Already have an account?{" "}
            <a href="/login" className="font-medium text-primary hover:underline">
              Sign in
            </a>
          </div>
        </CardFooter>
      </Card>
    </div>
  )
}
