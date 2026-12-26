import { BadRequestException, NotImplementedException } from '@nestjs/common';

import { WebhookEvent } from '../../../../prisma/generated/prisma/client';
import { logger } from '@/logger/logger.service';
import { isDemoModeEnabled } from '@/modules/demo/demo-flag';
import { decimalsFor, toMinor } from '@/utils/financial';

import {
  B2gClientRoutingDecision,
  B2gRoutingRuleView,
  resolveClientB2gRouting,
} from '../b2g-routing/b2g-routing';
import { loadRatesSafely } from '../../company/currency-rates/currency-rates.store';
import {
  resolveClientCountryCode,
  resolveClientType,
  resolveCompanyCountryCode,
  resolveCompanyProfile,
} from '../country-policy/country-policy';
import { resolveInvoiceValidationTransmission } from '../country-policy/invoice-validation-transmission';
import { runDomesticInvoiceCurrencyPreflight } from '../country-policy/domestic-currency-issuance';
import { buildInvoiceDescriptor, INVOICE_CANCELLABLE_FROM } from '../descriptors/invoice.descriptor';
import { lockedStatusConflict } from '../descriptors/lifecycle';
import { stripSidecarKeys } from '../descriptors/validate';
import { takeDocumentNumberForTransitionWithStatus } from '../numbering/take-number';
import { findOwnedDocument, updateDocumentStatus } from '../persistence';
import { DocumentEventPublisher } from '../queue/document-events';
import { DocumentWebhookEmitter } from '../queue/document-webhooks';
import { dispatchDocumentWebhookSafely } from '../queue/dispatch-document-webhook';
import { DocumentActionQueueDispatcher } from '../queue/queue.constants';
import { reportOnDocumentEvent } from '../reporting/on-document-event';
import { computeSettlement, describeSettlement } from '../settlement/compute-settlement';
import { resolvePaymentConversion } from '../settlement/convert-payment';
import { resolveCreditsForDocument, toSettlementCreditInputs } from '../settlement/credits';
import { crossedIntoSettled, emitDocumentSettled } from '../settlement/document-settled';
import { listPayments, recordPayment, toSettlementPaymentInputs } from '../settlement/payments';
import { applyStockOnIssuance, decrementsStockOnIssuance } from '../stock/apply-stock-on-issuance';
import { isInvoiceTaxBlockError } from '../tax/resolve-invoice-tax';
import { resolveInvoiceCrossBorderTaxForCompany } from '../tax/load-and-resolve';
import { computeDocumentTotals } from '../totals/compute-totals';
import { ActiveChannelMandate, activeChannelMandateForOperation } from '../transports/channel-policy/mandate';
import { getCompanyInvoiceTransportId } from '../transports/company-transport';
import {
  DocumentTransport,
  TransportRegistry,
  UnknownTransportError,
} from '../transports/transport-registry';
import {
  attachVatNationalCurrencyToNumberedDocument,
  runVatCurrencyPreflight,
} from '../vat-currency/vat-currency-issuance';
import { asyncSendDescriptorFlags, runAsyncSendAction } from './async-send';
import { ActionContext, ActionRegistry, ActionResult } from './action-registry';
import { attachAtcudToNumberedDocument, runAtcudPreflight } from './atcud-issuance';
import { assertClientReadyForInvoice } from './client-issuance-readiness';
import { assertInvoiceIdentifiersPresent } from './invoice-identifier-readiness';
import {
  performSaveDraft,
  registerDeleteAction,
  registerRecordPaymentParamsDefaults,
} from './generic-actions';
import { assertRecordablePayment } from './payment-guards';

export interface InvoiceActionDeps {
  transportRegistry: TransportRegistry;
  queueDispatcher: DocumentActionQueueDispatcher;
  /** See `async-send.ts`'s own `RunAsyncSendInput.events` header. */
  events?: DocumentEventPublisher;
  /**
   * See `async-send.ts`'s own `RunAsyncSendInput.webhooks` header:
   * `DOCUMENT_SENT`/`DOCUMENT_CREATED` now, generic across every type (the old per-type
   * `INVOICE_SENT` is purged from the schema by that same commit) — this is what makes it actually
   * fire, from the ONE point a transmission is genuinely known to have succeeded, instead of never at
   * all.
   */
  webhooks?: DocumentWebhookEmitter;
}

/**
 * "country-mandated channel" — resolves the issuing company's own COUNTRY and asks
 * whether it MANDATES a channel for THIS invoice (`channel-policy/mandate.ts`, evaluated against the
 * invoice's own issue date, never the server's clock - see that file's own header). Undefined for
 * any company whose country's own channel-policy fact does not (yet) declare a
 * `requirement: 'mandated'` - see `channel-policy/data/*.json` for which countries currently do, a
 * set this function never enumerates itself so that arming a new one stays a data change, never a
 * code change here — and for any company whose country cannot even be resolved — exactly the same
 * "no permissive fallback, but also no invented block" posture `country-policy.ts`'s own
 * `resolveCompanyCountryCode` callers already hold elsewhere in this module.
 *
 * THE BUYER'S OWN COUNTRY IS PART OF THE QUESTION, not a refinement of it: a national channel
 * mandate governs a DOMESTIC operation (France's CGI art. 289 bis binds emission through a
 * plateforme agréée between taxable persons established in France; Italy's D.Lgs. 127/2015 art. 1
 * comma 3 binds SdI invoicing "tra soggetti residenti o stabiliti nel territorio dello Stato"), so
 * an invoice to a client established abroad is outside it. Hence `resolveClientCountryCode` here and
 * `activeChannelMandateForOperation` rather than the country-level `activeChannelMandateFor` - see
 * that function's own header for the full reasoning, including why an UNRESOLVED buyer country is
 * treated as domestic (fail-closed) and why the DECLARATION each side may still owe its own
 * administration (France's e-reporting, CGI art. 290; Italy's comma 3-bis data transmission) is
 * neither discharged nor represented by this product.
 *
 * This is a DIFFERENT use of the buyer's country from `resolveClientB2gRouting`'s, which asks
 * whether the client is a public body and applies ITS country's own B2G regime - see this file's own
 * B2G section header for that precedence. Here the buyer's country only ever NARROWS the seller's
 * own mandate; it never imports the buyer country's mandate in its place.
 */
async function resolveActiveInvoiceMandate(
  companyId: string,
  issueDate: string | undefined,
  clientId: string | undefined,
): Promise<{ countryCode: string; mandate: ActiveChannelMandate } | undefined> {
  const countryCode = await resolveCompanyCountryCode(companyId);
  if (!countryCode) return undefined;
  const buyerCountryCode = await resolveClientCountryCode(companyId, clientId);
  const buyerType = await resolveClientType(companyId, clientId);
  const sellerProfile = await resolveCompanyProfile(companyId);
  const mandate = activeChannelMandateForOperation({
    sellerCountryCode: countryCode,
    buyerCountryCode,
    buyerType,
    sellerProfile,
    issueDate,
  });
  return mandate ? { countryCode, mandate } : undefined;
}

/** `${sourceText} (checked ${date})` — the one line every mandate-refusal message below reuses so the
 *  SOURCE is always named, never just the channel's id. */
function describeMandateSource(mandate: ActiveChannelMandate): string {
  return `"${mandate.provenance.sourceText}" (checked ${mandate.provenance.sourceCheckedAt})`;
}

