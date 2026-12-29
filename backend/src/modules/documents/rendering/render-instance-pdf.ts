import { BadRequestException, NotFoundException } from '@nestjs/common';

import prisma from '@/prisma/prisma.service';
import { guessCountryCode } from '@/utils/country-name-to-iso';

import { companyLawMentions } from '../company-law/company-law';
import {
  PrintedIdentifier,
  invoiceBuyer,
  invoiceSeller,
  invoiceSupplyTypes,
  printedPartyIdentifiers,
} from '../country-identifiers/printed-identifiers';
import { findClientReferenceField } from '../descriptors/recipient-reference';
import { resolveDocumentCustomFieldDescriptors } from '../company-custom-fields/persistence';
import {
  DocumentFieldDescriptor,
  DocumentInstanceResult,
  DocumentTypeDescriptor,
} from '../descriptors/types';
import { extractCrossBorderMentions } from '../formats/shared-build';
import {
  resolveInvoiceNotes,
  ResolvedInvoiceNote,
  UnresolvedInvoiceNotePlaceholderError,
} from '../mentions/invoice-notes';
import { defaultMentionsCatalog } from '../mentions/registry';
import { mentionSellerProfile } from '../mentions/seller-profile';
import {
  computeCommonLineTotals,
  computeQuoteOptionTotals,
  isQuoteWithOptions,
} from '../options/quote-options';
import { resolveEnabledPaymentMethodPresentations } from '../payment-methods/persistence';
import { PaymentMethodPresentation } from '../payment-methods/types';
import { EntityReferenceRegistry } from '../references/reference-registry';
import { companyTaxScheme } from '../tax/resolve-invoice-tax';
import { mustNotReferToTax } from '../tax/tax-engine';
import { computeDocumentTotals, DocumentTotals, totalsRuleOf } from '../totals/compute-totals';
import { findLinkedCreditNote, LinkedCreditNote, linkedCreditNoteTotals } from '../totals/linked-credit-note';
import { withRoundedUnitPrices } from '../totals/round-unit-prices';
import { countryNameIn } from './language/country-name';
import { RenderLanguage } from './language/supported-languages';
import { resolveRecipientLanguage } from './language/resolve-recipient-language';
import { withIssuedBuyerIdentifiers } from '../buyer-identifiers/frozen-buyer-identifiers';
import { logoDataUriFor } from './branding/logo-storage';
import { renderDocumentHtml, RenderDocumentHtmlInput } from './render-html';
import { renderPdf } from './render-pdf';
import { buildEpcPayload, renderSepaQrDataUri } from './sepa-qr';
import { paymentTermDays, sellerTaxKind } from './tax-wording';
import { printsStatusLine, RenderPurpose } from './status-line-policy';
import { decryptCompany } from '@/modules/company/company-codec';

export interface RenderDocumentInstanceDeps {
  referenceRegistry: EntityReferenceRegistry;
}

/**
 * "Mentions obligatoires" — resolves the printed footer block for ONE instance.
 * Gated on `descriptor.usesLegalMentions` (types.ts's own header on why this is a document-TYPE
 * flag, not inferred from field presence): every non-invoice type today returns `[]` unconditionally,
 * so its own PDF is byte-for-byte unchanged by the legal mentions.
 *
 * `company.country` is the free-text column the country picker writes (the same field
 * `formats/semantic/build-semantic-invoice.ts`'s own `guessCountryCode` resolves for the CII/UBL
 * export) — but UNLIKE that bridge, this function does NOT fall back to 'FR' when the country cannot
 * be resolved: that bridge's fallback is a pre-existing, documented product default for its own
 * concern (a party's postal address always needs SOME country code to serialize); inventing the same
 * default here, for a DIFFERENT concern (which country's law applies), would be a guess the
 * "never invent a rule" discipline forbids. A company with a genuinely unresolvable country
 * simply prints no mentions in its PDF — never a throw, and never a silently-assumed jurisdiction.
 *
 * `issueDate` is read from the instance's own `data.issueDate` — the same field name
 * `formats/shared-build.ts` reads for BT-2, invoice-specific by construction (see that file's own
 * header): a document TYPE with no such field never sets `usesLegalMentions` in the first place, so
 * this function is never asked to resolve one for it. A missing or unparseable value returns `[]`
 * rather than guessing "today" — resolveInvoiceNotes` must be handed the document's OWN issue date,
 * never a stand-in, or the freeze property (`mentions/schema.ts`'s own header) would be silently
 * broken for exactly the record that most needs it (a document with bad data on file).
 *
 * APPENDED (2026-09-13) — `data.__crossBorderMentions`, the SAME sidecar
 * `formats/shared-build.ts#extractCrossBorderMentions` already reads for the semantic XML export (a
 * cross-border invoice's reverse-charge/intra-Community/export mention, or a domestic invoice from a
 * seller under a non-STANDARD tax scheme — `tax/resolve-invoice-tax.ts#applyDomesticTaxScheme`, the
 * fix for a company ticking "VAT exempt" in Settings). Before this, the PDF's own footer never showed
 * either kind of mention at all — only the downloaded EN 16931 XML did — so a seller mailing the PDF
 * straight to a customer (the common case; not everyone downloads the XML) would omit a mention the
 * law requires printed. Reused, never re-filtered a second way, and APPENDED after the
 * country-mandated mentions above — the SAME order `build-semantic-invoice.ts`'s own BG-1 already
 * uses. `subjectCode` is left unset for these (a `LegalMention` never carries a UNTDID 4451 subject
 * code, same as that bridge's own comment on this), which `ResolvedInvoiceNote` already allows as an
 * optional field — no separate type needed to satisfy `RenderableLegalMention` below.
 */
