import { useState } from "react"
import { useLocation } from "wouter"
import { zodResolver } from "@hookform/resolvers/zod"
import { useForm } from "react-hook-form"
import { z } from "zod"
import { Eye, EyeOff, Mail, Lock, User, Phone } from "lucide-react"
import { useRegister } from "@workspace/api-client-react"
import { useAuth } from "@/hooks/use-auth"

import { Button } from "@/components/ui/button"
import { Card, CardContent, CardFooter, CardHeader, CardTitle, CardDescription } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { useToast } from "@/hooks/use-toast"
import { Checkbox } from "@/components/ui/checkbox"

// ─── Schema ────────────────────────────────────────────────────────────────────

const registerSchema = z.object({
  firstName: z.string().min(2, "First name must be at least 2 characters"),
  lastName: z.string().min(2, "Last name must be at least 2 characters"),
  email: z.string().email("Please enter a valid email address"),
  phone: z.string().optional(),
  password: z.string().min(8, "Password must be at least 8 characters"),
  popiaConsent: z.boolean().refine(v => v === true, {
    message: "You must agree to the POPIA consent to register",
  }),
})

type RegisterFormValues = z.infer<typeof registerSchema>

type RegistrationError = {
  data?: {
    code?: string
    error?: string
  }
  message?: string
}

export function getRegistrationErrorMessage(error: RegistrationError) {
  return error.data?.code === "REGISTRATION_RETRYABLE"
    ? "Your account was not created. You can safely try signing up again."
    : error.data?.error ?? error.message ?? "An error occurred during registration."
}

// ─── Component ─────────────────────────────────────────────────────────────────

export default function RegisterPage() {
  const [, setLocation] = useLocation()
  const { refetchUser } = useAuth()
  const { toast } = useToast()
  const [showPassword, setShowPassword] = useState(false)

  const registerMutation = useRegister()

  const {
    register,
    handleSubmit,
    watch,
    setValue,
    formState: { errors },
  } = useForm<RegisterFormValues>({
    resolver: zodResolver(registerSchema),
    defaultValues: { firstName: "", lastName: "", email: "", phone: "", password: "", popiaConsent: false },
  })

  async function onSubmit(data: RegisterFormValues) {
    try {
      const response = await registerMutation.mutateAsync({
        data: {
          firstName: data.firstName,
          lastName: data.lastName,
          email: data.email,
          phone: data.phone || undefined,
          password: data.password,
          popiaConsent: true,
        } as any,
      })
      localStorage.setItem("transactahome_token", response.token)
      refetchUser()
      toast({ title: "Welcome to TransactaHome!", description: "Your account is ready." })
      setLocation("/dashboard")
    } catch (error: any) {
      const msg = getRegistrationErrorMessage(error)
      toast({ variant: "destructive", title: "Registration failed", description: msg })
    }
  }

  return (
    <div className="container flex items-center justify-center min-h-[calc(100vh-4rem)] py-12">
      <Card className="w-full max-w-md shadow-lg border-muted">
        <CardHeader className="space-y-2 text-center pb-6">
          <CardTitle className="text-3xl font-display font-bold tracking-tight text-primary">
            Create your account
          </CardTitle>
          <CardDescription className="text-base">
            One account to buy and sell property. No role needed — you can list, browse, and offer from day one.
          </CardDescription>
        </CardHeader>

        <CardContent>
          <form onSubmit={handleSubmit(onSubmit)} className="space-y-4">
            <div className="grid grid-cols-2 gap-4">
              <div className="space-y-2">
                <Label htmlFor="firstName">First name</Label>
                <div className="relative">
                  <User className="absolute left-3 top-3 h-4 w-4 text-muted-foreground" />
                  <Input id="firstName" placeholder="Jane" className="pl-10" {...register("firstName")} />
                </div>
                {errors.firstName && <p className="text-sm font-medium text-destructive">{errors.firstName.message}</p>}
              </div>
              <div className="space-y-2">
                <Label htmlFor="lastName">Last name</Label>
                <Input id="lastName" placeholder="Smith" {...register("lastName")} />
                {errors.lastName && <p className="text-sm font-medium text-destructive">{errors.lastName.message}</p>}
              </div>
            </div>

            <div className="space-y-2">
              <Label htmlFor="email">Email address</Label>
              <div className="relative">
                <Mail className="absolute left-3 top-3 h-4 w-4 text-muted-foreground" />
                <Input id="email" type="email" placeholder="jane@example.com" className="pl-10" {...register("email")} />
              </div>
              {errors.email && <p className="text-sm font-medium text-destructive">{errors.email.message}</p>}
            </div>

            <div className="space-y-2">
              <Label htmlFor="phone">
                Phone number <span className="text-muted-foreground font-normal text-xs">(optional)</span>
              </Label>
              <div className="relative">
                <Phone className="absolute left-3 top-3 h-4 w-4 text-muted-foreground" />
                <Input id="phone" type="tel" placeholder="+27 82 123 4567" className="pl-10" {...register("phone")} />
              </div>
            </div>

            <div className="space-y-2">
              <Label htmlFor="password">Password</Label>
              <div className="relative">
                <Lock className="absolute left-3 top-3 h-4 w-4 text-muted-foreground" />
                <Input
                  id="password"
                  type={showPassword ? "text" : "password"}
                  className="pl-10 pr-10"
                  {...register("password")}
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
                  className="mt-1 border-primary"
                  checked={watch("popiaConsent")}
                  onCheckedChange={(checked) => setValue("popiaConsent", checked === true)}
                />
                <div className="space-y-1">
                  <Label htmlFor="popiaConsent" className="text-sm font-medium">POPIA consent &amp; privacy</Label>
                  <p className="text-xs text-muted-foreground leading-relaxed">
                    I consent to TransactaHome processing my personal information in accordance with the Protection of Personal Information Act (POPIA). My details will only be shared with verified parties necessary for the transaction.
                  </p>
                </div>
              </div>
              {errors.popiaConsent && (
                <p className="text-sm font-medium text-destructive mt-2 pl-7">{errors.popiaConsent.message}</p>
              )}
            </div>

            <Button type="submit" className="w-full" size="lg" disabled={registerMutation.isPending}>
              {registerMutation.isPending ? "Creating account…" : "Create account"}
            </Button>
          </form>
        </CardContent>

        <CardFooter className="flex flex-col items-center justify-center pt-4 border-t mt-2">
          <p className="text-sm text-muted-foreground">
            Already have an account?{" "}
            <a href="/login" className="font-medium text-primary hover:underline">Sign in</a>
          </p>
          <p className="text-xs text-muted-foreground mt-3 text-center">
            Property professionals (attorneys, bond originators) can add professional capabilities after sign-up from their profile.
          </p>
        </CardFooter>
      </Card>
    </div>
  )
}
