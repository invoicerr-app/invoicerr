/**
 * The descriptor → EN 16931 semantic model bridge — the ONE place a document instance's data,
 * ALREADY-COMPUTED totals (`totals/compute-totals.ts`), and the seller/buyer party facts turn into
 * the JSON object `@e-invoice-eu/core`'s `InvoiceService.generate()` consumes to produce either
 * syntax (CII or UBL — see `../cii-provider.ts` / `../ubl-provider.ts`, the only two callers).
 *
 * REPRISE, adapted, of the equivalent block in `invoice-rendering.service.ts#buildEInvoice` (git tag
 * `avant-refonte-documents`) — NOT a verbatim copy: that method fed a much richer, now-removed Prisma
 * shape (per-line VAT CATEGORY already resolved by a cross-border tax engine that no longer exists,
 * document-level discount, delivery address, credit-note correction links, negative-price lines
 * folded into allowances...). None of that exists in today's generic document model
 * (`descriptors/invoice.descriptor.ts` — see its own header, "The line shape — written FROM France,
 * for now") — so every simplification below is either a direct consequence of what the descriptor
 * genuinely models today, or is called out explicitly as a limitation, never silently guessed.
 *
 * ## What is verified, empirically, not just asserted
 *
 * The exact minimal field set below was validated by hand against `@e-invoice-eu/core`'s own runtime
 * (its `generate()` throws on a missing MANDATORY field before producing any XML) AND against the
 * real vendored EN 16931 Schematron (`../vendored/validate-schematron.ts`) before this file was
 * written — see the master proof test, `../providers.spec.ts`, which is the same check, kept, not a
 * throwaway. Nothing here claims a field is "required" or "optional" from memory of the old code
 * alone; the old code's OWN richer model included fields (document-level `cac:PaymentMeans`,
 * `cbc:BuyerReference`, seller `cac:Contact`) that turned out, on inspection of the vendored
 * Schematron, to be entirely OPTIONAL at the base EN 16931 layer (only Peppol BIS / XRechnung deltas
 * — neither branched here, see `format-registry.ts`'s own header — make some of them
 * mandatory). They are omitted here rather than carried over out of habit.
 *
 * ## BT/BG map (numbers cited so a reviewer can check this against the standard, not this comment)
 *
 *  - BT-1  Invoice number              → `cbc:ID`                          (the instance's `displayNumber`)
 *  - BT-2  Issue date                  → `cbc:IssueDate`
 *  - BT-3  Invoice type code           → `cbc:InvoiceTypeCode` = '380' (Commercial invoice), or '381'
 *    (Credit note) when `input.creditNote` is set (issue #472). Never inferred from amounts or from a
 *    document's data: only the caller that KNOWS it is building a credit note
 *    (`../credit-note-source.ts`) sets it. For UBL, `@e-invoice-eu/core` turns a '381' document into a
 *    genuine `<CreditNote>` root (`CreditNoteTypeCode`, `CreditNoteLine`, `CreditedQuantity`) - the
 *    UBL 2.1 credit-note schema EN 16931's UBL binding maps BT-3 381 to; CII keeps its one
 *    `CrossIndustryInvoice` root and carries 381 in `ram:TypeCode`. Amounts stay POSITIVE: in EN 16931
 *    the type code, not the sign, is what makes a document a credit note.
 *  - BG-3  Preceding invoice reference → `cac:BillingReference/cac:InvoiceDocumentReference`
 *    (`cbc:ID` BT-25, `cbc:IssueDate` BT-26) - the corrected invoice's own number and issue date, set
 *    only for a credit note (`input.creditNote.correctedInvoice`). CGI art. 289, I, 5 is why it is not
 *    optional in practice for a French seller: a correcting document must refer to the initial
 *    invoice "de façon spécifique et non équivoque" (see `countries/data/fr.json (section "policy")`).
 *  - BT-5  Invoice currency code       → `cbc:DocumentCurrencyCode`        (`totals.currency`)
 *  - BT-9  Payment due date            → `cbc:PaymentDueDate` — OMITTED. No `dueDate` is threaded
 *    into this bridge's input today: adding it is a one-line change once a caller has a reason to
 *    (BT-9 is optional at the base layer, so this is a completeness gap, never a validity one).
 *  - BT-22 Invoice note / BG-1         → `cbc:Note`                        (the document's own `notes`
 *    field, verbatim, FOLLOWED by one entry per country-mandated mention the seller's country
 *    requires. Resolved by `../../mentions/invoice-
 *    notes.ts#resolveInvoiceNotes` against `sellerCountryCode` (below) and the document's own
 *    `issueDate` — NEVER `new Date()`, so a re-generated export of an old invoice still carries the
 *    rate that was in force when it was ISSUED, not the one in force today (`mentions/schema.ts`'s
 *    own header on why). Each mention is encoded `#CODE#text` (`toUblNote`) so BT-21 (the UNTDID 4451
 *    subject code — PMT/PMD/AAB for France) survives both syntaxes: UBL keeps it as the note's own
 *    prefix, and CII's `splitCiiIncludedNotes` (below) recovers it into a genuine `ram:SubjectCode`.
 *    A seller in a country with no mentions file gets exactly what this bridge always emitted:
 *    `input.notes` alone, or nothing at all.)
 *  - BT-23 Business process type       → `cbc:ProfileID`                   set ONLY when a country's
 *    content requirement (`../../content-requirements/`) is active for `sellerCountryCode` at this
 *    invoice's own `issueDate` — `business-process.ts#resolveFrenchBusinessProcessCode`. Absent
 *    entirely for every other seller, exactly the pre-existing behaviour (no `cbc:ProfileID` key at
 *    all — `@e-invoice-eu/core` fills its own default, unrelated to BT-23). See that file's own
 *    header for the full wiring (CII, UBL, and the Factur-X embed all read this one derivation).
 *    `input.businessProcessCodeOverride`, when set, WINS over this derivation entirely (never merged
 *    with it) — see that field's own doc comment below for why a single wire element (BT-23) turned
 *    out to carry two UNRELATED "cadre de facturation" vocabularies depending on the DESTINATION
 *    platform, not the seller's country.
 *  - BT-24 Specification identifier    → `cbc:CustomizationID` = 'urn:cen.eu:en16931:2017' (fixed —
 *    this bridge builds EXACTLY the base EN 16931 profile, never Peppol BIS or XRechnung)
 *  - BT-27 Seller name                 → `cac:AccountingSupplierParty/.../cbc:RegistrationName`
 *  - BT-29/BT-30 Seller identifier / legal registration id → `cac:PartyIdentification`/`cac:PartyLegalEntity/cbc:CompanyID`,
 *    from the `LEGAL_ID` party identifier (see `entity-identifiers.ts`) when present. How it is written
 *    is country data, read through `country-identifiers/iso6523/registry.ts`: the party's own country
 *    gives the ISO 6523 schemeID of its `cbc:CompanyID` (none declared: a bare `cbc:CompanyID`, never
 *    a guessed registry), and the SELLER's country may declare a digit reduction and an electronic
 *    address scheme that apply to both parties' `LEGAL_ID`. `input.legalIdOverride === 'full'`
 *    disables the reduction for both parties, see that field's own doc comment.
 *  - BT-31 Seller VAT identifier       → `cac:PartyTaxScheme/cbc:CompanyID` + `cac:TaxScheme/cbc:ID`='VAT',
 *    from the `VAT` party identifier when present. ABSENT when the seller has none on file — BR-S-02/
 *    BR-Z-02 (see below) then correctly refuse the document, which is the STANDARD's own
 *    requirement, not a bug this bridge should paper over by inventing an identifier.
 *  - BT-35-BT-40 Seller postal address → `cac:PostalAddress` (StreetName/AdditionalStreetName/
 *    CityName/PostalZone/Country) — `guessCountryCode` resolves the free-text `country` column.
 *    USER DECISION (2026-09-01): an unresolvable SELLER country no longer falls back to 'FR' — it is
 *    a NAMED hard block (`SemanticBuildError`, see this function's own body), symmetric to
 *    `tax/resolve-invoice-tax.ts`'s own `UnresolvedSellerCountryError`. The BUYER side of this same
 *    address block still falls back to 'FR' when unresolvable (see BT-50-BT-55 below) — a genuinely
 *    unresolvable BUYER country here would already have been refused earlier, by
 *    `resolve-invoice-tax.ts`, for every real invoice send; this bridge's own buyer fallback is
 *    untouched by this decision, which is scoped to the SELLER only.
 *  - BT-44 Buyer name                  → `cac:AccountingCustomerParty/.../cbc:RegistrationName`
 *  - BT-48 Buyer VAT identifier        → same shape as BT-31, buyer side, OPTIONAL (only required at
 *    all by BR-IC/BR-AE/BR-G, none of which this bridge ever emits — see BT-151 below)
 *  - BT-50-BT-55 Buyer postal address  → same shape as the seller's
 *  - BG-25 Invoice line (per line, index 1..n):
 *     - BT-126 Line identifier         → `cbc:ID` = the 1-based line index
 *     - BT-129 Invoiced quantity       → `cbc:InvoicedQuantity`            (`data.lines[i].quantity`)
 *     - BT-130 Invoiced quantity unit  → `@unitCode`                       (`unitCodeFor(data.lines[i].unit)`
 *       — see `unit-code.ts`'s own header for a real pitfall found empirically while writing this
 *       bridge: the vendored Schematron itself does not constrain this vocabulary, but
 *       `@e-invoice-eu/core`'s own internal validation DOES require a genuine UN/ECE Rec20 code, so
 *       the descriptor's free-text `unit` — "hour", "day", "kg" — is mapped through a best-effort
 *       table rather than passed through verbatim)
 *     - BT-131 Invoice line net amount → `cbc:LineExtensionAmount`         (`totals.lines[i].netMinor`,
 *       via `fromMinor` — NEVER re-derived from quantity×price a second time here; see point 3 below)
 *     - BT-146 Item net price          → `cac:Price/cbc:PriceAmount`       (`data.lines[i].unitPrice`,
 *       the RAW value a user typed — already guaranteed ≥0 by the field's own `min: 0`, so BR-27
 *       "item net price shall not be negative" can never fire; no negative-price folding logic is
 *       needed here the way the old, richer model required)
 *     - BT-151 Invoiced item VAT category code → `cac:ClassifiedTaxCategory/cbc:ID` — see the
 *       "VAT category" section below for the honest limitation this carries
 *     - BT-152 Invoiced item VAT rate  → `cac:ClassifiedTaxCategory/cbc:Percent` (`data.lines[i].vatRate`)
 *     - BT-153 Item name               → `cac:Item/cbc:Name`               (`data.lines[i].description`)
 *  - BG-23 VAT breakdown (per rate, from `totals.vatBreakdown` — the aggregated-by-rate figures
 *    `compute-totals.ts` already produces, NEVER re-aggregated here):
 *     - BT-116 VAT category taxable amount → `cbc:TaxableAmount`           (`.baseMinor`)
 *     - BT-117 VAT category tax amount     → `cbc:TaxAmount`               (`.vatMinor`)
 *     - BT-118 VAT category code           → `cac:TaxCategory/cbc:ID`
 *     - BT-119 VAT category rate           → `cac:TaxCategory/cbc:Percent`
 *  - BT-106 Sum of Invoice line net amounts → `cac:LegalMonetaryTotal/cbc:LineExtensionAmount`
 *    (`totals.netMinor`) — EQUAL to BT-109 here because this bridge never emits a document-level
 *    `cac:AllowanceCharge` (BG-20): the invoice descriptor has no document-level discount field at
 *    all (only a PER-LINE `discountPercent`, already folded into each line's own net by
 *    `compute-totals.ts` — see that file's own header), so there is nothing left for a document-level
 *    allowance to subtract a second time.
 *  - BT-109 Invoice total without VAT  → `cbc:TaxExclusiveAmount`          (`totals.netMinor`)
 *  - BT-112 Invoice total with VAT     → `cbc:TaxInclusiveAmount`          (`totals.grossMinor`) — the
 *    figure the task's own report explicitly traces end-to-end (see the final report, point 2)
 *  - BT-115 Amount due for payment     → `cbc:PayableAmount`               (`totals.grossMinor` — no
 *    prepaid amount exists in this model, so due == total, same as BT-112)
 *
 * ## VAT category — the one real, documented simplification (not an invention)
 *
 * EN 16931 defines six BT-151 category codes (S, Z, E, AE, K, G, O), each demanding CONTRADICTORY
 * things of the document (see `../pitfalls.spec.ts`'s own header for the three real
 * ones this codebase's OLD, removed cross-border tax engine used to resolve). Today's descriptor
 * carries only a per-line `vatRate` PERCENTAGE — no category. Deriving one from the rate ALONE is
 * therefore honestly limited to the only two cases a bare percentage can support without inventing a
 * legal basis for an exemption or an out-of-scope claim nobody declared:
 *
 *   rate > 0  → 'S' (Standard rated)
 *   rate = 0  → 'Z' (Zero rated)
 *
 * A line whose rate could not be resolved at all (compute-totals.ts's own "no usable VAT rate,
 * counted in net only" warning path) makes BT-151 UNANSWERABLE — this bridge REFUSES to build rather
 * than guess (`SemanticBuildError`), the same discipline the old code's own removed
 * `buildEInvoice` held for a missing `vatCategory` column.
 *
 * E (exempt), O (out of scope), AE (reverse charge), K (intra-EU supply) and G (export) all need a
 * FACT this generic, country-blind bridge does not have (a cross-border tax engine's own verdict,
 * removed with the old engine — cross-border tax, not built) — never derivable
 * from a rate of 0 alone. Not silently narrowed here.
 */