export function legalMentionsFor(
  descriptor: DocumentTypeDescriptor,
  companyCountry: string | null | undefined,
  data: Record<string, unknown>,
  seller: { reportingProfile?: unknown; exemptVat?: boolean } = {},
  // A linked credit note takes the tax mentions (exemption certificate, reverse charge) of its invoice.
  correctedInvoiceData: Record<string, unknown> = {},
): ResolvedInvoiceNote[] {
  const inherited = extractCrossBorderMentions(correctedInvoiceData).map((m) => ({
    text: m.text,
    legalRef: m.code,
  }));
  if (!descriptor.usesLegalMentions) return inherited;

  const countryMandated = ((): ResolvedInvoiceNote[] => {
    const rawIssueDate = data.issueDate;
    if (typeof rawIssueDate !== 'string' && typeof rawIssueDate !== 'number') return [];
    const issueDate = new Date(rawIssueDate);
    if (Number.isNaN(issueDate.getTime())) return [];

    const countryCode = guessCountryCode(companyCountry ?? undefined);
    return resolveInvoiceNotes(
      defaultMentionsCatalog.fileFor(countryCode),
      issueDate,
      mentionSellerProfile(countryCode, seller),
      data,
    );
  })();

  const crossBorder: ResolvedInvoiceNote[] = extractCrossBorderMentions(data).map((m) => ({
    text: m.text,
    legalRef: m.code,
  }));

  return [...countryMandated, ...crossBorder, ...inherited];
}

/**
 * "QR SEPA / GiroCode" — resolves the SEPA-payment QR block for ONE
 * instance, gated the same layered way `legalMentionsFor` above is: EVERY condition must hold before a
 * QR is even attempted — the document TYPE opts in (`descriptor.usesPaymentQr`), the seller has an
 * IBAN on file, the document's own `currency` field is EUR (SEPA Credit Transfer moves nothing else),
 * and the computed total is actually positive (nothing to collect on a zero or negative document —
 * `totals.grossMinor` is the SAME figure the totals block on the PDF already shows, never a separately
 * re-derived one). Any single condition failing returns `undefined` — no QR at all, never a broken
 * one — the same discipline `buildEpcPayload` itself holds internally for its own, narrower checks
 * (amount bounds, payload length).
 *
 * `displayNumber` is a separate parameter from `data`, deliberately: it lives on the INSTANCE
 * (`instance.displayNumber`, assigned by `numbering/` at issuance), not inside the document's own
 * user-editable `data` object — the exact same split `RenderDocumentHtmlInput.instance` vs `.company`/
 * `.totals` already draws below, and the reason `render-html.ts`'s own header gives for why
 * `displayNumber` is optional there too (absent/null before numbering, or for a type that never
 * numbers at all).
 */
export async function sepaPaymentQrFor(
  descriptor: DocumentTypeDescriptor,
  company: { name: string; iban?: string | null },
  totals: DocumentTotals,
  data: Record<string, unknown>,
  displayNumber: string | null | undefined,
): Promise<{ dataUri: string } | undefined> {
  if (!descriptor.usesPaymentQr) return undefined;
  if (!company.iban) return undefined;
  if (data.currency !== 'EUR') return undefined;
  if (!(totals.grossMinor > 0)) return undefined;

  const payload = buildEpcPayload({
    beneficiaryName: company.name,
    iban: company.iban,
    amountMinor: totals.grossMinor,
    currency: 'EUR',
    remittance: displayNumber,
  });
  // buildEpcPayload already re-checks amount bounds and the overall payload length — a `null` here
  // means one of ITS OWN guards tripped despite every gate above passing (e.g. a total over the
  // EPC069-12 ceiling), and the same "never a broken QR" rule applies: render nothing.
  if (!payload) return undefined;

  return { dataUri: await renderSepaQrDataUri(payload) };
}

