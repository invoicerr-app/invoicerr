/**
 * The codes a country's national e-invoice format requires where EN 16931 has none of its own: the
 * code that explains why a line carries no VAT, the seller's tax regime, and the recipient code used
 * when the buyer has no delivery channel on file. Every code carries the source that defines it.
 */
import {
  assertValidPolicyProvenance,
  InvalidPolicyProvenanceError,
  PolicyProvenance,
} from '../country-policy/schema';
import { TaxScheme } from '../tax/types';

const TAX_SCHEMES: readonly TaxScheme[] = ['STANDARD', 'FRANCHISE_BASE', 'EXEMPT'];

/** What selects an exemption code for an untaxed line. A code without `appliesTo` is declared as
 *  accepted by the format but nothing in an invoice can select it yet. */
export interface ExemptionCodeSelector {
  /** The exemption reason the tax engine resolved for the line (a VATEX code). */
  exemptionReasons?: string[];
  /** The seller's own tax scheme, for a line the engine left untaxed without a VATEX reason. */
  sellerTaxSchemes?: TaxScheme[];
  /** A `vatRates` entry id the seller picked for the line. */
  vatRateIds?: string[];
}

/** A management data entry (FatturaPA's `AltriDatiGestionali`) a line carrying the code must hold. */
export interface LineManagementDataFact {
  /** The entry's type, carried as `TipoDato`. */
  type: string;
  /** Only a line whose resolved exemption reason is one of these carries the entry. */
  exemptionReasons: string[];
  provenance: PolicyProvenance;
  notes?: string;
}

export interface LegalReferenceSuccessor {
  /** ISO date (YYYY-MM-DD). */
  from: string;
  legalReference: string;
  provenance: PolicyProvenance;
}

export interface ExemptionCodeFact {
  code: string;
  /** The legal basis printed next to the code on the document. */
  legalReference: string;
  /** Replaces `legalReference` on a document dated `from` or later. */
  successor?: LegalReferenceSuccessor;
  appliesTo?: ExemptionCodeSelector;
  lineManagementData?: LineManagementDataFact[];
  provenance: PolicyProvenance;
  notes?: string;
}

export interface TaxRegimeCodeFact {
  taxScheme: TaxScheme;
  code: string;
  provenance: PolicyProvenance;
  notes?: string;
}

export interface RecipientCodesFact {
  /** The buyer is reached by certified e-mail, or through no known channel. */
  withoutCode: string;
  /** The buyer is established abroad. */
  establishedAbroad: string;
  provenance: PolicyProvenance;
  notes?: string;
}

/** Which sellers a stamp-duty rule binds. Same selector shape as an exemption code's `appliesTo`. */
export interface StampDutySelector {
  sellerTaxSchemes?: TaxScheme[];
}

/**
 * A fixed stamp duty declared in the invoice's own XML because the document carries no VAT
 * (FatturaPA's `DatiBollo`). Every number the builder needs (the amount, the threshold it applies
 * from, and the sellers it binds) is declared here, never in a country branch (issue #774).
 */
export interface StampDutyFact {
  /** The `BolloVirtuale` value the format requires when the duty is due. */
  bolloVirtuale: 'SI';
  /** The duty, in the document currency, for one document. */
  amount: number;
  /** Due only when the amounts carrying one of `naturaCodes` EXCEED this amount, taken together. */
  threshold: number;
  /** The zero-VAT reason codes whose amounts count towards the threshold. Any other code owes nothing. */
  naturaCodes: string[];
  appliesTo: StampDutySelector;
  /** The legal basis printed next to the declaration. */
  legalReference: string;
  provenance: PolicyProvenance;
  notes?: string;
}

export interface CountryEinvoiceCodesFile {
  /** ISO 3166-1 alpha-2, uppercase, must match the file's own name (`countries/data/all.ts` checks it). */
  countryCode: string;
  exemptionCodes: ExemptionCodeFact[];
  taxRegimeCodes: TaxRegimeCodeFact[];
  recipientCodes: RecipientCodesFact;
  /** Absent when the country's format declares no stamp duty at all. */
  stampDuty?: StampDutyFact;
  notes?: string;
}

