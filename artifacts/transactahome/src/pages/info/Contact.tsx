import { useState } from "react"
import { Loader2, MailCheck } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { InfoPage } from "./InfoPage"

export default function Contact() {
  const [form, setForm] = useState({ name: "", email: "", subject: "", message: "" })
  const [state, setState] = useState<"idle" | "sending" | "sent" | "error">("idle")
  const [error, setError] = useState<string | null>(null)

  const set = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
    setForm(f => ({ ...f, [k]: e.target.value }))

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    setState("sending")
    setError(null)
    try {
      const res = await fetch("/api/contact", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(form),
      })
      if (!res.ok) {
        const body = await res.json().catch(() => ({}))
        throw new Error(body.error ?? "Something went wrong — please try again.")
      }
      setState("sent")
    } catch (err) {
      setState("error")
      setError(err instanceof Error ? err.message : "Something went wrong — please try again.")
    }
  }

  return (
    <InfoPage
      title="Contact us"
      subtitle="Questions about selling, buying, or partnering with TransactaHome? Send us a message."
    >
      <Card>
        <CardContent className="pt-6">
          {state === "sent" ? (
            <div className="flex flex-col items-center text-center py-8 gap-3">
              <MailCheck className="h-10 w-10 text-primary" />
              <h3 className="font-semibold text-lg">Message received</h3>
              <p className="text-sm text-muted-foreground max-w-sm">
                Thanks, {form.name.split(" ")[0] || "there"} — your message is in our queue and
                we'll reply to {form.email}.
              </p>
            </div>
          ) : (
            <form onSubmit={submit} className="space-y-4">
              <div className="grid md:grid-cols-2 gap-4">
                <div className="space-y-1.5">
                  <Label htmlFor="c-name">Your name</Label>
                  <Input id="c-name" required maxLength={120} value={form.name} onChange={set("name")} />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="c-email">Email</Label>
                  <Input id="c-email" type="email" required maxLength={254} value={form.email} onChange={set("email")} />
                </div>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="c-subject">Subject</Label>
                <Input id="c-subject" required maxLength={200} value={form.subject} onChange={set("subject")} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="c-message">Message</Label>
                <Textarea id="c-message" required maxLength={5000} rows={6} value={form.message} onChange={set("message")} />
              </div>
              {error && <p className="text-sm text-destructive">{error}</p>}
              <Button type="submit" disabled={state === "sending"}>
                {state === "sending" && <Loader2 className="h-4 w-4 mr-2 animate-spin" />}
                Send message
              </Button>
            </form>
          )}
        </CardContent>
      </Card>
      <p className="text-sm text-muted-foreground">
        Attorneys, lenders and municipalities interested in partnering: mention your organisation
        in the subject line and we'll route it to the right person.
      </p>
    </InfoPage>
  )
}
