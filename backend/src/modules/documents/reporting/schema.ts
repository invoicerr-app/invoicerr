/**
 * The vocabulary the v2 reporting obligation format (`obligation-v2.ts`) shares with its validators:
 * the document types an obligation may cover, the transaction slices of its `scope`, and the
 * provenance gate every obligation, window and legal basis must pass.
 *
 * Reporting answers a different question from `transports/channel-policy/`: not "does this country
 * force a DELIVERY channel", but "does this country require the SELLER to declare the invoice's data
 * to its tax authority, whatever channel delivered it". The two are orthogonal facts about the same
 * invoice, which is why this lives next to (never inside) `transports/channel-policy/`.
 */
import { PolicyProvenance } from '../country-policy/schema';
import { ProvenanceMessages, provenanceProblem } from '../provenance';
import { PartyType } from '../country-identifiers/schema';

/**
 * The document TYPE this obligation applies to — a `descriptors/types.ts` id. A UNION, not a bare
 * `string`: a declaration obligation can legally extend to correction documents too
 * (modifying/cancelling invoices: NAV's own obligation did, back when this codebase shipped a
 * Hungarian provider), which this codebase models as a SEPARATE document type (`'credit-note'`).
 * Portugal populates it (`countries/data/pt.json`: Decreto-Lei n.º 198/2012 applies to
 * "documentos retificativos de fatura" as well).
 */
export const REPORTABLE_DOCUMENT_TYPES = ['invoice', 'credit-note'] as const;
export type ReportableDocumentType = (typeof REPORTABLE_DOCUMENT_TYPES)[number];

/**
 * The transaction category an obligation scopes to. CGI art. 289 E (B2B domestic, discharged by the
 * PDP transport) vs. art. 290 (B2C / export / intra-EU, the seller's own periodic declaration) vs.
 * art. 290 A (payment data) are three LEGALLY DIFFERENT obligations about the same invoice. Deliberately
 * four values, no `'all'` catch-all: a country whose law draws no such distinction (Portugal's
 * DL 198/2012) simply omits `scope.transactions`, which means every transaction of the covered types.
 */
export type ReportableTransactionScope = 'b2b-domestic' | 'b2c' | 'international' | 'payments';

const VALID_TRANSACTION_SCOPES: ReportableTransactionScope[] = [
  'b2b-domestic',
  'b2c',
  'international',
  'payments',
];

const VALID_PARTY_TYPES: PartyType[] = ['COMPANY', 'INDIVIDUAL'];

/**
 * Which invoices one `scope` entry covers, beyond the transaction category itself. Reuses the
 * `PartyType` vocabulary `transports/channel-policy/schema.ts` introduced for the seller-side channel
 * mandate, so a country file says "private buyer" the same way in both catalogs.
 *
 * Every field is optional and absent means "no restriction on this axis". This is deliberately not a
 * second, richer classifier: the seller's own signalling status (an option for
 * VAT on debits, a company size category) lives in the obligation's applicability windows and seller
 * conditions and in the classifier's own inputs, never duplicated per scope entry.
 */
export interface ReportingScopeEntry {
  transactions: ReportableTransactionScope;
  /** Which buyer types the entry covers, e.g. `["INDIVIDUAL"]` for a B2C declaration. */
  buyerType?: PartyType[];
  /** Whether the buyer must be established in the seller's own country or elsewhere. */
  buyerEstablishment?: 'domestic' | 'foreign';
  /** The tax union the buyer's country must belong to, from the shared tax-union table. */
  buyerTaxUnion?: 'EU' | 'GCC';
  /**
   * `true` means the buyer must be established in the same tax union as the seller (the union table in
   * `tax/tax-unions/`), `false` that it must not be. Absent means no restriction on this axis.
   */
  sameTaxUnion?: boolean;
  /**
   * Payment scope only: `true` means the declaration covers operations whose VAT is due on
   * collection, so it must not fire when the company opted for VAT on debits. Absent means the
   * legal text draws no condition on this axis.
   */
  vatOnCollection?: boolean;
  /**
   * `true` means operations exempt from VAT are outside the entry, as when a law carves exempt
   * operations out of a declaration. An invoice whose every rated line is at 0% is such an operation,
   * unless the seller is under the VAT franchise (a franchise is not an exemption of the operation,
   * see `classify.ts`). An invoice that mixes 0% and positive rates cannot be told apart from a
   * taxed sale with an out-of-scope disbursement, so it is never declared on a guess: the classifier
   * answers `undetermined`. Absent means the legal text draws no condition on this axis.
   */
  excludesExemptOperations?: boolean;
}

