import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
  NotImplementedException,
  OnModuleInit,
} from '@nestjs/common';

import { CompanyRole } from '../../../prisma/generated/prisma/client';
import { logger } from '@/logger/logger.service';
import { SigningCertificatesService } from '@/modules/company/signing-certificates/signing-certificates.service';
import { extensionForOriginalMime, safeOriginalMime } from './attachments/content-disposition';
import { signRenderedPdfIfConfigured } from './signing/sign-instance-pdf';
import { isArchivedPdfServable } from './rendering/archived-pdf-policy';
import { renderDocumentInstance } from './rendering/render-instance-pdf';
import { sellerTaxKind } from './rendering/tax-wording';
import {
  computeDocumentTotals,
  DocumentTotals,
  ComputeTotalsOptions,
  totalsRuleOf,
} from './totals/compute-totals';
import { ServerMessage } from './messages/server-message';
import { DocumentTotalsView, resolveDocumentTotalsView } from './totals/document-totals-view';
import { computeQuoteOptionTotals, isQuoteWithOptions, rejectStrayOptionTag } from './options/quote-options';
import {
  APPROVAL_REQUIRED_MESSAGE,
  requiresApproval,
  resolveApprovalThresholdMinor,
} from './approval/approval-gate';
import prisma from '@/prisma/prisma.service';

import {
  ArchiveVerificationResult,
  DocumentArchiveResult,
  findArchivedPdfArtifact,
  findImportOriginalArtifact,
  findManualAcceptanceArchive,
  findManualAcceptanceAttachment,
  listDocumentArchives,
  ManualAcceptanceManifest,
  verifyDocumentArchive,
} from './archive/persistence';
import {
  clearCompanyDocumentEmailTemplate,
  getCompanyDocumentEmailTemplates,
  setCompanyDocumentEmailTemplate,
} from './actions/company-email-templates';
import {
  describeDocumentEmailVocabulary,
  describeSendablePlaceholders,
  EmailTemplateSource,
  renderEmailTemplate,
  resolveEmailTemplate,
  resolveEmailTemplateSource,
  templateUsesPlaceholder,
} from './actions/email-template';
import { ActionExtensionRegistry } from './actions/action-extensions';
import { DocumentAuthorityEventResult, listAuthorityEvents } from './conformity/authority-events.persistence';
import { listDeclarations, ListDeclarationsResult } from './reporting/list-declarations';
import {
  PeriodDeclarationRecord,
  PeriodExportRequest,
  PeriodExportResult,
  PeriodListEntry,
} from './reporting/period/period-declarations';
import { exportPeriod, listPeriods, markPeriodAsFiled } from './reporting/period/period-declarations.service';
import {
  ActionRegistry,
  ActionResult,
  ActionTransmissionPreview,
  DocumentInstanceResult,
} from './actions/action-registry';
import { InFlightActions } from './actions/in-flight-actions';
import { collectWidgets } from './contributions/collect-widgets';
import { ContributionRegistry } from './contributions/contribution-registry';
import { Widget } from './contributions/widgets';
import {
  CountryPolicyDecision,
  evaluateCountryPolicy,
  evaluateCountryPolicyForActions,
  resolveAvailableDocumentTypes,
  resolveCompanyCountryCode,
} from './country-policy/country-policy';
import { resolveCancelPolicyForCountry } from './correction-routes/cancel-policy';
import {
  resolveRequiredIdentifiers,
  RequiredIdentifiersDecision,
} from './country-identifiers/country-identifiers';
import { CompanyLawSettings, companyLawSettings } from './company-law/company-law';
import { PartyType } from './country-identifiers/schema';
import { resolveB2gRoutingRule, resolveClientB2gRouting } from './b2g-routing/b2g-routing';
import {
  SELLER_COUNTRY_DISABLED_CODE,
  sellerCountryActionRefusal,
  sellerCountryDisabledForbidden,
} from '@/modules/country-readiness/seller-country-availability';
import { defaultCountryPolicyCatalog } from './country-policy/registry';
import {
  CorrectionRoutesDecision,
  CORRECTION_ROUTES_DATA_DIR_HINT,
  resolveCorrectionRoutesForCountry,
} from './correction-routes/correction-routes';
import { applyCompanyCustomFieldsView } from './company-custom-fields/persistence';
import { assertCanSend } from '../billing/send-gate';
import { applyExpenseCategoriesView } from './expense-categories/persistence';
import { applyFieldOverlay } from './country-fields/apply-overlay';
import { FieldOverlayOperation } from './country-fields/schema';
import { CountryFieldOverlayCatalog } from './country-fields/registry';
import { applyCompanyFieldView } from './descriptors/company-view';
import { FieldKindRegistry } from './descriptors/field-kinds';
import {
  allowedFromStatuses as computeAllowedFromStatuses,
  checkTransitionResult,
  findUndeclaredStatusInstances,
  issuedStatusesOf,
  lockedStatusConflict,
  validateLifecycle,
} from './descriptors/lifecycle';
import { DocumentTypeRegistry, UnknownDocumentTypeError } from './descriptors/type-registry';
import {
  DocumentActionDescriptor,
  DocumentEmailTemplate,
  DocumentFieldDescriptor,
  DocumentTypeDescriptor,
  findShareLinkAction,
  isActionAvailable,
  isMultiTargetReference,
  onEnterStatuses,
  targetEntitiesOf,
  WidgetLocation,
} from './descriptors/types';
import { acceptCurrencies, keptCurrencies } from './descriptors/kept-currencies';
import { WITHDRAWN_CURRENCY_CODES } from '../../utils/currencies';
import { dropEmptyRows, stripSidecarKeys, validateAgainstDescriptor } from './descriptors/validate';
import { withoutRefusedFields } from './received-invoices/refused-deposit-fields';
import { dateOrderErrors } from './descriptors/date-order';
import { DashboardPeriod } from './dto/dashboard-query.dto';
import { RunActionDto } from './dto/documents.dto';
import { FormatProviderRegistry, UnknownFormatError } from './formats/format-registry';
import { DocumentFormatBuildResult, DocumentFormatProvider } from './formats/format-provider';
import { withIssuedBuyerIdentifiers } from './buyer-identifiers/frozen-buyer-identifiers';
import { companyToFormatParty, clientToFormatParty } from './formats/party-snapshot';
import { SemanticBuildError } from './formats/semantic/build-semantic-invoice';
import { resolveCreditNoteFormatSource } from './formats/credit-note-source';
import {
  findLinkedCreditNote,
  linkedCreditNoteTotals,
  linkedCreditNoteTotalsByNoteId,
} from './totals/linked-credit-note';
import { ParsedListDocumentsQuery } from './dto/list-documents.dto';
import { resolveClientFieldKey, resolveDateFieldKey, resolveSearchTextFieldKeys } from './list-filters';
import { isNumberingAllowedFrom } from './numbering/only-from';
import { takeDocumentNumberForTransition } from './numbering/take-number';
import {
  findOwnedDocument,
  listAllDocuments,
  listDocumentsPage,
  ListDocumentsPageResult,
} from './persistence';
import {
  applyStockOnIssuance,
  decrementsStockOnIssuance,
  documentTookStock,
} from './stock/apply-stock-on-issuance';
import { buildUpcomingSchedulesWidget } from './schedules/schedule-widgets';
import { listSchedules } from './schedules/schedule.persistence';
import { DocumentSettlement } from './settlement/compute-settlement';
import { DocumentCreditResult } from './settlement/credits';
import { shareLinkStatusConflict } from './share-links/create-share-link';
import { loadDocumentSettlement } from './settlement/load-settlement';
import { DocumentPaymentResult, listPaymentsInRange } from './settlement/payments';
import {
  filterUnsettledInvoices,
  isCashableInvoice,
  isOverdueInvoice,
  resolveUnsettledInvoiceBalances,
} from './settlement/unsettled-invoices';
import { buildInvoiceOverview, InvoiceOverview } from './contributions/invoice-overview';
import { resolveClientLabels } from './accounting-export/client-labels';
import {
  EntityReferenceOption,
  EntityReferenceRegistry,
  UnknownEntityReferenceError,
} from './references/reference-registry';
import { validateReferenceFields } from './references/validate-references';
import {
  listSourceRows,
  SelectableRowsResult,
  validateRowSelections,
} from './row-selection/resolve-row-selection';
import { referencedArrayFieldKeys, stampRowIds } from './row-selection/row-selection';
import {
  buildCrossBorderTaxInput,
  resolveInvoiceCrossBorderTaxForCompany,
  withLocalSalesTaxRate,
} from './tax/load-and-resolve';
import { isInvoiceTaxBlockError, resolveInvoiceCrossBorderTax } from './tax/resolve-invoice-tax';
import { CredentialFieldDescriptor, TransportRegistry } from './transports/transport-registry';
import { defaultOperatorCatalog } from './operators/registry';
import { OperatorFact } from './operators/schema';
import { VatRateCatalog } from './vat-rates/registry';
import {
  ACTION_EXTENSION_REGISTRY,
  ACTION_REGISTRY,
  CONTRIBUTION_REGISTRY,
  COUNTRY_FIELD_OVERLAY_REGISTRY,
  DOCUMENT_TYPE_REGISTRY,
  ENTITY_REFERENCE_REGISTRY,
  FIELD_KIND_REGISTRY,
  FORMAT_PROVIDER_REGISTRY,
  TRANSPORT_REGISTRY,
  VAT_RATE_CATALOG_REGISTRY,
} from './tokens';
import { decryptCompany } from '@/modules/company/company-codec';
import { decryptClient } from '../clients/contacts/client-contact-codec';

/** One action, as `describeTypeForCompany` hands it to the frontend — the plain declared shape PLUS
 *  an optional, country-policy-derived reason it is currently blocked. See that method's own doc
 *  comment for why this is a separate VIEW type rather than a change to `DocumentActionDescriptor`
 *  itself. Declared as an `extends`, not an `&` intersection, specifically so the narrower `actions`
 *  array below resolves to THIS element type when a caller reads `.actions` — an intersection of two
 *  differently-elemented array types does not simplify the way an interface override does. */
export interface DocumentActionDescriptorView extends DocumentActionDescriptor {
  policyBlockedReason?: string;
  /**
   * The country policy's own per-status narrowing (country-policy/schema.ts's
   * `DocumentActionRuleFact.statuses`, surfaced via `evaluateCountryPolicy`'s own
   * `restrictedToStatuses`) — carried as ITS OWN fact, deliberately NEVER folded into
   * `availableWhen` above. See lifecycle.ts's own closing comment ("A note on what deliberately does
   * NOT live in this file") for the real bug that shipped the day this WAS folded in: `availableWhen:
   * 'always'` means "every existing status, AND a brand-new record"; a country restricting it to,
   * say, `['draft']` must narrow only the EXISTING-status half — a never-saved record has no status
   * for the country's rule to have an opinion about (the same reasoning `runAction`'s own per-status
   * 409 check already holds). The frontend's `isActionAvailable` (types.ts, mirrored from this
   * field's shape) is what composes the two facts back together for rendering — the exact same
   * composition `runAction` performs server-side, right next to its own `availableWhen` check.
   */
  policyRestrictedToStatuses?: string[];
}

export interface DocumentTypeDescriptorView extends Omit<DocumentTypeDescriptor, 'actions'> {
  actions: DocumentActionDescriptorView[];
}

/**
 * One document type's email template as a settings screen reads it — the template that CURRENTLY
 * applies (never the raw override alone), where it came from, and the vocabulary this type offers.
 *
 * `variables` is a key -> SAMPLE VALUE map rather than a bare key list: the keys are the
 * "available placeholders" hint, and the values make a preview without the screen having to invent
 * plausible data of its own (`describeDocumentEmailVocabulary`).
 */
export interface DocumentEmailTemplateView {
  typeId: string;
  label: string;
  subject: string;
  /** The text/plain part — empty only for a template that deliberately carries html alone, in which
   *  case the send derives the text part from it (see `renderEmailTemplate`). */
  body: string;
  html?: string;
  source: EmailTemplateSource;
  variables: Record<string, string>;
}

/** The ONE place a template view is assembled, so the list route, the single-type route and the write's
 *  own response can never disagree about what applies or where it came from. */
function buildEmailTemplateView(
  descriptor: DocumentTypeDescriptor,
  overrides: Record<string, DocumentEmailTemplate>,
  companyName: string,
  offerViewUrl: boolean,
): DocumentEmailTemplateView {
  const template = resolveEmailTemplate(descriptor, overrides);

  return {
    typeId: descriptor.id,
    label: descriptor.label,
    subject: template.subject,
    body: template.body,
    ...(template.html ? { html: template.html } : {}),
    source: resolveEmailTemplateSource(descriptor, overrides),
    variables: describeDocumentEmailVocabulary({ descriptor, companyName, offerViewUrl }),
  };
}

/** What `GET /documents/:id/settlement` hands back - see `DocumentsService.getSettlement`. Same
 *  "read side of a write" pairing `DocumentTotals` already has with `computeTotals`. `credits` and
 *  `warnings` are new (item 8, credit matching - settlement/credits.ts): empty arrays for any type that
 *  isn't an invoice, never a missing/undefined field the frontend would have to guard against. */
export interface DocumentSettlementView {
  totals: DocumentTotals;
  payments: DocumentPaymentResult[];
  credits: DocumentCreditResult[];
  warnings: ServerMessage[];
  settlement: DocumentSettlement;
}

/** What `GET /documents/:id/tax-warnings` hands back — see `DocumentsService.getTaxWarnings`. An
 *  OBJECT rather than a bare array, so the response can grow a second field (a severity, a per-line
 *  anchor) without every caller having to re-shape what it already parses. Always present, always an
 *  array: a document with nothing to caveat answers `[]`, never 204 and never a missing key. */
export interface DocumentTaxWarningsView {
  warnings: ServerMessage[];
}

/** "invoice"/"cancel": the one action gated by `correction-routes/cancel-policy.ts` instead of the
 *  ordinary country-policy table (see `resolveActionPolicy`'s own header). */
function isInvoiceCancel(typeId: string, actionId: string): boolean {
  return typeId === 'invoice' && actionId === 'cancel';
}

/** The country policy's OWN per-status narrowing (schema.ts's `DocumentActionRuleFact.statuses`): a
 *  409 when the decision restricts the action to statuses that do not include `status`. */
function assertPolicyAllowsStatus(
  decision: CountryPolicyDecision | undefined,
  typeId: string,
  actionId: string,
  status: string,
): void {
  if (decision?.restrictedToStatuses && !decision.restrictedToStatuses.includes(status)) {
    throw new ConflictException(
      `Action "${actionId}" of document type "${typeId}" is restricted by this company's country ` +
        `policy to status(es) ${decision.restrictedToStatuses.join(', ')}, not "${status}".`,
    );
  }
}

@Injectable()
export class DocumentsService implements OnModuleInit {
  constructor(
    @Inject(DOCUMENT_TYPE_REGISTRY) private readonly typeRegistry: DocumentTypeRegistry,
    @Inject(FIELD_KIND_REGISTRY) private readonly fieldKindRegistry: FieldKindRegistry,
    @Inject(ACTION_REGISTRY) private readonly actionRegistry: ActionRegistry,
    @Inject(ACTION_EXTENSION_REGISTRY) private readonly actionExtensionRegistry: ActionExtensionRegistry,
    @Inject(ENTITY_REFERENCE_REGISTRY) private readonly referenceRegistry: EntityReferenceRegistry,
    @Inject(TRANSPORT_REGISTRY) private readonly transportRegistry: TransportRegistry,
    @Inject(CONTRIBUTION_REGISTRY) private readonly contributionRegistry: ContributionRegistry,
    @Inject(COUNTRY_FIELD_OVERLAY_REGISTRY)
    private readonly countryFieldOverlayCatalog: CountryFieldOverlayCatalog = new CountryFieldOverlayCatalog(
      [],
    ),
    @Inject(VAT_RATE_CATALOG_REGISTRY)
    private readonly vatRateCatalog: VatRateCatalog = new VatRateCatalog([]),
    // Defaulted to an EMPTY registry, same discipline as `countryFieldOverlayCatalog`/
    // `vatRateCatalog` just above: the eight pre-existing `documents.service.*.spec.ts` files that
    // construct `DocumentsService` with positional args and stop before this one keep meaning
    // exactly what they always did (an empty registry only matters to `downloadDocumentFormat`,
    // which none of them exercise) — never a breaking change to add a new capability.
    @Inject(FORMAT_PROVIDER_REGISTRY)
    private readonly formatProviderRegistry: FormatProviderRegistry = new FormatProviderRegistry(),
    // Electronic signature — a plain concrete-class dependency, the same
    // pattern `ChannelsController`/`buildTransportRegistry` already use for `ChannelCredentialsService`
    // (no string token needed: Nest resolves a concrete class by its own type). Defaulted to a fresh
    // `SigningCertificatesService()` (no-arg constructor, same shape as `ChannelCredentialsService`)
    // for the exact same reason every registry default above exists: the pre-existing
    // `documents.service.*.spec.ts` files construct this service positionally and stop before this
    // param — `renderInstancePdf` only reaches it when `CREDENTIALS_ENCRYPTION_KEY` is set (none of
    // those specs set it), so the default is never actually exercised there.
    private readonly signingCertificates: SigningCertificatesService = new SigningCertificatesService(),
  ) {}