/**
 * B2G routing (`b2g-routing/`) — a client marked GOVERNMENT (`Client.kind`) changes which channel an
 * invoice addressed to it must use, per THAT CLIENT's OWN country — never the seller's. This is a
 * DIFFERENT axis from the seller-country mandate just above: that mandate asks "does
 * the ISSUING COMPANY's country force a channel on every invoice it sends"; B2G routing asks "does
 * the RECIPIENT's status as a public body, in ITS OWN country, force a channel on THIS ONE invoice".
 *
 * ## PRECEDENCE — the exact reason this check runs FIRST in `resolveInvoiceTransport`, before the
 * seller-country mandate is even consulted
 *
 * A B2G rule, once it applies, decides the WHOLE question by itself — it does not merely add one more
 * constraint on top of the seller-country mandate or the company's free choice, it REPLACES them for
 * this invoice: `resolveClientB2gRouting`'s own `applies: true` short-circuits `resolveInvoiceTransport`
 * below entirely, so `activeChannelMandateFor` (item 11) is never even called for a government client,
 * regardless of what the ISSUING company's own country would otherwise mandate. This is deliberate,
 * not an oversight: a B2G obligation is a regime of the DESTINATION (directive 2014/55/UE itself binds
 * the RECEIVING contracting authority, never the seller's own country — see `countries/data/fr.json (section "b2gRouting")`'s
 * own EU-baseline note), so a French seller invoicing a German public body follows GERMANY's B2G rule,
 * never France's own seller-country PDP mandate, even though that seller would otherwise be bound by
 * it for every OTHER invoice it sends. Precedence, in order: (1) a B2G rule for the CLIENT's country,
 * when the client is GOVERNMENT; (2) failing that, the SELLER's own country mandate; (3)
 * failing that, the company's free transport choice. A BUSINESS client (the default, and every client
 * that predates this mechanism) sees NO change at all — `resolveClientB2gRouting` returns
 * `applies: false` and every line below this comment runs exactly as it did before B2G routing was added.
 *
 * ## The three outcomes `resolveB2gInvoiceTransport` below can reach, all HONEST, never a silent B2B
 * fallback ("the wrong channel to a government is worse than a block")
 *
 *  - the client's own country cannot be resolved to an ISO code at all → refused, naming the client
 *    and asking for an explicit country code;
 *  - the country resolves but has NO B2G rule declared (`b2g-routing/data/` has no file for it) →
 *    refused, naming the country and where to add one — never silently treated as an ordinary B2B
 *    send;
 *  - a rule exists: its `requiredClientIdentifiers` (e.g. a French SIRET) are checked against the
 *    client's own `PartyIdentifier`s FIRST — missing one refuses, naming the exact identifier, the
 *    screen to fill it in (the client's own edit form), and the rule's own sourced `why`; then its
 *    `requiredDocumentFields` marked `required: true` (e.g. Germany's Leitweg-ID, carried generically
 *    as `data.buyerReference`) are checked against THIS invoice's own submitted fields, same refusal
 *    shape; only once both pass is `rule.transportId` actually resolved against the live registry —
 *    a rule naming a channel not yet implemented (e.g. `"zre-ozgre"` — see each shipped file's own
 *    header for why that is this model's own thesis, not a gap; `"chorus-pro"` used to be this
 *    example too, until `transports/chorus-pro-transport.ts` registered it, proven live in
 *    qualification 2026-09-14 — see `credentials-guide.md` §3) refuses too, naming exactly that
 *    channel and citing the rule's own source.
 */
function b2gUnresolvedCountryMessage(decision: B2gClientRoutingDecision): string {
  return (
    'This client is marked as a government body, but its own country could not be resolved to a ' +
    `recognized ISO 3166-1 code ("${decision.clientCountryRaw ?? 'unknown'}") — set an explicit ` +
    'country code on the client (Clients → this client → Country) before sending it an invoice.'
  );
}

function b2gNoRuleMessage(decision: B2gClientRoutingDecision): string {
  return (
    `No B2G routing rule is declared for "${decision.countryCode}" — sending an invoice to a public-` +
    'sector body in this country is not covered yet. To unblock it, add ' +
    `backend/src/modules/documents/b2g-routing/data/${decision.countryCode!.toLowerCase()}.json ` +
    '(see fr.json/de.json/it.json in that directory for the format) and restart the backend so the ' +
    'boot upsert picks it up.'
  );
}

function b2gMissingIdentifierMessage(countryCode: string, rule: B2gRoutingRuleView, scheme: string): string {
  const requirement = rule.requiredClientIdentifiers.find((r) => r.scheme === scheme)!;
  return (
    `${countryCode} requires this government client to have a "${requirement.label}" ` +
    `(${requirement.scheme}) on file before an invoice can be sent to it — ${requirement.why} Add it ` +
    "on the client's own edit screen (Clients → this client → country-specific identifiers) before " +
    'sending.'
  );
}

function b2gMissingFieldMessage(
  countryCode: string,
  field: B2gRoutingRuleView['requiredDocumentFields'][number],
): string {
  return (
    `${countryCode} requires "${field.label}" on this invoice before it can be sent to a government ` +
    `client — ${field.why} Fill it in on the invoice form before sending.`
  );
}

function b2gTransportNotAvailableMessage(countryCode: string, rule: B2gRoutingRuleView): string {
  return (
    `${countryCode} routes invoices to government bodies through the "${rule.transportId}" channel — ` +
    `${rule.provenanceDescription}. That channel is not available in this deployment yet, so sending ` +
    'this invoice is blocked until it is — this is a known, named gap, never a silent fallback to ' +
    'another channel.'
  );
}

function b2gChannelNotReadyMessage(
  countryCode: string,
  rule: B2gRoutingRuleView,
  underlyingMessage: string,
): string {
  return (
    `${countryCode} routes invoices to government bodies through the "${rule.transportId}" channel — ` +
    `${rule.provenanceDescription}. This company already has "${rule.transportId}" available, but it ` +
    `is not ready yet: ${underlyingMessage}`
  );
}

function hasValue(value: unknown): boolean {
  return typeof value === 'string' ? value.trim() !== '' : value != null;
}

/**
 * The B2G half of `resolveInvoiceTransport` — see this file's own header just above for the full
 * precedence reasoning. Returns the transport a B2G rule FORCES, having already checked every
 * required client identifier and required document field; throws the exact named refusal otherwise.
 * `data` is the invoice's OWN submitted fields (needed only to check `requiredDocumentFields`) — may
 * be `undefined` at call sites that have no document data on hand yet (none today, but never assumed).
 */
/**
 * What `resolveInvoiceTransport` hands back — the transport to use, PLUS an optional `formatOverride`
 * forwarded verbatim onto `DocumentTransportContext` at the `deliver()` call site
 * (`transport-registry.ts`'s own header for the full contract). Only `resolveB2gInvoiceTransport`
 * below ever sets `formatOverride` (to `rule.formatSyntax`) — the seller-country mandate and the
 * company's own free-choice paths never do, since neither carries a per-invoice format decision of
 * its own the way a B2G rule does.
 */
export interface ResolvedInvoiceTransport {
  transport: DocumentTransport;
  /** Issue #499 - the registered id `transport` was resolved from, so a caller refusing it (the credit
   *  note's "send", for a channel that cannot carry a credit note) can name it. */
  transportId: string;
  formatOverride?: string;
  /** The mandated channel a demo instance let this send skip. */
  demoSkippedProviderId?: string;
}

function resolveB2gInvoiceTransport(
  transportRegistry: TransportRegistry,
  decision: B2gClientRoutingDecision,
  data: Record<string, unknown> | undefined,
): ResolvedInvoiceTransport {
  if (!decision.rule) {
    logger.warn('Invoice "send" blocked: B2G client with no usable routing rule', {
      category: 'documents',
      details: { countryCode: decision.countryCode, clientCountryRaw: decision.clientCountryRaw },
    });
    throw new NotImplementedException(
      decision.countryCode ? b2gNoRuleMessage(decision) : b2gUnresolvedCountryMessage(decision),
    );
  }

  const rule = decision.rule;
  const countryCode = decision.countryCode!;

  if (decision.missingIdentifierSchemes.length > 0) {
    throw new BadRequestException(
      b2gMissingIdentifierMessage(countryCode, rule, decision.missingIdentifierSchemes[0]),
    );
  }

  const missingField = rule.requiredDocumentFields.find(
    (field) => field.required && !hasValue(data?.[field.field]),
  );
  if (missingField) {
    throw new BadRequestException(b2gMissingFieldMessage(countryCode, missingField));
  }

  try {
    // `formatOverride: rule.formatSyntax` — ALWAYS set here, regardless of which transport the rule
    // names: every transport registered today is fixed-format (chorus-pro/facturx, sdi/fatturapa) and
    // never reads it at all, so setting it is inert for those — see `transport-registry.ts`'s own
    // header. The one transport that used to honor it, "peppol" (for Germany's own rule,
    // `countries/data/de.json (section "b2gRouting")`, `formatSyntax: "xrechnung"`), was removed from the product on
    // 2026-09-15 — see that JSON file's own `notes` for the full history. DE's rule still names
    // "xrechnung" here (the content requirement is real, unaffected by which transport can carry it),
    // but its `transportId` now names a channel this registry does not implement either, so this call
    // throws `UnknownTransportError` below before `formatOverride` is ever consulted.
    return {
      transport: transportRegistry.resolve(rule.transportId),
      transportId: rule.transportId,
      formatOverride: rule.formatSyntax,
    };
  } catch (error) {
    if (error instanceof UnknownTransportError) {
      logger.warn('Invoice "send" blocked: B2G channel not implemented in this deployment', {
        category: 'documents',
        details: { countryCode, transportId: rule.transportId },
      });
      throw new NotImplementedException(b2gTransportNotAvailableMessage(countryCode, rule));
    }
    throw error;
  }
}