import type { Invoice as EuInvoice } from '@e-invoice-eu/core';

import { decimalsFor, fromMinor, unitPriceDecimals } from '@/utils/financial';
import { guessCountryCode } from '@/utils/country-name-to-iso';
import { getIdentifier } from '@/utils/entity-identifiers';

import { DocumentTotals } from '../../totals/compute-totals';
import type { CorrectedInvoiceReference } from '../format-provider';
import { TaxCategoryCode, TaxScheme } from '../../tax/types';
import { defaultTaxUnionRegistry } from '../../tax/tax-unions/registry';
import {
  defaultEinvoiceIdentifierCatalog,
  EinvoiceIdentifierFacts,
} from '../../country-identifiers/iso6523/registry';
import {
  resolveInvoiceNotes,
  toUblNote,
  UnresolvedInvoiceNotePlaceholderError,
} from '../../mentions/invoice-notes';
import { defaultMentionsCatalog } from '../../mentions/registry';
import { mentionSellerProfile } from '../../mentions/seller-profile';
import { resolveFrenchBusinessProcessCode } from './business-process';
import { SupplyType } from './supply-type';
import { unitCodeFor } from './unit-code';

export class SemanticBuildError extends Error {}

function periodOf(start: string, end: string) {
  return { 'cbc:StartDate': start, 'cbc:EndDate': end };
}

export interface SemanticPartyInput {
  /** SELLER side only: the stored company profile and exemption, read by conditional mentions. */
  reportingProfile?: unknown;
  exemptVat?: boolean;
  name: string;
  address: string | null;
  addressLine2?: string | null;
  city: string | null;
  postalCode: string | null;
  /** Free text, as stored on Company/Client — resolved via `guessCountryCode`. */
  country: string | null;
  /** `Company.countryCode`/`Client.countryCode`: the stored ISO 3166-1 alpha-2 override, preferred
   *  over `country` when set. */
  countryCode?: string | null;
  email?: string | null;
  phone?: string | null;
  /** BT-84 (Payment account identifier), SELLER side only — see `Company.iban`'s own schema comment
   *  and `party-snapshot.ts#CompanyRowForFormat`. `undefined`/`null` for every Client (a buyer has no
   *  such column) and for a Company that never set one. */
  iban?: string | null;
  partyIdentifiers: { scheme: string; value: string }[];
  /** SELLER side only: the company's own VAT scheme. Absent means the ordinary scheme. */
  taxScheme?: TaxScheme;
  /** SELLER side only: `Company.companyLaw`, the raw details `company-law/` resolves. Read by
   *  `shared-build.ts` for BT-33 and by FatturaPA for its own `IscrizioneREA`. */
  companyLaw?: unknown;
  /** Per-recipient document language, `Client.language` then `Company.language`; free text as
   *  stored, narrowed by `resolveRecipientLanguage`. Used for free-text legal content (BT-33). */
  language?: string | null;
}

/** One line's DESCRIPTIVE facts — the ARITHMETIC facts (net/VAT/gross) come from `totals.lines`,
 *  matched by array index (see this file's own header: there is exactly one qualifying line array
 *  on the invoice descriptor, so `data.lines[i]` and `totals.lines[i]` are the same row). */