  /**
   * Forces every registered type's extension actions to be merged once at boot, so an id collision
   * between a type's own descriptor and a third party's extension (two different modules declaring
   * the same action id) fails loudly when the app starts — not on whichever request happens to hit
   * it first. This is the "booting the app is the real check of the wiring" rule applied to this
   * specific composition point.
   *
   * Also exercises every shipped country's FIELD overlay (country-fields/) against every registered
   * type here, once — a misconfigured overlay (a `path`/`key` that doesn't resolve — see
   * apply-overlay.ts) fails at boot the same way an action-id collision above does, never on
   * whichever company's first request happens to hit it. A no-op today (country-fields/data/all.ts
   * ships none), but it means the day a real file appears, THIS is what catches a typo in it.
   */
  onModuleInit(): void {
    for (const { id } of this.typeRegistry.list()) {
      const descriptor = this.mergedDescriptor(id);
      // Re-validates the FULL merged lifecycle (native actions + whatever a third-party extension
      // attached, e.g. "duplicate") once more here — DocumentTypeRegistry.register() (type-registry.ts)
      // already validated the type's OWN declaration the moment it registered, but an extension's
      // `availableWhen`/`transitions` (duplicate-extension.ts) are never seen by that call at all. A
      // second, independent gate, same discipline country-policy/schema.ts's assertValidProvenance
      // documents for its own concern.
      validateLifecycle(descriptor);
      for (const countryCode of this.countryFieldOverlayCatalog.countries()) {
        applyFieldOverlay(descriptor.fields, this.countryFieldOverlayCatalog.operationsFor(countryCode, id));
      }
    }

    // Fire-and-forget, deliberately: a DB round-trip has no business making the app wait to finish
    // booting, and — same discipline as every other check in this method — a data anomaly here is a
    // loud LOG, never something that takes the whole app down with it. `.catch()` below is what keeps
    // a query failure (e.g. a migration not yet applied) from becoming an unhandled rejection.
    this.warnAboutUndeclaredStatuses().catch((error) => {
      logger.error('Failed to check document instances for an undeclared lifecycle status', {
        category: 'documents',
        details: { error: error instanceof Error ? error.message : String(error) },
      });
    });
  }

  /**
   * The "data migration" question the lifecycle mechanism raises, answered at every boot rather than
   * once by hand: every DISTINCT (typeId, status) pair actually persisted in `DocumentInstance`,
   * checked against each type's own declared `statuses` (findUndeclaredStatusInstances,
   * descriptors/lifecycle.ts). For the four shipped types today, every status any handler has ever
   * written (draft/sent) is exactly what their descriptors declare — verified by hand, not just by
   * this check — so this finds nothing to report on a fresh checkout. It exists for what comes
   * NEXT: a future descriptor change, or a stray manual DB edit, that leaves a status behind no
   * declaration covers must be a loud, named warning at boot, never a silent mismatch a user only
   * discovers when a screen renders oddly or an action refuses for a reason nobody can explain.
   */
  private async warnAboutUndeclaredStatuses(): Promise<void> {
    const instances = await prisma.documentInstance.findMany({
      select: { typeId: true, status: true },
      distinct: ['typeId', 'status'],
    });

    const violations = findUndeclaredStatusInstances((typeId) => {
      try {
        return this.mergedDescriptor(typeId);
      } catch {
        return undefined;
      }
    }, instances);

    for (const violation of violations) {
      logger.warn('A document instance carries a status its type never declares in its lifecycle', {
        category: 'documents',
        details: violation,
      });
    }
  }

  /** The list a front-end nav can render without knowing any type by name. */
  listTypes(): { id: string; label: string }[] {
    return this.typeRegistry.list().map(({ id, label }) => ({ id, label }));
  }

  /** Every registered document transport, id and label only — what a company's settings screen
   *  offers to choose from for `Company.invoiceTransportId`. Never filtered by country: the whole
   *  point is that the choice is the company's, not derived from where it is. */
  listTransports(): { id: string; label: string; credentialFields: CredentialFieldDescriptor[] }[] {
    return this.transportRegistry.list();
  }

  /**
   * Issue #526 - the operator catalogue (`documents/operators/`): which operators implement a given
   * legal channel (`pdp`, `sdi`, `ksef`, `chorus-pro`, `pt-at`...), or every operator this catalogue
   * knows about when no `legalChannel` is given. Not scoped by `@ActiveCompany()` - this is reference
   * data, the same "not tenant-specific" reasoning `listTransports()` above and `listTypes()` already
   * hold; the company's OWN configured operator per channel is a SEPARATE fact, read from
   * `GET /api/company/channels`'s own `operatorId` (`channels.service.ts#resolveOperatorId`), never
   * from here.
   */
  listOperators(legalChannel?: string): OperatorFact[] {
    return legalChannel ? defaultOperatorCatalog.forLegalChannel(legalChannel) : defaultOperatorCatalog.all();
  }

  /**
   * Every document type's CURRENTLY APPLYING email template, with the vocabulary that type actually
   * offers — one entry per registered type, including a type whose template is still the shipped
   * default (`source` says which of the three resolution steps won, so a screen can tell "my own text"
   * from "the default I would revert to" without comparing strings).
   *
   * Driven by the type REGISTRY, never a list of types written down here: a type added by a plugin
   * appears with its own descriptor default and its own derived vocabulary, with nothing to register.
   */
  async listEmailTemplates(companyId: string): Promise<DocumentEmailTemplateView[]> {
    const overrides = await getCompanyDocumentEmailTemplates(companyId);
    const companyName = await this.resolveCompanyName(companyId);

    return Promise.all(
      this.typeRegistry
        .list()
        .map(async (descriptor) =>
          buildEmailTemplateView(
            descriptor,
            overrides,
            companyName,
            !(await this.emailViewUrlBlockedReason(companyId, descriptor)),
          ),
        ),
    );
  }

  /** One type's currently applying template — the same resolution and the same derived vocabulary
   *  `listEmailTemplates` reports, for the single type a screen is editing. 404 for a type nobody
   *  registered, exactly like every other per-type read on this service. */
  async getEmailTemplate(companyId: string, typeId: string): Promise<DocumentEmailTemplateView> {
    const descriptor = this.resolveType(typeId);
    const overrides = await getCompanyDocumentEmailTemplates(companyId);
    const companyName = await this.resolveCompanyName(companyId);

    return buildEmailTemplateView(
      descriptor,
      overrides,
      companyName,
      !(await this.emailViewUrlBlockedReason(companyId, descriptor)),
    );
  }

  /**
   * Stores ONE type's email template for this company (`Company.documentEmailTemplates` — see
   * actions/company-email-templates.ts, which is also where the html part is sanitized on its way into
   * the database).
   *
   * ## What is refused, and what is merely reported
   *
   * REFUSED (400): a blank subject, or a template with neither a text body nor an html one. Both are
   * structurally unsendable — there is no message to deliver — and refusing at the write is the only
   * moment a human is present to fix it.
   *
   * REPORTED, never refused: an unknown `{placeholder}`. That is the engine's documented contract (see
   * `renderEmailTemplate`) and this write path must not contradict it — a subject mentioning
   * `{clientName}` when the vocabulary calls it `{recipientName}` is a typo that should come back as a
   * warning the editor can act on, not a rejection, and above all not something that silently becomes
   * a send-time failure later. The warnings are produced by rendering the CANDIDATE template against
   * this type's own derived vocabulary, so what the editor is warned about is exactly what a real send
   * would warn about.
   */
  async updateEmailTemplate(
    companyId: string,
    typeId: string,
    input: { subject: string; body?: string; html?: string },
  ): Promise<{ template: DocumentEmailTemplateView; warnings: string[] }> {
    const descriptor = this.resolveType(typeId);

    const subject = input.subject ?? '';
    const body = input.body ?? '';
    const html = input.html ?? '';
    if (subject.trim() === '') {
      throw new BadRequestException('An email template needs a subject.');
    }
    if (body.trim() === '' && html.trim() === '') {
      throw new BadRequestException('An email template needs a body — plain text, html, or both.');
    }

    const companyName = await this.resolveCompanyName(companyId);
    const blockedReason = await this.emailViewUrlBlockedReason(companyId, descriptor);
    const stored = await setCompanyDocumentEmailTemplate(companyId, typeId, {
      subject,
      body,
      ...(html.trim() ? { html } : {}),
    });

    // Warnings come from rendering what was ACTUALLY STORED (sanitization may have changed the html)
    // against every placeholder a SEND can substitute — `describeSendablePlaceholders`, not the narrower
    // advertised `variables`: a warning here must mean "the send would leave this token as written",
    // never merely "the editor does not offer this token".
    const { warnings } = renderEmailTemplate(
      stored,
      describeSendablePlaceholders({ descriptor, companyName }),
    );

    if (blockedReason && templateUsesPlaceholder(stored, 'viewUrl')) {
      warnings.push(`Cannot fill "{viewUrl}" when sending this document. ${blockedReason}`);
    }
    return {
      template: buildEmailTemplateView(descriptor, { [descriptor.id]: stored }, companyName, !blockedReason),
      warnings,
    };
  }

  /** Drops this company's own template for one type, so the type's descriptor default applies again —
   *  and returns what now applies, rather than leaving a screen to guess. Clearing a template a company
   *  never set is a no-op, never an error (see `clearCompanyDocumentEmailTemplate`). */
  async resetEmailTemplate(companyId: string, typeId: string): Promise<DocumentEmailTemplateView> {
    const descriptor = this.resolveType(typeId);
    const companyName = await this.resolveCompanyName(companyId);
    const blockedReason = await this.emailViewUrlBlockedReason(companyId, descriptor);
    await clearCompanyDocumentEmailTemplate(companyId, typeId);
    return buildEmailTemplateView(descriptor, {}, companyName, !blockedReason);
  }

  private async emailViewUrlBlockedReason(companyId: string, descriptor: DocumentTypeDescriptor) {
    const action = findShareLinkAction(descriptor);
    if (!action) return undefined;
    const policy = await evaluateCountryPolicy(companyId, descriptor.id, action.id);
    if (!policy.allowed) return policy.reason ?? 'Public sharing is blocked by company policy.';
    return shareLinkStatusConflict(action, policy, 'sending', descriptor.id);
  }

  /** The company's own name — the one vocabulary sample value that is REAL data rather than a stand-in,
   *  so a preview built from `variables` reads like the email the recipient will actually get. Empty
   *  string for a company row that somehow has none: a sample value is never worth a failed read. */
  private async resolveCompanyName(companyId: string): Promise<string> {
    const company = await prisma.company.findUnique({ where: { id: companyId }, select: { name: true } });
    return company?.name ?? '';
  }

  /** The dashboard's invoicing overview (contributions/invoice-overview.ts), in the company's own
   *  currency. Empty lists and zeros for a company with no invoice type or no invoices. */
  async invoiceOverview(companyId: string): Promise<InvoiceOverview> {
    const company = await prisma.company.findUnique({ where: { id: companyId }, select: { currency: true } });
    const today = new Date().toISOString().slice(0, 10);
    if (!this.typeRegistry.has('invoice')) {
      return buildInvoiceOverview({
        currency: company?.currency ?? 'EUR',
        today,
        invoices: [],
        unsettled: [],
        payments: [],
        clientLabels: new Map(),
      });
    }
    const invoices = await listAllDocuments(companyId, { typeId: 'invoice' });
    const balances = await resolveUnsettledInvoiceBalances(
      companyId,
      this.typeRegistry.resolve('invoice'),
      invoices,
    );
    // Same rule as the "Collected" tiles (invoice-contributions.ts): a payment left on an invoice that
    // is a draft or cancelled, a cancelled one above all, is not money collected (issue #1282).
    const cashableIds = new Set(invoices.filter(isCashableInvoice).map((invoice) => invoice.id));
    const payments = (
      await listPaymentsInRange(companyId, new Date(`${today.slice(0, 4)}-01-01T00:00:00.000Z`), new Date())
    ).filter((payment) => cashableIds.has(payment.documentId));
    const clientIds = [
      ...balances.map(({ invoice }) => invoice),
      ...invoices.filter((invoice) => invoice.conformityRejectedAt),
    ]
      .map((invoice) => (invoice.data as Record<string, unknown> | null)?.client)
      .filter((id): id is string => typeof id === 'string');
    return buildInvoiceOverview({
      currency: company?.currency ?? 'EUR',
      today,
      invoices,
      unsettled: balances.map(({ invoice, settlement }) => ({
        invoice,
        outstandingMinor: settlement.outstandingMinor,
      })),
      payments,
      clientLabels: await resolveClientLabels(companyId, clientIds),
    });
  }

  /**
   * Every widget declared for `location` (dashboard/statistics) by a document type the active
   * company's TYPE registry knows about - see contributions/collect-widgets.ts for the actual
   * assembly (declared-but-unimplemented handling included). Deliberately NOT filtered by the
   * country-action policy: a widget is an aggregate view, not an operation a country can forbid -
   * see country-policy/country-policy.ts's own header for the (separate) mechanism that DOES gate
   * actions.
   *
   * `period` (issue #418) is only ever set by the controller for the "dashboard" location (the
   * statistics screen has no period selector) and is `undefined` by default - every contribution's
   * own "no period -> exactly today's behavior" guarantee (see contributions/invoice-contributions.ts
   * and friends) is what makes threading it through here safe for every EXISTING caller of this
   * method (the statistics controller route, any future one) without touching them at all.
   */
  async collectWidgets(
    companyId: string,
    location: WidgetLocation,
    period?: DashboardPeriod,
  ): Promise<Widget[]> {
    const widgets = await collectWidgets({
      companyId,
      location,
      typeRegistry: this.typeRegistry,
      contributionRegistry: this.contributionRegistry,
      period,
    });

    // "Upcoming recurrences" — ADDED alongside every existing widget
    // above, never in place of them. Not a per-TYPE contribution (ContributionRegistry is keyed by
    // (typeId, location) because a type decides what it shows about ITSELF): this widget spans every
    // type at once, so it is wired here directly rather than through that registry — see
    // schedules/schedule-widgets.ts's own header.
    if (location === 'dashboard') {
      const schedules = await listSchedules(companyId);
      const typeLabels = Object.fromEntries(this.typeRegistry.list().map((d) => [d.id, d.label]));
      widgets.push(buildUpcomingSchedulesWidget(schedules, typeLabels, period));
    }

    return widgets;
  }

  /**
   * The document types the active company's COUNTRY makes available at all — what the frontend's
   * Documents sidebar group renders (see country-policy/country-policy.ts's
   * resolveAvailableDocumentTypes for the decision, and its own header for why this is a separate,
   * lighter-weight declaration than the per-ACTION policy `evaluateCountryPolicy` reads from the
   * database). `reason` is present, and `types` empty, when the country cannot be resolved or has no
   * document-type policy at all — never a silently empty list.
   */
  async listAvailableTypes(
    companyId: string,
  ): Promise<{ types: { id: string; label: string; icon?: string }[]; reason?: string; code?: string }> {
    const decision = await resolveAvailableDocumentTypes(companyId);
    if (decision.typeIds.length === 0) {
      return { types: [], reason: decision.reason, code: decision.code };
    }

    // A country file may name a typeId that isn't (or isn't yet) registered on this build — skipped
    // rather than thrown, the same defensive posture data-integrity.spec.ts-style checks exist to
    // catch at TEST time instead (see country-policy/data/all.spec.ts's own cross-check).
    const types = decision.typeIds
      .filter((id) => this.typeRegistry.has(id))
      .map((id) => this.typeRegistry.resolve(id))
      .map(({ id, label, icon }) => ({ id, label, icon }));

    return { types };
  }