/** The company's configured transport is anything OTHER than the mandated one (including nothing
 *  configured at all) — see `resolveInvoiceTransport`'s own call site below. */
function mandateOverridesTransportMessage(
  countryCode: string,
  mandate: ActiveChannelMandate,
  configuredTransportId: string | null,
): string {
  const configuredClause = configuredTransportId
    ? `This company is currently configured to send invoices via "${configuredTransportId}"`
    : 'No transport is configured for this company';
  return (
    `${countryCode} requires invoices issued on or after ${mandate.mandatedFrom} to go through the ` +
    `"${mandate.providerId}" channel — ${describeMandateSource(mandate)}. ${configuredClause}. ` +
    `Connect "${mandate.providerId}" in company settings (Channels) and choose it as the invoice ` +
    'transport before sending.'
  );
}

/** The company already chose the mandated channel, but ITS OWN preflight (e.g. "PDP channel is not
 *  connected") refused — see `runInvoiceSendPreflight` below. `underlyingMessage` is that transport's
 *  own error text, folded in rather than replaced: the mandate context explains WHY this channel is
 *  non-negotiable, the transport's own message explains WHAT to fix about it. */
function mandateChannelNotReadyMessage(
  countryCode: string,
  mandate: ActiveChannelMandate,
  underlyingMessage: string,
): string {
  return (
    `${countryCode} requires invoices issued on or after ${mandate.mandatedFrom} to go through the ` +
    `"${mandate.providerId}" channel — ${describeMandateSource(mandate)}. This company already chose ` +
    `"${mandate.providerId}" as its invoice transport, but it is not ready yet: ${underlyingMessage}`
  );
}

/**
 * Resolves the ISSUING COMPANY's own configured transport, or throws the exact 501 this action
 * always has for "no transport" / "an unknown one" — shared between the two moments this now runs at
 * (see `registerInvoiceActions`'s own header): the phase-1 PREFLIGHT check (so a doomed send is
 * refused before anything is persisted or queued, never a job enqueued only to fail immediately) and
 * `deliver()` itself (re-resolved there too — the company's configuration could have changed between
 * the two calls, which a job replayed later must still honor, not a value cached from the first one).
 *
 * A country mandate adds ONE more check, BEFORE the company's own free choice is even consulted: does
 * the company's country MANDATE a different channel for an invoice issued on `issueDate`? A mandate,
 * once active, overrides `Company.invoiceTransportId` entirely — `transport-registry.ts`'s own header
 * ("nothing here... ever hard-codes which transport a company should use") still holds for every
 * country with NO mandate (the overwhelming majority today), but a country that DOES mandate a
 * channel has, by construction, already made that choice FOR the company; letting a mismatched
 * `invoiceTransportId` silently win would mean this product believed it did exactly what the company
 * asked while quietly sending a legally non-compliant invoice.
 *
 * B2G routing (`b2g-routing/`, see this file's own header just above `resolveB2gInvoiceTransport`)
 * adds a check that runs BEFORE even this one: when the invoice's `clientId` names a GOVERNMENT
 * client, `resolveClientB2gRouting` short-circuits this whole function — the seller-country mandate
 * below is never consulted at all for that invoice, precedence documented in full at this file's own
 * B2G section header.
 */
export async function resolveInvoiceTransport(
  transportRegistry: TransportRegistry,
  companyId: string,
  issueDate: string | undefined,
  clientId: string | undefined,
  data: Record<string, unknown> | undefined,
): Promise<ResolvedInvoiceTransport> {
  const b2g = await resolveClientB2gRouting(companyId, clientId);
  if (b2g.applies) {
    return resolveB2gInvoiceTransport(transportRegistry, b2g, data);
  }

  const transportId = await getCompanyInvoiceTransportId(companyId);

  const activeMandate = await resolveActiveInvoiceMandate(companyId, issueDate, clientId);
  // A mandate is satisfied by its own `providerId` OR by any of its `equivalentProviderIds`
  // (`channel-policy/schema.ts`'s own header) — e.g. Italy's "sdi" mandate is equally discharged by
  // "sdi-pec" (`transports/sdi-pec-transport.ts`), a different transport implementing the SAME legal
  // channel over a different sub-channel. `?? false` keeps every pre-existing mandate (no
  // `equivalentProviderIds` at all) behaving exactly as before: a strict `providerId` match.
  const mandateSatisfied =
    !!activeMandate &&
    (transportId === activeMandate.mandate.providerId ||
      (!!transportId && (activeMandate.mandate.equivalentProviderIds?.includes(transportId) ?? false)));
  // A demo only simulates sends, so requiring a mandated channel would block the journey for nothing.
  const demoSkippedProviderId =
    activeMandate && !mandateSatisfied && isDemoModeEnabled() ? activeMandate.mandate.providerId : undefined;
  if (activeMandate && !mandateSatisfied && !demoSkippedProviderId) {
    logger.warn('Invoice "send" blocked: overridden by a country channel mandate', {
      category: 'documents',
      details: {
        companyId,
        countryCode: activeMandate.countryCode,
        mandatedProviderId: activeMandate.mandate.providerId,
        configuredTransportId: transportId,
      },
    });
    throw new NotImplementedException(
      mandateOverridesTransportMessage(activeMandate.countryCode, activeMandate.mandate, transportId),
    );
  }

  if (!transportId) {
    logger.warn('Invoice "send" blocked: no transport configured for this company', {
      category: 'documents',
      details: { companyId },
    });
    throw new NotImplementedException(
      'No transport is configured for this company to send an invoice. ' +
        'Configure one in company settings before sending — there is no default channel.',
    );
  }

  try {
    // No `formatOverride` on this path — neither the seller-country mandate nor the company's own
    // free choice carries a per-invoice format decision the way a B2G rule does (see
    // `ResolvedInvoiceTransport`'s own header).
    return { transport: transportRegistry.resolve(transportId), transportId, demoSkippedProviderId };
  } catch (error) {
    if (error instanceof UnknownTransportError) {
      throw new NotImplementedException(
        `The transport "${transportId}" configured for this company is not available. ` +
          'Choose a different one in company settings before sending.',
      );
    }
    throw error;
  }
}

/**
 * The "send" action's OWN preflight closure — resolves the transport (mandate-aware, see
 * `resolveInvoiceTransport` above) and then runs that transport's OWN readiness check
 * (`DocumentTransport.preflight`, e.g. "are PDP credentials actually connected"). When a country
 * mandate is active and the company already chose the mandated channel but that channel itself is
 * not ready, the transport's own error (already loud, already named) is re-thrown WITH the mandate's
 * own context folded in: the refusal still names the channel, still names the source, still says what to do,
 * exactly like the "wrong transport entirely" case above, not a bare "not connected" with no country
 * context attached.
 */
export async function runInvoiceSendPreflight(
  transportRegistry: TransportRegistry,
  companyId: string,
  issueDate: string | undefined,
  clientId: string | undefined,
  data: Record<string, unknown> | undefined,
): Promise<ResolvedInvoiceTransport> {
  const resolved = await resolveInvoiceTransport(transportRegistry, companyId, issueDate, clientId, data);
  try {
    await resolved.transport.preflight?.(companyId);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);

    // B2G routing takes precedence over the seller-country mandate here too — see this file's own
    // B2G section header. Checked FIRST, same order as `resolveInvoiceTransport` above.
    const b2g = await resolveClientB2gRouting(companyId, clientId);
    if (b2g.applies && b2g.rule) {
      throw new NotImplementedException(b2gChannelNotReadyMessage(b2g.countryCode!, b2g.rule, message));
    }

    const activeMandate = await resolveActiveInvoiceMandate(companyId, issueDate, clientId);
    if (activeMandate) {
      throw new NotImplementedException(
        mandateChannelNotReadyMessage(activeMandate.countryCode, activeMandate.mandate, message),
      );
    }
    throw error;
  }
  return resolved;
}