export interface SemanticLineInput {
  description: string;
  quantity: number;
  unit: string;
  /** BT-146 — the RAW unit price the user typed (major currency units, e.g. 1200.50), NOT a value
   *  derived from `totals` — see this file's own header on why BT-146 is never re-derived from the
   *  (already-discounted) line net. */
  unitPrice: number;
  /**
   * BT-23's own derivation input — see `business-process.ts`'s header for the full wiring. Absent
   * for a document type/country that has no such subfield at all (every seller today, since the
   * trunk descriptor has none): treated exactly like a row that HAS the field but left it unset,
   * i.e. contributes nothing to the derived category. Only ever populated (today) via the FR
   * `country-fields/` overlay's own `lines[].supplyType` — see `shared-build.ts#extractLines`.
   */
  supplyType?: SupplyType;
  /**
   * Cross-border tax — the RESOLVED BT-151 category for this line, when
   * `documents/tax/resolve-invoice-tax.ts` ran (a cross-border invoice). Overrides `vatCategoryFor`'s
   * own rate-only derivation below, which cannot tell AE/K/G/O apart from a bare 0% rate on its own
   * (see this file's own header, "VAT category"). `undefined` for every domestic line and every other
   * document type — behaviour there is BYTE-FOR-BYTE what it was before cross-border tax existed.
   */
  vatCategory?: TaxCategoryCode;
  /** BT-120 (`cbc:TaxExemptionReason`) — carried through from the SAME resolution, for the categories
   *  that need one (`E`/`O`). Not emitted below today (no required test path exercises E/O with a
   *  reason yet) but threaded through so a future E/O path
   *  does not need to touch this interface again. */
  exemptionReason?: string;
  /** Key in the seller country's domestic reverse-charge catalogue, read by declarations only. */
  domesticReverseChargeCategory?: string;
  /** The line's own service date, "yyyy-mm-dd". */
  deliveryDate?: string;
}

