import {
  Accordion, AccordionContent, AccordionItem, AccordionTrigger,
} from "@/components/ui/accordion"
import { InfoPage } from "./InfoPage"

const FAQS: Array<{ q: string; a: string }> = [
  {
    q: "Is it legal to sell my home without an estate agent in South Africa?",
    a: "Yes. Nothing in South African law requires an estate agent. The parts of a transfer that legally need professionals — conveyancing by a transfer attorney and registration at the Deeds Office — happen on every sale, with or without an agent, and the platform coordinates them for you.",
  },
  {
    q: "Who writes the Offer to Purchase?",
    a: "The platform generates a structured, legally binding Offer to Purchase from the buyer's terms — price, deposit, bond condition, occupational date and suspensive conditions — and both parties sign digitally. Counters keep all other terms unless they're changed.",
  },
  {
    q: "Why do buyers have to verify their identity?",
    a: "Three reasons: seller safety (no anonymous strangers get your address or walk through your home), POPIA compliance, and transaction quality — verified buyers with proof of funds waste far less of your time. Verification matches the buyer's ID document to a selfie.",
  },
  {
    q: "Who sees my home's exact location?",
    a: "Unverified browsers see only an approximate area (about a kilometre of blur). The exact address and the 3D tour unlock only for identity-verified buyers, every 3D tour viewing is logged with the viewer's name, and the tour itself is watermarked with their identity.",
  },
  {
    q: "How does the bond application work?",
    a: "One application fans out to multiple lenders at the same time. You watch each bank's progress — received, in assessment, credit check, valuation — and compare approved offers on interest rate and instalment before accepting one. Declines show reasons.",
  },
  {
    q: "Who appoints the attorneys — and why are there three?",
    a: "A bonded transfer involves up to three conveyancers: the seller appoints the transfer attorney (who moves ownership), the buyer's bank appoints the bond attorney (who registers the new bond), and the seller's bank appoints the cancellation attorney (who cancels the existing bond). All three sets lodge at the Deeds Office together. The platform tracks each leg on one case file, with automatic reminders.",
  },
  {
    q: "What does the 72-hour clause mean?",
    a: "If a sale is subject to conditions (like the buyer selling their own home) and a better offer arrives, the seller can invoke the 72-hour clause: the first buyer gets 72 hours to firm up their offer or step aside. The platform runs this process with full transparency to both buyers.",
  },
  {
    q: "What happens if my bond is declined?",
    a: "If every lender declines, the offer's suspensive bond condition fails and the transaction unwinds cleanly — the platform notifies everyone and releases the listing. You can also restructure (bigger deposit, lower price) and reapply.",
  },
  {
    q: "What does TransactaHome cost?",
    a: "Nothing during early access — listing, verification, offers, bond applications and the transfer cockpit are all free. Final pricing will be published before general launch; it will never be a percentage-based commission.",
  },
  {
    q: "Is my personal information safe?",
    a: "Identity documents are encrypted at rest and are never re-served through the app — they're write-only after verification. Access to addresses, tours and transaction details is tiered by verification level and role, and sensitive actions are audit-logged.",
  },
]

export default function Faq() {
  return (
    <InfoPage
      title="Frequently asked questions"
      subtitle="Selling and buying property directly, answered."
    >
      <Accordion type="single" collapsible className="w-full">
        {FAQS.map((f, i) => (
          <AccordionItem key={i} value={`q${i}`}>
            <AccordionTrigger className="text-left">{f.q}</AccordionTrigger>
            <AccordionContent className="text-muted-foreground leading-relaxed">
              {f.a}
            </AccordionContent>
          </AccordionItem>
        ))}
      </Accordion>
    </InfoPage>
  )
}