/**
 * Cross-border tax ("transfrontalier") — runs at the EXACT SAME moment as the transport/mandate
 * checks above: phase-1 preflight, before the record is ever transitioned to "sending" and before
 * anything is numbered or enqueued (see `actions/async-send.ts`'s own header).
 *
 * ## The principle (carried over from the pre-refonte compliance engine)
 *
 * Fiscal treatment is re-resolved AT ISSUANCE, and the document that is ISSUED **is** the resolved
 * document — never the raw draft. The draft was the user's own entry (whatever `vatRate` they typed
 * or picked); the instant it leaves "draft" (or "send_failed") and enters "sending" it becomes a
 * legal fact, and that fact must be the RESOLVED one: what the buyer receives, what the archive
 * keeps, and what `computeDocumentTotals`/the settlement balance/the dashboard's "pending" total all
 * read back must be the SAME number, not three different views of "20%" vs. "0%, autoliquidation".
 *
 * Concretely: the RESOLVED `data` this function returns is handed back to `runAsyncSendAction`
 * (`actions/async-send.ts`'s own `preflight` header), which uses it — instead of the raw submission —
 * for the "sending" write AND the enqueued job payload. Only the HARD BLOCKS
 * (`resolve-invoice-tax.ts`'s own named errors — an unresolved buyer country, an uncatalogued OSS
 * destination, a rate foreign to the seller's own country) can stop a send here; nothing here is
 * discarded any more.
 *
 * `deliver()` below STILL re-resolves, on the exact same (already-resolved) `data` this produced —
 * deliberately: a worker can replay `deliver()` seconds or minutes after this ran, and the company's
 * transport/client data could have changed in that gap. Re-resolving an ALREADY-resolved cross-border
 * line must be — and is — perfectly stable (`resolve-invoice-tax.ts` never reads a line's existing
 * `vatRate` to decide the cross-border treatment, only `supplyType` plus the seller/buyer identity —
 * see that file's own idempotence proof, `resolve-invoice-tax.spec.ts`), which is what makes doing
 * it twice safe rather than a second chance to silently drift from what was just persisted.
 */
async function runInvoiceCrossBorderTaxPreflight(
  companyId: string,
  data: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  try {
    return (await resolveInvoiceCrossBorderTaxForCompany(companyId, data)).data;
  } catch (error) {
    if (isInvoiceTaxBlockError(error)) {
      throw new BadRequestException(error.message);
    }
    throw error;
  }
}

/**
 * The ISSUANCE preflight "send" and "validate" (issue #581) both run, factored out of "send"'s own
 * registration so neither handler can silently drift from the other: Portugal's ATCUD, Algeria's
 * domestic-currency obligation, cross-border tax resolution, and issue #517's VAT-in-national-currency
 * conversion - every fiscal/legal fact this invoice's NUMBER itself depends on, in this exact order
 * (ATCUD spends a sequence number this codebase can never hand back, so it has to run LAST among the
 * "can still refuse everything" gates; cross-border tax resolution has to run before VAT-currency,
 * which converts the ALREADY cross-border resolved rate, never the draft's own possibly-stale one).
 *
 * Deliberately EXCLUDES the transport/mandate check (`runInvoiceSendPreflight`) - that is the ONE
 * phase of "send"'s own preflight "validate" never runs for an ordinary (non-mandated) invoice: see
 * invoice.descriptor.ts's own `VALIDATE_TRANSITIONS` header for why. "send" calls
 * `runInvoiceSendPreflight` itself, BEFORE calling this function, never the reverse.
 */
async function runInvoiceIssuancePreflight(
  companyId: string,
  clientId: string | undefined,
  data: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  // First: it spends nothing, and a client that cannot be put on an issued invoice must refuse before
  // any of the number-adjacent checks below run.
  await assertClientReadyForInvoice(companyId, clientId);
  await assertInvoiceIdentifiersPresent(companyId, clientId);
  // Portugal's ATCUD - see `runAtcudPreflight`'s own header. A no-op for every other
  // country; for Portugal, the LOAD-BEARING check (before a number below can ever spend
  // a sequence number this codebase can never hand back - numbering/sequence.ts's own header).
  await runAtcudPreflight(companyId, 'invoice');
  // Issue #558: Algeria's own domestic-invoicing-currency obligation (and any future
  // country's own `country-policy/schema.ts#DomesticInvoiceCurrencyFact`), see
  // `runDomesticInvoiceCurrencyPreflight`'s own header for why this blocks outright rather
  // than converting, unlike issue #517's VAT-currency preflight below. Runs against the RAW
  // submitted `data.currency`, before cross-border tax resolution: this fact never depends on
  // the resolved tax treatment, only on the seller's/buyer's own countries and the invoice's
  // own currency field, so there is nothing to gain from waiting for `resolvedData` below.
  await runDomesticInvoiceCurrencyPreflight(companyId, clientId, data);
  // See `runInvoiceCrossBorderTaxPreflight`'s own header. RETURNED (never discarded): the
  // caller persists exactly this as the numbered record's own `data`, so the record that just
  // left "draft" already carries the resolved treatment, not the user's raw entry.
  const resolvedData = await runInvoiceCrossBorderTaxPreflight(companyId, data);
  // Issue #517: VAT in the national currency, resolved against the ALREADY cross-border
  // resolved totals above (never the draft's own, possibly stale, vatRate). See
  // `runVatCurrencyPreflight`'s own header: the LOAD-BEARING check for a country whose rule
  // requires this and has no rate available (Poland's own NBP table A, primarily), stashing
  // the resolved conversion as a `__vatNationalCurrency` sidecar the caller's own numbering
  // hook reads back rather than resolving the rate a second time.
  return runVatCurrencyPreflight(companyId, resolvedData);
}

/**
 * NOTE on Poland's `correctionReason` (countries/data/pl.json (section "countryFields")): unlike ATCUD/cross-border-tax
 * above, this needs NO dedicated preflight function here. `requiredIfPresent: "correctsInvoiceId"`
 * (descriptors/types.ts) is read by `validateAgainstDescriptor` (descriptors/validate.ts), and
 * `documents.service.ts#runAction` runs that validation against the MERGED (country-overlaid)
 * descriptor for EVERY action — "save-draft" included — BEFORE any handler (this file's own or
 * generic-actions.ts's) ever runs. A Polish invoice with `correctsInvoiceId` set and no
 * `correctionReason` is therefore already refused (400, naming the field) at the generic gate, the
 * SAME gate every other required field already goes through — confirmed empirically:
 * `43-correction-routes.cy.ts`'s own Poland describe block posts exactly this shape at "save-draft"
 * and gets the 400 there, "send" never even reached. A bespoke send-time guard here would be
 * unreachable dead code, not a second layer of safety.
 */

/**
 * The invoice's OWN base descriptor, imported directly here rather than resolved through
 * `DocumentTypeRegistry` — deliberate, and only defensible because this file is ALREADY 100%
 * invoice-specific (every handler below hardcodes `'invoice'` as the typeId; unlike
 * generic-actions.ts, nothing here is meant to be reused by another type). It exists purely to feed
 * `computeDocumentTotals` the field SHAPE it needs to find the invoice's own `lines`/`currency` —
 * exactly the same shape `documents.service.ts`'s own `computeTotals` endpoint already uses (that one
 * reads the MERGED descriptor — native + third-party action extensions — which never touches invoice
 * FIELDS either, so this is no less faithful). Country field overlays are a no-op for every shipped
 * country today (country-fields/data/all.ts ships none) — the day one exists for the invoice, this is
 * the one spot that would need to start asking `DocumentTypeRegistry` instead.
 */
const INVOICE_DESCRIPTOR = buildInvoiceDescriptor();
/** Issue #579: computed once, off this same constant - the invoice's own descriptor declares
 *  `stockEffect: 'decrement'` (invoice.descriptor.ts), so this is `true` (and stays true automatically
 *  if that fact ever moves, unlike a hardcoded literal). The EXPLICIT fact, never inferred from
 *  whether a line can reference an article - see `descriptors/types.ts`'s own
 *  `DocumentTypeDescriptor.stockEffect` header for why that used to be wrong (the quote's own `lines`
 *  declares the identical `articleId` field, with no intention of ever moving stock). */
const INVOICE_DECREMENTS_STOCK = decrementsStockOnIssuance(INVOICE_DESCRIPTOR);