export interface SemanticInvoiceInput {
  /** The document's own data, read by mentions that depend on it. */
  documentData?: Record<string, unknown>;
  /** BT-1 — the instance's OWN `displayNumber`. Never called for an un-numbered document; the
   *  caller (`documents.service.ts`) refuses that earlier, at the 409 gate. */
  displayNumber: string;
  /** BT-2 — ISO 8601 date-only string ("yyyy-mm-dd"), the descriptor's own `issueDate` field value. */
  issueDate: string;
  notes?: string | null;
  seller: SemanticPartyInput;
  buyer: SemanticPartyInput;
  /**
   * BT-33 (Seller additional legal information): the seller's company-law mention lines, already
   * resolved and joined by `shared-build.ts` from the seller's own country file. A single string:
   * UBL-SR-14 allows `cac:PartyLegalEntity/cbc:CompanyLegalForm` once. `undefined` when the seller's
   * country declares no company law or no line is complete.
   */
  sellerAdditionalLegalInformation?: string;
  /** Same length and order as `totals.lines` — see this file's own header. */
  lines: SemanticLineInput[];
  totals: DocumentTotals;
  /**
   * Cross-border legal mentions the tax engine resolved
   * (reverse charge art. 196, intra-Community supply art. 138, export art. 146, …), joining BG-1
   * through the SAME `mentions/invoice-notes.ts#toUblNote` encoding the country-mandated ones already
   * use (see `resolveInvoiceCrossBorderTax`'s own header) — never a parallel note mechanism. Empty
   * for every domestic invoice.
   */
  additionalMentions?: { code: string; text: string }[];
  /**
   * BT-10 (Buyer reference) — COUNTRY-NEUTRAL by construction: this bridge never asks who the seller
   * is before emitting it, because the real-world need is not either: a German public buyer
   * requires a Leitweg-ID/BT-10 on ANY invoice addressed to
   * it, including one issued by a seller in a country with no overlay field for it at all. Wired
   * generically here (`shared-build.ts#extractBuyerReference`, reading `data.buyerReference` off ANY
   * document regardless of which country-fields overlay — if any — put the input on screen) rather
   * than gated behind a DE-only flag, exactly like `additionalMentions` above is read unconditionally
   * whether or not it happens to be populated. Also what satisfies Peppol BIS's own PEPPOL-EN16931-
   * R003 ("a buyer reference or purchase order reference MUST be provided") — a base-standard/Peppol
   * concern, not a DE one. `undefined` for every existing CII/UBL/Factur-X fixture (none sets
   * `data.buyerReference`), so their own output is byte-for-byte unaffected.
   */
  buyerReference?: string;
  /**
   * BT-23 (Business process type) override — bypasses `resolveFrenchBusinessProcessCode` entirely
   * (the CGI ann. II art. 242 nonies A "goods/services/mixed" derivation this file's own header
   * documents) and writes this value into `cbc:ProfileID` verbatim instead. Exists for THREE callers
   * today: `facturx-provider.ts`'s Chorus Pro-specific instance (wired via
   * `FacturxProviderDeps.businessProcessCodeOverride`, `documents-core.module.ts`),
   * `peppol-bis-provider.ts` (GH-448 — the fixed Peppol BIS Billing profile URN, Peppol BIS Billing
   * 3.0 §13.2, must win over a mandated French seller's own derived CGI code on that syntax; see that
   * file's own header, "PEPPOL-EN16931-R001/R007") and `xrechnung-provider.ts` (the same
   * collision judged against a DIFFERENT specification: XRechnung 3.0.2 §11.27 makes BT-23 mandatory
   * and names that same Peppol billing URN as its own Default-Wert; see that file's own header,
   * "BT-23").
   *
   * WHY a second, unrelated meaning for the SAME wire element: `BusinessProcessSpecifiedDocumentContextParameter/ID`
   * is ALSO where Chorus Pro's OWN, older "Cadre (Mode de Facturation)" business concept lives — a
   * classification of WHO is depositing WHAT KIND of payment request (a first-time supplier invoice,
   * an already-paid invoice, a subcontractor's payment request, a "mémoire de frais de justice"...),
   * unrelated to and pre-dating the 2026 e-invoicing reform's goods/services/mixed field. Sourced
   * verbatim from AIFE's own "Dossier de spécifications externes de Chorus Pro — Annexe relative au
   * raccordement EDI", V4.20 (communaute.chorus-pro.gouv.fr/wp-content/uploads/2020/04/
   * Specifications_Externes_Annexe_EDI_V4.20-1.pdf):
   *   - §8.3.2.1 "Version 16B" (p.117-118, the SAME CII family Factur-X belongs to): the generic data
   *     item "Généralités. Cadre" maps to `/ExchangedDocumentContext/
   *     BusinessProcessSpecifiedDocumentContextParameter/ID` — the EXACT element BT-23 also targets.
   *   - G1.02 (p.72): "Les valeurs autorisées pour le Cadre (Mode de Facturation) sont: « A1 » (Dépôt
   *     par un fournisseur d'une facture) [...A2 through A25, each a different deposit scenario: an
   *     already-paid invoice, a subcontractor/co-contractor payment request, a "mémoire de frais de
   *     justice", a "maître d'œuvre/d'ouvrage" statement...]." None of the CGI-reform values this
   *     bridge otherwise emits (B1/S1/M1/...) appear anywhere in that list.
   *   - G1.03 (p.72): "Le cadre (mode de facturation) est valorisé A1 dans le flux pivot lorsque la
   *     balise n'est pas renseignée" — confirms 'A1' ("a supplier depositing an invoice") is Chorus
   *     Pro's OWN standard/default case, and the ONLY scenario this codebase's descriptor model ever
   *     represents (no cotraitance/sous-traitance/mémoire-de-frais-de-justice notion exists anywhere
   *     in `descriptors/invoice.descriptor.ts`) — so `businessProcessCodeOverride: 'A1'` for Chorus
   *     Pro is a sourced fact, not a guess.
   *   - p.22 ("Entité Données Facture") marks this field "O" (Obligatoire) — Chorus Pro requires SOME
   *     value here on every deposit, which is why omitting `cbc:ProfileID` entirely for Chorus Pro
   *     (this bridge's behaviour for every seller with no active FR content requirement) is not a safe
   *     fallback either.
   *
   * MOTIVE (2026-09-14 real rejection, `flux CPP0011117000000000425895`, DEPOSE→IN_REJETE): before
   * this override existed, a French seller's Chorus Pro deposit carried the CGI-reform value ('M1' —
   * "mixte", `frenchBusinessProcessCode`'s own no-supply-type-declared default) in this element.
   * Chorus Pro's `consulterCRDetaille` rejected it citing
   * `ExchangedDocumentContext.BusinessProcessSpecifiedDocumentContextParameter.I[D]`, TRUNCATED by the
   * platform's own `libelleErreurDP` cutoff (~200 chars) before the actual reason (missing/invalid?)
   * was captured — NOT independently recovered, and not needed to establish this fix: the field path
   * alone already identifies which wire element failed, and G1.02's own list above is the reason NO
   * value this bridge could otherwise derive (B1/S1/M1/...) was ever going to be accepted there.
   * PDP (the private-sector B2B channel, unaffected by this override) already proved the CGI-reform
   * value correct end-to-end (2026-08-29, `fr:200→201→202`) — this override is scoped to Chorus Pro
   * alone specifically so that proof stays intact.
   */
  businessProcessCodeOverride?: string;
  /**
   * BT-29/BT-30/BT-46/BT-47 (Seller/Buyer identifier, legal registration id) override: bypasses the
   * seller country's `einvoiceReduction` (SIRET to SIREN for France) for BOTH parties when set to
   * `'full'`, so `sellerLegalId`/`buyerLegalId` below carry the RAW `LEGAL_ID` party identifier
   * verbatim, still under its country's ISO 6523 schemeID: only the value reduction is skipped. Exists for EXACTLY one caller today: `facturx-provider.ts`'s Chorus
   * Pro-specific instance (wired via `FacturxProviderDeps.legalIdOverride`, `documents-core.module.ts`
   * — the SAME per-instance-config pattern `businessProcessCodeOverride` above already established).
   *
   * WHY the default (SIREN) is wrong for Chorus Pro specifically, established empirically, not
   * guessed: a real rejection, 2026-09-14, `flux CPP0011117000000000425899` — `consulterCRDetaille`
   * cited `SupplyChainTradeTransaction.ApplicableHeaderTradeAgreement.BuyerTradeParty` while
   * `identifiantDestinataire`/`identifiantFournisseur` in the SAME error body were both 9 digits — the
   * exact first 9 digits of the real 14-digit SIRETs on file (`33254021516357`→`332540215`,
   * `12345678200051`→`123456782`), i.e. the SIREN reduction, confirmed as the cause by matching
   * the numbers, not inferred. AIFE's own "Dossier de spécifications externes de Chorus Pro — Annexe
   * relative au raccordement EDI", V4.20:
   *   - S2.13 (§9.2, p.171): "Les codes de type identifiant valide sont définis par la liste ISO6523.
   *     Pour un SIRET le code est « 0002 »" — schemeID '0002' names a SIRET, not a SIREN.
   *   - Every one of the 24 official Factur-X example flows AIFE publishes (`FSO1117A_EN16931_*`)
   *     carries a 14-digit value under `ram:SpecifiedLegalOrganization/ram:ID schemeID="0002"` for
   *     BOTH `BuyerTradeParty` (e.g. `75356054900010`, `53514650090018`, `11000201100044`) and
   *     `SellerTradeParty` (e.g. `40668031401116`) — never a 9-digit SIREN.
   *   - Chorus Pro routes a deposit to a STRUCTURE, not merely a legal entity: a SIREN identifies the
   *     company, a SIRET identifies the specific établissement (service/office) that must receive it —
   *     reducing to the SIREN loses exactly the part of the identifier Chorus Pro actually routes on,
   *     which is why the DEFAULT (PDP-proven, see the paragraph above) is not simply "wrong
   *     everywhere": PDP addresses a company, Chorus Pro addresses a structure within one.
   *
   * `undefined` (the default) for every other caller — `cii-provider.ts`/`ubl-provider.ts`/PDP's own
   * Factur-X instance/`peppol-bis-provider.ts`/`xrechnung-provider.ts` are all byte-for-byte
   * unaffected, keeping the ALREADY-PROVEN-LIVE PDP SIREN behaviour (2026-08-29, `fr:200→201→202`)
   * intact.
   */
  legalIdOverride?: 'full';
  /**
   * BT-24 (Specification identifier) override — defaults to the plain base EN 16931 URN
   * (`'urn:cen.eu:en16931:2017'`) when absent, exactly the value every CII/UBL/Factur-X fixture
   * already asserts. `peppol-bis-provider.ts`/`xrechnung-provider.ts` are the only two callers that
   * ever pass something else — each value quoted VERBATIM from the vendored delta that actually
   * requires it (Peppol's PEPPOL-EN16931-R004; XRechnung's own `$XR-CIUS-ID` `<let>`), never invented
   * here.
   */
  customizationId?: string;
  /**
   * Issue #472 - set ONLY when this document is a credit note: switches BT-3 to '381' and, when it
   * carries one, emits BG-3 (see this file's own header, "BT-3" and "BG-3"). A FREE credit note sets
   * `creditNote` with no `correctedInvoice`, so it is still type 381 but references no invoice.
   * `undefined` for every invoice, whose output is therefore byte-for-byte what it was before.
   */
  creditNote?: { correctedInvoice?: CorrectedInvoiceReference };
  /**
   * Issue #517: BT-6 (VAT accounting currency code, `cbc:TaxCurrencyCode`) and BT-111 (Invoice
   * total VAT amount in accounting currency, the SECOND `cac:TaxTotal`: `@e-invoice-eu/core`'s own
   * `Invoice['ubl:Invoice']['cac:TaxTotal']` type is exactly `[TAXTOTAL] | [TAXTOTAL, TAXTOTAL]`, so a
   * second entry is how the base standard represents this, never a second syntax-specific field).
   * `vatMinor` is the invoice's own total VAT (`totals.vatMinor`) ALREADY converted into `currency`,
   * frozen at issuance, see `DocumentInstance.vatNationalCurrencyVatMinor`'s own schema comment for
   * why this is never recomputed here. `undefined` (the default) for every invoice whose seller
   * country has no active requirement, or whose invoice currency already IS the national one,
   * exactly the pre-existing, single-`cac:TaxTotal` output, byte-for-byte.
   *
   * Deliberately carries NO converted taxable-amount field: EN 16931 defines no business term for
   * "the taxable amount in the accounting currency" (only BT-111, the TAX amount). Italy's own
   * `taxableAmountRequiredOnInvoice` (the one country whose statute also names the base) is therefore
   * a PDF-printing concern only (`rendering/render-instance-pdf.ts`), never a semantic-model one.
   */
  vatAccountingCurrency?: { currency: string; vatMinor: number };
}

/**
 * Map a VAT identifier's 2-letter country prefix → the OpenPeppol Electronic Address Scheme (EAS,
 * ISO 6523 ICD) code for THAT country's own national VAT scheme. Issue #603 (PR A): this used to be
 * this file's OWN `VAT_PREFIX_TO_PEPPOL_EAS` copy (23 EU countries) - now reads the shared
 * `tax/tax-unions/` reference table instead, proven byte-for-byte unchanged for every VAT prefix (see
 * this PR's own report). Peppol transmission itself is not wired here (see `format-registry.ts`'s own
 * header) - this lookup is used here only to give a VAT-registered party SOME `cbc:EndpointID` scheme
 * more specific than a bare email placeholder, satisfying `@e-invoice-eu/core`'s own mandatory field
 * without asserting a Peppol registration that was never verified.
 */
function peppolEasForVat(vat: string | null | undefined): string | undefined {
  if (!vat) return undefined;
  const prefix = vat.trim().slice(0, 2).toUpperCase();
  return defaultTaxUnionRegistry.peppolEasForPrefix(prefix);
}

/** A `LEGAL_ID` as the seller's country writes it into an e-invoice: reduced to its leading digits
 *  when that country declares an `einvoiceReduction`, unless the caller asked for the full value. */
function einvoiceLegalId(
  legalId: string | undefined,
  reduction: EinvoiceIdentifierFacts['einvoiceReduction'],
  override: 'full' | undefined,
): string | undefined {
  if (!legalId) return undefined;
  if (override === 'full' || !reduction) return legalId;
  const digits = legalId.replace(/\D/g, '');
  return digits.length === reduction.whenDigits ? digits.slice(0, reduction.keepDigits) : legalId;
}

