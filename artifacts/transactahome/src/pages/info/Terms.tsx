import { InfoPage, InfoSection } from "./InfoPage"

export default function Terms() {
  return (
    <InfoPage title="Terms of Service" subtitle="Early-access terms — last updated December 2026.">
      <p className="text-sm rounded-md border border-amber-300 bg-amber-50 dark:bg-amber-950/30 dark:border-amber-800 p-3 text-amber-900 dark:text-amber-200">
        TransactaHome is in early access. These terms are a working draft and will be finalised
        with legal review before general launch. If anything here is unclear, contact us before
        relying on it.
      </p>

      <InfoSection title="1. What TransactaHome is — and is not">
        <p>
          TransactaHome is a technology platform that lets property owners list, market and
          transact their own properties, and lets verified buyers find, view and make offers on
          them. We provide workflow, document handling and communication tools.
        </p>
        <p>
          We are <strong>not</strong> an estate agency, a law firm, a bank or a financial services
          provider. Conveyancing is performed by independent transfer attorneys appointed by the
          seller; credit decisions are made by the lenders; registration happens at the Deeds
          Office. Information on the platform (including calculators and market insights) is
          general information, not legal, financial or valuation advice.
        </p>
      </InfoSection>

      <InfoSection title="2. Accounts and verification">
        <p>
          You must provide accurate information when registering and keep your credentials secure.
          Access to addresses, 3D tours, viewings and offers requires identity verification; you
          warrant that the documents you submit are your own and genuine. We may suspend accounts
          that provide false information or misuse the platform.
        </p>
      </InfoSection>

      <InfoSection title="3. Listings and offers">
        <p>
          Sellers are responsible for the accuracy of their listings and for having the right to
          sell the property. Offers to Purchase generated and signed on the platform are intended
          to be legally binding agreements between buyer and seller; read every term before
          signing. TransactaHome is not a party to the sale agreement.
        </p>
      </InfoSection>

      <InfoSection title="4. Fees">
        <p>
          The platform is free during early access. Any future fees will be published in advance
          and will not apply retroactively to transactions already in progress.
        </p>
      </InfoSection>

      <InfoSection title="5. Acceptable use">
        <p>
          No false listings, no harvesting of other users' information, no attempts to bypass
          verification or access controls, and no use of the platform for any unlawful purpose.
          Viewing logs and audit trails are kept for the protection of all parties.
        </p>
      </InfoSection>

      <InfoSection title="6. Liability">
        <p>
          To the maximum extent permitted by law — including the Consumer Protection Act where it
          applies — TransactaHome is not liable for losses arising from the conduct of buyers,
          sellers, attorneys, lenders or other third parties, or from decisions made in reliance
          on platform information. Nothing in these terms excludes liability that cannot lawfully
          be excluded.
        </p>
      </InfoSection>

      <InfoSection title="7. Changes and governing law">
        <p>
          We may update these terms as the product evolves; material changes will be announced on
          the platform. These terms are governed by the laws of the Republic of South Africa.
        </p>
      </InfoSection>
    </InfoPage>
  )
}
