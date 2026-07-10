import { useState, useEffect } from "react"
import { useAuth } from "@/hooks/use-auth"
import { PrivateRoute } from "@/components/auth/PrivateRoute"
import { useUpdateProfile } from "@workspace/api-client-react"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Badge } from "@/components/ui/badge"
import { useToast } from "@/hooks/use-toast"
import { User, ShieldCheck, Loader2, CheckCircle2, Briefcase } from "lucide-react"
import { Link } from "wouter"

const CAP_LABELS: Record<string, { label: string; color: string }> = {
  buyer:              { label: "Buyer",              color: "bg-blue-50 text-blue-700 border-blue-200" },
  seller:             { label: "Seller",             color: "bg-green-50 text-green-700 border-green-200" },
  transfer_attorney:  { label: "Transfer Attorney",  color: "bg-purple-50 text-purple-700 border-purple-200" },
  bond_attorney:      { label: "Bond Attorney",      color: "bg-indigo-50 text-indigo-700 border-indigo-200" },
  bond_originator:    { label: "Bond Originator",    color: "bg-violet-50 text-violet-700 border-violet-200" },
}

function ProfileContent() {
  const { user, isAuthenticated, refetchUser } = useAuth()
  const { toast } = useToast()
  const updateProfile = useUpdateProfile()

  const [firstName, setFirstName] = useState(user?.firstName ?? "")
  const [lastName, setLastName] = useState(user?.lastName ?? "")
  const [phone, setPhone] = useState(user?.phone ?? "")
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    if (user) {
      setFirstName(user.firstName ?? "")
      setLastName(user.lastName ?? "")
      setPhone(user.phone ?? "")
    }
  }, [user?.id])

  async function handleSave() {
    if (!firstName.trim() || !lastName.trim()) {
      toast({ variant: "destructive", title: "Name fields are required" })
      return
    }
    setSaving(true)
    try {
      await updateProfile.mutateAsync({
        data: { firstName: firstName.trim(), lastName: lastName.trim(), phone: phone.trim() || undefined }
      })
      refetchUser()
      toast({ title: "Profile updated" })
    } catch {
      toast({ variant: "destructive", title: "Could not update profile" })
    } finally {
      setSaving(false)
    }
  }

  const caps: string[] = user?.capabilities ?? ["buyer"]
  const tier = user?.verificationTier ?? 0

  return (
    <div className="container py-8 max-w-2xl space-y-6">
      <div>
        <h1 className="text-3xl font-display font-bold flex items-center gap-3">
          <User className="h-7 w-7 text-primary" />
          Profile &amp; Settings
        </h1>
        <p className="text-muted-foreground mt-1">Manage your account details and verification.</p>
      </div>

      {/* Personal info */}
      <Card>
        <CardHeader>
          <CardTitle>Personal information</CardTitle>
          <CardDescription>Update your name and contact details.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <Label htmlFor="firstName">First name</Label>
              <Input id="firstName" value={firstName} onChange={e => setFirstName(e.target.value)} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="lastName">Last name</Label>
              <Input id="lastName" value={lastName} onChange={e => setLastName(e.target.value)} />
            </div>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="email">Email address</Label>
            <Input id="email" type="email" value={user?.email ?? ""} disabled className="bg-muted/50" />
            <p className="text-xs text-muted-foreground">Email cannot be changed.</p>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="phone">Phone number</Label>
            <Input id="phone" type="tel" value={phone} onChange={e => setPhone(e.target.value)} placeholder="+27 82 000 0000" />
          </div>
          <Button onClick={handleSave} disabled={saving}>
            {saving ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
            Save changes
          </Button>
        </CardContent>
      </Card>

      {/* Capabilities */}
      <Card>
        <CardHeader>
          <CardTitle>Capabilities</CardTitle>
          <CardDescription>The roles you're authorised to perform on TransactaHome.</CardDescription>
        </CardHeader>
        <CardContent>
          <div className="flex flex-wrap gap-2">
            {caps.map(cap => {
              const cfg = CAP_LABELS[cap] ?? { label: cap, color: "bg-muted text-muted-foreground" }
              return (
                <span key={cap} className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-semibold border ${cfg.color}`}>
                  <CheckCircle2 className="h-3 w-3" />
                  {cfg.label}
                </span>
              )
            })}
          </div>
        </CardContent>
      </Card>

      {/* Verification */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <ShieldCheck className="h-5 w-5 text-primary" />
            Identity verification
          </CardTitle>
          <CardDescription>Verify your identity to unlock full platform features.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          <div className="flex items-center justify-between p-3 rounded-lg border">
            <div>
              <p className="font-medium text-sm">Tier 1 — Identity</p>
              <p className="text-xs text-muted-foreground">View addresses and book viewings</p>
            </div>
            {tier >= 1 ? (
              <span className="text-xs font-semibold text-green-700 bg-green-50 px-2 py-1 rounded-full">Verified</span>
            ) : (
              <Button size="sm" asChild><Link href="/verify-identity">Verify Now</Link></Button>
            )}
          </div>
          <div className="flex items-center justify-between p-3 rounded-lg border">
            <div>
              <p className="font-medium text-sm">Tier 2 — Proof of funds</p>
              <p className="text-xs text-muted-foreground">Make offers on properties</p>
            </div>
            {tier >= 2 ? (
              <span className="text-xs font-semibold text-green-700 bg-green-50 px-2 py-1 rounded-full">Verified</span>
            ) : (
              <Button size="sm" variant="outline" asChild><Link href="/verify-funds">Upload Proof</Link></Button>
            )}
          </div>
        </CardContent>
      </Card>
    </div>
  )
}

export default function ProfilePage() {
  return (
    <PrivateRoute>
      <ProfileContent />
    </PrivateRoute>
  )
}