/** `cac:PartyLegalEntity` with the party's ISO 6523 schemeID when its country declares one. */
function partyLegalEntity(
  name: string,
  legalId: string | undefined,
  iso6523Scheme: string | undefined,
  companyLegalForm?: string,
) {
  return {
    'cbc:RegistrationName': name,
    ...(legalId ? { 'cbc:CompanyID': legalId } : {}),
    ...(legalId && iso6523Scheme ? { 'cbc:CompanyID@schemeID': iso6523Scheme } : {}),
    ...(companyLegalForm ? { 'cbc:CompanyLegalForm': companyLegalForm } : {}),
  };
}

/**
 * BT-34/BT-49 (Seller/Buyer electronic address) — read from a `PEPPOL_ENDPOINT` party identifier
 * (`"{schemeId}:{endpointId}"`, e.g. "0225:315143296_1421") when one is on file. Company settings
 * and the client form (`company.settings.tsx`/`client-upsert.tsx`) already collect and PERSIST this
 * exact identifier — it existed on both parties before this bridge ever read it back: an electronic
 * ROUTING address is a DIFFERENT fact from a legal registration id (SIREN/EIN/…), and EN 16931 models
 * them as separate business terms for exactly that reason (a party's routable address is not always
 * derivable from its legal identity — e.g. a French PDP's own routing convention, which is not the
 * SIREN at all). Without this, `endpointFor` below falls back to guessing the electronic address FROM
 * the legal id, which is only ever an approximation.
 */
function explicitEndpointFor(party: SemanticPartyInput): { id: string; scheme: string } | undefined {
  const raw = getIdentifier({ partyIdentifiers: party.partyIdentifiers }, 'PEPPOL_ENDPOINT');
  if (!raw) return undefined;
  const sep = raw.indexOf(':');
  if (sep <= 0 || sep === raw.length - 1) return undefined; // malformed — fall back rather than guess
  return { scheme: raw.slice(0, sep), id: raw.slice(sep + 1) };
}

function endpointFor(
  party: SemanticPartyInput,
  legalAddress: { id: string; scheme: string } | undefined,
  fallbackEmail: string | null | undefined,
) {
  const explicit = explicitEndpointFor(party);
  if (explicit) return explicit;
  if (legalAddress) return legalAddress;

  const vat = getIdentifier({ partyIdentifiers: party.partyIdentifiers }, 'VAT');
  const vatEas = peppolEasForVat(vat);
  const id = (vatEas ? vat : undefined) ?? fallbackEmail?.trim() ?? 'unknown@local.invalid';
  return { id, scheme: vatEas ?? 'EM' };
}

/** The legal identifier as an electronic address, when the seller's country declares that scheme. */
function legalIdAddress(legalId: string | undefined, scheme: string | undefined) {
  return legalId && scheme ? { id: legalId, scheme } : undefined;
}

/** EN 16931's own BR-DEC-* family caps every amount at a MAXIMUM of 2 decimal digits, regardless of
 *  the currency's own minor-unit convention (`decimalsFor` — 3 for KWD/BHD/TND, 0 for JPY/KRW): a
 *  0-decimal currency is formatted with 0 (2 would print a fake ".00" fraction of a Yen), everything
 *  else with 2 — never more, which is the STANDARD's own ceiling, not a rounding bug introduced here. */
function ceiledDecimals(currency: string): number {
  return decimalsFor(currency) === 0 ? 0 : 2;
}

function fmt2(minor: number, currency: string): string {
  return fromMinor(minor, currency).toFixed(ceiledDecimals(currency));
}

/**
 * BT-41/BT-42/BT-43 (BG-6, Seller contact) — OPTIONAL at the base EN 16931 layer (this file's own
 * header), MANDATORY under XRechnung's BR-DE-2/5/6/7. Wired here, unconditionally, for every syntax
 * this bridge builds (never gated behind a "is this XRechnung" flag): `seller.phone`/`seller.email`
 * come straight off `Company.phone`/`Company.email`, both NON-NULLABLE columns on a real company
 * (schema.prisma) — so a genuine seller always has BOTH the moment this block fires at all, and the
 * only reason it is skipped entirely is a bare hand-built test fixture that set neither. `cbc:Name`
 * (BT-41, "the name of the point of contact") reuses the company's OWN registered name: this bridge
 * has no dedicated "contact person" field anywhere in the data model (Company has no such column —
 * only Client does, for its OWN contact person, a different business term entirely), and the
 * company's registered name is a genuine fact already on file, never a fabricated placeholder — the
 * same category of honest reuse `endpointFor`'s own email fallback already relies on above.
 */
function sellerContact(seller: SemanticPartyInput): Record<string, string> | undefined {
  if (!seller.phone && !seller.email) return undefined;
  return {
    'cbc:Name': seller.name,
    ...(seller.phone ? { 'cbc:Telephone': seller.phone } : {}),
    ...(seller.email ? { 'cbc:ElectronicMail': seller.email } : {}),
  };
}

/**
 * BG-16/BG-17 (Payment instructions / Credit transfer) — MANDATORY under XRechnung's BR-DE-1
 * (`cac:PaymentMeans` must exist) and BR-DE-23-a (`cac:PayeeFinancialAccount` must exist whenever the
 * means code is a transfer). Emitted only when `seller.iban` is actually on file (`Company.iban`,
 * optional) — NEVER fabricated (see that column's own schema comment): a seller with none simply
 * gets no `cac:PaymentMeans` block, and `xrechnung-provider.ts`'s own delta then refuses the
 * document, NAMING BR-DE-1/BT-84, which is the intended, honest outcome, not a bug this function
 * should paper over.
 *
 * PaymentMeansCode '30' ("Credit transfer" — UNTDID 4461), NOT '58' ("SEPA credit transfer"): found
 * EMPIRICALLY, not assumed, that code '58' crashes node-schematron/fontoxpath outright — BR-DE-19's
 * own IBAN-checksum assert (`xrechnung-provider.spec.ts`'s own test caught it) casts a mod-97
 * intermediate value to `xs:integer` via `fontoxpath`, which backs that type with a native JS
 * `number` rather than arbitrary-precision arithmetic; a real IBAN's digits-only expansion (~25-30
 * digits) throws `FOCA0003: ... out of bounds for JavaScript numbers` instead of failing the
 * assertion, taking down the ENTIRE Schematron run, not just this one (non-fatal, warning-level!)
 * rule. BR-DE-19's own test (`not(code = '58') or (...))`) short-circuits on `or` (verified directly
 * against fontoxpath) — code '30' means that right-hand side, the one that crashes, is never
 * evaluated at all. Both codes are equally honest here (this data model has no SEPA-specific fact —
 * only a bare IBAN — so asserting the more specific '58' would itself be an unverified claim); '30'
 * is the one this library can actually validate without crashing.
 */
function sellerPaymentMeans(seller: SemanticPartyInput): Record<string, unknown>[] | undefined {
  if (!seller.iban) return undefined;
  return [
    {
      'cbc:PaymentMeansCode': '30',
      'cac:PayeeFinancialAccount': { 'cbc:ID': seller.iban.replace(/\s+/g, '').toUpperCase() },
    },
  ];
}

/** The stored ISO override wins over the free-text country, the priority the settings and the PDF
 *  already give it (`country-policy.ts#resolveCompanyCountryCode`). */
export function resolvePartyCountryCode(
  party: Pick<SemanticPartyInput, 'country' | 'countryCode'>,
): string | undefined {
  return (
    (party.countryCode ?? '').trim().toUpperCase() ||
    guessCountryCode(party.country ?? undefined) ||
    undefined
  );
}

function postalAddress(party: SemanticPartyInput, fallbackCountry: string) {
  return {
    'cbc:StreetName': party.address || 'N/A',
    ...(party.addressLine2 ? { 'cbc:AdditionalStreetName': party.addressLine2 } : {}),
    'cbc:CityName': party.city || '',
    'cbc:PostalZone': party.postalCode || '',
    'cac:Country': {
      'cbc:IdentificationCode': resolvePartyCountryCode(party) ?? fallbackCountry,
    },
  };
}

/** rate > 0 → 'S', rate = 0 → 'Z' — see this file's own header, "VAT category", for the full
 *  reasoning and its documented limitation. Throws for an unresolvable rate: BT-151 has cardinality
 *  1..1 and this bridge does not guess a legal category. */