  /**
   * Which national identifier SCHEMES (e.g. "LEGAL_ID", "VAT") a party of `partyType` must supply
   * for `countryCode` — see country-identifiers/country-identifiers.ts's resolveRequiredIdentifiers
   * for the actual decision. Deliberately NOT scoped by `@ActiveCompany()` (see this controller's
   * own route and that function's header): the country in question is whatever the CALLER's own
   * country picker currently holds — a client being created, the active company's own settings
   * form, or the onboarding wizard before any company exists at all — never the active company's
   * country by construction.
   *
   * Any string other than "INDIVIDUAL" defaults to "COMPANY" rather than rejecting the request:
   * this endpoint's only two frontend callers pass a `ClientType`-shaped value, and a stray/omitted
   * query param is far more likely to mean "the company itself" (the onboarding/company-settings
   * callers never pass anything else) than to be a genuine third party type this catalog doesn't
   * know yet.
   */
  async listRequiredIdentifiers(
    countryCode: string,
    partyType: string,
  ): Promise<RequiredIdentifiersDecision> {
    const resolvedPartyType: PartyType = partyType === 'INDIVIDUAL' ? 'INDIVIDUAL' : 'COMPANY';
    return resolveRequiredIdentifiers(countryCode, resolvedPartyType);
  }

  listCompanyLawSettings(countryCode: string): CompanyLawSettings {
    return companyLawSettings(countryCode);
  }

  getType(typeId: string): DocumentTypeDescriptor {
    return this.mergedDescriptor(typeId);
  }

  /**
   * PR #473 review point 2 (orchestrator follow-up): a REFUSED credit-note decision (either
   * `save-draft` or `send`) only ever quotes the LAW (countries/data/pl.json (section "policy")'s own art. 106j
   * ust. 2 pkt 2 citation) - it never says what to do INSTEAD. This appends that pointer, generically,
   * whenever the refusal is genuinely the "no credit note instrument at all" one: the seller's own
   * `correction-routes` CREDIT_NOTE route is itself `'forbidden'` - the SAME fact
   * `credit-note-actions.ts#assertCreditNoteAllowedForCountry` reads for its own belt-and-braces
   * refusal, never a second, PL-specific string here. Never branches on a country id - a future
   * country whose own correction-routes file reaches the same conclusion gets the same pointer for
   * free. Shared between `resolveActionPolicy` (the actual "send"/"save-draft" 403) and
   * `describeTypeForCompany` (the screen's own `policyBlockedReason`) so the API and the screen never
   * say two different things about the same refusal - the same "never drift apart" discipline this
   * class's own header already holds for country policy and status.
   *
   * `resolveCorrectionRoutesForCountry` reads the in-memory catalog (no extra query) - `countryCode`
   * is the only thing either caller has to resolve first, and both already do, for their own reasons.
   */
  private appendCorrectiveInvoiceGuidance(
    typeId: string,
    decision: CountryPolicyDecision,
    countryCode: string | undefined,
  ): CountryPolicyDecision {
    if (decision.allowed || typeId !== 'credit-note' || !countryCode || !decision.reason) return decision;
    const creditNoteRoute = resolveCorrectionRoutesForCountry(countryCode)?.routes.find(
      (route) => route.routeId === 'CREDIT_NOTE',
    );
    if (creditNoteRoute?.status !== 'forbidden') return decision;
    return {
      ...decision,
      reason:
        `${decision.reason} Use a corrective invoice instead: create an invoice with "Corrects ` +
        'invoice" set to the invoice being corrected (FA(3) KOR).',
    };
  }

  /**
   * The one composition point BOTH `describeTypeForCompany` (below) and
   * `runAction` (further down) call instead of `evaluateCountryPolicy` directly, so the FRONTEND view
   * and the ACTUAL execution gate can never drift apart (the same "the API refuses exactly what the
   * screen would refuse" discipline this whole module already holds for country policy and status).
   *
   * `invoice.cancel` is the one, deliberate exception: gated by `correction-routes/cancel-policy.ts`
   * instead of the ordinary `country-policy/` DB table. Both read the same country files today
   * (countries/data/: DE, DZ, FR, IT, PL, PT - see countries/data/all.ts), but different sections of
   * them ON PURPOSE: `country-policy/` reads each file's `policy` section, `correction-routes/` its
   * `correctionRoutes` section, whose CANCEL_AND_REPLACE route carries the exact citation this one
   * action needs -
   * a NARROWER, action-specific fact that `evaluateCountryPolicy`'s generic allowed/forbidden shape
   * cannot express. Routing "cancel" through the ordinary `evaluateCountryPolicy` would give the
   * WRONG answer even for a country that HAS a `policy` section: Poland
   * declares CANCEL_AND_REPLACE `required` in its own correction-routes data yet has NO real local
   * cancellation mechanism behind it (cancel-policy.ts's own header - the route exists, the KSeF
   * authority operation it needs does not), and Italy's own local cancel is narrower than its country-
   * policy file would suggest (`restrictedToStatuses: ['send_failed']`, not every post-issuance
   * status). A generic `allowed`/`forbidden` row cannot carry either nuance - only cancel-policy.ts's
   * own per-country whitelist, cross-checked against the loaded route's own status, can. See
   * `cancel-policy.ts`'s own header for the full per-country reasoning.
   */
  private async resolveActionPolicy(
    companyId: string,
    typeId: string,
    actionId: string,
  ): Promise<CountryPolicyDecision> {
    if (isInvoiceCancel(typeId, actionId)) {
      const countryCode = await resolveCompanyCountryCode(companyId);
      const sellerRefusal = sellerCountryActionRefusal(countryCode, actionId);
      if (sellerRefusal) return { allowed: false, reason: sellerRefusal, code: SELLER_COUNTRY_DISABLED_CODE };
      return resolveCancelPolicyForCountry(countryCode);
    }
    const decision = await evaluateCountryPolicy(companyId, typeId, actionId);
    if (typeId === 'credit-note' && !decision.allowed) {
      const countryCode = await resolveCompanyCountryCode(companyId);
      return this.appendCorrectiveInvoiceGuidance(typeId, decision, countryCode);
    }
    return decision;
  }

  /**
   * Steps 1-3 of the field view `describeTypeForCompany` documents below: the country field overlay
   * and VAT rate catalog, then this company's own expense categories, then its own custom fields.
   * `runAction` validates against exactly this, so "what the form offers" and "what gets checked"
   * never drift apart. Deliberately stops BEFORE step 4 (`applyB2gDocumentFieldHints`), which only
   * `describeTypeForCompany` layers on (see `runAction`'s own comment on that gap).
   */
  private async companyFields(
    companyId: string,
    typeId: string,
    descriptor: DocumentTypeDescriptor,
    countryCode: string | undefined,
  ): Promise<DocumentFieldDescriptor[]> {
    const companyViewFields = applyCompanyFieldView({
      typeId,
      fields: descriptor.fields,
      countryCode,
      fieldOverlayCatalog: this.countryFieldOverlayCatalog,
      vatRateCatalog: this.vatRateCatalog,
    });
    // Enriched expense categories - this company's own expense categories, patched onto the "category"
    // field's `options` (a no-op for every type other than "expense" - see that module's own header).
    // Composed BEFORE custom fields: both are company-level overlays on the SAME company-view fields,
    // and neither can collide (this one 'modify's a NATIVE key, custom fields only ever 'add's a
    // `custom:`-prefixed one - see company-custom-fields/persistence.ts#toFieldDescriptor).
    const withExpenseCategories = await applyExpenseCategoriesView(companyId, typeId, companyViewFields);
    return applyCompanyCustomFieldsView(companyId, typeId, withExpenseCategories);
  }

  /**
   * The descriptor a FRONTEND actually renders - `getType` above, but with:
   * - each ACTION annotated with `policyBlockedReason` when the ACTIVE COMPANY's country policy
   *    refuses it (see country-policy/country-policy.ts's evaluateCountryPolicy);
   * - each FIELD passed through the company's own field VIEW, composed in FOUR steps, each one
   *    layered on the result of the one before it:
   *     1. `descriptors/company-view.ts#applyCompanyFieldView` - the country field overlay
   *        (add/modify/remove - country-fields/) and the VAT rate catalog (vat-rates/) filling in a
   *        field like the invoice line's `vatRate`.
   *     2. `expense-categories/persistence.ts#applyExpenseCategoriesView` - this company's own ACTIVE
   *        expense categories (enriched expense categories, product decision 2026-09-15), patched onto
   *        the "category" field's `options` via a `country-fields/apply-overlay.ts` 'modify' operation
   *        - a no-op for every type but "expense" (see that function's own header).
   *     3. `company-custom-fields/persistence.ts#applyCompanyCustomFieldsView` - this company's own
   *        ACTIVE custom field definitions (custom fields), appended as plain `add`
   *        operations through the exact same `country-fields/apply-overlay.ts` mechanism step 1 just
   *        used: a company custom field is, structurally, nothing more than a country overlay's `add`
   *        that happens to be scoped by company instead of by country - see that function's own
   *        header for why it composes AFTER the country view, never before or in place of it.
   *     4. `applyB2gDocumentFieldHints` (below) - the CLIENT's own country's B2G rule, when one
   *        resolves and `clientId` is given.
   *
   * All four are VIEWS layered on top of the plain descriptor, never a change to
   * `DocumentTypeDescriptor` itself: the descriptor stays pure declarative data (no company, no
   * country), and every other reader of `mergedDescriptor`/`getType` (row selection, the jest specs
   * that build a service with no company at all) is unaffected. `runAction` (further down) composes
   * the exact same steps 1-3 (never step 4 - see that method's own comment) before validating, so
   * "what the form offers" and "what actually gets checked/blocked" can never drift apart - the same
   * discipline this module already holds for country policy and status.
   *
   * `policyBlockedReason` is PLAIN TEXT, not an i18n key - same convention as `label`/`message`
   * elsewhere in this module - so the frontend can show it verbatim without knowing any country.
   * Absent entirely for an action the policy allows: the frontend never has to distinguish "allowed"
   * from "explicitly not blocked" here, only "has a reason" from "doesn't".
   *
   * `clientId` (optional) adds a FOURTH, orthogonal source on top of the ones composed above - see
   * `applyB2gDocumentFieldHints`'s own header just below for why this is keyed on the CLIENT's own
   * country, never the company's: a French company invoicing a German government body has no
   * field-overlay file of its OWN country to thank for a Leitweg-ID input
   * (`countries/data/de.json (section "countryFields")`'s own overlay only ever applies for a DE-country COMPANY - see
   * that file's own header, "a known, documented UX gap"), so without this, the ONLY way to fill
   * `data.buyerReference` for that invoice would be a client no screen offers. This closes exactly
   * that gap, generically, from whatever a country's B2G rule (`b2g-routing/`) declares it needs -
   * never hardcoded to Germany or to "buyerReference" specifically.
   */
  async describeTypeForCompany(
    companyId: string,
    typeId: string,
    clientId?: string,
  ): Promise<DocumentTypeDescriptorView> {
    const descriptor = this.mergedDescriptor(typeId);

    // Batched, not one `resolveActionPolicy` call per action — that call's own `evaluateCountryPolicy`
    // is 2 Prisma queries (company, then that country's full rule set) EVERY time, so calling it once
    // per declared action (~20 on the invoice descriptor alone) meant ~40 round trips to describe ONE
    // type to ONE screen, every time it opens, for a company/rule-set that is IDENTICAL across every
    // one of those actions. `evaluateCountryPolicyForActions` fetches both exactly once and decides
    // every non-"cancel" action id from them in memory. "invoice"/"cancel" stays the one, deliberate
    // exception this class's own header documents (routed through `resolveCancelPolicyForCountry`,
    // correction-routes/ rather than the ordinary DB-mirrored policy) — a pure, in-memory lookup, so it
    // costs nothing extra to keep out of the Promise.all below and evaluate separately, reusing the
    // SAME `countryCode` this method already resolves rather than `resolveActionPolicy`'s own
    // redundant extra company lookup for that one action.
    const isCancel = (actionId: string) => isInvoiceCancel(typeId, actionId);
    const batchedActionIds = descriptor.actions.map((a) => a.id).filter((id) => !isCancel(id));

    const [batchedDecisions, countryCode] = await Promise.all([
      evaluateCountryPolicyForActions(companyId, typeId, batchedActionIds),
      resolveCompanyCountryCode(companyId),
    ]);
    const decisionByActionId = new Map(batchedActionIds.map((id, index) => [id, batchedDecisions[index]]));
    const cancelDecision = descriptor.actions.some((a) => isCancel(a.id))
      ? resolveCancelPolicyForCountry(countryCode)
      : undefined;
    const decisions = descriptor.actions.map((action) =>
      isCancel(action.id) ? cancelDecision! : decisionByActionId.get(action.id)!,
    );

    const fieldsWithCustom = await this.companyFields(companyId, typeId, descriptor, countryCode);
    const fields = await this.applyB2gDocumentFieldHints(fieldsWithCustom, companyId, clientId);

    return {
      ...descriptor,
      fields,
      actions: descriptor.actions.map((action, index) => {
        const decision = this.appendCorrectiveInvoiceGuidance(typeId, decisions[index], countryCode);
        if (!decision.allowed) return { ...action, policyBlockedReason: decision.reason };
        // The country policy allows the action but narrows it to specific statuses (schema.ts's
        // `DocumentActionRuleFact.statuses`) — carried as its OWN field, `policyRestrictedToStatuses`,
        // deliberately NEVER merged into `availableWhen` itself. See `DocumentActionDescriptorView`'s
        // own comment on that field for why folding the two together is the bug this shape replaced.
        if (decision.restrictedToStatuses) {
          return { ...action, policyRestrictedToStatuses: decision.restrictedToStatuses };
        }
        return action;
      }),
    };
  }

  /**
   * B2G routing's own field-overlay bridge — see `describeTypeForCompany`'s own header for why this
   * exists at all. `clientId` names the invoice's own already-selected/known client; when it resolves
   * to a GOVERNMENT client whose country has a B2G rule declaring `requiredDocumentFields`, each one
   * NOT already present on `fields` (from the company's own country overlay, or the trunk descriptor
   * itself) is added as a plain optional-or-required 'text' field, its `helpText` set to the rule's
   * own sourced `why` — reusing `applyFieldOverlay` (`country-fields/apply-overlay.ts`) exactly like
   * `applyCompanyFieldView` does, just fed operations synthesized from a DIFFERENT source (a B2G rule
   * matched by the CLIENT's country, not a file matched by the company's).
   *
   * A field ALREADY present (e.g. Germany's own `buyerReference` overlay, when the company itself is
   * also DE) is left untouched — `applyFieldOverlay`'s own 'add' throws on a duplicate key, so this
   * filters those out first rather than letting a legitimate double-source collide.
   *
   * Never throws on a bad/missing client: `resolveClientB2gRouting` already returns `applies: false`
   * for a client that doesn't exist or isn't GOVERNMENT, which this treats as "nothing to add" — a
   * descriptor fetch is a read, never the place a data problem should surface as an error page.
   */
  private async applyB2gDocumentFieldHints(
    fields: DocumentFieldDescriptor[],
    companyId: string,
    clientId: string | undefined,
  ): Promise<DocumentFieldDescriptor[]> {
    if (!clientId) return fields;

    const decision = await resolveClientB2gRouting(companyId, clientId);
    if (!decision.applies || !decision.rule) return fields;

    const existingKeys = new Set(fields.map((field) => field.key));
    const operations: FieldOverlayOperation[] = decision.rule.requiredDocumentFields
      .filter((requirement) => !existingKeys.has(requirement.field))
      .map((requirement) => ({
        op: 'add' as const,
        path: '',
        field: {
          key: requirement.field,
          kind: 'text',
          label: requirement.label,
          labelKey: requirement.labelKey,
          required: requirement.required,
          helpText: requirement.why,
          helpTextKey: requirement.helpTextKey,
        },
      }));

    return operations.length > 0 ? applyFieldOverlay(fields, operations) : fields;
  }