export class InvalidReportingObligationProvenanceError extends Error {}

const REPORTING_PROVENANCE_MESSAGES: ProvenanceMessages = {
  'no-kind': (context, label) =>
    `${context}: ${label} has no valid provenance (kind must be "legal" or "unverified") — a ` +
    'reporting obligation may never exist without saying where it came from.',
  'legal-incomplete': (context, label) =>
    `${context}: ${label} claims "legal" provenance but is missing sourceText and/or sourceCheckedAt.`,
  'unverified-no-note': (context, label) =>
    `${context}: ${label} is "unverified" but has no resolutionNote - an unverified one must ` +
    'say what would settle it.',
};

/**
 * `PolicyProvenance`'s own two-shape discipline (`legal` needs a citation, `unverified` needs a
 * resolution note, nothing else is valid), shared by every provenance an obligation carries.
 */
export function assertValidProvenance(
  provenance: PolicyProvenance | null | undefined,
  context: string,
  label: string,
): void {
  const problem = provenanceProblem(provenance);
  if (problem) {
    throw new InvalidReportingObligationProvenanceError(
      REPORTING_PROVENANCE_MESSAGES[problem](context, label),
    );
  }
}

/** The optional `scope.buyerType` list of one `scope` entry: non-empty, known party types only. */
function assertValidScopeBuyerType(
  buyerType: ReportingScopeEntry['buyerType'],
  context: string,
  label: string,
): void {
  if (buyerType === undefined) {
    return;
  }
  if (!Array.isArray(buyerType) || buyerType.length === 0) {
    throw new InvalidReportingObligationProvenanceError(
      `${context}: ${label} declares an empty "scope.buyerType" - omit it to ` +
        'leave the buyer type unrestricted.',
    );
  }
  const unknownType = buyerType.find((type) => !VALID_PARTY_TYPES.includes(type));
  if (unknownType) {
    throw new InvalidReportingObligationProvenanceError(
      `${context}: ${label} declares an unknown "scope.buyerType" party type ` +
        `"${unknownType}" (must be one of ${VALID_PARTY_TYPES.join(', ')}).`,
    );
  }
}

/**
 * One `scope` entry's own rules, applied by the v2 obligation validator (`obligation-v2.ts`).
 * `label` names the carrier in the message, e.g. `obligation "pt-at:invoice"`.
 */
export function assertValidReportingScopeEntry(
  entry: ReportingScopeEntry,
  context: string,
  label: string,
): void {
  if (!entry || !VALID_TRANSACTION_SCOPES.includes(entry.transactions)) {
    throw new InvalidReportingObligationProvenanceError(
      `${context}: ${label} has an unknown scope transaction category ` +
        `"${entry?.transactions}" (must be one of ${VALID_TRANSACTION_SCOPES.join(', ')}).`,
    );
  }
  assertValidScopeBuyerType(entry.buyerType, context, label);
  if (
    entry.buyerEstablishment !== undefined &&
    entry.buyerEstablishment !== 'domestic' &&
    entry.buyerEstablishment !== 'foreign'
  ) {
    throw new InvalidReportingObligationProvenanceError(
      `${context}: ${label} has an unknown "scope.buyerEstablishment" ` +
        `"${String(entry.buyerEstablishment)}" (must be "domestic" or "foreign").`,
    );
  }
  if (entry.buyerTaxUnion !== undefined && entry.buyerTaxUnion !== 'EU' && entry.buyerTaxUnion !== 'GCC') {
    throw new InvalidReportingObligationProvenanceError(
      `${context}: ${label} has an unknown "scope.buyerTaxUnion" "${String(entry.buyerTaxUnion)}" (must be "EU" or "GCC").`,
    );
  }
  if (entry.sameTaxUnion !== undefined && typeof entry.sameTaxUnion !== 'boolean') {
    throw new InvalidReportingObligationProvenanceError(
      `${context}: ${label} declares a non-boolean "scope.sameTaxUnion".`,
    );
  }
  if (entry.vatOnCollection !== undefined && typeof entry.vatOnCollection !== 'boolean') {
    throw new InvalidReportingObligationProvenanceError(
      `${context}: ${label} declares a non-boolean "scope.vatOnCollection".`,
    );
  }
  if (entry.excludesExemptOperations !== undefined && typeof entry.excludesExemptOperations !== 'boolean') {
    throw new InvalidReportingObligationProvenanceError(
      `${context}: ${label} declares a non-boolean "scope.excludesExemptOperations".`,
    );
  }
}