export class InvalidEinvoiceCodesError extends InvalidPolicyProvenanceError {}

function assertCode(value: unknown, label: string, context: string): void {
  if (typeof value !== 'string' || !value.trim()) {
    throw new InvalidEinvoiceCodesError(`${context}: ${label} must be a non-empty string.`);
  }
}

function assertUnique(values: string[], label: string, context: string): void {
  const duplicate = values.find((value, index) => values.indexOf(value) !== index);
  if (duplicate !== undefined) {
    throw new InvalidEinvoiceCodesError(`${context}: ${label} "${duplicate}" is declared twice.`);
  }
}

function assertTaxScheme(value: unknown, context: string): void {
  if (!TAX_SCHEMES.includes(value as TaxScheme)) {
    throw new InvalidEinvoiceCodesError(
      `${context}: "${String(value)}" is not one of ${TAX_SCHEMES.join(', ')}.`,
    );
  }
}

function assertValidSelector(fact: ExemptionCodeFact, context: string): void {
  const selector = fact.appliesTo;
  if (!selector) return;
  const values = [
    ...(selector.exemptionReasons ?? []),
    ...(selector.sellerTaxSchemes ?? []),
    ...(selector.vatRateIds ?? []),
  ];
  if (values.length === 0) {
    throw new InvalidEinvoiceCodesError(`${context}: exemption code "${fact.code}" has an empty appliesTo.`);
  }
  for (const scheme of selector.sellerTaxSchemes ?? []) assertTaxScheme(scheme, `${context} ${fact.code}`);
}

function assertValidSuccessor(fact: ExemptionCodeFact, context: string): void {
  const successor = fact.successor;
  if (!successor) return;
  const label = `exemption code "${fact.code}" successor`;
  if (Number.isNaN(Date.parse(successor.from)) || !/^\d{4}-\d{2}-\d{2}$/.test(successor.from))
    throw new InvalidEinvoiceCodesError(`${context}: ${label}.from must be an ISO date.`);
  assertCode(successor.legalReference, `${label}.legalReference`, context);
  assertValidPolicyProvenance(successor.provenance, `${context} ${label}`, 'a legal reference');
}

function assertValidLineManagementData(fact: ExemptionCodeFact, context: string): void {
  for (const entry of fact.lineManagementData ?? []) {
    assertCode(entry.type, `exemption code "${fact.code}" lineManagementData type`, context);
    const reasons = entry.exemptionReasons ?? [];
    if (reasons.length === 0)
      throw new InvalidEinvoiceCodesError(
        `${context}: exemption code "${fact.code}" lineManagementData "${entry.type}" names no exemption reason.`,
      );
    const selected = fact.appliesTo?.exemptionReasons ?? [];
    const foreign = reasons.find((reason) => !selected.includes(reason));
    if (foreign !== undefined)
      throw new InvalidEinvoiceCodesError(
        `${context}: exemption code "${fact.code}" lineManagementData "${entry.type}" names "${foreign}", ` +
          'which does not select this code.',
      );
    assertValidPolicyProvenance(
      entry.provenance,
      `${context} exemption code "${fact.code}" lineManagementData "${entry.type}"`,
      'a line management data entry',
    );
  }
}

/** Every selector value may point at one code only, or the code a line gets would depend on file order. */
function assertSelectorsDisjoint(facts: ExemptionCodeFact[], context: string): void {
  for (const key of ['exemptionReasons', 'sellerTaxSchemes', 'vatRateIds'] as const) {
    assertUnique(
      facts.flatMap((fact) => fact.appliesTo?.[key] ?? []),
      `appliesTo.${key} value`,
      context,
    );
  }
}