  /** The B2G routing rule declared for a country, or `undefined` — see
   *  `documents.controller.ts#getB2gRoutingRule`'s own header. */
  async getB2gRoutingRule(countryCode: string) {
    return resolveB2gRoutingRule(countryCode);
  }

  /** Issue #558: the domestic-invoicing-currency obligation declared for a country, or `undefined`
   *  when none is declared. See `documents.controller.ts#getDomesticInvoiceCurrencyRule`'s own header
   *  for why this is exposed at all (the create-invoice form's own currency preselection) and
   *  `country-policy/domestic-currency-issuance.ts` for the actual send-time enforcement, which never
   *  reads this endpoint and re-derives the same fact from the catalog directly. */
  getDomesticInvoiceCurrencyRule(countryCode: string) {
    return defaultCountryPolicyCatalog.domesticInvoiceCurrencyFor(countryCode) ?? null;
  }

  private resolveType(typeId: string): DocumentTypeDescriptor {
    try {
      return this.typeRegistry.resolve(typeId);
    } catch (error) {
      if (error instanceof UnknownDocumentTypeError) {
        throw new NotFoundException(error.message);
      }
      throw error;
    }
  }

  /**
   * The type's own descriptor, PLUS whatever a third party attached through ActionExtensionRegistry
   * — the one place these two sources of actions are combined. Everything downstream (the frontend's
   * form, runAction's lookup) only ever sees this merged shape, never the two sources separately.
   */
  private mergedDescriptor(typeId: string): DocumentTypeDescriptor {
    const native = this.resolveType(typeId);
    const extensions = this.actionExtensionRegistry.listFor(typeId);
    if (extensions.length === 0) return native;

    const nativeIds = new Set(native.actions.map((action) => action.id));
    for (const extension of extensions) {
      if (nativeIds.has(extension.id)) {
        // A configuration bug (two different registrations for the same id), not a request-time
        // condition — deliberately a plain Error, surfaced at boot by onModuleInit above.
        throw new Error(
          `Action "${extension.id}" is declared both natively and as an extension for document type "${typeId}".`,
        );
      }
    }

    return { ...native, actions: [...native.actions, ...extensions] };
  }

  private resolveAction(
    typeId: string,
    actionId: string,
  ): { descriptor: DocumentTypeDescriptor; action: DocumentActionDescriptor } {
    const descriptor = this.mergedDescriptor(typeId);
    const action = descriptor.actions.find((candidate) => candidate.id === actionId);
    if (!action) {
      throw new NotFoundException(`Document type "${typeId}" has no action "${actionId}".`);
    }
    return { descriptor, action };
  }

  async searchReferences(companyId: string, entity: string, query: string): Promise<EntityReferenceOption[]> {
    return this.resolveReferenceProvider(entity).search(companyId, query ?? '');
  }

  async resolveReference(
    companyId: string,
    entity: string,
    id: string,
  ): Promise<EntityReferenceOption | null> {
    return this.resolveReferenceProvider(entity).resolve(companyId, id);
  }

  /**
   * The raw field values behind a `prefillFrom` field (descriptors/types.ts) — e.g. an article's
   * `name`/`unitPrice`/`vatRate`. `null` covers TWO honestly-distinct "nothing to prefill" cases the
   * caller does not need to tell apart (the frontend degrades the same way either way — the button
   * still opened the picker, it just filled nothing): the id doesn't resolve for this company, OR
   * the entity is real but its provider never implemented `getFields` at all (see that method's own
   * comment on reference-registry.ts for why that is a normal, unregistered-capability state, never
   * a bug). An unknown ENTITY NAME is a different kind of mistake (a typo in a descriptor, a stale
   * client) and still 404s, same as searchReferences/resolveReference above.
   */
  async getReferenceFields(
    companyId: string,
    entity: string,
    id: string,
  ): Promise<Record<string, unknown> | null> {
    const provider = this.resolveReferenceProvider(entity);
    if (!provider.getFields) return null;
    return provider.getFields(companyId, id);
  }

  private resolveReferenceProvider(entity: string) {
    try {
      return this.referenceRegistry.resolve(entity);
    } catch (error) {
      if (error instanceof UnknownEntityReferenceError) {
        throw new NotFoundException(error.message);
      }
      throw error;
    }
  }

  /**
   * `GET /documents` — one page of instances, filtered and sorted server-side (issue: the list
   * screen used to fetch a flat, unpaginated `take: 50` — see `persistence.ts#listRecentDocuments`'s
   * own comment — with every filter re-applied client-side against whatever those 50 rows happened to
   * be, silently hiding anything past the cap). `query` is already fully SHAPE-validated by the
   * controller's own `parseListDocumentsQuery` (page bounds, date format, sort whitelist); what's
   * left here is the part that needs a type's own DESCRIPTOR to make sense of at all —
   * `clientId`/`dateFrom`/`dateTo`/`q` each key off a field this specific type may or may not even
   * declare, so ALL FOUR require `typeId` (refused with a named 400 otherwise, never silently
   * ignored) and any one of them naming a field the type doesn't have is its own named 400 too —
   * "0 results" would look identical to "this filter matched nothing" and a caller could never tell
   * the two apart. `settlement` gets the SAME "requires typeId" treatment, but narrower still: it
   * only ever means something for "invoice" (`settlement/unsettled-invoices.ts` is invoice-specific,
   * same "this file already names its type" reasoning as `credits.ts`'s own), so any OTHER typeId
   * (including none at all) is refused too, rather than silently matching nothing.
   */
  async listDocuments(
    companyId: string,
    typeId: string | undefined,
    query: ParsedListDocumentsQuery,
  ): Promise<ListDocumentsPageResult> {
    const needsDescriptor = !!(query.clientId || query.dateFrom || query.dateTo || query.q);
    if (needsDescriptor && !typeId) {
      throw new BadRequestException(
        "clientId/dateFrom/dateTo/q each read one document type's own descriptor — pass typeId.",
      );
    }
    if (query.settlement && typeId !== 'invoice') {
      throw new BadRequestException('"settlement" is only valid when typeId is "invoice".');
    }

    let clientFieldKey: string | undefined;
    let dateFieldKey: string | undefined;
    let searchTextFieldKeys: string[] = [];
    if (typeId) {
      const descriptor = this.mergedDescriptor(typeId);
      clientFieldKey = resolveClientFieldKey(descriptor);
      dateFieldKey = resolveDateFieldKey(descriptor);
      searchTextFieldKeys = resolveSearchTextFieldKeys(descriptor);
      if (query.clientId && !clientFieldKey) {
        throw new BadRequestException(`Document type "${typeId}" has no client field to filter by.`);
      }
      if ((query.dateFrom || query.dateTo) && !dateFieldKey) {
        throw new BadRequestException(`Document type "${typeId}" has no date field to filter by.`);
      }
    }

    // The ONE query this method runs directly rather than through persistence.ts: resolving which
    // clients' own NAME matches `q` is a `Client` lookup, not a `DocumentInstance` one — persistence.ts
    // stays ignorant of what a "client" even is (see `ListDocumentsPageOptions`'s own header) and only
    // ever turns the ids this resolves into plain `data` path `equals` terms.
    const searchClientIds =
      query.q && clientFieldKey ? await this.resolveClientIdsMatchingName(companyId, query.q) : undefined;

    // `settlement` cannot be pushed into SQL (the underlying predicate composes payments and credit
    // notes across documents, see `settlement/unsettled-invoices.ts`'s own header), so it is resolved
    // to a plain id set here and handed to persistence.ts as an `ids` restriction: the exact same
    // "resolve outside, restrict by id" shape `searchClientIds` above already uses for a `Client` name
    // match. Uses the SAME `filterUnsettledInvoices`/`isOverdueInvoice` the "pending"/"overdue"
    // dashboard tiles call (invoice-contributions.ts), so a tile's own `link` and this filter can never
    // disagree on which invoices they mean.
    const settlementIds = query.settlement
      ? await this.resolveSettlementIds(companyId, query.settlement)
      : undefined;

    const page = await listDocumentsPage(companyId, {
      typeId,
      page: query.page,
      pageSize: query.pageSize,
      status: query.status,
      sort: query.sort,
      order: query.order,
      clientFieldKey,
      clientId: query.clientId,
      dateFieldKey,
      dateFrom: query.dateFrom,
      dateTo: query.dateTo,
      q: query.q,
      searchTextFieldKeys,
      searchClientIds,
      ids: settlementIds,
    });
    return { ...page, items: await this.withDerivedTotals(companyId, page.items) };
  }

  /** Ids of the company's invoices matching `settlement`: every unsettled invoice for "unsettled",
   *  only the overdue ones otherwise. `listDocuments` hands them to persistence.ts as its `ids`
   *  restriction. */
  private async resolveSettlementIds(
    companyId: string,
    settlement: NonNullable<ParsedListDocumentsQuery['settlement']>,
  ): Promise<string[]> {
    const invoiceDescriptor = this.mergedDescriptor('invoice');
    const invoices = await listAllDocuments(companyId, { typeId: 'invoice' });
    const unsettled = await filterUnsettledInvoices(companyId, invoiceDescriptor, invoices);
    if (settlement === 'unsettled') {
      return unsettled.map((invoice) => invoice.id);
    }
    const todayIso = new Date().toISOString().slice(0, 10);
    return unsettled.filter((invoice) => isOverdueInvoice(invoice, todayIso)).map((invoice) => invoice.id);
  }

  /** Client ids whose own `name` contains `q` (case-insensitive), company-scoped — `listDocuments`'s
   *  own `q` search folds these in as exact `data` path matches (see `buildSearchOr` in
   *  persistence.ts). Capped at 50: this feeds an OR clause, not a picker — a search this broad is
   *  already telling the caller their term is too generic to narrow anything, the same honest-cap
   *  discipline `accounting-export/client-labels.ts`'s own batch resolve holds for the same table. */
  private async resolveClientIdsMatchingName(companyId: string, q: string): Promise<string[]> {
    const clients = await prisma.client.findMany({
      where: { companyId, name: { contains: q, mode: 'insensitive' } },
      select: { id: true },
      take: 50,
    });
    return clients.map((client) => client.id);
  }

  async getDocument(companyId: string, typeId: string, id: string) {
    return findOwnedDocument(companyId, typeId, id);
  }

  /** `getDocument` as the screen reads it (`GET /documents/:id`): the same row, plus `derivedTotals`
   *  for a linked credit note (issue #507, see `withDerivedTotals`). Kept apart from `getDocument`,
   *  which a dozen internal callers use as a plain tenant-scoped lookup with no use for totals. */
  async getDocumentView(companyId: string, typeId: string, id: string) {
    const document = await findOwnedDocument(companyId, typeId, id);
    const [withDerived] = await this.withDerivedTotals(companyId, [document]);
    return withDerived;
  }

  /**
   * Issue #507 - `derivedTotals` on every LINKED credit note of `documents`: the totals it takes from
   * the invoice it corrects (`totals/linked-credit-note.ts`, the one rule settlement, the PDF and the
   * XML export read). The screen's list row and detail page show THIS instead of summing the note's
   * own `lines`, which a linked note leaves empty by construction. Every other document is returned
   * untouched, with no `derivedTotals` key at all. One query for the whole page.
   */
  private async withDerivedTotals<T extends DocumentInstanceResult>(
    companyId: string,
    documents: T[],
  ): Promise<(T & { derivedTotals?: DocumentTotals })[]> {
    const options = documents.some((document) => document.typeId === 'credit-note')
      ? await this.totalsWording(companyId)
      : undefined;
    const byId = await linkedCreditNoteTotalsByNoteId(companyId, documents, options);
    if (byId.size === 0) return documents;
    return documents.map((document) => {
      const derivedTotals = byId.get(document.id);
      return derivedTotals ? { ...document, derivedTotals } : document;
    });
  }

  /**
   * Default values for one action's own `params` (see DocumentActionDescriptor.params), given the
   * document's current data — e.g. "send" pre-filling `recipient` from the quote's client. Returns
   * `{}` (never throws for this) when the action declares no defaults resolver: that just means the
   * params form opens empty, not that anything is wrong.
   */
  async resolveActionParamsDefaults(
    companyId: string,
    typeId: string,
    actionId: string,
    payload: RunActionDto,
  ): Promise<Record<string, unknown>> {
    this.resolveAction(typeId, actionId); // 404s for an unknown type/action, same as runAction.

    const resolver = this.actionRegistry.resolveParamsDefaults(typeId, actionId);
    // `actionId` is caller-supplied (the route param), and `resolver` comes back from a lookup keyed
    // on it — checked by TYPE, not just truthiness, before it is ever invoked below: a `Map` can only
    // ever hand back what `registerParamsDefaults` put in it (always a function) or `undefined`, but
    // asserting that explicitly here, right where the call happens, is what makes this call site prove
    // its own safety rather than lean on a guarantee made two files away.
    if (typeof resolver !== 'function') return {};

    return resolver({
      companyId,
      typeId,
      documentId: payload.documentId,
      data: payload.data ?? {},
      params: {},
    });
  }

  /**
   * Issue #581 - whether running ONE action on ONE EXISTING document would genuinely transmit it
   * somewhere, and through what channel, BEFORE the user confirms it. Read from the record's own
   * PERSISTED `data`, the same "known, accepted staleness" `getTaxWarnings` already lives with - a
   * user who edited the client or the issue date in the form but has not yet saved sees the preview
   * for what is currently ON FILE, not their unsaved edit; this mirrors every other preview this
   * module already composes from `instance.data` (tax warnings, correction routes) rather than
   * threading live form state through a GET. `{ transmits: false }` for an unknown type/action/record,
   * or for an action with no transmission-preview resolver registered at all (the overwhelming
   * majority) - never an error: this is a courtesy preview, not a gate anything else depends on.
   */
  async getActionTransmissionPreview(
    companyId: string,
    typeId: string,
    id: string,
    actionId: string,
  ): Promise<ActionTransmissionPreview> {
    const instance = await findOwnedDocument(companyId, typeId, id);
    const resolver = this.actionRegistry.resolveTransmissionPreview(typeId, actionId);
    if (typeof resolver !== 'function') return { transmits: false };

    return resolver({
      companyId,
      typeId,
      documentId: id,
      data: (instance.data ?? {}) as Record<string, unknown>,
      params: {},
    });
  }

  /** Ids of the other documents `data` points at through its top-level reference fields. */
  private referencedDocumentIds(fields: DocumentFieldDescriptor[], data: Record<string, unknown>): string[] {
    const ids: string[] = [];
    for (const field of fields) {
      if (field.kind !== 'reference') continue;
      const value = data[field.key];
      if (isMultiTargetReference(field)) {
        const ref = value as { entity?: unknown; id?: unknown } | undefined;
        if (
          typeof ref?.entity === 'string' &&
          typeof ref.id === 'string' &&
          this.typeRegistry.has(ref.entity)
        ) {
          ids.push(ref.id);
        }
      } else if (typeof value === 'string' && targetEntitiesOf(field).some((e) => this.typeRegistry.has(e))) {
        ids.push(value);
      }
    }
    return ids;
  }

  private readonly inFlightCreations = new InFlightActions();

  /**
   * Every action goes through `executeAction`. A request from a user or an API key that creates a
   * record (no `documentId` yet, or "duplicate") is additionally merged with an identical one still
   * being processed, so a double-clicked button creates one document.
   */
  async runAction(...args: Parameters<DocumentsService['executeAction']>): Promise<ActionResult> {
    const [companyId, typeId, actionId, payload, role, , actor] = args;
    const creates = !payload.documentId || actionId === 'duplicate';
    if (!actor || !creates) return this.executeAction(...args);
    const key = JSON.stringify([companyId, typeId, actionId, actor.id, role, payload]);
    return this.inFlightCreations.run(key, () => this.executeAction(...args));
  }