/**
 * HISTORY (issue #468 closed this for good - kept for anyone doing archaeology on why this handler
 * once looked very different): the f6888eb2/d58caaa5 pair hard-blocked an UNRESOLVED BUYER COUNTRY at
 * every ISSUED-producing path of the pre-refonte engine (`issueInvoice`, `correctInvoice`, …) and then
 * closed the one path that could still slip past that guard - `editInvoice()` recomputing tax on an
 * ALREADY-ISSUED invoice with no country check at all. That engine no longer exists, but the SAME
 * shape of hole reopened here, one layer down: `invoice.descriptor.ts`'s "save-draft" transition is
 * `{ from: 'always', to: 'draft' }`, so nothing in the TYPE stopped it from demoting an ALREADY-SENT
 * invoice back to "draft" and rewriting it - only the country policy DATA narrowed `save-draft` to
 * `statuses: ["draft"]` (all five shipped files do, nothing forced a sixth to); a country's policy file
 * permitting "save-draft" unconditionally would have reopened the exact same under-charge shape (edit an already-sent invoice's client to
 * a country the resolver can no longer match and click Save: the record demoted to "draft" carrying
 * whatever was typed, no re-resolution, no block). This file used to plug THAT specific hole with a
 * narrow fix: re-run `runInvoiceCrossBorderTaxPreflight` whenever `ctx.currentStatus` was a real,
 * non-draft status, so a re-edit at least got the buyer country re-resolved before being persisted.
 *
 * Issue #468 replaced that narrow fix with the actual one: `invoice.descriptor.ts`'s "save-draft" now
 * declares `lockedStatuses` (every status but "draft"), so `documents.service.ts#runAction` refuses the
 * action outright - 409, before ANY handler runs - the moment `ctx.currentStatus !== 'draft'`. There is
 * therefore no re-edit left for this handler to ever see: the tax-preflight backstop above is
 * unreachable now, by construction, not merely by convention. The check right below is not a workaround
 * kept "just in case" - it is defense in depth (this file's own established discipline: a handler never
 * trusts the 409 guard alone) against a caller that reaches this handler WITHOUT going through
 * `runAction`'s gates, whether that is a coding mistake today or a future addition.
 */
function registerInvoiceSaveDraftAction(registry: ActionRegistry, webhooks?: DocumentWebhookEmitter): void {
  registry.register('invoice', 'save-draft', async (ctx) => {
    // Same message `documents.service.ts#runAction` throws for the exact same reason - see this
    // function's own header for why this can only ever fire if a caller skipped `runAction`.
    if (ctx.documentId && ctx.currentStatus && ctx.currentStatus !== 'draft') {
      throw lockedStatusConflict('save-draft', 'invoice', ctx.currentStatus);
    }
    return performSaveDraft(
      ctx.companyId,
      'invoice',
      ctx.documentId,
      ctx.data,
      webhooks,
      // The CAS fix for the race a reviewer found on the #468 lock - see `performSaveDraft`'s own
      // header (generic-actions.ts) and `documents.service.ts#runAction`'s `allowedFromStatuses`
      // comment for the full "why". Without this, the 409 check just above (stale `ctx.currentStatus`)
      // was the ONLY guard - a concurrent "send" landing between that read and this write could still
      // demote an issued invoice back to "draft".
      ctx.allowedFromStatuses,
      ctx.referencedDocumentIds,
    );
  });
}

/**
 * "send" itself - the full two-phase send (see `registerInvoiceActions`'s own header below for the
 * context, and this function's two call sites: `registerInvoiceActions` registers it directly as the
 * "send" handler, and "validate"'s own handler calls it DIRECTLY, never through the registry, for the
 * one case where validating actually performs a real send - an invoice bound by an active country
 * channel mandate, today France's PDP or Italy's SdI, domestic B2B only (owner's decision 2026-10-01
 * names France; see the "validate" registration below for why this reads the SAME country-blind
 * mandate check "send" itself already does, issue #581). The two callers are therefore, by
 * construction, the SAME code path `runAsyncSendAction`'s own header already describes for the
 * API/worker pair - a THIRD entry into it
 * changes nothing about the delivery guarantee that file already provides, it is still the same
 * `documentId` row, the same "sending" claim, the same at-most-once `deliver()`.
 *
 * "send" is DELIBERATELY NOT the quote's own send-by-email mechanism (quote-actions.ts) — an
 * invoice's transport is a fact about the ISSUING COMPANY, never about the invoice's country or the
 * buyer's: `resolveInvoiceTransport` above reads `Company.invoiceTransportId` and asks
 * TransportRegistry for whatever the company chose. Two outcomes are deliberately treated as the SAME
 * kind of failure as an action with no implementation at all (a clear 501, never a silent fallback to
 * email or anywhere else):
 *  - the company has not configured a transport yet (`invoiceTransportId` is null/empty);
 *  - the company configured one that is no longer registered (a plugin was removed, a typo).
 * Both cases mean "this invoice cannot actually be sent right now", which is exactly what 501 means
 * elsewhere in this module — see documents.service.ts's own NotImplementedException for an action
 * genuinely missing a handler. This handler IS registered (so DocumentsService finds it and validates
 * `data` before calling it); the block happens once inside it, deliberately worded so a user reads
 * WHY, the same discipline "export-accounting" now keeps proving for an action with no handler at all
 * (see invoice.descriptor.ts's own header — that role used to belong to "record-payment").
 *
 * "send" is ASYNCHRONOUS — built on `runAsyncSendAction` (actions/async-send.ts),
 * the same two-phase engine the quote's and the credit note's own "send" use. The transport check
 * above becomes this action's `preflight`: it still runs BEFORE the record ever moves to "sending" and
 * BEFORE anything is queued, so an unconfigured company still gets an immediate 501 with nothing
 * persisted — exactly the behavior this action had before it became asynchronous. `deliver()`
 * re-resolves the transport rather than closing over the preflight's result: the two calls can be
 * seconds (or, after a retry, much longer) apart, and a job replayed later must honor whatever the
 * company's configuration says AT THAT TIME, not a value cached from when it was first enqueued.
 *
 * A country channel mandate ("country-mandated channel") folds one more gate into this SAME preflight: a country
 * can now MANDATE a channel (`transports/channel-policy/data/*.json`, `requirement: 'mandated'`), not
 * merely suggest one — see `resolveInvoiceTransport`'s own header for how that overrides the
 * company's free choice once active, and `channel-policy/mandate.ts`'s header for why "active" is
 * decided by the INVOICE's own `issueDate`, never the server's clock. A country with no mandate (the
 * overwhelming majority — only FR/pdp ships one today) sees no behavior change at all.
 */