function vatCategoryFor(ratePercent: number | null, lineIndex: number): 'S' | 'Z' {
  if (ratePercent === null) {
    throw new SemanticBuildError(
      `Cannot build an EN 16931 export: line ${lineIndex + 1} has no usable VAT rate, so its ` +
        "mandatory VAT category (BT-151) cannot be determined. Fix the line's VAT rate and try again.",
    );
  }
  return ratePercent > 0 ? 'S' : 'Z';
}

/**
 * BT-120 (`cbc:TaxExemptionReason`, free text) vs BT-121 (`cbc:TaxExemptionReasonCode`, a VATEX
 * code) — `tax-engine.ts`'s own `component.reason` is sometimes one, sometimes the other (see
 * `resolveInvoiceCrossBorderTax`'s own header): a genuine VATEX code always starts with the literal
 * prefix `'VATEX-'` (the CEF code list's own naming convention, and the exact strings the reference's
 * engine emits — `'VATEX-EU-AE'`, `'VATEX-EU-IC'`, `'VATEX-EU-G'`, `'VATEX-EU-O'`), so that prefix is
 * what tells the two BTs apart here — never a guess, never both emitted for the same reason.
 */
function exemptionReasonFields(reason: string | undefined): Record<string, string> {
  if (!reason) return {};
  return reason.startsWith('VATEX-')
    ? { 'cbc:TaxExemptionReasonCode': reason }
    : { 'cbc:TaxExemptionReason': reason };
}