  /**
   * Runs one declared action of one document type. Every way this can fail is deliberate and
   * distinct, so the caller (and the frontend) never has to guess which one happened:
   * - unknown type / action not declared on it (native OR extension) -> 404
   * - the active company's country forbids this action, or has no policy at all -> 403, names the
   *    country and says what would unblock it (see country-policy/country-policy.ts)
   * - action declared but not available for the record's current status -> 409 (the descriptor's
   *    own `availableWhen`, OR the country policy's own per-status narrowing — schema.ts's
   *    `DocumentActionRuleFact.statuses` — refuses it; both land on the same 409, never a second 403)
   * - action declared, available, but no implementation registered -> 501, clearly worded
   * - document data or the action's own params don't match their descriptors -> 400, per-field
   * - a MEMBER running "send" on a document whose gross total exceeds the
   *    company's configured approval threshold -> 403, see the gate just before `handler` runs below
   *
   * This is the ONLY place an action actually runs — the HTTP controller has no other route that
   * reaches an ActionHandler — so this check is what makes "what the screen refuses, the API
   * refuses" true by construction rather than by the frontend and backend happening to agree: a
   * scripted client hitting this endpoint directly goes through the exact same policy check a click
   * would have.
   *
   * Once a handler returns, `checkTransitionResult` (descriptors/lifecycle.ts) makes SURE the status
   * it actually persisted (if any, on THIS same record) is the one the type's own declared lifecycle
   * says it must be — a handler bug that persists an undeclared status is a thrown Error here, never
   * a phantom status quietly reaching the database.
   *
   * `role` is an OPTIONAL trailing parameter, deliberately: it is what the approval-threshold gate
   * below keys on, and it must default to `undefined` for every caller that isn't a live HTTP request
   * carrying a company role — the worker replaying an already-approved async "send"
   * (`actions/async-send.ts`), a scripted/internal caller, anything that isn't `documents.controller.ts`
   * forwarding `@ActiveRole()`. `undefined` reads as "not a MEMBER" (see `requiresApproval`'s own
   * header), so those callers are never re-gated — only the ORIGINAL, human, over-the-wire "send" ever
   * sees this check.
   *
   * `isQueuedReplay` is a SECOND, ADDITIVE trailing parameter — `false` for every EXISTING caller
   * (documents.controller.ts included), which keeps every gate below running in EXACTLY the same
   * order, for the exact same callers, as before this parameter existed (see `earlyReplayFetch`
   * below: it is only ever populated when `isQueuedReplay` is true, so a default call's own
   * `resolveActionPolicy` keeps running first, unconditionally, precisely where it always has). It
   * exists ONLY for `queue/processors/document-action.processor.ts`'s own replay of an async "send"
   * job (see that file's own call site): by the time BullMQ hands this job to a worker, phase 1
   * (`actions/async-send.ts`) already ran `runAction` ONCE, live, moments (or, after a backoff, HOURS)
   * earlier — country policy, the approval threshold, field/row-selection/reference validation all
   * already passed THEN, against the company's state AT THAT MOMENT, and an irreversible document
   * number was already taken on the strength of that admission. Re-running those same gates a second
   * time here can only ever compare against a company state that has since DRIFTED (a subscription
   * that expired in the meantime, an admin archiving the expense category this exact record already
   * carries, a country catalog reseed) — and since the number is already spent, failing the job over
   * any of that just burns every retry and stamps "send_failed" on a record whose number will never be
   * reused (see numbering/sequence.ts's own header). `isAdmittedReplay` below narrows this flag to the
   * ONE shape that is actually true of: the "send" action, on a record ALREADY "sending". Any other
   * combination — a fresh call, a different action, a record not already "sending" — runs every gate
   * exactly as if this parameter were never passed at all.
   */
  private async executeAction(
    companyId: string,
    typeId: string,
    actionId: string,
    payload: RunActionDto,
    role?: CompanyRole,
    isQueuedReplay = false,
    // A THIRD, ADDITIVE trailing parameter - `undefined` for every caller that predates it (the
    // worker's own replay included, `queue/processors/document-action.processor.ts` has no request
    // user to name), so nothing about the gates above changes for them. `documents.controller.ts`
    // is the only caller that passes a real value, straight off `@User()` - see ActionContext.actor's
    // own header (actions/action-registry.ts) for why a handler must never trust a caller-supplied
    // "who did this" instead.
    actor?: { id: string; name: string; email: string },
    // Server-only, set by the reception sweep for a supplier's deposit: it was legally delivered, so
    // a value the descriptor refuses is left out with a warning instead of refusing the document.
    keepRefusedDeposit = false,
  ): Promise<ActionResult> {
    const { descriptor, action } = this.resolveAction(typeId, actionId);

    // Reviewer finding #1 on the #468 lock (the CAS race): every status THIS action may legitimately
    // write FROM, for an EXISTING record - the type's own declared `statuses` minus THIS action's own
    // `lockedStatuses` (descriptors/types.ts). Handed to the handler as `allowedFromStatuses` so a
    // generic write like "save-draft" (`performSaveDraft`, actions/generic-actions.ts) can pass it
    // straight through to `upsertDocument`'s own compare-and-swap (persistence.ts) instead of writing
    // UNCONDITIONALLY. That was the actual bug: `currentStatus` above is read once, several `await`s
    // before any handler's own write runs, so a "send" (draft -> sending) or an OTP signature (sent ->
    // signed) landing in that gap left `isActionAvailable` having checked a status the record no
    // longer has - the write itself must refuse (409), never silently rewrite an issued document that
    // moved on in between. Undefined when the type declares no `statuses` at all (an extension/plugin
    // type with no lifecycle) - keeps `upsertDocument`'s previous, unconditional behavior for that
    // case, exactly as it was before this fix. When the CURRENT action declares no `lockedStatuses`,
    // this is simply every declared status - still a real compare-and-swap, just not a NARROWING one.
    const allowedFromStatuses = computeAllowedFromStatuses(descriptor, action);

    // ONLY ever populated for `isQueuedReplay` — see this method's own header. A default call
    // (`isQueuedReplay: false`, every EXISTING caller) leaves this `undefined`, so `isAdmittedReplay`
    // below is trivially false and every gate that follows runs in its ORIGINAL, unconditional order.
    const earlyReplayFetch =
      isQueuedReplay && payload.documentId
        ? await findOwnedDocument(companyId, typeId, payload.documentId)
        : undefined;
    const isAdmittedReplay = isQueuedReplay && actionId === 'send' && earlyReplayFetch?.status === 'sending';

    let policyDecision: CountryPolicyDecision | undefined;
    if (!isAdmittedReplay) {
      policyDecision = await this.resolveActionPolicy(companyId, typeId, actionId);
      if (!policyDecision.allowed) {
        throw policyDecision.code === SELLER_COUNTRY_DISABLED_CODE
          ? sellerCountryDisabledForbidden(policyDecision.reason ?? '')
          : new ForbiddenException(policyDecision.reason);
      }
    }

    let currentStatus: string | undefined = earlyReplayFetch?.status;
    // Captured alongside `currentStatus` for `validateReferenceFields` below — see that call's own
    // comment for why a NEW or CHANGED reference is checked but an unchanged one is grandfathered in.
    let existingData: Record<string, unknown> | undefined = earlyReplayFetch
      ? ((earlyReplayFetch.data ?? {}) as Record<string, unknown>)
      : undefined;
    let existingRecord: Awaited<ReturnType<typeof findOwnedDocument>> | undefined;
    if (!earlyReplayFetch && payload.documentId) {
      const existing = await findOwnedDocument(companyId, typeId, payload.documentId);
      existingRecord = existing;
      currentStatus = existing.status;
      existingData = (existing.data ?? {}) as Record<string, unknown>;
    }
    if (!isActionAvailable(action, currentStatus)) {
      // Issue #468: when the refusal comes from `lockedStatuses` (a type-level, country-blind lock -

      // see that field's own comment, types.ts), the message says so explicitly and distinctly from
      // the generic "not available for this status" 409 below and from country-policy's own
      // `restrictedToStatuses` 409 further down - a scripted client (and e2e) can then tell WHICH
      // gate refused it, which is exactly what proves the CODE guard fired, not merely country data.
      if (currentStatus !== undefined && action.lockedStatuses?.includes(currentStatus)) {
        throw lockedStatusConflict(actionId, typeId, currentStatus);
      }
      throw new ConflictException(
        currentStatus === undefined
          ? `Action "${actionId}" is not available before the document has been saved.`
          : `Action "${actionId}" is not available for a document with status "${currentStatus}".`,
      );
    }
    // The country policy's OWN per-status narrowing (schema.ts's `DocumentActionRuleFact.statuses`)
    // — a SEPARATE restriction from the descriptor's own `availableWhen` just checked above, composed
    // here rather than folded into `evaluateCountryPolicy`'s allowed/forbidden decision: the action
    // IS permitted by this country in principle (policyDecision.allowed is already true at this
    // point), just not from this particular status, which is exactly what a 409 already means for
    // the descriptor's own `availableWhen` — never a second, redundant 403. Skipped for an admitted
    // replay for the exact same reason `resolveActionPolicy` above is — see this method's own header.
    //
    // A brand-new, never-saved record (`currentStatus === undefined`) is NOT checked against this
    // restriction: there is no status yet for a country's per-status rule to have an opinion about —
    // the record's eventual status is entirely up to the type's own lifecycle (`transitions`), which
    // this restriction narrows only once a status actually exists to narrow. The descriptor's own
    // `availableWhen: 'always'` already treats a never-saved record as satisfied the exact same way.
    if (!isAdmittedReplay && currentStatus !== undefined) {
      assertPolicyAllowsStatus(policyDecision, typeId, actionId, currentStatus);
    }

    // Reviewer finding #2 on the #468 lock: a "send" retry of a LOCKED record (today, an invoice or
    // credit-note stuck at "send_failed" - the one status that survives the type's own "save-draft"
    // `lockedStatuses` while still being a valid "send" `availableWhen`/`fromStatuses` origin) must
    // resend EXACTLY what was already stored, never whatever the caller's `data` happens to carry.
    // The number this record's number FIELD already spent (numbering/sequence.ts's own "never waste a
    // number") was issued for the STORED content - a form re-submitting `form.getValues()` on retry
    // (frontend's `use-document-form.ts`) could otherwise silently rewrite a numbered document's lines
    // after the fact. Decided GENERICALLY, never by naming "invoice"/"credit-note" here: whenever the
    // record's CURRENT status is one this type's own "save-draft" action locks
    // (`DocumentActionDescriptor.lockedStatuses`, issue #468), that status is BY DEFINITION "issued,
    // never rewritten" for this type - "send" is the one OTHER action that can still legitimately run
    // from it (a retry) and it must honor the exact same rule save-draft already does. A quote is
    // unaffected: its own "save-draft" lock is `['signed', 'accepted']`, and "send_failed" is not in
    // it, so a failed quote send keeps carrying whatever the caller just typed, exactly as intended
    // (see quote.descriptor.ts's own comment on why "sent"/"send_failed" stay editable).
    //
    // Deliberately NOT a 409 on a mismatch: `form.getValues()` is not guaranteed to be byte-identical
    // to the stored JSON (client-side defaults, normalization, a field the screen renders differently
    // than it was persisted) - refusing on any difference would refuse a legitimate, unmodified retry
    // as often as it would catch a real edit. The stored content is the one the consumed number was
    // issued for, so it is simply what runs - `existingData` was already read (a moment ago, from THIS
    // same row) for `validateReferenceFields` above, so this reuses it rather than a second query.
    // Replaced on `payload.data` itself, BEFORE the sidecar-strip/dropEmptyRows/validation passes just
    // below and before the handler's own preflight (tax resolution) ever runs, so every downstream
    // reader - validation, `resolveInvoiceCrossBorderTaxForCompany`, the "sending" persistence itself -
    // sees the stored content and nothing the caller just submitted.
    //
    // Deliberately EXCLUDES `currentStatus === 'sending'`: that status is already governed end to end
    // by `actions/async-send.ts`'s own state machine, never by this generic gate. Its own "already
    // sending" branch never even reads the `data` this method validates just below - it re-fetches
    // the record itself (`existing.data`, `async-send.ts`'s own `findOwnedDocument` call) and delivers
    // from THAT, so this method's `payload.data` is inert for that branch regardless of what it holds:
    // an ADMITTED replay (`isAdmittedReplay`) already skips this whole validation pass, and a
    // genuinely concurrent second caller landing on "sending" is refused by that file's own in-process/
    // database claims (see its header, "THE DOUBLE-DELIVERY GUARD") before delivery ever runs. Folding
    // "sending" into this swap would only risk VALIDATING a swapped-in `existingData` against an
    // action/type it was never necessarily read for in this shape, for no corresponding safety gain.
    if (
      actionId === 'send' &&
      currentStatus !== undefined &&
      currentStatus !== 'sending' &&
      existingData !== undefined &&
      issuedStatusesOf(descriptor).includes(currentStatus)
    ) {
      payload.data = existingData;
    }

    const handler = this.actionRegistry.resolve(typeId, actionId);
    // Same reasoning as `resolveActionParamsDefaults` above: `actionId` is caller-supplied, so the
    // guard right before `handler` is actually invoked (further down this method) checks its TYPE,
    // not just its truthiness — proving, at the call site itself, that what is about to run is a
    // function `ActionRegistry.register` put there, never anything else a lookup could return.
    if (typeof handler !== 'function') {
      logger.error('Document action declared but not implemented', {
        category: 'documents',
        details: { typeId, actionId },
      });
      throw new NotImplementedException(
        `Action "${actionId}" is declared for document type "${typeId}" but has no registered implementation yet.`,
      );
    }

    // The FIELDS this company actually gets — the SAME view describeTypeForCompany hands the frontend
    // (that method's own header): the country-field-overlay + VAT-rate-catalog view
    // (descriptors/company-view.ts), THEN this company's own expense categories where applicable
    // (expense-categories/persistence.ts#applyExpenseCategoriesView, enriched expense categories, a
    // no-op outside typeId "expense"), THEN this company's own ACTIVE custom field definitions
    // (company-custom-fields/persistence.ts#applyCompanyCustomFieldsView, custom fields)
    // composed on top of it. Validating against the BASE descriptor.fields here would let a scripted
    // client bypass whatever a country's overlay added/required (or accept a value a REMOVEd field
    // could no longer carry), post an archived/nonexistent expense category, and skip a company's own
    // required custom field entirely — the same "the API refuses exactly what the screen would refuse"
    // discipline the country-policy check right above already holds for actions, now held for fields
    // too. This is what makes a required custom field left empty (or an archived expense category)
    // block "send" (and every other action), not merely "save-draft": every action funnels through
    // this exact check before its handler ever runs (see this method's own header). Deliberately NOT
    // the fourth step (`applyB2gDocumentFieldHints`) — a PRE-EXISTING gap this change does not touch: a
    // B2G-required field (e.g. Germany's Leitweg-ID, `data.buyerReference`) is offered on the FORM
    // (describeTypeForCompany) but never independently enforced here, same as before this feature
    // existed.
    const countryCode = await resolveCompanyCountryCode(companyId);
    const fields = await this.companyFields(companyId, typeId, descriptor, countryCode);

    // Strips every caller-controlled `__`-prefixed sidecar key (descriptors/validate.ts's own header)
    // from the RAW body BEFORE it is validated or handed to ANY handler — "save-draft" included, not
    // merely "send": these keys are an internal, server-only convention a handful of fields rely on
    // (field-kinds.ts's own `usesVatRateCatalog` branch) to recognize a value THIS SERVER already
    // resolved, never something a caller could legitimately post directly. Skipped ONLY for the
    // worker's own replay of "send" while the record is already "sending" — the ONE case where
    // `payload.data` genuinely IS this module's own previously-resolved data (actions/async-send.ts's
    // own header), sidecars included, and stripping it would throw away a real resolution on every
    // retry. Gated on `actionId === 'send'` as well as the status, deliberately NOT on status alone:
    // "save-draft" declares `{ from: 'always', to: 'draft' }` (invoice.descriptor.ts /
    // quote.descriptor.ts), so it stays callable while a record is "sending" too, and country-policy's
    // own per-status narrowing that happens to close that window for "invoice" (statuses: ["draft"])
    // is NOT declared for "quote"/"credit-note"/"purchase-order" in any shipped country — a caller
    // could otherwise race a "save-draft" against an in-flight "send" and have a fabricated sidecar
    // (and, transitively, field-kinds.ts's `usesVatRateCatalog` bypass it gates) persisted straight
    // through, on a type/country where nothing else happens to forbid it. Checking the action id keeps
    // this exemption exactly as narrow as its own justification, never a side effect of how some
    // country's policy data happens to be written today.
    // Reassigned onto `payload.data` itself (never a second, parallel variable) so every later read of
    // it in this same method — row-selection/reference validation, `stampRowIds`, the handler call
    // itself — sees the SAME cleaned object, with no raw copy left for anything to read by mistake.
    const isInFlightSendReplay = currentStatus === 'sending' && actionId === 'send';
    if (!isInFlightSendReplay) {
      payload.data = stripSidecarKeys(fields, payload.data ?? {});
    }

    // Issue #365 ("empty line items should not survive a save") — dropped BEFORE validation, same
    // gate and same reasoning as the sidecar strip right above (an admitted replay's `payload.data` is
    // this module's own already-resolved data, already put through this exact pass once at enqueue
    // time; running it again would be a harmless no-op at best, so it is skipped for the same
    // "never touch the worker's own replayed data twice" reason). See
    // `descriptors/validate.ts#dropEmptyRows`'s own header for what "empty" means, field by field, and
    // why a half-filled row is deliberately left for `validateAgainstDescriptor` below to judge on its
    // own merits rather than silently discarded here too.
    if (!isInFlightSendReplay) {
      payload.data = dropEmptyRows(fields, payload.data ?? {});
    }

    // Written by this server only (see `keepRefusedDeposit`): a save by the user drops the warnings.
    if (typeId === 'received-invoice' && actionId === 'receive') {
      const { importWarnings: _ignored, ...rest } = payload.data ?? {};
      payload.data = rest;
    }

    // Every one of these four checks re-validates `payload.data`/`payload.params` against the
    // company's CURRENT fields/rows/references — exactly the class of gate `isAdmittedReplay` exists
    // to skip (see this method's own header): for an admitted replay, `payload.data` is this SAME
    // module's own previously-resolved data (async-send.ts's own header, the SAME reasoning the
    // sidecar-stripping skip just above already holds), already validated once, live, at enqueue time.
    // Re-validating it here can only ever fail on drift since then (an admin archiving the expense
    // category this exact record already carries, a required custom field added after the fact) —
    // never on anything about the data itself, which has not changed.
    // A delete persists nothing (registerDeleteAction never reads `data`), so a draft whose data no
    // longer validates must stay removable.
    if (!isAdmittedReplay && actionId !== 'delete') {
      // Issue #373 follow-up (review point #4, "option mode is not restricted to quotes") - the line
      // validator right below only ever checks fields the descriptor DECLARES, so it would silently
      // keep an `option` key on a type whose descriptor never declares one. Refused here, loudly,
      // before that data is ever persisted - see `rejectStrayOptionTag`'s own header.
      rejectStrayOptionTag(fields, payload.data ?? {});
      const kept = await keptCurrencies({
        fields,
        data: payload.data ?? {},
        numbered: descriptor.numbering !== undefined,
        existing: earlyReplayFetch ?? existingRecord,
        findReferenced: (referencedTypeId, id) =>
          prisma.documentInstance.findFirst({ where: { id, companyId, typeId: referencedTypeId } }),
      });
      // A supplier's invoice records what was received, so a withdrawn code on it is not refused.
      if (typeId === 'received-invoice') kept.push(...WITHDRAWN_CURRENCY_CODES);
      const dataErrors = [
        ...validateAgainstDescriptor(
          acceptCurrencies(fields, kept),
          payload.data ?? {},
          this.fieldKindRegistry,
        ),
        // A due date before the issue date is refused here, except on a received invoice: its dates are
        // the supplier's, and refusing them would only stop the company from recording what it got.
        ...(typeId === 'received-invoice' ? [] : dateOrderErrors(fields, payload.data ?? {}, existingData)),
      ];
      // Cross-document existence for every 'rowSelection' field — a no-op for a type that declares
      // none (the loop inside just finds nothing), never a DB round-trip for the quote or the invoice.
      // See row-selection/resolve-row-selection.ts's header for why this is a SEPARATE, async pass
      // rather than one more FieldKindRegistry validator: it needs company-scoped persistence access
      // validateAgainstDescriptor's pure, synchronous kinds deliberately never get.
      const rowSelectionErrors = await validateRowSelections({
        companyId,
        descriptor: { ...descriptor, fields },
        typeRegistry: this.typeRegistry,
        data: payload.data ?? {},
      });
      // Company-scoped existence for every top-level 'reference' field that is NEW or CHANGED by this
      // very write — see references/validate-references.ts's own header for the full "why", in
      // particular why this is NOT re-checked for a value carried over unchanged from the already-
      // persisted document. This is what closes the hole this fix exists for: a scripted client can no
      // longer persist another tenant's (or a nonexistent) client/invoice/quote id as `data.client` (or
      // `data.invoice`, `data.origin`, `data.supplierClient`) and have every downstream consumer trust it.
      const referenceErrors = await validateReferenceFields({
        companyId,
        referenceRegistry: this.referenceRegistry,
        fields,
        data: payload.data ?? {},
        existingData,
      });
      const paramErrors = action.params
        ? validateAgainstDescriptor(
            acceptCurrencies(action.params, kept),
            payload.params ?? {},
            this.fieldKindRegistry,
          )
        : [];
      if (
        dataErrors.length > 0 ||
        rowSelectionErrors.length > 0 ||
        referenceErrors.length > 0 ||
        paramErrors.length > 0
      ) {
        const errors = [...dataErrors, ...rowSelectionErrors, ...referenceErrors, ...paramErrors];
        if (!keepRefusedDeposit) {
          throw new BadRequestException({ message: 'Invalid document data', errors });
        }
        logger.warn('Received document kept without the values that were refused', {
          category: 'documents',
          details: { companyId, typeId, pdpInboundId: payload.data?.pdpInboundId, errors },
        });
        payload.data = withoutRefusedFields(payload.data ?? {}, errors);
      }
    }

    // Stamps a stable id onto any row of an 'array' field that at least one CURRENTLY REGISTERED
    // 'rowSelection' field points at (row-selection.ts's `referencedArrayFieldKeys`) — the row-identity
    // prerequisite a selection needs, applied only where something actually selects from, and only to
    // data that has already passed every check above (never to data about to be rejected anyway).
    const data = stampRowIds(fields, payload.data ?? {}, referencedArrayFieldKeys(this.typeRegistry, typeId));

    // The hosted-billing emission gate (product decision 2026-09-15,
    // `billing/send-gate.ts#assertCanSend`) — placed BEFORE the approval-threshold gate right below
    // (cheaper: no DB round trip for `computeDocumentTotals`/threshold lookup is worth paying before
    // knowing the company is even allowed to send at all) but, like it, strictly BEFORE `handler`
    // runs. `actionId === 'send'` is the SAME literal recognition the approval gate right below
    // already uses — the one action id every type that has an emitting action declares
    // (`actions/async-send.ts`'s own header: "the two-phase send every type declaring one shares");
    // PDP/Chorus Pro/KSeF deposits and the outbound email itself happen INSIDE that action's
    // `deliver()` phase, never as a separately-recognized action, so gating this one id is what gates
    // all of them. A no-op call (returns immediately, no query) when billing is disabled — see that
    // function's own header. Skipped for an admitted replay for the same reason every other admission
    // gate above is (this method's own header): a subscription that lapsed AFTER phase 1 already took
    // an irreversible document number cannot un-take it — refusing delivery here only burns a retry.
    if (actionId === 'send' && !isAdmittedReplay) {
      await assertCanSend(companyId);
    }

    // The approval-threshold gate. Placed HERE, after every gate above
    // (country policy, per-status restriction, impl/501, field+param+row-selection validation) but
    // strictly BEFORE `handler` runs: a blocked send must never transition status, take a document
    // number, or enqueue delivery, and every check above it is either cheaper or more fundamental
    // (an unknown action, a wrong status, bad data) than "can THIS caller afford to send THIS total" —
    // there is no cleaner existing preflight seam this reuses, since this is the first gate that needs
    // BOTH the caller's role and the fully-validated document data at once. Scoped to "send" only, and
    // to actions with a computable gross: a type whose `computeDocumentTotals` finds no line-item
    // field at all (grossMinor 0) can never trip `requiresApproval` (0 is never > a positive
    // threshold), so this never blocks a document type with no notion of a total.
    // `role === 'MEMBER'` short-circuits BEFORE the threshold lookup — every other role/undefined
    // case is `requiresApproval(...) === false` for ANY threshold (see its own header), so there is
    // nothing to gain from a DB round trip the vast majority of "send" calls (OWNER/ADMIN, or no role
    // at all) would otherwise pay for no reason.
    if (actionId === 'send' && role === 'MEMBER') {
      const thresholdMinor = await resolveApprovalThresholdMinor(companyId);
      // Issue #373 follow-up: a quote offering 2+ options has no single gross to compare against the
      // threshold - summing every option together (the pre-fix behavior) is exactly the meaningless
      // total this whole feature exists to stop printing (see `quote-options.ts`'s own header), and it
      // is also the WRONG comparison for approval: the client will only ever be billed for ONE option,
      // so what matters is whether the MOST EXPENSIVE option a MEMBER could send this quote for
      // exceeds the threshold - never the sum of offers the client was never going to accept all of.
      // `computeQuoteOptionTotals` already folds every common (untagged) line into each option's own
      // total, so this is that option's real gross, not just its tagged rows. `isQuoteWithOptions`
      // guards this: `computeQuoteOptionTotals` always builds a QUOTE descriptor internally, so it
      // must never be asked to interpret another type's `data` (review point #4 - the SAME predicate
      // every other option-mode path below now shares, rather than each re-deriving its own check).
      const optionTotals = isQuoteWithOptions(typeId, data) ? computeQuoteOptionTotals(data) : null;
      const grossMinor = optionTotals
        ? Math.max(...optionTotals.map((entry) => entry.totals.grossMinor))
        : computeDocumentTotals(descriptor, data).grossMinor;
      if (requiresApproval(role, grossMinor, thresholdMinor)) {
        throw new ForbiddenException(APPROVAL_REQUIRED_MESSAGE);
      }
    }

    let result = await handler({
      companyId,
      typeId,
      documentId: payload.documentId,
      data,
      params: payload.params ?? {},
      // Already computed above for the availableWhen/country-policy gates - see ActionContext's own
      // comment on why this is handed through rather than re-fetched a second time.
      currentStatus,
      // See this method's own comment on `allowedFromStatuses`, right after `resolveAction` above.
      allowedFromStatuses,
      actor,
      referencedDocumentIds: this.referencedDocumentIds(fields, data),
    });

    // See this method's own header comment on `checkTransitionResult` — a handler is no longer free
    // to persist an arbitrary status; whatever it actually wrote (on THIS same record) must match
    // what the type's own declared lifecycle says it should be.
    const violation = checkTransitionResult(
      descriptor,
      typeId,
      action,
      payload.documentId,
      currentStatus,
      result,
    );
    if (violation) {
      logger.error('Document action wrote a status outside its declared lifecycle', {
        category: 'documents',
        details: { typeId, actionId, ...violation },
      });
      throw new Error(
        `Action "${actionId}" of document type "${typeId}" wrote status "${violation.actualStatus}" but its ` +
          `declared lifecycle requires one of "${violation.expectedStatuses.join('", "')}" here — this is a ` +
          'handler bug, not something a request can trigger on its own.',
      );
    }

    // THE NUMBER (numbering/) and the STOCK EFFECT (documents/stock/) below
    // both hang off the exact SAME "is this record entering its type's own `numbering.onEnterStatus`
    // for the very first time" fact — captured ONCE, here, before either block below can mutate
    // `result.document.number` (the numbering block does, immediately after). Re-deriving this
    // condition a second time AFTER the numbering block ran would be wrong: `result.document.number`
    // would then already carry the number JUST assigned, making `number == null` false on every
    // request that actually reaches this point — the once-only gate would fire close to never rather
    // than exactly once. `enteringNumberedStatus` is what lets a fresh document, `numbered` or not,
    // still see the SAME "first time" answer the numbering block itself saw.
    //
    // Taken the first time this record's now-persisted status actually EQUALS the type's own declared
    // `numbering.onEnterStatus` — never before (a draft has none) and never again once one is set.
    // Checking the RESULTING status against `onEnterStatus`, combined with `number` still being null,
    // is enough to mean "first time" WITHOUT re-deriving which transition edge fired: `number` is
    // never cleared once set (see `DocumentInstance`'s own schema comment), so this exact check can
    // never fire a second time for the same record no matter how many different actions might be able
    // to reach `onEnterStatus`. Scoped to `result.document` being THIS SAME type (never a foreign
    // record a side-effect action like "convert-to-invoice" created) — the same guard
    // `checkTransitionResult` just above already holds for its own concern.
    // `isNumberingAllowedFrom` (issue #471) - reads `currentStatus`, the status THIS record actually
    // held before this action ran (not `descriptor.initialStatus`, which is only ever a brand-new
    // record's starting point, and not necessarily where this particular record came from): a
    // credit-note declares `numbering.onlyFrom: ['draft']`, so a legacy record arriving here from
    // "send_failed" while still unnumbered (issued before this feature existed) is correctly refused a
    // number - see that predicate's own header, and `numbering.onlyFrom`'s own doc comment
    // (descriptors/types.ts) for the full "why". Absent for quote/invoice, where it is always `true`.
    const enteringNumberedStatus =
      descriptor.numbering !== undefined &&
      result.document !== undefined &&
      result.document.typeId === typeId &&
      onEnterStatuses(descriptor.numbering).includes(result.document.status) &&
      result.document.number == null &&
      isNumberingAllowedFrom(descriptor.numbering, currentStatus);

    if (enteringNumberedStatus && result.document) {
      const numbered = await takeDocumentNumberForTransition(
        companyId,
        typeId,
        result.document.id,
        result.document.data,
      );
      // `numbered` is undefined only if a concurrent request already numbered this exact record
      // between the in-memory check just above and the atomic DB write inside `takeDocumentNumber` —
      // see that function's own header. Nothing to do in that case: the record already has whatever
      // number that other request gave it, and this response simply doesn't carry it (the caller's
      // own next read of the record will).
      if (numbered) {
        const numberedDocument = { ...result.document, ...numbered };
        result = { ...result, document: numberedDocument };
        // STOCK EFFECT: decrements every stock-tracked article a line of
        // THIS document references — see `apply-stock-on-issuance.ts`'s own header. Tied to `numbered`
        // being truthy, NOT to `enteringNumberedStatus` alone: `takeDocumentNumberForTransition`
        // returns a number for EXACTLY the one caller that atomically won it (undefined for the loser
        // of a concurrent race), so this fires exactly once per document, at exactly the site that
        // issued the number — never twice, never on a re-send of an already-numbered record.
        // Deliberately NEVER keyed off `typeId === 'invoice'`: it only reads `data.lines` for an
        // `articleId`, so any current or future article-referencing type gets the same bookkeeping for
        // free (this repo's "a document type is just data" thesis). Never throws (see its own header),
        // so a stock hiccup can never block an otherwise legally-issued document.
        //
        // NOTE: the PRIMARY issuance path (async send) numbers the document in the worker,
        // `actions/send-document-email.ts` (its OWN `if (numbered)` block) - so a SENT invoice's real
        // decrement happens THERE, not here. This site covers any OTHER action that numbers a document
        // synchronously through `runAction`.
        //
        // GATED on `decrementsStockOnIssuance(descriptor)` (issue #579: the EXPLICIT
        // `DocumentTypeDescriptor.stockEffect` fact, never inferred from whether a line CAN reference
        // an article, a quote's own lines declare that exact field too, for the catalog-prefill
        // picker, with no intention of ever moving stock). The "reads data.lines type-agnostically"
        // claim above is about the FORMAT (never a typeId check), not about running unconditionally -
        // a type whose descriptor does not opt into `stockEffect: 'decrement'` (today: every type but
        // the invoice) must never have this effect applied, whatever its lines happen to carry (an
        // undeclared key the line validator kept, e.g.). This is the SAME descriptor already resolved
        // above for `enteringNumberedStatus`/`isNumberingAllowedFrom`, never a second lookup.
        if (decrementsStockOnIssuance(descriptor)) {
          await applyStockOnIssuance(companyId, numberedDocument);
        }
      }
    }

    return result;
  }