/**
 * "Payment methods" — resolves the "how to pay" block for ONE instance, gated
 * the same layered way `sepaPaymentQrFor` right above is: this document TYPE must opt in
 * (`descriptor.usesPaymentMethods`), and even then, an empty array (no method the company has
 * ENABLED — `payment-methods/persistence.ts`) is a perfectly normal outcome, not an error — see that
 * function's own header, and `render-html.ts`'s own "nothing, not an empty frame" rule for `paymentMethods`.
 *
 * `amountMinor` is passed only when POSITIVE — the exact same guard `sepaPaymentQrFor` holds for its
 * own QR — so a zero/negative-total document (nothing owed) never hands a method a nonsensical amount
 * to build a "pay X" link from; every built-in method already degrades to "no link" without one (see
 * `PaymentMethodRenderContext`'s own header), this is only the belt to that braces.
 */
export async function paymentMethodsFor(
  descriptor: DocumentTypeDescriptor,
  companyId: string,
  totals: DocumentTotals,
  data: Record<string, unknown>,
  displayNumber: string | null | undefined,
): Promise<PaymentMethodPresentation[]> {
  if (!descriptor.usesPaymentMethods) return [];

  const currency = typeof data.currency === 'string' ? data.currency : undefined;
  // Issue #416 ("payment methods per client") - the SAME client id `recipientClientFor` resolves
  // just above, read off the descriptor's own 'client' reference field (`clientIdFromData`). A
  // dangling/cross-tenant/absent id resolves the restriction to "none on file" (unrestricted), never
  // a throw - see `resolveEnabledPaymentMethodPresentations`'s own header on why a rendering gap must
  // never block issuing/sending the document itself.
  const clientId = clientIdFromData(descriptor, data);
  return resolveEnabledPaymentMethodPresentations(
    companyId,
    {
      amountMinor: totals.grossMinor > 0 ? totals.grossMinor : undefined,
      currency,
      reference: displayNumber ?? undefined,
    },
    clientId,
  );
}

/**
 * Custom fields — resolves the "additional fields" block for ONE
 * instance: every DOCUMENT-target custom field definition for `companyId`/`typeId` that ACTUALLY
 * CARRIES A VALUE on `data`, paired with the raw value itself (`render-html.ts`'s own block formats
 * it, by kind — see `RenderDocumentHtmlInput.customFields`'s own header for why this hands over the
 * descriptor+value pair rather than a pre-formatted string).
 *
 * Resolved with `includeArchived: true`, deliberately UNLIKE the create/edit FORM's own fetch
 * (`company-custom-fields.controller.ts`'s `GET .../resolved`, active-only): a PDF is regenerated
 * on demand, every time it is downloaded, from whatever is CURRENTLY in `data` — an already-issued
 * document that has a value for a definition a company later archived (renamed away, or retired)
 * must keep printing that value on every future re-download, exactly as it always did, which is only
 * possible if archived definitions still resolve here. Never a live/DB round trip surprise for a
 * company with none defined at all: `resolveDocumentCustomFieldDescriptors` returns `[]` instantly
 * when this company has no DOCUMENT-target rows for this type, the routine case.
 */
async function companyCustomFieldsFor(
  companyId: string,
  typeId: string,
  data: Record<string, unknown>,
): Promise<{ field: DocumentFieldDescriptor; value: unknown }[]> {
  const fields = await resolveDocumentCustomFieldDescriptors(companyId, typeId, { includeArchived: true });
  return fields
    .map((field) => ({ field, value: data[field.key] }))
    .filter(({ value }) => value !== undefined && value !== null && value !== '');
}

/**
 * The document's client or supplier (language and postal address), or `null` when the type has no
 * such field or the id resolves to nothing. Scoped by `companyId` because the id is read straight off
 * the document and never checked at write time: another company's client must resolve to nothing.
 */
