export interface IdentifierEntry {
  scheme: string;
  value: string;
}

export class EditCompanyDto {
  description?: string;
  foundedAt?: Date;
  name: string;
  currency: import('../../../../prisma/generated/prisma/client').Currency;
  exemptVat?: boolean;
  /** Where this seller's intra-Community distance sales to consumers are taxed — "ORIGIN" or
   *  "DESTINATION"; see Company.distanceSalesRegime's own schema.prisma comment for the two articles
   *  and for why there is no default. Null/empty clears it back to "never declared", which blocks a
   *  cross-border B2C sale of goods inside the EU (by name) until it is declared again — the same
   *  "clearing it blocks sending" semantics `invoiceTransportId` below already has. Validated in
   *  `company.service.ts#editCompanyInfo` before it is ever written: an unrecognized value is refused
   *  there rather than stored and silently ignored at send time. */
  distanceSalesRegime?: string | null;
  /** The Member State of identification (ISO 3166-1 alpha-2) of this seller's non-Union One-Stop-Shop
   *  registration, or null/empty when it is not registered; see Company.nonUnionOssMemberState's own
   *  schema.prisma comment. Validated in `company.service.ts#pickCompanyInput`: a code outside the
   *  scheme's union is refused rather than stored. */
  nonUnionOssMemberState?: string | null;
  address?: string;
  addressLine2?: string;
  postalCode?: string;
  city?: string;
  state?: string;
  country: string;
  countryCode?: string;
  // Per-recipient document language ("langue du document par destinataire") — the FALLBACK for a client with
  // no `Client.language` of its own; see Company.language's own schema.prisma comment and
  // documents/rendering/language/resolve-recipient-language.ts for the resolution order. Free-text,
  // never validated here — same reasoning as `EditClientsDto.language`.
  language?: string | null;
  /** BCP 47 locale the PDF writes amounts and dates in (`en-US`); see Company.documentLocale's own
   *  schema.prisma comment. Null or empty clears it back to the plain rendering. */
  documentLocale?: string | null;
  phone?: string;
  email?: string;
  /** BT-84 (Payment account identifier) — see Company.iban's own schema.prisma comment. Null/absent
   *  clears it; never validated/fabricated here, the vendored XRechnung Schematron is the real gate. */
  iban?: string | null;
  // A document type's format is not the company's to set: it comes from the country's data file, and
  // `editCompanyInfo` allow-lists columns so the frozen running series can never be written through
  // this DTO.
  identifiers?: IdentifierEntry[];
  /** Legal form and company-law values, see `documents/company-law/company-law.ts#normalizeCompanyLawDetails`.
   *  Null clears them; absent leaves them untouched. */
  companyLaw?: unknown;
  /** Which registered document transport (documents/transports/transport-registry.ts) the invoice
   *  "send" action uses — e.g. "email". Null/empty clears the choice, which blocks sending until a
   *  new one is chosen; see Company.invoiceTransportId's own comment in schema.prisma. */
  invoiceTransportId?: string | null;
  /** Which registered payment provider (documents/payments/payment-provider-registry.ts) the client
   *  portal's "Pay" link opens a checkout session against. Null/empty falls back to "stripe" — see
   *  Company.paymentProviderId's own comment in schema.prisma for why this one degrades silently
   *  rather than blocking, unlike invoiceTransportId right above. Written by its OWN small selector
   *  on the Payments settings screen (payments.settings.tsx), not the big company-info form — but
   *  through this SAME allow-listed endpoint, the same way invoiceTransportId already is. */
  paymentProviderId?: string | null;
  /** Opts the company INTO multi-currency consolidation — null/absent keeps
   *  every aggregate grouped by currency, unchanged; see Company.referenceCurrency's own comment. */
  referenceCurrency?: string | null;
  /** The approval-threshold gate on "send"; see
   *  Company.approvalThresholdMinor's own schema.prisma comment and documents/approval/approval-gate.ts.
   *  MINOR units. `null` (not `undefined`) is how the settings screen explicitly clears it back to
   *  "no approval required, ever" — `undefined` would be dropped by `...rest` and leave the existing
   *  value untouched, which a blanked-out input must NOT do. */
  approvalThresholdMinor?: number | null;
  /** Gates the daily reminder sweep (`reminders/reminder-sweep-runner.ts`) — see
   *  Company.remindersEnabled's own schema.prisma comment. Off by default; a company left untouched
   *  stays invisible to the sweep. */
  remindersEnabled?: boolean;
  /** "invoiced" or "cashed" - see Company.revenueBasis's own schema.prisma comment and
   *  `revenue-basis/resolve-revenue-basis.ts` for the per-country default this overrides. Null/empty
   *  clears it back to that computed default; validated in `company.service.ts#editCompanyInfo`. */
  revenueBasis?: string | null;
  /** "monthly" or "quarterly" - see Company.revenuePeriod's own schema.prisma comment. Null/empty
   *  clears it back to the "monthly" default. */
  revenuePeriod?: string | null;
  /** Default due date for new quotes/invoices: a day count (0-365) and "net" or "endOfMonth". Null/empty
   *  clears it back to "no default"; validated in `payment-terms/resolve-payment-terms.ts`. */
  quoteDueDays?: number | null;
  quoteDueMode?: string | null;
  invoiceDueDays?: number | null;
  invoiceDueMode?: string | null;
  /** Values for the attributes the company's country declares in its `companyProfile` section, e.g.
   *  `{ "sizeCategory": "SME" }`. A key set to null or "" is cleared; `null` clears them all. An
   *  attribute or value the country does not declare is refused with a 400. */
  reportingProfile?: Record<string, string | null> | null;
}