  /**
   * What a 'rowSelection' field's picker may currently offer — see
   * row-selection/resolve-row-selection.ts's `listSourceRows` for the full contract (why an
   * unresolvable source degrades to an empty list here rather than an error, while `runAction` above
   * is what actually blocks on save). 404s for an unknown type or field the same way `getType` and
   * `resolveAction` already do; a field that exists but isn't a 'rowSelection' field, or is one but
   * misconfigured, is a 400 (listSourceRows throws BadRequestException for those).
   */
  async listSelectableRows(
    companyId: string,
    typeId: string,
    fieldKey: string,
    sourceId: string | undefined,
  ): Promise<SelectableRowsResult> {
    const descriptor = this.mergedDescriptor(typeId);
    const field = descriptor.fields.find((candidate) => candidate.key === fieldKey);
    if (!field) {
      throw new NotFoundException(`Document type "${typeId}" has no field "${fieldKey}".`);
    }

    return listSourceRows({ companyId, descriptor, field, typeRegistry: this.typeRegistry, sourceId });
  }

  /**
   * Computes totals (net, VAT, gross) for a document instance by parsing its lines and applying
   * VAT breakdown logic. Pure calculation, scoped by company.
   *
   * Issue #487: a quote with options is never summed across its options. Once one is accepted the
   * top level carries that option's totals (common lines included), before that it carries none and
   * `options` lists each option's own - see `totals/document-totals-view.ts`'s own header.
   */
  async computeTotals(companyId: string, typeId: string, id: string): Promise<DocumentTotalsView> {
    const instance = await findOwnedDocument(companyId, typeId, id);
    const descriptor = this.mergedDescriptor(typeId);
    // Issue #507 - a linked credit note is worth its corrected invoice rows, never its own empty
    // `lines` (`totals/linked-credit-note.ts`).
    const linked = await findLinkedCreditNote(companyId, typeId, instance.data as Record<string, unknown>);
    if (linked) {
      const totals = linkedCreditNoteTotals(linked, await this.totalsWording(companyId));
      return { ...totals, options: null, acceptedOption: null };
    }
    return resolveDocumentTotalsView(
      typeId,
      descriptor,
      instance.data as Record<string, unknown>,
      instance.acceptedOption,
      { ...totalsRuleOf(instance), ...(await this.totalsWording(companyId)) },
    );
  }