export function assertValidEinvoiceCodes(file: CountryEinvoiceCodesFile, context: string): void {
  if (!Array.isArray(file.exemptionCodes) || !Array.isArray(file.taxRegimeCodes)) {
    throw new InvalidEinvoiceCodesError(`${context}: declares no exemptionCodes or taxRegimeCodes array.`);
  }
  for (const fact of file.exemptionCodes) {
    assertCode(fact.code, 'an exemption code', context);
    assertCode(fact.legalReference, `exemption code "${fact.code}" legalReference`, context);
    assertValidSuccessor(fact, context);
    assertValidSelector(fact, context);
    assertValidLineManagementData(fact, context);
    assertValidPolicyProvenance(
      fact.provenance,
      `${context} exemption code "${fact.code}"`,
      'an exemption code',
    );
  }
  assertUnique(
    file.exemptionCodes.map((fact) => fact.code),
    'exemption code',
    context,
  );
  assertSelectorsDisjoint(file.exemptionCodes, context);

  for (const fact of file.taxRegimeCodes) {
    assertTaxScheme(fact.taxScheme, `${context} taxRegimeCodes`);
    assertCode(fact.code, 'a tax regime code', context);
    assertValidPolicyProvenance(fact.provenance, `${context} tax regime "${fact.code}"`, 'a tax regime code');
  }
  assertUnique(
    file.taxRegimeCodes.map((fact) => fact.taxScheme),
    'tax scheme',
    context,
  );
  if (!file.taxRegimeCodes.some((fact) => fact.taxScheme === 'STANDARD')) {
    throw new InvalidEinvoiceCodesError(`${context}: declares no tax regime code for the STANDARD scheme.`);
  }

  const recipient = file.recipientCodes;
  if (!recipient) throw new InvalidEinvoiceCodesError(`${context}: declares no recipientCodes.`);
  assertCode(recipient.withoutCode, 'recipientCodes.withoutCode', context);
  assertCode(recipient.establishedAbroad, 'recipientCodes.establishedAbroad', context);
  assertValidPolicyProvenance(recipient.provenance, `${context} recipientCodes`, 'a recipient code');

  if (file.stampDuty) {
    assertValidStampDuty(
      file.stampDuty,
      file.exemptionCodes.map((fact) => fact.code),
      context,
    );
  }
}

function assertValidStampDuty(stampDuty: StampDutyFact, knownCodes: string[], context: string): void {
  if (stampDuty.bolloVirtuale !== 'SI')
    throw new InvalidEinvoiceCodesError(
      `${context}: stampDuty.bolloVirtuale must be "SI", the format declares no other value.`,
    );
  if (!Number.isFinite(stampDuty.amount) || stampDuty.amount <= 0)
    throw new InvalidEinvoiceCodesError(`${context}: stampDuty.amount must be a positive number.`);
  if (!Number.isFinite(stampDuty.threshold) || stampDuty.threshold < 0)
    throw new InvalidEinvoiceCodesError(`${context}: stampDuty.threshold must be zero or a positive number.`);
  assertCode(stampDuty.legalReference, 'stampDuty.legalReference', context);
  const codes = stampDuty.naturaCodes ?? [];
  if (codes.length === 0)
    throw new InvalidEinvoiceCodesError(`${context}: stampDuty.naturaCodes must name at least one code.`);
  const unknown = codes.find((code) => !knownCodes.includes(code));
  if (unknown !== undefined)
    throw new InvalidEinvoiceCodesError(
      `${context}: stampDuty.naturaCodes names "${unknown}", which is not an exemption code of this file.`,
    );
  assertUnique(codes, 'stampDuty.naturaCodes value', context);
  const schemes = stampDuty.appliesTo?.sellerTaxSchemes ?? [];
  if (schemes.length === 0)
    throw new InvalidEinvoiceCodesError(
      `${context}: stampDuty.appliesTo.sellerTaxSchemes must name at least one scheme.`,
    );
  for (const scheme of schemes) assertTaxScheme(scheme, `${context} stampDuty`);
  assertUnique(schemes, 'stampDuty.appliesTo.sellerTaxSchemes value', context);
  assertValidPolicyProvenance(stampDuty.provenance, `${context} stampDuty`, 'a stamp duty');
}