async function recipientClientFor(
  companyId: string,
  descriptor: DocumentTypeDescriptor,
  data: Record<string, unknown>,
) {
  const clientId = clientIdFromData(descriptor, data);
  if (!clientId) return null;

  return prisma.client.findFirst({
    where: { id: clientId, companyId },
    select: {
      language: true,
      address: true,
      addressLine2: true,
      postalCode: true,
      city: true,
      state: true,
      country: true,
      countryCode: true,
      type: true,
      vatRegistered: true,
      partyIdentifiers: { select: { scheme: true, value: true } },
    },
  });
}

/** The recipient block printed next to the seller: the client's resolved label and postal address. */
function recipientPartyFor(
  descriptor: DocumentTypeDescriptor,
  referenceLabels: Record<string, string>,
  client: Awaited<ReturnType<typeof recipientClientFor>>,
  identifiers: PrintedIdentifier[],
  language: RenderLanguage,
): RenderDocumentHtmlInput['recipient'] {
  const clientField = findClientReferenceField(descriptor);
  const name = clientField ? referenceLabels[clientField.key] : undefined;
  if (!clientField || !client || !name) return undefined;

  return {
    fieldKey: clientField.key,
    name,
    address: client.address,
    addressLine2: client.addressLine2,
    postalCode: client.postalCode,
    city: client.city,
    state: client.state,
    country: countryNameIn(language, client),
    identifiers,
  };
}

/** The document's own 'client' reference field value, read straight off `data` - the SAME resolution
 *  `recipientClientFor` above used to inline, now shared with `paymentMethodsFor` (issue #416):
 *  both need "which client, if any, is this document FOR", neither needs a second spelling of how to
 *  find it. `undefined` for a type with no such field, or a present field with no/a wrong-typed value
 * - never thrown, the same "a rendering gap must never block issuing/sending the document itself"
 *  discipline every other resolver in this file already holds. */
function clientIdFromData(
  descriptor: DocumentTypeDescriptor,
  data: Record<string, unknown>,
): string | undefined {
  const clientField = findClientReferenceField(descriptor);
  const clientId = clientField ? data[clientField.key] : undefined;
  return typeof clientId === 'string' && clientId !== '' ? clientId : undefined;
}

/** What `render-html.ts` needs to print a linked credit note: the corrected invoice's number and
 *  date in the header, and its selected rows as the invoice's own line table. */
/** The line table without its tax rate column, for a seller that must not refer to the tax. */
function withoutVatRateColumn(descriptor: DocumentTypeDescriptor): DocumentTypeDescriptor {
  return {
    ...descriptor,
    fields: descriptor.fields.map((field) =>
      field.fields
        ? {
            ...field,
            fields: field.fields.map((sub) => (sub.key === 'vatRate' ? { ...sub, notPrinted: true } : sub)),
          }
        : field,
    ),
  };
}

function linkedCreditNoteRenderInput(
  descriptor: DocumentTypeDescriptor,
  linked: LinkedCreditNote,
): Pick<RenderDocumentHtmlInput, 'correctedInvoice' | 'resolvedRowSelections'> {
  const invoiceIssueDate =
    typeof linked.invoiceIssueDate === 'string' ? linked.invoiceIssueDate.slice(0, 10) : null;
  const resolvedRowSelections: NonNullable<RenderDocumentHtmlInput['resolvedRowSelections']> = {};
  for (const field of descriptor.fields) {
    if (field.kind !== 'rowSelection' || field.sourceField !== 'invoice' || !field.sourceArrayField) continue;
    const sourceArrayField = linked.pricingDescriptor.fields.find(
      (candidate) => candidate.key === field.sourceArrayField && candidate.kind === 'array',
    );
    if (!sourceArrayField) continue;
    resolvedRowSelections[field.key] = {
      field: sourceArrayField,
      rows: linked.invoice.linePriceRoundedFirst
        ? (withRoundedUnitPrices(linked.pricingDescriptor, linked.pricingData)[
            field.sourceArrayField
          ] as Record<string, unknown>[])
        : (linked.pricingData.lines as Record<string, unknown>[]),
    };
  }
  return {
    correctedInvoice: { displayNumber: linked.invoice.displayNumber ?? null, issueDate: invoiceIssueDate },
    resolvedRowSelections,
  };
}