  /** Wording only: an unresolved country keeps the VAT wording rather than failing the read. */
  private async totalsWording(companyId: string): Promise<ComputeTotalsOptions> {
    try {
      return { taxKind: sellerTaxKind(await resolveCompanyCountryCode(companyId)) };
    } catch {
      return {};
    }
  }

  /**
   * A document instance's PAYMENT SETTLEMENT — totals, the payments recorded against it, and the
   * resulting balance (settlement/compute-settlement.ts). Same moulding as `computeTotals` just
   * above (find the owned instance, resolve its merged descriptor, compute) — this is the READ side
   * of "record-payment" (actions/invoice-actions.ts writes the `DocumentPayment` rows this reads
   * back). Works for ANY document type, not only the invoice: nothing here names one, the same way
   * `computeTotals` doesn't — a type simply has no payments recorded against it if it never declares
   * a "record-payment"-shaped action, and the settlement then trivially says "nothing paid". CREDITS
   * (item 8, credit matching) are resolved the same way — `resolveCreditsForDocument`
   * (settlement/credits.ts) is the one place that knows only "invoice" has any today; a quote or an
   * expense simply gets `credits: []` back, no special-casing needed here.
   */
  async getSettlement(companyId: string, typeId: string, id: string): Promise<DocumentSettlementView> {
    const instance = await findOwnedDocument(companyId, typeId, id);
    return loadDocumentSettlement(companyId, this.mergedDescriptor(typeId), instance);
  }

  /**
   * The NON-FATAL caveats this document's own tax resolution records — "this buyer's VAT number
   * could not be confirmed, so the sale was taxed as a consumer sale", "only the destination's
   * STANDARD rate could be applied, so a reduced-rated product is over-charged". `tax/
   * resolve-invoice-tax.ts` has always produced them; nothing had ever read them, because every
   * caller of that resolver is a WRITE path that wants the rewritten `data` and nothing else
   * (`actions/invoice-actions.ts`'s preflight and `deliver()`, `downloadDocumentFormat` below). This
   * is the READ side those paths never had: the document screen shows the list beside the computed
   * amounts, which are exactly the numbers each warning is about.
   *
   * RECOMPUTED, never read back off the record, and that is why no fourth sidecar key was added next
   * to the ones `resolve-invoice-tax.ts`'s own "never a blind store" section documents. Re-resolving
   * ALREADY-resolved data is provably stable (`tax/resolve-invoice-tax.spec.ts` asserts a second pass
   * returns the first pass's warnings verbatim), so an ISSUED invoice whose parties have not changed
   * reads back exactly the warnings its own send computed — while a DRAFT, which has never resolved
   * tax at all and is the one moment the caveat can still be acted on, gets them for the first time.
   * The flip side, stated rather than hidden: a fact that changes AFTER the send (the buyer's VAT
   * number finally confirmed, the client's country corrected) changes this answer with it. This reads
   * "what today's facts say about these amounts", not "what issuance said" — the same recompute-on-
   * read posture `downloadDocumentFormat` already holds for the treatment itself, so the screen and
   * the downloadable XML can never disagree about which caveats apply.
   *
   * The named HARD BLOCKS (`isInvoiceTaxBlockError` — unresolved buyer/seller country, unknown OSS
   * destination, undeclared distance-sales regime, a rate foreign to the seller's own catalog) are
   * deliberately swallowed into an EMPTY list here rather than turned into a 4xx. They are refusals
   * of a SEND, and they are already delivered as such, by name, at the moment someone tries to send
   * (`invoice-actions.ts#runInvoiceCrossBorderTaxPreflight` turns each into a 400 the user acts on).
   * A read-only panel that 400s the document screen while merely being looked at would be a new
   * failure mode invented for an informational list — and a blocked invoice has no resolved treatment
   * to caveat in the first place.
   *
   * Any type but "invoice" answers `[]`, the same contract (and the same reasoning) as
   * `resolveCreditsForDocument`'s own empty credits: the cross-border tax wiring only ever covered the
   * invoice, and an empty array is something the frontend never has to special-case.
   */
  async getTaxWarnings(companyId: string, typeId: string, id: string): Promise<DocumentTaxWarningsView> {
    const instance = await findOwnedDocument(companyId, typeId, id);
    if (typeId !== 'invoice') return { warnings: [] };

    try {
      const resolved = await resolveInvoiceCrossBorderTaxForCompany(
        companyId,
        (instance.data ?? {}) as Record<string, unknown>,
      );
      return { warnings: resolved.warnings };
    } catch (error) {
      if (isInvoiceTaxBlockError(error)) return { warnings: [] };
      throw error;
    }
  }

  /**
   * Which correction routes this document's own SELLER country declares, and
   * which of them this repo actually implements. Four gates, each distinct and named, the same
   * "a draft with no number refuses, and says so" discipline `downloadDocumentFormat` already holds:
   * - unknown typeId at all                     -> 404 (`resolveType`, same as every other endpoint)
   * - typeId known but not "invoice"             -> 501 (the correction-routes research this
   *    mechanism transcribes only ever covered invoices; V1 does not generalize past that — see
   *    correction-routes/correction-routes.spec.ts for the pinned message)
   *  - the record is still a "draft"              -> 409 (a correction corrects an ISSUED document —
   *    a draft has no number yet, nothing to correct)
   * - the seller's country has no correction-routes file at all (unresolved country included) -> 404,
   *    NAMED, never a silent empty list (see `resolveCorrectionRoutesForCountry`'s own header)
   *
   * Ordered cheapest-and-most-structural first: the typeId shape of the request is checked before any
   * database read, the record is then loaded once and its status checked before the (country-lookup)
   * work that would otherwise be wasted on a draft.
   */
  async getCorrectionRoutes(
    companyId: string,
    typeId: string,
    id: string,
  ): Promise<CorrectionRoutesDecision & { tookStock: boolean }> {
    this.resolveType(typeId); // 404s for a typeId nobody registered at all.

    if (typeId !== 'invoice') {
      throw new NotImplementedException(
        `Correction routes are declared for "invoice" only today — "${typeId}" is not supported yet ` +
          '(the correction-routes mechanism only covers invoices).',
      );
    }

    const instance = await findOwnedDocument(companyId, typeId, id);
    if (instance.status === 'draft') {
      throw new ConflictException(
        'Cannot resolve correction routes for a document with status "draft" — a correction corrects ' +
          'an ISSUED document (no number assigned yet, nothing to correct).',
      );
    }

    const countryCode = await resolveCompanyCountryCode(companyId);
    const decision = resolveCorrectionRoutesForCountry(countryCode);
    if (!decision) {
      throw new NotFoundException(
        countryCode
          ? `No correction rule is declared for "${countryCode}" yet. To add one, create ` +
              `${CORRECTION_ROUTES_DATA_DIR_HINT}/${countryCode.toLowerCase()}.json (see fr.json in ` +
              'that directory for the format) and list it in data/all.ts.'
          : "No correction rule can be resolved: this company's country does not resolve to a " +
              'recognized ISO 3166-1 country code, so no correction-routes file can be found for it. ' +
              'Set an explicit country code in company settings.',
      );
    }
    return { ...decision, tookStock: await documentTookStock(companyId, id) };
  }

  /**
   * Renders a document instance as a PDF — a thin wrapper around
   * rendering/render-instance-pdf.ts's `renderDocumentInstance`, the shared composition the
   * document-SEND paths (actions/send-document-email.ts) now go through too, so an emailed PDF and
   * this "GET .../pdf" download are always byte-for-byte the same pipeline. This method supplies the
   * MERGED descriptor (native fields + third-party extension actions) — see that function's own
   * header for why the send paths deliberately do not.
   *
   * NEVER renders (no Chromium launched at all) when the document already carries an archived PDF —
   * see `archive/persistence.ts#findArchivedPdfArtifact`'s own header for exactly which documents
   * qualify and why those bytes are safe to serve as-is. Every API replica otherwise holds its own
   * browser purely to answer this route (and the two public/portal ones that share this method — see
   * their own controllers); this is what takes it out of the request path for the common case (an
   * already-sent, email-delivered document) without changing the response contract at all — still a
   * synchronous 200 with the same bytes, never a 202/polling handoff. A draft, a document delivered
   * through a channel with no plain-PDF artifact (pdp/ksef/sdi/chorus-pro), or one whose archiving
   * itself failed all fall through to the render below exactly as before.
   *
   * Issue #490: an archive is served only while it is still the right PDF for the document -
   * always for an ISSUED document (the archive is the legal copy), otherwise only while the
   * document's current `data` still hashes to the data the archived PDF was rendered from. A quote
   * edited back to "draft" after a send therefore renders its edited content instead of the last sent
   * one. See `rendering/archived-pdf-policy.ts` for the rule and for exactly which statuses count as
   * issued. Every consumer of this method inherits it: the authenticated download, the public
   * share-link download, the client portal's `getDocumentPdf` and the ZIP export. The signing page
   * never comes through here: it serves the DELIVERY archive its signature request is bound to
   * (`signatures/signatures.service.ts`, issue #477).
   *
   * Issue #340 - "imported" is ALSO issued per `archived-pdf-policy.ts` (a status "save-draft" locks,
   * so its content can never change again), but it can never have a DELIVERY archive: an imported
   * document was never sent BY THIS APPLICATION, so `findArchivedPdfArtifact` above always answers
   * `null` for one and every import would otherwise fall through to a FRESH render of whatever `data`
   * the import stored - a document this application never actually produced, served as if it were the
   * issued copy. Its real legal copy is the IMPORT_ORIGINAL archive `import/document-import.service.ts`
   * wrote at import time (`archive/import-original.ts`), so this status is resolved FIRST, before the
   * DELIVERY-archive branch even runs: the original's own bytes when it is already a PDF (the common
   * case, a scan or a print from the previous tool), or a 409 when it is not (a structured XML original
   * with no PDF of its own - `GET .../pdf` cannot honestly relabel FatturaPA/KSeF FA(3)/Factur-X/
   * XRechnung as `application/pdf`, and inventing one here would be the exact defect this fixes, only
   * moved one status over).
   */
  async renderInstancePdf(companyId: string, typeId: string, id: string): Promise<Buffer> {
    const instance = await findOwnedDocument(companyId, typeId, id);

    if (instance.status === 'imported') {
      const original = await findImportOriginalArtifact(companyId, id);
      if (!original) {
        throw new ConflictException(
          'This imported document has no archived original on file, so no PDF can be served for it. ' +
            'Contact support: an imported document must never be missing its legal archive.',
        );
      }
      if (original.mime !== 'application/pdf') {
        // Issue #549 - `code` lets the frontend show its own translated message pointing at
        // "Download original" (document-downloads.ts#downloadDocumentPdf) instead of this raw
        // English text, the same way `downloadDocumentFormat`'s own `errors` array lets its caller
        // show something more specific than the generic wrapper message.
        throw new ConflictException({
          message:
            "This document's original file, as imported, is not a PDF (it is a structured " +
            `"${original.mime}" file the previous tool issued). Invoicerr keeps it verbatim as the ` +
            'legal original, but this endpoint only ever serves a PDF, so it cannot be relabeled or ' +
            'converted here. Use "Download original" instead to get the file as issued.',
          code: 'IMPORT_ORIGINAL_NOT_PDF',
        });
      }
      return original.bytes;
    }

    const descriptor = this.mergedDescriptor(typeId);
    const archived = await findArchivedPdfArtifact(companyId, id, (archivedDataHash) =>
      isArchivedPdfServable({
        descriptor,
        status: instance.status,
        currentData: instance.data,
        archivedDataHash,
      }),
    );
    if (archived) return archived;

    const { pdf } = await renderDocumentInstance(
      { referenceRegistry: this.referenceRegistry },
      companyId,
      descriptor,
      instance,
      // Issue #494: a working copy prints its status, an issued document's stand-in for its archive
      // does not (`rendering/status-line-policy.ts`).
      'on-demand',
    );
    // Signs PAdES-BES when (and only when) this company has an active,
    // applicable, non-expired certificate configured (`signing/sign-instance-pdf.ts`'s own header).
    // No certificate → `pdf` returned untouched, byte-for-byte (the invariant every pre-existing
    // `documents.service.*.spec.ts` and Cypress spec 19 already proves without knowing this call
    // exists). A configured-but-failing signature THROWS here, same as a Puppeteer failure would —
    // never a silently-unsigned document served to a company that turned signing on.
    return signRenderedPdfIfConfigured(this.signingCertificates, companyId, pdf);
  }