async function performInvoiceSend(ctx: ActionContext, deps: InvoiceActionDeps): Promise<ActionResult> {
  const { companyId, documentId, data: rawData, params, currentStatus } = ctx;
  // A SECOND, worker-only entry into this exact handler happens once the record is already
  // "sending" (async-send.ts's own header: the API's synchronous call and the worker's replayed
  // one are the SAME code path) - `rawData` at THAT point is not a caller submission at all, it is
  // the ALREADY-RESOLVED data this very preflight persisted moments earlier, `__crossBorderCategory`/
  // `__crossBorderMentions` sidecars included (tax/resolve-invoice-tax.ts's own header). Stripping
  // unconditionally would throw that resolution away on every worker retry - a legitimate
  // cross-border rate would then fail field-kinds.ts's own domestic-catalog check the SECOND time
  // this validates, not the first (see that file's own `usesVatRateCatalog` branch).
  //
  // Stripped ONLY when `currentStatus !== 'sending'`: a fresh submission (draft/send_failed, OR
  // "validate"'s own mandated-France call, which always starts from "draft") can NEVER legitimately
  // carry either sidecar yet - the tax engine only ever writes them from THIS SAME preflight, a few
  // lines below, which has not run yet for a call reaching this branch - so any occurrence there was
  // typed into the request body by the caller, not computed by this server. Left unstripped, a caller
  // could post `lines[].__crossBorderCategory` directly to (a) fabricate a cross-border legal mention
  // on a purely domestic invoice (it would survive into the printed PDF and the transmitted XML - see
  // `resolveInvoiceCrossBorderTax`'s own domestic-STANDARD branch, which returns `data` UNCHANGED) and
  // (b) skip the domestic VAT-rate catalog check entirely for that line (field-kinds.ts's own bypass
  // trusts the sidecar's mere PRESENCE). Stripping here, before either preflight or `runAsyncSendAction`
  // ever see `rawData`, means neither fact can ever reach persistence, rendering, or the transmitted
  // format from a caller that never legitimately reached the tax engine in the first place.
  const data = currentStatus === 'sending' ? rawData : stripSidecarKeys(INVOICE_DESCRIPTOR.fields, rawData);
  let demoSkippedProviderId: string | undefined;
  const result = await runAsyncSendAction({
    companyId,
    typeId: 'invoice',
    documentId,
    data,
    params,
    queueDispatcher: deps.queueDispatcher,
    events: deps.events,
    // Absent (no webhook fires) for a company/deployment that
    // never wired `deps.webhooks` (every EXISTING spec of this function). Production wiring
    // (`documents-core.module.ts`) always provides one.
    // See async-send.ts's own `RunAsyncSendInput.webhooks` header.
    webhooks: deps.webhooks,
    // Numbering and `decrementsStock` (the same fact as `INVOICE_DECREMENTS_STOCK` above).
    ...asyncSendDescriptorFlags(INVOICE_DESCRIPTOR),
    // Issue #581 - "send" also starts from "validated" now (invoice.descriptor.ts's own
    // SEND_TRANSITIONS header): a validated-but-unsent invoice is already numbered, so this never
    // re-numbers it (see async-send.ts's own `additionalFromStatuses` header for why only the plain
    // status compare-and-swap needs widening, never the atomic-numbering branch).
    additionalFromStatuses: ['validated'],
    // The country-mandate check runs as part of THIS preflight - see
    // `runInvoiceSendPreflight`'s own header. `data.issueDate` is the submitted field value at
    // ENQUEUE time; `descriptors/invoice.descriptor.ts` requires it, so by the time "send" can even
    // run the record already has one (validated at "save-draft"). Everything else (ATCUD,
    // domestic-currency, cross-border tax, VAT-currency) is `runInvoiceIssuancePreflight` - the SAME
    // function "validate"'s own non-mandated path below runs, so the two can never silently drift.
    preflight: async () => {
      const issueDate = typeof data.issueDate === 'string' ? data.issueDate : undefined;
      const clientId = typeof data.client === 'string' ? data.client : undefined;
      ({ demoSkippedProviderId } = await runInvoiceSendPreflight(
        deps.transportRegistry,
        companyId,
        issueDate,
        clientId,
        data,
      ));
      return runInvoiceIssuancePreflight(companyId, clientId, data);
    },
    // Portugal's ATCUD, and issue #517's VAT-national-currency conversion, both computed and
    // frozen onto the invoice the MOMENT it is numbered (before anything is enqueued), reading the
    // FROZEN `displayNumber` numbering just produced / the sidecar the preflight above already
    // stashed. See each function's own header for why NEITHER ever throws: the preflight step just
    // above is what can still refuse the whole issuance, these are defensive re-checks running
    // after a number has already been irreversibly spent.
    onNumbered: async ({ companyId: c, documentId, numbered, data: numberedData }) => {
      await attachAtcudToNumberedDocument(c, 'invoice', documentId, numbered);
      await attachVatNationalCurrencyToNumberedDocument(documentId, numberedData);
    },
    // No pre-built `text` here - the "email" transport (transports/email-transport.ts) composes
    // its own subject/body from invoice.descriptor.ts's `email` template (or a company override)
    // and attaches the PDF itself; see that file's own header and actions/send-document-email.ts
    // for the shared "compose + attach + send" mechanics. A hypothetical transport that still wants
    // plain text is free to build its own from `document`.
    //
    // `deliver`'s own `data` is the SAME value the enqueue call captured (`async-send.ts`'s own
    // header: "the retry IS the action itself"), never re-read from the database - the mandate this
    // re-resolves must judge the SAME issueDate the preflight already judged, not whatever the
    // document happens to hold by the time a worker gets to it. `data` here
    // is ALREADY the resolved value the preflight persisted (see `runInvoiceCrossBorderTaxPreflight`'s
    // own header) - resolving it again below is deliberately safe, not merely harmless: the ONLY
    // reachable-here-but-not-at-preflight case is a client/transport reconfiguration in the gap
    // between the two calls, which must still be judged fresh.
    deliver: async ({ companyId: c, document, data: deliverData }) => {
      const issueDate = typeof deliverData.issueDate === 'string' ? deliverData.issueDate : undefined;
      const clientId = typeof deliverData.client === 'string' ? deliverData.client : undefined;
      const { transport, formatOverride } = await resolveInvoiceTransport(
        deps.transportRegistry,
        c,
        issueDate,
        clientId,
        deliverData,
      );
      // RECOMPUTED here (never a value cached from the preflight call above,
      // same discipline `resolveInvoiceTransport`'s own re-resolution already holds): every
      // transport (email/pdp/ksef/sdi) reads `ctx.document.data` generically, so rewriting it HERE,
      // once, is what makes the PDF attached, the CII/UBL/Factur-X/FA(3)/FatturaPA exports built
      // from it, and the archived artefact all agree on the RESOLVED cross-border treatment - never
      // the originally-typed domestic-looking rate. A block reachable only here (never at
      // preflight - e.g. a client's country changed between the two calls) still fails loud, never
      // silently reverting to the stored rate. Re-resolving `deliverData` here even though it is
      // ALREADY resolved is exactly the idempotence `resolve-invoice-tax.ts` guarantees (it decides
      // the cross-border treatment from `supplyType` + seller/buyer identity, never from a line's
      // existing `vatRate`) - see `resolve-invoice-tax.spec.ts`'s own idempotence proof.
      let resolvedData: typeof deliverData;
      try {
        resolvedData = (await resolveInvoiceCrossBorderTaxForCompany(c, deliverData)).data;
      } catch (error) {
        if (isInvoiceTaxBlockError(error)) throw new BadRequestException(error.message);
        throw error;
      }
      const documentForDelivery =
        resolvedData === deliverData ? document : { ...document, data: resolvedData };
      // `formatOverride` - see `ResolvedInvoiceTransport`'s own header and `transport-registry.ts`'s
      // own header: forwarded VERBATIM, exactly as the B2G rule (if any) named it, never invented or
      // adjusted here. Every transport registered today ignores it entirely.
      return transport.send({
        companyId: c,
        document: documentForDelivery,
        label: 'Invoice',
        formatOverride,
      });
    },
  });
  if (!demoSkippedProviderId) return result;
  const notice = `Demo: a real instance would require the "${demoSkippedProviderId}" channel for this invoice.`;
  return { ...result, message: [result.message, notice].filter(Boolean).join(' ') };
}

/**
 * Registers the invoice type's action IMPLEMENTATIONS. "save-draft" is ALMOST the exact same generic
 * mechanism the quote uses (generic-actions.ts's `performSaveDraft`) - persisting a draft's field
 * values has nothing to do with WHERE the document eventually travels - but not QUITE, since
 * `registerInvoiceSaveDraftAction` below wraps it with one invoice-specific
 * guard the generic mechanism has no business knowing about.
 *
 * "send" is registered as `performInvoiceSend` directly (see that function's own header just above
 * for the full design) - "validate" (issue #581) is new: it numbers and locks a draft invoice WITHOUT
 * sending it, UNLESS `invoice-validation-transmission.ts#resolveInvoiceValidationTransmission` says
 * this exact operation transmits - an EXPLICIT per-country fact (`country-policy/data/<cc>.json`'s
 * own `invoiceValidation`) combined with an ACTIVE channel mandate, owner's decision 2026-10-01,
 * revised after PR #602's own review to stop inferring the first half from the second alone. Declared
 * today for France (CGI art. 289 bis I) and Italy (DPR 633/1972 art. 21, the 2019 SdI mandate), both
 * with their own sourced provenance - DE/PL/PT/DZ carry no such fact, so validating there always only
 * numbers and locks, however any future channel mandate of theirs might read. When it DOES fire,
 * `performInvoiceSend` runs unchanged, so the mandate is never bypassed by taking "Validate" instead
 * of "Send". Every other invoice only runs `runInvoiceIssuancePreflight`
 * (ATCUD/domestic-currency/cross-border-tax/VAT-currency - the SAME fiscal facts "send" resolves, minus
 * the transport/mandate check) and writes the number + "validated" status directly, atomically, the
 * same `takeDocumentNumberForTransitionWithStatus` primitive `runAsyncSendAction`'s own phase-1 branch
 * uses for "sending" - never `runAsyncSendAction` itself, since there is no delivery to queue. A
 * validated-but-not-sent invoice can never be re-validated: `VALIDATE_TRANSITIONS`
 * (invoice.descriptor.ts) only ever starts from "draft".
 *
 * "record-payment" IS registered below — see its own comment for the currency/amount guards and what
 * it hands back. "export-accounting" stays declared on the descriptor (invoice.descriptor.ts) and
 * deliberately NOT registered here: a real accounting export needs a chart-of-accounts mapping and a
 * ledger format this branch does not build, the same discipline "record-payment" used to hold before
 * it was implemented, and "convert-to-invoice" held the quote to before IT was implemented (see
 * quote-actions.ts) — this is now the live case documents.service.invoice.spec.ts proves the 501
 * mechanism against.
 */