export interface RenderedDocumentInstance {
  pdf: Buffer;
  /** REUSED by the send path's email template (`actions/email-template.ts`'s `totalGross`) — this is
   *  the ONE `computeDocumentTotals` call for a given send, never a second one. */
  totals: DocumentTotals;
  /** REUSED the same way, for `recipientName` — see `buildEmailTemplateParts`. */
  referenceLabels: Record<string, string>;
  /** `Company.documentLocale`, for the covering email's amounts. */
  documentLocale?: string | null;
  /** REUSED for `companyName` — the exact name already fetched to put in the PDF's own header. */
  companyName: string;
  /** REUSED by the send path (`actions/send-document-email.ts`) to resolve the SAME language the PDF
   *  was just rendered in for the accompanying email's own default template — see
   *  `language/resolve-recipient-language.ts`. Computed once, here, never twice. */
  language: RenderLanguage;
  /**
   * Issue #373 ("quotes with options") - whether THIS document offers 2+ options, i.e. whether
   * `totals` right above is a MEANINGLESS sum a caller must not print as "the total". REUSED by the
   * send path (`actions/send-document-email.ts`) to keep its own `{totalGross}` placeholder honest -    * see `email-template.ts#buildEmailTemplateParts`'s own `multipleOptions` param.
   */
  hasMultipleOptions: boolean;
  /** REUSED by the send path the exact same way `totals`/`referenceLabels`/`companyName` already are
   *  — the SAME "Payment methods" presentations just printed on the PDF, appended to the covering
   *  email (`actions/send-document-email.ts`) so the two never disagree about which methods a company
   *  currently offers. Empty for a type that never opts in (`descriptor.usesPaymentMethods`), or one
   *  that opts in with nothing currently enabled — see `paymentMethodsFor`'s own header. */
  paymentMethods: PaymentMethodPresentation[];
}

/**
 * The ONE place the HTML->PDF pipeline (renderDocumentHtml + renderPdf), the reference-label
 * resolution, and the totals computation are composed for a single document instance. Extracted out
 * of `DocumentsService.renderInstancePdf` (documents.service.ts, now a thin wrapper around this
 * function) so the document-SEND paths — the quote's own "send" (actions/generic-actions.ts) and the
 * invoice's "email" transport (transports/email-transport.ts) — attach the EXACT SAME PDF a user gets
 * from "GET /documents/:id/pdf", instead of a second implementation of any of this (see
 * actions/send-document-email.ts, the shared caller both of those go through).
 *
 * Takes the DESCRIPTOR already resolved by the caller, deliberately, rather than a `typeId` plus a
 * `DocumentTypeRegistry`: `DocumentsService`'s own "GET .../pdf" route resolves the MERGED descriptor
 * (native fields + whatever a third party attached via `ActionExtensionRegistry` — see
 * `mergedDescriptor`); the send paths resolve only the type's NATIVE one
 * (`DocumentTypeRegistry.resolve`). Both are the SAME descriptor for rendering purposes — an
 * extension only ever adds to `actions`, never to `fields` (`ActionExtensionRegistry`'s own shape
 * proves it: it stores nothing but `DocumentActionDescriptor`s), and `fields` is all this function
 * (and `computeDocumentTotals`) ever reads. Depending on `ActionExtensionRegistry` here to compute
 * the merge anyway would also be a genuine CIRCULAR dependency, not a shortcut: that registry is
 * itself built FROM `ActionRegistry` (documents.module.ts's `buildActionExtensionRegistry`), which is
 * exactly where the send actions this function serves are registered. Accepting an already-resolved
 * descriptor sidesteps the question instead of fighting it.
 */