  /**
   * "GET .../original" (issue #549) - the archived `IMPORT_ORIGINAL` artifact's own bytes, verbatim,
   * for ANY original type (PDF, structured XML, image), the one route this repo offers for the
   * non-PDF case `renderInstancePdf` above refuses (409) by design. Authorization is exactly
   * `renderInstancePdf`'s own: `findOwnedDocument` first (company scoping, 404 for another company's
   * or a nonexistent document - never a distinguishing message), never a path or filename read from
   * user input - the bytes come from the archive row this company's OWN document owns, resolved by
   * `companyId`/`documentId` alone.
   *
   * Only an "imported" document ever has an `IMPORT_ORIGINAL` archive at all (`archive/
   * import-original.ts`'s own header) - every other status refuses with the same 409 shape
   * `renderInstancePdf` already uses for "no archived original", so a scripted client probing this
   * route on an ordinary sent invoice gets a clear, named refusal rather than a 404 that could be
   * mistaken for "wrong id".
   *
   * The `mime` returned is `safeOriginalMime(original.mime)`, never the archive row's raw value -
   * see that function's own header on why a stored mime is never trusted as-is. `filename` is the
   * plain, human-readable name (used by `billing/export-zip.service.ts` as a zip entry name, where
   * header-injection does not apply); the CALLER that puts it in an HTTP header
   * (`documents.controller.ts#downloadOriginal`) is responsible for running it through
   * `buildOriginalContentDisposition` first - `displayNumber` is a previous tool's own number,
   * entered verbatim (#340's own decision), so it is exactly as untrusted as any other user input.
   */
  async downloadImportOriginal(
    companyId: string,
    typeId: string,
    id: string,
  ): Promise<{ bytes: Buffer; mime: string; filename: string }> {
    const instance = await findOwnedDocument(companyId, typeId, id);
    if (instance.status !== 'imported') {
      throw new ConflictException(
        'Only an imported document has an archived original to download - this document was never ' +
          'imported from another tool.',
      );
    }

    const original = await findImportOriginalArtifact(companyId, id);
    if (!original) {
      throw new ConflictException(
        'This imported document has no archived original on file, so nothing can be served for it. ' +
          'Contact support: an imported document must never be missing its legal archive.',
      );
    }

    const mime = safeOriginalMime(original.mime);
    const base = instance.displayNumber ?? id;
    return {
      bytes: original.bytes,
      mime,
      filename: `${base}-original.${extensionForOriginalMime(mime)}`,
    };
  }

  /**
   * "GET .../formats/:syntax" — a normalized EN 16931 export (item 12, "normalized formats"),
   * built and validated on demand, exactly like `renderInstancePdf` above (never cached — a small
   * document, cheap to rebuild, and this way an edited-then-resaved document can never serve a stale
   * export). NOT reached through `runAction`/`ActionRegistry` (see `invoice.descriptor.ts`'s own
   * comment on why "download-xml" is declared but never registered as a handler there) — this method
   * runs the SAME four gates by hand, in the SAME order `runAction` already documents, so a scripted
   * client hitting this endpoint directly is refused exactly the way the screen's own button would
   * be, never a looser check because the path is different:
   *
   *  1. country policy (403) — `evaluateCountryPolicy`, identical to `runAction`'s own check.
   *  2. status (409) — `isActionAvailable` against the descriptor's own `availableWhen` (only once
   *     the document is actually numbered — see `invoice.descriptor.ts`'s own comment on
   *     "download-xml"), PLUS the country policy's own per-status narrowing, same as `runAction`.
   *  3. implementation (501) — `FormatProviderRegistry.resolve(syntax)` throws `UnknownFormatError`
   *     for a syntax nobody registered a provider for (structurally always reachable — the
   *     descriptor's own `syntax` param is a closed `options` list of exactly the syntaxes THIS
   *     registry knows, so this only ever fires for a scripted client sending a value outside it).
   *  4. validation (400) — THE GATE THIS TICKET EXISTS FOR: the provider's own `build()` runs the
   *     real structural + Schematron checks (`formats/structural-check.ts` +
   *     `formats/vendored/validate-schematron.ts`) against the vendored EN 16931 ruleset. An invalid
   *     artifact is NEVER returned — this method throws instead, citing every violated rule (BR-*).
   *     `SemanticBuildError` (`formats/semantic/build-semantic-invoice.ts` — an unresolvable BT-151)
   *     is the narrower case where the bridge could not even ATTEMPT to build; both land on the same
   *     400, the same way `runAction`'s own data/param validation errors do.
   */
  async downloadDocumentFormat(
    companyId: string,
    typeId: string,
    id: string,
    syntax: string,
  ): Promise<{ bytes: Uint8Array; mime: string; filename: string }> {
    const { descriptor, action } = this.resolveAction(typeId, 'download-xml');

    const policyDecision = await evaluateCountryPolicy(companyId, typeId, 'download-xml');
    if (!policyDecision.allowed) {
      throw new ForbiddenException(policyDecision.reason);
    }

    const instance = await findOwnedDocument(companyId, typeId, id);

    if (!isActionAvailable(action, instance.status)) {
      const reason = instance.displayNumber
        ? ''
        : ' An EN 16931 invoice requires a definitive invoice number (BT-1), assigned when it is ' +
          'validated or sent.';
      throw new ConflictException(
        `Cannot download a normalized XML export of a document with status "${instance.status}".${reason}`,
      );
    }
    assertPolicyAllowsStatus(policyDecision, typeId, 'download-xml', instance.status);
    // Issue #472 - a status the action is available from does not guarantee a number: a credit note
    // issued before issue #471 gave the type a numbering sits in "sent" with none, and must never be
    // numbered after the fact (`credit-note.descriptor.ts`, "Numbering"). No number, no file - never a
    // file carrying a placeholder where the legal number goes (`shared-build.ts#requireDisplayNumber`
    // refuses the same thing again at the builder, for every other caller).
    if (!instance.displayNumber) {
      throw new ConflictException(
        'Cannot download an electronic invoice file for a document issued without a number: the file ' +
          'must carry the legal number the document was issued with (EN 16931 BT-1), and none will be ' +
          'invented after the fact.',
      );
    }

    // Issue #472 - the syntax must be one THIS type's own action offers, not merely one the registry
    // knows: a credit note deliberately does not offer `fa3` (credit-note.descriptor.ts), and a
    // scripted client asking for it anyway gets the same 501 an unregistered syntax gets, rather than
    // reaching a builder that was never meant to see this type.
    const offeredSyntaxes = action.params
      ?.find((param) => param.key === 'syntax')
      ?.options?.map((option) => option.value);
    if (offeredSyntaxes && !offeredSyntaxes.includes(syntax)) {
      throw new NotImplementedException(
        `Document format "${syntax}" is not offered for document type "${typeId}" - offered formats: ` +
          `${offeredSyntaxes.join(', ')}.`,
      );
    }

    let provider: DocumentFormatProvider;
    try {
      provider = this.formatProviderRegistry.resolve(syntax);
    } catch (error) {
      if (error instanceof UnknownFormatError) {
        throw new NotImplementedException(
          `Document format "${syntax}" is not implemented — known formats: ` +
            `${this.formatProviderRegistry
              .list()
              .map((f) => f.id)
              .join(', ')}.`,
        );
      }
      throw error;
    }

    // A linked credit note is built from the invoice it corrects (its buyer, selected lines, invoice
    // descriptor); a free one from its own client and lines. Every other type builds from its data.
    const creditNoteSource =
      typeId === 'credit-note' ? await resolveCreditNoteFormatSource(companyId, instance) : undefined;
    const buildDescriptor = creditNoteSource?.pricingDescriptor ?? descriptor;
    const data = creditNoteSource?.pricingData ?? ((instance.data ?? {}) as Record<string, unknown>);
    const clientId = typeof data.client === 'string' ? data.client : undefined;
    const [storedCompany, liveClient] = await Promise.all([
      prisma.company.findUnique({ where: { id: companyId }, include: { partyIdentifiers: true } }),
      // Scoped by companyId — `clientId` is read straight off `data.client`, never checked for
      // existence at write time (descriptors/field-kinds.ts's own comment on the 'reference' kind), so
      // a bare `findUnique` would happily hand back ANOTHER company's client row. A `null` result
      // (foreign or nonexistent id) already lands on the exact same "no valid client on file" 400
      // just below that a genuinely absent client already produced — never a silent leak.
      clientId
        ? prisma.client.findFirst({
            where: { id: clientId, companyId },
            include: { partyIdentifiers: true, contacts: true },
          })
        : Promise.resolve(null),
    ]);
    const company = decryptCompany(companyId, storedCompany);
    if (!company) {
      throw new NotFoundException(`Company "${companyId}" not found.`);
    }
    if (!liveClient) {
      throw new BadRequestException(
        'Cannot build a normalized XML export: this invoice has no valid client on file.',
      );
    }
    const client = withIssuedBuyerIdentifiers(decryptClient(liveClient), instance);

    // Cross-border tax — invoice-only: the download is otherwise a generic
    // export shared by any future document type's own `download-xml`-style action. Reuses the
    // company/client rows ALREADY fetched above (with their `partyIdentifiers`) rather than a second
    // round trip through `tax/load-and-resolve.ts` — the pure resolver
    // (`tax/resolve-invoice-tax.ts`) is called directly. See `invoice-actions.ts`'s own `deliver()`
    // for why this same rewrite ALSO has to happen there (every transport, not just this download
    // button, must agree on the resolved treatment).
    let dataForBuild = data;
    if (typeId === 'invoice' || creditNoteSource) {
      // Issue #472 - a credit note carries the tax treatment of the supply it reduces: it is resolved
      // against the CORRECTED INVOICE's own issue date (the date its treatment was fixed at), then the
      // credit note's own date is put back for BT-2 below. An invoice resolves against its own date.
      const taxData = creditNoteSource
        ? { ...data, issueDate: creditNoteSource.correctedInvoiceIssueDate }
        : data;
      const buyerVatRow = client.partyIdentifiers.find((pi) => pi.scheme === 'VAT');
      try {
        // This call site reads its own company/client rows; `buildCrossBorderTaxInput` is the SHARED
        // mapping (`tax/load-and-resolve.ts`), so the two sites can never disagree about what a stored
        // value means; only the row-reading is duplicated.
        dataForBuild = resolveInvoiceCrossBorderTax(
          await withLocalSalesTaxRate(buildCrossBorderTaxInput(company, client, buyerVatRow, taxData)),
        ).data;
        if (creditNoteSource) {
          dataForBuild = { ...dataForBuild, issueDate: data.issueDate };
        }
      } catch (error) {
        if (isInvoiceTaxBlockError(error)) {
          throw new BadRequestException({ message: error.message, errors: [error.message] });
        }
        throw error;
      }
    }
    const sourceInstance = creditNoteSource
      ? { ...instance, linePriceRoundedFirst: creditNoteSource.linePriceRoundedFirst }
      : instance;
    const instanceForBuild =
      dataForBuild === instance.data ? sourceInstance : { ...sourceInstance, data: dataForBuild };

    let buildResult: DocumentFormatBuildResult;
    try {
      buildResult = await provider.build(
        buildDescriptor,
        instanceForBuild,
        companyToFormatParty(company),
        clientToFormatParty(client),
        companyId,
        creditNoteSource
          ? {
              creditNote: creditNoteSource.correctedInvoice
                ? { correctedInvoice: creditNoteSource.correctedInvoice }
                : {},
              humanReadable: { descriptor, document: instance },
            }
          : undefined,
      );
    } catch (error) {
      if (error instanceof SemanticBuildError) {
        throw new BadRequestException({ message: error.message, errors: [error.message] });
      }
      throw error;
    }

    if (!buildResult.validation.valid) {
      // THE GATE — never served. Every string here cites the violated rule (BR-*), so the caller can
      // act on it rather than guess.
      throw new BadRequestException({
        message: `The generated ${provider.syntax} document failed EN 16931 validation and was not served.`,
        errors: buildResult.validation.errors,
      });
    }

    // Every provider so far is either XML (cii/ubl) or, since facturx-provider.ts, a PDF — deriving
    // the extension from `provider.mime` rather than hard-coding ".xml" is what keeps this switch
    // from needing a THIRD change (beyond format-registry.ts's own registration) for a PDF-producing
    // format the way Peppol/XRechnung (both still XML) would not have required at all.
    const extension = provider.mime === 'application/pdf' ? 'pdf' : 'xml';
    return {
      bytes: buildResult.bytes,
      mime: provider.mime,
      filename: `${instance.displayNumber ?? id}-${provider.id}.${extension}`,
    };
  }

  /**
   * "GET .../archives" — legal archiving ⚖. Every archive written for this
   * document, most recent first — DELIVERY rows (`archive/archive-on-send.ts`, one per successful
   * delivery that produced at least one artifact) AND, since 2026-09-06, VERDICT rows (the
   * authority's own terminal verdict on one of those deposits, `archive/persistence.ts#
   * createAuthorityVerdictArchive`) — see `DocumentArchive`'s own schema comment for both.
   * `findOwnedDocument` first, the same tenant/existence check every other per-document read in this
   * class already runs — an archive is never listed for a document belonging to another company, or
   * that doesn't exist.
   */
  async listDocumentArchives(
    companyId: string,
    typeId: string,
    id: string,
  ): Promise<DocumentArchiveResult[]> {
    await findOwnedDocument(companyId, typeId, id);
    return listDocumentArchives(companyId, id);
  }

  /**
   * "POST .../archives/:archiveId/verify" — RE-HASHES the bytes actually stored on disk and compares
   * them against the hash recorded at archive time (`archive/persistence.ts#verifyDocumentArchive`'s
   * own header). Never mutates the archive row — even a run that discovers real corruption only
   * REPORTS it, it does not record the verdict anywhere (see `DocumentArchive`'s own "immutable by
   * design" schema comment).
   */
  async verifyDocumentArchive(
    companyId: string,
    typeId: string,
    id: string,
    archiveId: string,
  ): Promise<ArchiveVerificationResult> {
    await findOwnedDocument(companyId, typeId, id);
    return verifyDocumentArchive(companyId, id, archiveId);
  }

  /**
   * "GET .../authority-events" — post-deposit conformity
   * tracking (`conformity/`). Every event journaled for this document, most recent first — see
   * `DocumentAuthorityEvent`'s own schema comment for why this is a plain read of an append-only log,
   * never a computed "current status". `findOwnedDocument` first, the same tenant/existence check
   * every other per-document read in this class already runs.
   */
  async listAuthorityEvents(
    companyId: string,
    typeId: string,
    id: string,
  ): Promise<DocumentAuthorityEventResult[]> {
    await findOwnedDocument(companyId, typeId, id);
    return listAuthorityEvents(companyId, id);
  }

  /**
   * "GET .../manual-acceptance" - issue #421. The manual-acceptance manifest actually archived for
   * this document (`archive/persistence.ts#findManualAcceptanceArchive`), or `null` for a document
   * that was never manually accepted - never derived from `status === 'accepted'` alone, which would
   * only prove the STATUS moved, not that the probative record behind it can still be read back.
   * `findOwnedDocument` first, the same tenant/existence check every other per-document read here
   * already runs.
   */
  async getManualAcceptance(
    companyId: string,
    typeId: string,
    id: string,
  ): Promise<ManualAcceptanceManifest | null> {
    await findOwnedDocument(companyId, typeId, id);
    return findManualAcceptanceArchive(companyId, id);
  }

  /**
   * "GET .../manual-acceptance/attachment" - issue #364. The file attached to the manual acceptance,
   * served from the ACCEPTANCE archive row (never the upload store), so the bytes are the ones the
   * archive's `contentHash` covers. 404 when there is none.
   */
  async downloadManualAcceptanceAttachment(
    companyId: string,
    typeId: string,
    id: string,
  ): Promise<{ bytes: Buffer; mime: string; filename: string }> {
    await findOwnedDocument(companyId, typeId, id);
    const attachment = await findManualAcceptanceAttachment(companyId, id);
    if (!attachment) {
      throw new NotFoundException('This document has no file attached to a manual acceptance.');
    }
    return {
      bytes: attachment.bytes,
      mime: safeOriginalMime(attachment.mime),
      filename: attachment.fileName,
    };
  }

  /**
   * "GET .../declarations" — every DECLARATIVE-REPORTING event journaled for the active company,
   * ACROSS every document (never scoped to one — unlike `listAuthorityEvents` above, so no
   * `findOwnedDocument` gate here: there is no single document to own). See
   * `reporting/list-declarations.ts`'s own header for how a "declaration" is told apart from an
   * ordinary conformity poll event on the SAME `DocumentAuthorityEvent` table.
   */
  async listDeclarations(companyId: string, page: number, status?: string): Promise<ListDeclarationsResult> {
    return listDeclarations(companyId, page, status);
  }

  async listPeriodDeclarations(companyId: string): Promise<PeriodListEntry[]> {
    return listPeriods(companyId);
  }

  async exportPeriodDeclaration(
    companyId: string,
    request: PeriodExportRequest,
  ): Promise<PeriodExportResult> {
    return exportPeriod(companyId, request);
  }

  async markPeriodDeclarationFiled(
    companyId: string,
    request: Pick<PeriodExportRequest, 'obligationId' | 'periodKey'>,
  ): Promise<PeriodDeclarationRecord> {
    return markPeriodAsFiled(companyId, request);
  }
}
