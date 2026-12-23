import { InfoPage, InfoSection } from "./InfoPage"

export default function Privacy() {
  return (
    <InfoPage
      title="Privacy Policy & POPIA"
      subtitle="How TransactaHome handles personal information — last updated December 2026."
    >
      <p className="text-sm rounded-md border border-amber-300 bg-amber-50 dark:bg-amber-950/30 dark:border-amber-800 p-3 text-amber-900 dark:text-amber-200">
        Working draft for early access, to be finalised with legal review before general launch.
        It describes how the platform actually works today.
      </p>

      <InfoSection title="What we collect">
        <p>
          Account details (name, email, phone), identity verification documents (ID/passport and
          selfie), proof-of-funds documents for buyers, property and listing information including
          photos and tour videos, transaction documents, and messages sent through the platform.
        </p>
      </InfoSection>

      <InfoSection title="Why we collect it (POPIA purpose)">
        <p>
          To verify who you are before you access other people's homes and personal information;
          to generate and manage legally binding sale documents; to run bond applications with
          lenders you choose to apply to; to coordinate the transfer with the attorneys on your
          transaction; and to meet legal obligations such as FICA. We do not sell personal
          information.
        </p>
      </InfoSection>

      <InfoSection title="How it's protected">
        <p>
          Identity and proof-of-funds documents are <strong>encrypted at rest</strong> and become
          write-only after verification — the application will not re-serve them for download.
          Exact addresses and 3D tours are visible only to identity-verified users; everyone else
          sees an approximate location. Every 3D tour viewing is logged, and the tour itself is
          watermarked with the viewer's identity. Sensitive transaction actions are audit-logged.
        </p>
      </InfoSection>

      <InfoSection title="Who it's shared with">
        <p>
          Only the parties to your transaction, in the role they play: the seller sees verified
          buyer details on offers; lenders receive the bond application you submit; the transfer
          attorney receives the documents the transfer legally requires. Each role sees only what
          that role needs.
        </p>
      </InfoSection>

      <InfoSection title="Retention and your rights">
        <p>
          Transaction records are retained as required by FICA and conveyancing practice; identity
          documents are retained only as long as verification and legal obligations require. Under
          POPIA you may request access to, correction of, or deletion of your personal information
          (subject to legal retention duties) by contacting us. You may also complain to the
          Information Regulator of South Africa.
        </p>
      </InfoSection>

      <InfoSection title="Information Officer">
        <p>
          An Information Officer will be registered with the Information Regulator before general
          launch; during early access, use the contact page for all privacy requests and we will
          respond as POPIA requires.
        </p>
      </InfoSection>
    </InfoPage>
  )
}