export async function renderDocumentInstance(
  deps: RenderDocumentInstanceDeps,
  companyId: string,
  descriptor: DocumentTypeDescriptor,
  instance: Pick<
    DocumentInstanceResult,
    | 'id'
    | 'status'
    | 'data'
    | 'createdAt'
    | 'displayNumber'
    | 'atcud'
    | 'acceptedOption'
    | 'vatNationalCurrency'
    | 'vatNationalCurrencyTaxableMinor'
    | 'vatNationalCurrencyVatMinor'
    | 'vatNationalCurrencyRate'
    | 'vatNationalCurrencyRateAsOf'
    | 'buyerIdentifiers'
    | 'linePriceRoundedFirst'
  >,
  // Issue #494: required, so every caller says which copy it renders. See `status-line-policy.ts`.
  purpose: RenderPurpose,
): Promise<RenderedDocumentInstance> {
  const storedCompany = await prisma.company.findUnique({
    where: { id: companyId },
    // `iban: true` — "QR SEPA / GiroCode": read here for `sepaPaymentQrFor`
    // below, never rendered directly in the company header block (`render-html.ts` has no field for
    // it there). `language: true`: the FALLBACK layer for `recipientClientFor` below, read
    // unconditionally (it's one column on a row this function fetches anyway). The three
    // `branding*` columns (chantier B) feed `render-html.ts`'s own `branding` input below.
    // `exemptVat: true` — read here for `computeDocumentTotals`'s own `sellerExemptVat` option below
    // (`DocumentTotals.showVat`), never rendered directly in `render-html.ts`'s company header block.
    select: {
      name: true,
      address: true,
      addressLine2: true,
      city: true,
      postalCode: true,
      state: true,
      country: true,
      countryCode: true,
      iban: true,
      language: true,
      documentLocale: true,
      exemptVat: true,
      partyIdentifiers: { select: { scheme: true, value: true } },
      companyLaw: true,
      reportingProfile: true,
      brandingAccentColor: true,
      brandingFont: true,
      brandingLogoId: true,
      brandingTemplate: true,
    },
  });
  const company = decryptCompany(companyId, storedCompany);
  if (!company) {
    throw new NotFoundException(`Company "${companyId}" not found.`);
  }

  const instanceData = (instance.data as Record<string, unknown>) || {};
  const referenceLabels: Record<string, string> = {};
  const linkedCreditNote = await findLinkedCreditNote(companyId, descriptor.id, instanceData);
  // A linked credit note may store no client of its own: it is then its invoice's client.
  const partyData =
    linkedCreditNote && !instanceData.client
      ? { ...instanceData, client: linkedCreditNote.pricingData.client }
      : instanceData;

  for (const field of descriptor.fields) {
    if (field.kind !== 'reference' || (!field.entity && !field.entities)) continue;

    const value = partyData[field.key];
    if (!value) continue;

    let entityName: string | undefined;
    let refId: string | undefined;

    if (field.entities) {
      // Multi-target reference: value is { entity, id }
      const multiValue = value as { entity?: string; id?: string } | undefined;
      entityName = multiValue?.entity;
      refId = multiValue?.id;
    } else {
      // Single-target reference: value is just an id string
      entityName = field.entity;
      refId = String(value);
    }

    if (!entityName || !refId) continue;

    try {
      const resolved = await deps.referenceRegistry.resolve(entityName).resolve(companyId, refId);
      if (resolved?.label) {
        referenceLabels[field.key] = resolved.label;
      }
    } catch {
      // Gracefully fall back to the raw id if resolution fails (an unregistered entity, a dangling
      // reference) — a rendering gap must never block issuing/sending the document itself, the same
      // discipline DocumentsService.renderInstancePdf always held here.
      referenceLabels[field.key] = refId;
    }
  }

  // A franchise-base seller's DRAFT can still carry a stray non-zero line rate until "send" rewrites
  // every line to 0% (`tax/resolve-invoice-tax.ts#applyDomesticTaxScheme`) — `sellerExemptVat` hides
  // the redundant VAT row on THIS PDF (draft preview or final) without waiting for that resolution,
  // and without touching a single net/vat/gross figure (see `DocumentTotals.showVat`'s own header).
  const totalsOptions = { sellerExemptVat: company.exemptVat, ...totalsRuleOf(instance) };
  // A document issued with the price rounded first also prints it that way, so each row still adds up.
  const printedData = instance.linePriceRoundedFirst
    ? withRoundedUnitPrices(descriptor, instanceData)
    : instanceData;
  // Issue #507 - a LINKED credit note owns no amounts: its total, and the rows its "Corrected lines"
  // prints, are the corrected invoice's selected rows priced with the invoice's own descriptor
  // (`totals/linked-credit-note.ts`, the one rule settlement and the XML export already read).
  // `computeDocumentTotals` over the note's own (empty) `lines` printed "Total 0.00" and a list of raw
  // row ids. A FREE credit note, and every other type, is priced exactly as before.
  const totals = linkedCreditNote
    ? linkedCreditNoteTotals(linkedCreditNote, totalsOptions)
    : computeDocumentTotals(descriptor, instanceData, totalsOptions);
  // Issue #373 ("quotes with options") - `isQuoteWithOptions` gates this on the document actually
  // BEING a quote (`descriptor.id === 'quote'`), not merely on its lines happening to carry an
  // `option` tag - review point #4 ("option mode is not restricted to quotes"): the old
  // `computeQuoteOptionTotals(instanceData)` call trusted that no OTHER type's line shape would ever
  // carry that tag, which `rejectStrayOptionTag` (documents.service.ts#runAction) now actually
  // enforces at write time, but this render path must never rely on that alone either. When it is NOT
  // null, `optionGroups` below replaces the ordinary `totals` in what `renderDocumentHtml` actually
  // prints - see that input's own header on why a quote with 2+ options shows NO global total.
  // `totalsOptions` (review point #3, "wrong VAT line for VAT-exempt companies") - forwarded here the
  // SAME way it is to the single-total `totals` right above: a franchise-base seller whose lines still
  // carry a non-zero rate must not print "VAT 20%" under an option any more than it does under the
  // single total.
  const quoteOptionTotals = isQuoteWithOptions(descriptor.id, instanceData)
    ? computeQuoteOptionTotals(instanceData, totalsOptions)
    : null;
  // Issue #373 follow-up: a line nobody tagged with an `option` at all ("Setup fee") is COMMON to
  // every option above (already folded into each one's own `totals` - see that function's own
  // header) - this is its own, separate, informational total for the PDF's dedicated "Common to all
  // options" group, never a second option to choose from. Null whenever there is nothing to show one
  // for (0/1 options, or 2+ options but every line is tagged), or whenever the document is not a
  // quote at all (same `isQuoteWithOptions` gate as `quoteOptionTotals` above).
  const quoteCommonLineTotals = quoteOptionTotals
    ? computeCommonLineTotals(instanceData, totalsOptions)
    : null;
  const liveRecipientClient = await recipientClientFor(companyId, descriptor, partyData);
  const recipientClient = liveRecipientClient && withIssuedBuyerIdentifiers(liveRecipientClient, instance);
  const language = resolveRecipientLanguage(recipientClient?.language, company.language);
  const paymentMethods = await paymentMethodsFor(
    descriptor,
    companyId,
    totals,
    instanceData,
    instance.displayNumber,
  );
  const customFields = await companyCustomFieldsFor(companyId, descriptor.id, instanceData);

  // A mention whose own placeholder cannot be resolved for this issue date
  // (`mentions/invoice-notes.ts#UnresolvedInvoiceNotePlaceholderError` — a catalog with no value
  // covering the date, e.g. a pre-2026 French invoice against `lateFeeRate`, or a maintenance lapse
  // past the catalog's own last dated window) is a DATA problem the caller can act on — a wrong or
  // stale legal mention, never a server bug — so it becomes a named 400 here, the exact same
  // "isInvoiceTaxBlockError-shaped" treatment `invoice-actions.ts`'s own cross-border-tax preflight
  // already gives `UnresolvedBuyerCountryError`/`ForeignVatRateError` and their siblings. Left
  // uncaught, this would otherwise surface as a bare 500 to whoever downloads or is sent this PDF —
  // exactly the "silent break" this named error type exists to prevent from happening TWICE (once as
  // a printed `{token}`, once as an unexplained crash).
  let legalMentions: ResolvedInvoiceNote[];
  try {
    legalMentions = legalMentionsFor(
      descriptor,
      company.countryCode || company.country,
      instanceData,
      company,
      linkedCreditNote?.invoice.data as Record<string, unknown> | undefined,
    );
  } catch (error) {
    if (error instanceof UnresolvedInvoiceNotePlaceholderError) {
      throw new BadRequestException(error.message);
    }
    throw error;
  }

  const printStatus = printsStatusLine(descriptor, instance.status, purpose);
  const seller = invoiceSeller(company);
  // Only a working copy names a missing identifier: the copy a client keeps never prints a gap.
  const includeMissingRequired = !!descriptor.usesLegalMentions && printStatus;
  const partyIdentifiers = printedPartyIdentifiers({
    seller,
    buyer: recipientClient ? invoiceBuyer(recipientClient) : undefined,
    supplyTypes: invoiceSupplyTypes(instanceData),
    includeMissingRequired,
  });
  const companyLaw = companyLawMentions({
    countryCode: seller.countryCode,
    documentTypeId: descriptor.id,
    language,
    details: company.companyLaw,
    identifiers: seller.identifiers,
  }).lines.filter((line) => includeMissingRequired || line.parts.every((part) => 'text' in part));

  const sellerCountryName = countryNameIn(language, company);
  const taxKind = sellerTaxKind(seller.countryCode);
  const buyerCountryCode = recipientClient ? invoiceBuyer(recipientClient).countryCode : undefined;
  // A supplier is not the buyer, so its state never names the tax.
  const recipientIsBuyer = findClientReferenceField(descriptor)?.entity === 'client';
  const taxJurisdiction =
    taxKind === 'SALES_TAX' && recipientIsBuyer && buyerCountryCode === seller.countryCode
      ? recipientClient?.state?.trim().toUpperCase() || undefined
      : undefined;

  const silentOnTax = mustNotReferToTax(companyTaxScheme(company), seller.countryCode ?? '');
  const printedDescriptor = silentOnTax ? withoutVatRateColumn(descriptor) : descriptor;

  const html = renderDocumentHtml({
    descriptor: printedDescriptor,
    instance: {
      id: instance.id,
      status: instance.status,
      data: printedData,
      createdAt: instance.createdAt,
      displayNumber: instance.displayNumber,
      atcud: instance.atcud,
    },
    printStatus,
    company: { ...company, country: sellerCountryName, identifiers: partyIdentifiers.seller, companyLaw },
    recipient: recipientPartyFor(
      descriptor,
      referenceLabels,
      recipientClient,
      partyIdentifiers.buyer,
      language,
    ),
    referenceLabels,
    ...(linkedCreditNote
      ? linkedCreditNoteRenderInput(
          printedDescriptor,
          silentOnTax
            ? {
                ...linkedCreditNote,
                pricingDescriptor: withoutVatRateColumn(linkedCreditNote.pricingDescriptor),
              }
            : linkedCreditNote,
        )
      : {}),
    totals,
    // Issue #517, see `RenderDocumentHtmlInput.vatNationalCurrency`'s own header. `null`/absent for
    // every document that never froze one (no active country requirement, or same-currency invoice).
    // `vatNationalCurrency` itself is the single "is there anything to print" signal, the same
    // "one column stands for the whole group" convention `shared-build.ts#buildEuInvoiceForDocument`
    // already uses for the identical five-columns-set-together fact).
    vatNationalCurrency: instance.vatNationalCurrency
      ? {
          currency: instance.vatNationalCurrency,
          vatMinor: instance.vatNationalCurrencyVatMinor ?? 0,
          taxableMinor: instance.vatNationalCurrencyTaxableMinor ?? null,
          rate: instance.vatNationalCurrencyRate ? Number(instance.vatNationalCurrencyRate.toString()) : 0,
          rateAsOf: instance.vatNationalCurrencyRateAsOf
            ? instance.vatNationalCurrencyRateAsOf.toISOString().slice(0, 10)
            : '',
        }
      : null,
    optionGroups: quoteOptionTotals
      ? {
          arrayFieldKey: 'lines',
          groupFieldKey: 'option',
          acceptedOption: instance.acceptedOption,
          // The common group, when there is one, comes FIRST - a reader meets "what's in every
          // option" before "what differs between them". Never gets the "Accepted" badge (see
          // render-html.ts's own `renderOptionGroupsField`: `isCommon` groups are never matched
          // against `acceptedOption`).
          groups: [
            ...(quoteCommonLineTotals
              ? [{ label: '', totals: quoteCommonLineTotals.totals, isCommon: true }]
              : []),
            ...quoteOptionTotals.map((entry) => ({ label: entry.option, totals: entry.totals })),
          ],
        }
      : undefined,
    language,
    documentLocale: company.documentLocale,
    taxKind,
    taxJurisdiction,
    // Printed on the invoice only: on a quote the due date is a proposal, not an agreed term yet.
    paymentTermDays: descriptor.usesLegalMentions ? paymentTermDays(instanceData) : undefined,
    legalMentions,
    paymentQr: await sepaPaymentQrFor(descriptor, company, totals, instanceData, instance.displayNumber),
    paymentMethods,
    remitTo:
      descriptor.usesLegalMentions && defaultMentionsCatalog.fileFor(seller.countryCode)?.remitTo
        ? {
            name: company.name,
            address: company.address,
            addressLine2: company.addressLine2,
            city: company.city,
            postalCode: company.postalCode,
            state: company.state,
            country: sellerCountryName,
          }
        : undefined,
    customFields,
    branding: {
      accentColor: company.brandingAccentColor,
      font: company.brandingFont,
      logoDataUri: await logoDataUriFor(companyId, company.brandingLogoId),
      template: company.brandingTemplate,
    },
  });

  // Portugal's ATCUD "on every page" (Portaria n.º 195/2020, art. 4.º n.º 3) — the SAME string just
  // printed once in the body above, additionally repeated as a PDF footer on every page Chromium lays
  // out (see `renderPdf`'s own header on why this needs Chromium's native footer mechanism rather than
  // anything expressible in the main document's own HTML/CSS). Absent for every document with no
  // `atcud` at all — every non-Portuguese, or non-invoice, PDF keeps the exact page setup it always had.
  const pdf = await renderPdf(html, instance.atcud ? { footerText: instance.atcud } : {});

  return {
    pdf,
    totals,
    referenceLabels,
    documentLocale: company.documentLocale,
    companyName: company.name,
    language,
    paymentMethods,
    hasMultipleOptions: quoteOptionTotals !== null,
  };
}