export function buildSemanticInvoice(input: SemanticInvoiceInput): EuInvoice {
  const currency = input.totals.currency ?? 'EUR';
  // USER DECISION (2026-09-01, symmetric to `tax/resolve-invoice-tax.ts`'s own
  // `UnresolvedSellerCountryError` — see that file's own header, "unresolved SELLER country"): this
  // used to fall back to `'FR'` for a seller whose own country cannot be resolved. For an INVOICE,
  // this bridge is reached only AFTER `resolve-invoice-tax.ts` already ran (`documents.service.ts`'s
  // `downloadDocumentFormat`, `invoice-actions.ts`'s preflight/deliver — every real caller), so that
  // block already fires first in practice; this one stays because a silent `'FR'` here would still be
  // wrong on its own terms — every seller-country-derived fact below (postal address country, country-
  // mandated mentions via `sellerCountryCode`, BT-23's business-process code, the SIREN-vs-bare-id
  // branching) would silently assert a French identity for a company that was never confirmed French.
  const sellerCountryCode = resolvePartyCountryCode(input.seller);
  if (!sellerCountryCode) {
    throw new SemanticBuildError(
      "Cannot build an EN 16931 export: the seller's own country could not be determined — refusing " +
        'to silently default to FR (the same class of bug this product already fixed for an ' +
        'unresolved buyer country in the cross-border tax resolver, tax/resolve-invoice-tax.ts: a ' +
        "wrong default here would misjudge the seller's own jurisdiction — its postal address " +
        'country, its country-mandated legal mentions, its SIREN/legal-id formatting — never again). ' +
        'Complete the country field on this company in Settings before exporting.',
    );
  }
  const buyerCountryCode = resolvePartyCountryCode(input.buyer);
  if (!buyerCountryCode) {
    // Same principle as the seller block just above, now enshrined on BOTH parties: the send path
    // already hard-blocks an unresolvable buyer at tax resolution (resolve-invoice-tax.ts), so the
    // only way to reach this line without a country is a client record corrupted AFTER the invoice
    // was sent — and emitting FR in BT-55 for a German buyer because their record broke later is
    // exactly the silent-default class of bug this file refuses twice already.
    throw new SemanticBuildError(
      "Cannot build an EN 16931 export: the buyer's country could not be determined — refusing to " +
        'silently default to FR (same discipline as the seller block above). Fix the country on ' +
        "this invoice's client before exporting.",
    );
  }
  const sellerLegalIdFacts = defaultEinvoiceIdentifierCatalog.factsFor(sellerCountryCode, 'LEGAL_ID');
  const buyerIso6523Scheme = defaultEinvoiceIdentifierCatalog.factsFor(
    buyerCountryCode,
    'LEGAL_ID',
  ).iso6523Scheme;

  // Legal mentions — resolved against the SAME `sellerCountryCode` the
  // rest of this bridge already uses (including its own documented fallback-to-FR for an
  // unresolvable seller country, see this file's own header on BT-35-BT-40): a mention is a fact
  // about the SELLER's own jurisdiction, never the buyer's. `input.issueDate` is a plain "yyyy-mm-dd"
  // string (`SemanticInvoiceInput`'s own doc comment) — `new Date(...)` parses it at midnight UTC,
  // the exact instant the mention must be frozen to, never the moment this bridge happens to run.
  // A mention whose own placeholder cannot be resolved for `input.issueDate`
  // (`mentions/invoice-notes.ts#UnresolvedInvoiceNotePlaceholderError` — no catalog value covers this
  // date, e.g. a pre-2026 French invoice against `lateFeeRate`, or a maintenance lapse past the
  // catalog's own last dated window) is a DATA problem, not a builder bug — re-thrown as THIS file's
  // own `SemanticBuildError` (never left to surface as a bare crash) so it gets the exact same 400
  // treatment `documents.service.ts`'s own `downloadDocumentFormat` already gives every other named
  // hard block this function can throw (an unresolved buyer/seller country, above).
  let legalMentionNotes: string[];
  try {
    legalMentionNotes = resolveInvoiceNotes(
      defaultMentionsCatalog.fileFor(sellerCountryCode),
      new Date(input.issueDate),
      mentionSellerProfile(sellerCountryCode, input.seller),
      input.documentData,
    ).map(toUblNote);
  } catch (error) {
    if (error instanceof UnresolvedInvoiceNotePlaceholderError) {
      throw new SemanticBuildError(error.message);
    }
    throw error;
  }

  // Cross-border tax — the tax engine's OWN mentions (reverse charge, intra-
  // Community supply, export, …), appended through the EXACT SAME `toUblNote` encoding as the
  // country-mandated ones above (see `SemanticInvoiceInput.additionalMentions`'s own header): a
  // `LegalMention` never carries a UNTDID 4451 subject code (unlike PMT/PMD/AAB), so `subjectCode` is
  // left undefined and `toUblNote` emits plain text, exactly as the reference's own removed engine did.
  for (const mention of input.additionalMentions ?? []) {
    legalMentionNotes.push(toUblNote({ text: mention.text, legalRef: mention.text }));
  }

  // BT-23 — see `business-process.ts`'s own header for the full wiring. `supplyTypes` collects only
  // the lines that actually DECLARED one (the FR `country-fields/` overlay's own `lines[].supplyType`
  // is optional): a document with none declared reaches `frenchBusinessProcessCode` with an empty
  // array, which is already documented to resolve to 'M1' — "the only value that does not assert
  // something false about the content" — never a guess made here.
  //
  // `input.businessProcessCodeOverride` WINS outright when set — see that field's own doc comment for
  // why (Chorus Pro's own, unrelated "Cadre de facturation" vocabulary sharing this exact wire slot).
  // The FR-CGI-reform derivation below still RUNS in that case (cheap, side-effect-free), simply
  // discarded — keeping one code path rather than an `if/else` around `resolveFrenchBusinessProcessCode`.
  const supplyTypes = input.lines
    .map((line) => line.supplyType)
    .filter((supplyType): supplyType is SupplyType => !!supplyType);
  const businessProcessCode =
    input.businessProcessCodeOverride ??
    resolveFrenchBusinessProcessCode(sellerCountryCode, input.issueDate, supplyTypes);

  // Both parties follow the SELLER's country here: it is the seller's e-invoicing scheme that is used.
  const sellerLegalId = einvoiceLegalId(
    getIdentifier({ partyIdentifiers: input.seller.partyIdentifiers }, 'LEGAL_ID'),
    sellerLegalIdFacts.einvoiceReduction,
    input.legalIdOverride,
  );
  const buyerLegalId = einvoiceLegalId(
    getIdentifier({ partyIdentifiers: input.buyer.partyIdentifiers }, 'LEGAL_ID'),
    sellerLegalIdFacts.einvoiceReduction,
    input.legalIdOverride,
  );
  const addressScheme = sellerLegalIdFacts.electronicAddressScheme;
  const sellerVat = getIdentifier({ partyIdentifiers: input.seller.partyIdentifiers }, 'VAT');
  const buyerVat = getIdentifier({ partyIdentifiers: input.buyer.partyIdentifiers }, 'VAT');

  const sellerEndpoint = endpointFor(
    input.seller,
    legalIdAddress(sellerLegalId, addressScheme),
    input.seller.email,
  );
  const buyerEndpoint = endpointFor(
    input.buyer,
    legalIdAddress(buyerLegalId, addressScheme),
    input.buyer.email,
  );

  if (input.lines.length !== input.totals.lines.length) {
    // A defensive, never-expected-to-fire check: this bridge's own contract (see the file header)
    // is that `lines`/`totals.lines` are the same rows in the same order. A mismatch here is a
    // caller bug (documents.service.ts building the input wrong), not a document data problem —
    // deliberately a plain Error, never surfaced to a user as if it were their mistake.
    throw new Error(
      `buildSemanticInvoice: ${input.lines.length} descriptive line(s) but ${input.totals.lines.length} ` +
        'computed line(s) — the caller built a mismatched SemanticInvoiceInput.',
    );
  }

  const sellerParty: Record<string, unknown> = {
    'cbc:EndpointID': sellerEndpoint.id,
    'cbc:EndpointID@schemeID': sellerEndpoint.scheme,
    'cac:PostalAddress': postalAddress(input.seller, sellerCountryCode),
    'cac:PartyLegalEntity': partyLegalEntity(
      input.seller.name,
      sellerLegalId,
      sellerLegalIdFacts.iso6523Scheme,
      input.sellerAdditionalLegalInformation,
    ),
  };
  if (addressScheme && sellerLegalId) {
    sellerParty['cac:PartyIdentification'] = [{ 'cbc:ID': sellerLegalId, 'cbc:ID@schemeID': addressScheme }];
  }
  const contact = sellerContact(input.seller);
  if (contact) {
    sellerParty['cac:Contact'] = contact;
  }
  if (sellerVat) {
    sellerParty['cac:PartyTaxScheme'] = [
      { 'cbc:CompanyID': sellerVat, 'cac:TaxScheme': { 'cbc:ID': 'VAT' } },
    ];
  }

  const buyerParty: Record<string, unknown> = {
    'cbc:EndpointID': buyerEndpoint.id,
    'cbc:EndpointID@schemeID': buyerEndpoint.scheme,
    'cac:PostalAddress': postalAddress(input.buyer, buyerCountryCode),
    // The schemeID follows the buyer's own country: a German buyer's register number is not a SIREN.
    'cac:PartyLegalEntity': partyLegalEntity(input.buyer.name, buyerLegalId, buyerIso6523Scheme),
  };
  // A seller outside the tax: every line "not subject to VAT". EN 16931 then forbids a VAT identifier
  // on either side (BR-O-02) and a rate on the category (BR-O-05).
  const outsideTax =
    !sellerVat && input.lines.length > 0 && input.lines.every((line) => line.vatCategory === 'O');

  if (buyerVat && !outsideTax) {
    buyerParty['cac:PartyTaxScheme'] = { 'cbc:CompanyID': buyerVat, 'cac:TaxScheme': { 'cbc:ID': 'VAT' } };
  }

  // BT-80 (below, on `cac:Delivery`) is required the moment ANY line is category 'K' — tracked here,
  // while each line's category is resolved anyway, instead of re-deriving it a second time later.
  let hasIntraCommunitySupplyLine = false;
  // Undated lines count as the invoice date, which for a linked credit note is the corrected invoice's.
  // Differing dates give a billing period (BG-14, BG-26).
  const invoiceDate = input.creditNote?.correctedInvoice?.issueDate ?? input.issueDate;
  const lineDates = input.lines.map((line) => line.deliveryDate ?? invoiceDate);
  const distinctDates = [...new Set(lineDates)].sort((a, b) => a.localeCompare(b));
  const hasBillingPeriod = distinctDates.length > 1;
  const invoiceLines = input.lines.map((line, index) => {
    const computed = input.totals.lines[index];
    // A RESOLVED cross-border category (AE/K/G/O/E) always wins over the naive
    // rate-only derivation, which structurally cannot tell them apart from a bare 0% (see this file's
    // own header, "VAT category"). `undefined` for every domestic line — behaviour there is
    // unchanged.
    const category = line.vatCategory ?? vatCategoryFor(computed.vatRatePercent, index);
    if (category === 'K') {
      hasIntraCommunitySupplyLine = true;
    }
    return {
      'cbc:ID': String(index + 1),
      'cbc:InvoicedQuantity': String(line.quantity),
      'cbc:InvoicedQuantity@unitCode': unitCodeFor(line.unit),
      'cbc:LineExtensionAmount': fmt2(computed.netMinor, currency),
      'cbc:LineExtensionAmount@currencyID': currency,
      ...(hasBillingPeriod ? { 'cac:InvoicePeriod': periodOf(lineDates[index], lineDates[index]) } : {}),
      'cac:Item': {
        'cbc:Name': line.description,
        'cac:ClassifiedTaxCategory': {
          'cbc:ID': category,
          ...(outsideTax ? {} : { 'cbc:Percent': String(computed.vatRatePercent ?? 0) }),
          // NOT `exemptionReasonFields(line.exemptionReason)` here — `@e-invoice-eu/core`'s own
          // internal ajv schema for `cac:Item/cac:ClassifiedTaxCategory` is `additionalProperties:
          // false` and does not include `cbc:TaxExemptionReasonCode`/`cbc:TaxExemptionReason` at all
          // (verified against the library directly — it throws "must NOT have additional properties"
          // when they are added here). BR-AE-10 and its siblings only ever require the reason at
          // BG-23 (the breakdown's own `cac:TaxCategory`, below), which DOES accept it.
          'cac:TaxScheme': { 'cbc:ID': 'VAT' },
        },
      },
      'cac:Price': {
        // BT-146 — the RAW price the user typed, already guaranteed >= 0 by the field's own `min`
        // (see this file's own header) — never `computed.netMinor / quantity`, which would silently
        // re-derive a per-unit price the discount already changed the meaning of.
        // BT-146 is not an amount of the BR-DEC family: it keeps the price's own decimals.
        'cbc:PriceAmount': line.unitPrice.toFixed(
          // A document issued with the price rounded first is written as it was.
          input.totals.unitPriceRounded
            ? ceiledDecimals(currency)
            : Math.max(ceiledDecimals(currency), unitPriceDecimals(line.unitPrice, currency)),
        ),
        'cbc:PriceAmount@currencyID': currency,
      },
    };
  });

  // BG-23's own category, PER RATE — `input.totals.vatBreakdown` (compute-totals.ts, untouched, pure)
  // aggregates by RATE alone, never by category, so a resolved cross-border category is looked up
  // from the first LINE that carries this same rate. A documented limitation
  // (see this file's own header, "VAT category"): a single invoice mixing two DIFFERENT resolved
  // categories at the SAME 0% rate (e.g. one intra-Community "K" goods line and one reverse-charge
  // "AE" services line on the same cross-border invoice) would see every 0% subtotal reported under
  // whichever category its FIRST such line resolved to — never guessed for a domestic line, where
  // `line.vatCategory` is always `undefined` and this falls back to the exact pre-existing derivation.
  const lineIndexForRate = (ratePercent: number): number =>
    input.totals.lines.findIndex((l) => l.vatRatePercent === ratePercent);
  const categoryForRate = (ratePercent: number): TaxCategoryCode => {
    const index = lineIndexForRate(ratePercent);
    return (index >= 0 ? input.lines[index].vatCategory : undefined) ?? (ratePercent > 0 ? 'S' : 'Z');
  };
  const reasonForRate = (ratePercent: number): string | undefined => {
    const index = lineIndexForRate(ratePercent);
    return index >= 0 ? input.lines[index].exemptionReason : undefined;
  };

  const taxSubtotals = input.totals.vatBreakdown.map((entry) => ({
    'cbc:TaxableAmount': fmt2(entry.baseMinor, currency),
    'cbc:TaxableAmount@currencyID': currency,
    'cbc:TaxAmount': fmt2(entry.vatMinor, currency),
    'cbc:TaxAmount@currencyID': currency,
    'cac:TaxCategory': {
      'cbc:ID': categoryForRate(entry.ratePercent),
      ...(outsideTax ? {} : { 'cbc:Percent': String(entry.ratePercent) }),
      // BR-AE-10/BR-K-*/BR-G-10/BR-O-10/BR-E-10 — the categories that need a reason all need it HERE,
      // at BG-23 (the breakdown), not merely on the line's own `ClassifiedTaxCategory` above. The
      // cross-border-resolved `component.reason` (`tax-engine.ts`) is either a genuine VATEX CODE
      // (BT-121 — 'VATEX-EU-AE'/'VATEX-EU-IC'/'VATEX-EU-G'/'VATEX-EU-O', the reference's own values,
      // verbatim) or free legal TEXT (BT-120 — France's own 293 B mention) — `exemptionReasonFields`
      // tells them apart by the 'VATEX-' prefix, never guessing which BT a given string belongs to.
      ...exemptionReasonFields(reasonForRate(entry.ratePercent)),
      'cac:TaxScheme': { 'cbc:ID': 'VAT' },
    },
  }));

  const paymentMeans = sellerPaymentMeans(input.seller);

  const euInvoice: EuInvoice = {
    'ubl:Invoice': {
      'cbc:CustomizationID': input.customizationId ?? 'urn:cen.eu:en16931:2017',
      // BT-23 — UBL's OWN native field for the French "cadre de facturation" (see this file's own
      // header, and business-process.ts's header for the full wiring). Set ONLY when
      // `resolveFrenchBusinessProcessCode` actually resolved a code above; absent entirely otherwise,
      // which is the exact pre-existing behaviour (the library fills its own, unrelated default).
      ...(businessProcessCode ? { 'cbc:ProfileID': businessProcessCode } : {}),
      'cbc:ID': input.displayNumber,
      'cbc:IssueDate': input.issueDate,
      'cbc:InvoiceTypeCode': input.creditNote ? '381' : '380',
      // The user's own free-text note FIRST, then every country-mandated mention — never the other
      // way round: a mandatory mention must never read as if it were something the user chose to
      // write. `legalMentionNotes` is `[]` for a seller in a country with no mentions file, so this
      // is exactly the old, unconditional `input.notes` behaviour whenever there is nothing to add.
      ...(input.notes || legalMentionNotes.length > 0
        ? { 'cbc:Note': [...(input.notes ? [input.notes] : []), ...legalMentionNotes] }
        : {}),
      'cbc:DocumentCurrencyCode': currency,
      // BT-6, see `SemanticInvoiceInput.vatAccountingCurrency`'s own header. Absent entirely when
      // not supplied, exactly the pre-existing behaviour for every invoice this feature does not
      // apply to.
      ...(input.vatAccountingCurrency ? { 'cbc:TaxCurrencyCode': input.vatAccountingCurrency.currency } : {}),
      // BT-10 — see `SemanticInvoiceInput.buyerReference`'s own header. Absent entirely when not
      // supplied, exactly the pre-existing behaviour for every syntax that never sets it.
      ...(input.buyerReference ? { 'cbc:BuyerReference': input.buyerReference } : {}),
      ...(hasBillingPeriod
        ? { 'cac:InvoicePeriod': periodOf(distinctDates[0], distinctDates[distinctDates.length - 1]) }
        : {}),
      // BG-3 - see this file's own header. Absent for every invoice, and for a FREE credit note.
      ...(input.creditNote?.correctedInvoice
        ? {
            'cac:BillingReference': [
              {
                'cac:InvoiceDocumentReference': {
                  'cbc:ID': input.creditNote.correctedInvoice.displayNumber,
                  'cbc:IssueDate': input.creditNote.correctedInvoice.issueDate,
                },
              },
            ],
          }
        : {}),
      'cac:AccountingSupplierParty': { 'cac:Party': sellerParty as never },
      'cac:AccountingCustomerParty': { 'cac:Party': buyerParty as never },
      // BT-72 (Actual delivery date) is OPTIONAL in EN 16931 — but `@e-invoice-eu/core`'s CII
      // formatter only emits the WRAPPING `ram:ApplicableHeaderTradeDelivery` element when this
      // business term actually carries content (an empty `cac:Delivery: {}` produces none at all —
      // verified against the library directly, not assumed). The UN/CEFACT CII schema's own
      // `SupplyChainTradeTransactionType` sequence requires that wrapping element to be PRESENT
      // between Agreement and Settlement regardless of BT-72's own optionality; omitting it (this
      // bridge's state before this fix) produced CII that our vendored SCHEMATRON — which checks
      // content correctness, never element ORDERING — could not catch, but a real platform's own
      // structural validation does (superpdp: "ApplicableHeaderTradeSettlement... not expected.
      // Expected is ApplicableHeaderTradeDelivery", found running the REAL round-trip against the
      // sandbox - `superpdp/superpdp.live.spec.ts` - never from a hand-built fixture). Defaulting the date to
      // the invoice's own issue date (a conventional stand-in for "delivered on issuance" when no
      // separate delivery date is tracked, same category of technical default `vatCategoryFor`
      // above already makes — never a legal/fiscal claim, BT-72 has no tax consequence) is what
      // gives the wrapper real content to serialize.
      //
      // BG-15 (Deliver to address), with BT-80 (its country). EN 16931's BR-IC-12 makes BT-80
      // MANDATORY the moment any line resolves to VAT category 'K' (Intra-Community supply): the vendored
      // Schematron's own fatal rule fires without it (the `it-pt` scenario leg's real 400 body cites this
      // exact rule). The address is emitted in that case and when the line dates differ (no BT-72 then, so
      // it is what keeps CII's delivery wrapper). Otherwise it is absent.
      //
      // No field holds a distinct "ship to" address (this file's own header, "The line shape"), so it
      // repeats the buyer's city, post code and country. XRechnung
      // (BR-DE-10, BR-DE-11) wants the city and post code as soon as the address is there. If a ship-to
      // address is ever added, BG-15 must be derived from it instead.
      'cac:Delivery': {
        ...(hasBillingPeriod ? {} : { 'cbc:ActualDeliveryDate': distinctDates[0] ?? invoiceDate }),
        ...(hasIntraCommunitySupplyLine || hasBillingPeriod
          ? {
              'cac:DeliveryLocation': {
                'cac:Address': {
                  ...(input.buyer.city ? { 'cbc:CityName': input.buyer.city } : {}),
                  ...(input.buyer.postalCode ? { 'cbc:PostalZone': input.buyer.postalCode } : {}),
                  'cac:Country': { 'cbc:IdentificationCode': buyerCountryCode },
                },
              },
            }
          : {}),
      },
      // BG-16/BG-17 — see `sellerPaymentMeans`'s own header. Absent entirely when the seller has no
      // IBAN on file, exactly the pre-existing behaviour (no such block was ever emitted before this).
      ...(paymentMeans ? { 'cac:PaymentMeans': paymentMeans as never } : {}),
      // BT-111, see `SemanticInvoiceInput.vatAccountingCurrency`'s own header. A SECOND entry, never
      // a replacement: the first one (in the invoice's own currency, BT-110/BG-23) is unconditional
      // and unchanged.
      'cac:TaxTotal': input.vatAccountingCurrency
        ? [
            {
              'cbc:TaxAmount': fmt2(input.totals.vatMinor, currency),
              'cbc:TaxAmount@currencyID': currency,
              'cac:TaxSubtotal': taxSubtotals as never,
            },
            {
              'cbc:TaxAmount': fmt2(
                input.vatAccountingCurrency.vatMinor,
                input.vatAccountingCurrency.currency,
              ),
              'cbc:TaxAmount@currencyID': input.vatAccountingCurrency.currency,
            },
          ]
        : [
            {
              'cbc:TaxAmount': fmt2(input.totals.vatMinor, currency),
              'cbc:TaxAmount@currencyID': currency,
              'cac:TaxSubtotal': taxSubtotals as never,
            },
          ],
      'cac:LegalMonetaryTotal': {
        'cbc:LineExtensionAmount': fmt2(input.totals.netMinor, currency),
        'cbc:LineExtensionAmount@currencyID': currency,
        'cbc:TaxExclusiveAmount': fmt2(input.totals.netMinor, currency),
        'cbc:TaxExclusiveAmount@currencyID': currency,
        'cbc:TaxInclusiveAmount': fmt2(input.totals.grossMinor, currency),
        'cbc:TaxInclusiveAmount@currencyID': currency,
        'cbc:PayableAmount': fmt2(input.totals.grossMinor, currency),
        'cbc:PayableAmount@currencyID': currency,
      },
      'cac:InvoiceLine': invoiceLines as never,
    },
  } as EuInvoice;

  return euInvoice;
}