export function registerInvoiceActions(registry: ActionRegistry, deps: InvoiceActionDeps): void {
  registerInvoiceSaveDraftAction(registry, deps.webhooks);
  registerDeleteAction(registry, 'invoice', deps.webhooks);

  registry.register('invoice', 'send', (ctx) => performInvoiceSend(ctx, deps));

  /**
   * "validate" (issue #581) - see `registerInvoiceActions`'s own header above for the full design.
   * `stripSidecarKeys` here for the SAME reason `performInvoiceSend` strips it on a fresh submission:
   * this handler only ever runs from "draft" (`VALIDATE_TRANSITIONS`), which can never legitimately
   * carry a cross-border sidecar the tax engine has not resolved yet.
   */
  registry.register(
    'invoice',
    'validate',
    async ({ companyId, documentId, data: rawData, params, currentStatus }) => {
      if (!documentId) {
        // Unreachable in practice - `VALIDATE_TRANSITIONS` only ever starts from "draft", never
        // `'always'`, so a never-saved record never satisfies `availableWhen` for "validate" in the
        // first place - but a handler never trusts that alone, the same defensive posture "send"
        // (`runAsyncSendAction`'s own header) and "cancel" below already hold.
        throw new Error('Cannot validate an invoice that has not been saved yet.');
      }
      const data = stripSidecarKeys(INVOICE_DESCRIPTOR.fields, rawData);
      const issueDate = typeof data.issueDate === 'string' ? data.issueDate : undefined;
      const clientId = typeof data.client === 'string' ? data.client : undefined;

      // Owner's decision (issue #581, 2026-10-01, revised after PR #602's own review): whether
      // validating ALSO transmits the invoice is now an EXPLICIT per-country fact
      // (`country-policy/data/<cc>.json`'s own `invoiceValidation`, schema.ts's header has the full
      // "why"), never inferred from the active channel mandate alone - see
      // `invoice-validation-transmission.ts`'s own header for the two conditions this checks. Today
      // that fact is declared for France (CGI art. 289 bis I) and Italy (DPR 633/1972 art. 21, the
      // 2019 SdI mandate) - both with their own sourced provenance in `data/fr.json`/`data/it.json` -
      // and left absent everywhere else, so DE/PL/PT/DZ always only number and lock. When it DOES
      // fire, validating PERFORMS the real send, the exact same function/preflight/deliver "send"
      // itself uses, never a second, parallel implementation that could silently drift from it.
      const transmission = await resolveInvoiceValidationTransmission(companyId, issueDate, clientId);
      if (transmission.transmits) {
        return performInvoiceSend(
          { companyId, typeId: 'invoice', documentId, data: rawData, params, currentStatus },
          deps,
        );
      }

      const resolvedData = await runInvoiceIssuancePreflight(companyId, clientId, data);
      const { document, numbered } = await takeDocumentNumberForTransitionWithStatus(
        companyId,
        'invoice',
        documentId,
        ['draft'],
        'validated',
        resolvedData,
      );
      if (numbered) {
        // Same post-numbering facts "send" freezes onto a numbered record (Portugal's ATCUD, issue
        // #517's VAT-national-currency conversion) and the same stock-on-issuance effect (issue
        // #579) - "validate" is a genuine issuance, not a lesser one, so it owes the document the
        // identical bookkeeping "send" would, right here since there is no later numbering site (no
        // queue, no worker) for a validated-but-unsent invoice the way there is for "sending".
        await attachAtcudToNumberedDocument(companyId, 'invoice', documentId, numbered);
        await attachVatNationalCurrencyToNumberedDocument(documentId, resolvedData);
        if (INVOICE_DECREMENTS_STOCK) {
          await applyStockOnIssuance(companyId, document);
        }
        // Issue #768: validating issues the invoice, so the declarations its issuance makes due
        // (Portugal's AT communication) are enqueued now, not left for a send that may never come.
        // Never throws; a later send fires the same obligation again and the runner declares once.
        await reportOnDocumentEvent({
          event: 'issued',
          companyId,
          typeId: 'invoice',
          documentId,
          queueDispatcher: deps.queueDispatcher,
        });
      }
      return { document, changed: true, message: 'Validated.' };
    },
  );

  // Issue #581 - the "will Validate transmit, and through what" preview the frontend's lock-
  // confirmation dialog reads BEFORE the user confirms (`GET .../transmission-preview`,
  // documents.controller.ts). Reuses the EXACT SAME `resolveInvoiceValidationTransmission` decision
  // the handler above calls - single source of truth, never a second, possibly-drifting copy of
  // "does this operation transmit".
  registry.registerTransmissionPreview('invoice', 'validate', async ({ companyId, data }) => {
    const issueDate = typeof data.issueDate === 'string' ? data.issueDate : undefined;
    const clientId = typeof data.client === 'string' ? data.client : undefined;
    const decision = await resolveInvoiceValidationTransmission(companyId, issueDate, clientId);
    return decision.transmits
      ? { transmits: true, channelLabel: decision.channelLabel }
      : { transmits: false };
  });

  /**
   * "cancel" — the ONE correction route this repo performs LOCALLY, no
   * authority channel involved. By the time this handler runs, `documents.service.ts`'s own
   * `resolveActionPolicy` has ALREADY confirmed (via `correction-routes/cancel-policy.ts`) that this
   * company's seller country founds a real local cancellation and, where narrower (Italy), that the
   * record's own current status is one this country's own data actually covers — this handler never
   * re-checks either, the same "the gate ran before the handler, the handler trusts it ran" posture
   * every other action in this registry already holds for `evaluateCountryPolicy`.
   *
   * A STATUS-ONLY write (`updateDocumentStatus`, never `upsertDocument`): cancelling never rewrites a
   * single FIELD the invoice already carries — the document that was issued keeps existing, exactly
   * as issued, only its own status changes. `number`/`displayNumber` are therefore NEVER touched here
   * (`updateDocumentStatus` never writes either column) — the number stays taken FOREVER, the same
   * "never reused, never renumbered" guarantee numbering/sequence.ts already holds for a "send_failed"
   * retry, and exactly what CANCEL_AND_REPLACE itself requires in every founding country's own data
   * (e.g. data/fr.json: cancelling must "porter référence exacte à la facture initiale" — a reference
   * to a number that must go on existing, unique, and never reissued to anything else).
   *
   * `DOCUMENT_CANCELLED` (schema.prisma's WebhookEvent) — a NEW, dedicated event: a third-party
   * integration that already saw this invoice `DOCUMENT_SENT` needs to know it is now void, the same
   * reasoning `DOCUMENT_SETTLED` (T3) already got its own event for rather than riding a second time
   * on an existing one. Best-effort, same try/catch-and-log posture as every other webhook dispatch in
   * this module — a webhook failing to dispatch must never undo a cancellation already committed.
   *
   * NO SSE nudge (`DocumentEventPublisher`, `queue/document-events.ts`): unlike "send"
   * (`runAsyncSendAction` above), this is a single synchronous request/response with no SECOND
   * process (a BullMQ worker) that could change the outcome after the caller's own response already
   * landed — the same reasoning "record-payment" below, and `received-invoice-actions.ts`'s own
   * "approve"/"reject", already hold for firing no SSE event of their own.
   */
  registry.register('invoice', 'cancel', async ({ companyId, documentId }) => {
    if (!documentId) {
      // Unreachable in practice — `availableWhen: ['sent', 'send_failed']` already refuses this
      // before the handler runs (a never-saved record has no status to match) — but a handler never
      // trusts that alone, the same defensive posture "delete" (generic-actions.ts) already holds.
      throw new Error('Cannot cancel an invoice that has not been saved yet.');
    }

    // `fromStatuses` pinned to CANCEL_TRANSITIONS' own `from` (invoice.descriptor.ts) — the descriptor
    // gate above already checked this a moment ago, but that check and this write are two separate
    // round trips: two browser tabs (or a double-click) both racing "cancel" on the SAME invoice would
    // otherwise both read "sent", both pass the gate, and both write "cancelled" — a second, spurious
    // DOCUMENT_CANCELLED webhook for a cancellation that already happened. Compare-and-swap turns the
    // loser into a named 409 instead, before it ever reaches the webhook dispatch below.
    const document = await updateDocumentStatus(companyId, 'invoice', documentId, 'cancelled', {
      fromStatuses: INVOICE_CANCELLABLE_FROM,
    });

    await dispatchDocumentWebhookSafely(
      deps.webhooks,
      WebhookEvent.DOCUMENT_CANCELLED,
      companyId,
      'invoice',
      document,
      {
        failureMessage: 'Failed to dispatch a DOCUMENT_CANCELLED webhook — the invoice was still cancelled',
      },
    );

    return { document, changed: true, message: 'Cancelled.' };
  });

  // "recipient" defaults from the client (registerEmailRecipientDefaultFromClient, quote-actions.ts)
  // is the model for this: a best-effort pre-fill, read from the CURRENT record, never required for
  // the action to be usable at all (a resolver failing to run still opens the dialog, just empty).
  // Here it pre-fills `paidAt` with TODAY and `currency` with the invoice's OWN currency — the second
  // one is not a declared `param` a user fills in from nothing, it is what makes the `amount` field's
  // `currencyField: 'currency'` (invoice.descriptor.ts) show the right symbol from the moment the
  // dialog opens, without the invoice's `data` ever being reachable from the params dialog's own,
  // separate form.
  registerRecordPaymentParamsDefaults(registry, 'invoice');

  /**
   * Records a payment against an ALREADY-SENT invoice (availableWhen: ['sent'] — see
   * invoice.descriptor.ts) and hands back the invoice's up-to-date BALANCE. Guards, in order:
   *  - `amount` must be strictly positive — `min` is deliberately NOT set on the field descriptor
   *    (which would only ever enforce `>= 0`, letting a bare 0 through as "structurally valid"); this
   *    handler is the one place that enforces the actual business rule, with one clear message;
   *  - `currency`, when it differs from the invoice's own, is CONVERTED at a dated rate rather than
   *    refused (see settlement/convert-payment.ts's header for the full reasoning) — but ONLY when the company has
   *    actually entered a dated `CurrencyRate` for this exact pair, resolvable as of `paidAt`; absent
   *    one, this still refuses exactly as before T3 (this module never invents a rate). Read off the
   *    PERSISTED document (`findOwnedDocument`), never the client-submitted `data`: the
   *    params-defaults resolver above pre-fills the params dialog's `currency` from the same source,
   *    but nothing stops a scripted client from posting a different one directly — the same "the API
   *    refuses exactly what the screen would refuse" discipline documents.service.ts's own `runAction`
   *    holds for country policy and status.
   *  - implicitly, `documentId` must exist: unreachable in practice (a never-saved record has no
   *    status for `availableWhen: ['sent']` to match) but never trusted alone — the same defensive
   *    posture "delete" (generic-actions.ts) already holds for the same shape of guarantee.
   *
   * Deliberately does NOT call `upsertDocument`: a payment does not change the invoice's own field
   * values or status (see invoice.descriptor.ts's lifecycle comment on why no `transitions` are
   * declared here) — `result.document` is the SAME, unchanged, freshly-read instance, which is also
   * exactly what `checkTransitionResult` (lifecycle.ts) expects for an action with no declared
   * transitions: whatever status it already was.
   *
   * This is ALSO one of the two write paths that can make
   * an invoice cross into "settled" (the other is a credit note reaching "sent" —
   * credit-note-actions.ts) — `DOCUMENT_SETTLED` fires here the instant THIS payment is the one that
   * makes the crossing happen, computed by comparing settlement WITH vs. WITHOUT the row this call
   * just inserted (settlement/document-settled.ts's own header explains why that needs no separate
   * "before" query).
   */
  registry.register('invoice', 'record-payment', async ({ companyId, documentId, params, actor }) => {
    if (!documentId) {
      throw new Error('Cannot record a payment on an invoice that has not been saved yet.');
    }

    const document = await findOwnedDocument(companyId, 'invoice', documentId);
    const documentData = (document.data ?? {}) as Record<string, unknown>;
    const documentCurrency = typeof documentData.currency === 'string' ? documentData.currency : undefined;
    if (!documentCurrency) {
      throw new BadRequestException(
        `Invoice "${documentId}" has no currency recorded — cannot record a payment against it.`,
      );
    }

    const amount = params.amount as number; // already proven a finite number by the 'money' kind.
    const paymentCurrency = typeof params.currency === 'string' ? params.currency : documentCurrency;
    // The date this resolves the rate against — see convert-payment.ts's own header: the rate that
    // was true WHEN THE MONEY ARRIVED, never "now" (a payment entered late must not convert at
    // today's rate). A date-only ISO string ("2026-08-30") parses as UTC MIDNIGHT per the JS spec —
    // never local-timezone midnight — so this is already safe against the month-boundary bug that
    // has bitten this codebase elsewhere (local getters vs. UTC-midnight dates); see
    // settlement/convert-payment.spec.ts's own pinned boundary tests.
    const paidAt = typeof params.paidAt === 'string' ? new Date(params.paidAt) : new Date();
    const paymentAmountMinor = toMinor(amount, paymentCurrency);
    assertRecordablePayment(paymentAmountMinor, paidAt);

    // `loadRatesSafely` only actually queries Prisma when a conversion is genuinely needed — the
    // overwhelming majority of payments still match the invoice's own currency, and
    // `resolvePaymentConversion` never even looks at `rates` in that case (see its own header).
    const rates = paymentCurrency === documentCurrency ? [] : await loadRatesSafely(companyId);
    const conversion = resolvePaymentConversion(
      documentCurrency,
      paymentCurrency,
      paymentAmountMinor,
      rates,
      paidAt,
    );
    if (!conversion.ok) {
      throw new BadRequestException(
        `The payment currency ("${paymentCurrency}") does not match this invoice's own currency ` +
          `("${documentCurrency}"), and no dated ${paymentCurrency}→${documentCurrency} exchange rate ` +
          `is set as of ${paidAt.toISOString().slice(0, 10)} — recording this payment would silently ` +
          `guess an exchange rate, so it is refused instead. Enter a dated rate first (Settings → ` +
          `Currency rates), then record the payment again.`,
      );
    }

    const method = typeof params.method === 'string' ? params.method : undefined;
    const note = typeof params.note === 'string' ? params.note : undefined;

    const newPayment = await recordPayment({
      companyId,
      documentId,
      amountMinor: paymentAmountMinor,
      currency: paymentCurrency,
      documentAmountMinor: conversion.documentAmountMinor,
      conversionRate: conversion.rate,
      conversionRateAsOf: conversion.rateAsOf,
      conversionSource: conversion.rateSource,
      method,
      paidAt,
      note,
      refuseReplay: actor !== undefined,
    });

    const totals = computeDocumentTotals(INVOICE_DESCRIPTOR, documentData);
    const payments = await listPayments(companyId, documentId);
    // CREDITS count towards this same balance (credit matching) — resolved here too, not just
    // in documents.service.ts's own GET .../settlement, so the balance THIS message states (and the
    // "settled" fact logged below) never contradicts what a follow-up read of the settlement screen
    // shows: an invoice already partly credited before this payment must not be reported as owing
    // more than it actually does.
    const { credits } = await resolveCreditsForDocument(
      companyId,
      'invoice',
      documentId,
      INVOICE_DESCRIPTOR,
      documentData,
    );
    const creditInputs = toSettlementCreditInputs(credits);
    const paymentInputsAfter = toSettlementPaymentInputs(payments);
    // "Before": the exact same set of payments, minus the one THIS call just inserted — never a
    // second query taken a moment earlier (which would open a race window between two reads); see
    // settlement/document-settled.ts's own header.
    const paymentInputsBefore = toSettlementPaymentInputs(
      payments.filter((payment) => payment.id !== newPayment.id),
    );
    const settlementBefore = computeSettlement(totals.grossMinor, paymentInputsBefore, creditInputs);
    const settlement = computeSettlement(totals.grossMinor, paymentInputsAfter, creditInputs);

    logger.info('Payment recorded against an invoice', {
      category: 'documents',
      details: {
        companyId,
        documentId,
        amountMinor: paymentAmountMinor,
        currency: paymentCurrency,
        documentAmountMinor: conversion.documentAmountMinor,
        documentCurrency,
        decimals: decimalsFor(documentCurrency),
        settled: settlement.settled,
      },
    });

    if (crossedIntoSettled(settlementBefore, settlement)) {
      await emitDocumentSettled(deps.webhooks, companyId, 'invoice', document, settlement);
    }

    // CGI art. 290 A (payment data) is a fact about the payment, not about delivery: a company may
    // record several payments against one invoice, each its own declaration. Never throws and never
    // makes recording money fail; a missing channel is journaled `report:blocked` by the trigger.
    await reportOnDocumentEvent({
      event: 'payment',
      companyId,
      typeId: 'invoice',
      documentId,
      queueDispatcher: deps.queueDispatcher,
      payment: {
        paymentId: newPayment.id,
        amountMinor: newPayment.documentAmountMinor,
        paidAt: newPayment.paidAt.toISOString().slice(0, 10),
      },
    });

    return {
      document,
      changed: true,
      message: describeSettlement(settlement, documentCurrency),
      // See ActionResult.createdPaymentId's own header — this is what lets
      // bank-reconciliation.service.ts / payment-sessions.service.ts stop diffing `listPayments` to
      // guess which row they just produced.
      createdPaymentId: newPayment.id,
    };
  });
}
