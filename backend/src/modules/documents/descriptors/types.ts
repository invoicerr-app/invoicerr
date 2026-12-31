import { RenderLanguage } from '../rendering/language/supported-languages';

/**
 * A document TYPE descriptor — the whole contract for one kind of document (quote, invoice, ...),
 * declared as DATA. Nothing in the engine (registry, controller, frontend) names a document type;
 * they only ever read a descriptor. Adding a document type means writing one of these and
 * registering it (see quote.descriptor.ts + documents.module.ts) — no bespoke business code, no
 * new frontend screen.
 */
export interface DocumentTypeDescriptor {
  /** Stable identifier: the registry key and the URL segment (e.g. "quote"). */
  id: string;
  /** Human-facing name. Plain data, not an i18n key — a plugin can name its type in any language,
   *  the same way `DocumentKindRule.kind` used to be sent as plain data by the (now removed)
   *  compliance engine. */
  label: string;
  /** Which icon the interface draws for this type, as a key (e.g. "invoice", "purchase-order"). A
   *  key the frontend does not know, or none, draws the generic document icon. */
  icon?: string;
  fields: DocumentFieldDescriptor[];
  actions: DocumentActionDescriptor[];
  /**
   * Which aggregation screens this type contributes WIDGETS to — see contributions/. Same discipline
   * as `actions`: declaring a location here only says "this type has something to show there"; the
   * actual code that produces it is registered separately (contributions/contribution-registry.ts).
   * A type declared here with no handler registered is not silently skipped — collectWidgets()
   * (contributions/collect-widgets.ts) emits an explicit "unimplemented" widget instead, the same
   * "declared but not implemented must be visible" rule `actions` already holds via the 501 path.
   * Absent or empty: this type shows nothing anywhere aggregated, same as omitting `actions` would
   * leave a type with no operations at all.
   */
  contributions?: WidgetLocation[];
  /**
   * Key of the top-level `money` field holding the gross total stated by whoever issued the document.
   * When it carries a value it IS the document's total, and wins over the sum of the lines.
   */
  statedTotalField?: string;
  /**
   * The generic LIST screen's only per-type hint (document-list.tsx, frontend): which field KEYS
   * form this type's card heading, and which show as secondary info beneath it. This is what makes
   * "cards, not a bare table" possible without the frontend inventing a heuristic ("if it's an
   * invoice, show the client") — the exact per-type branching this whole model exists to avoid. A
   * bare table sidesteps the question entirely (every column gets equal weight); a card cannot,
   * because a card needs SOMETHING to be the title. So the descriptor says which field(s) that is,
   * the same way it already says which fields exist at all.
   *
   * Both lists hold KEYS of THIS type's own top-level `fields` only (never a nested 'array' row
   * field, and never a dotted path) — resolving one that isn't there (a typo, or a field a future
   * country overlay removes, see company-view.ts) is a mismatch the frontend skips over silently,
   * never a crash: the same "degrade honestly instead of breaking" rule the rest of this core holds
   * for a descriptor/data mismatch elsewhere (an unrecognized field kind, a dangling reference id).
   * Absent or both empty: the list shows a generic fallback title ("<type label> #<short id>") and
   * no secondary line — never nothing at all.
   */
  listItem?: {
    /** Rendered as the card's title, in order, joined by " · ". Falls back to a generic
     *  "<label> #<id>" when omitted, empty, or every named field is unset on a given instance —
     *  which is why this should name field(s) that are actually REQUIRED on the type (an invoice's
     *  `client`, an expense's `description`): the fallback exists for the mismatch case above, not
     *  as a routine substitute for a real title. */
    titleFields?: string[];
    /** Rendered as "<field label>: <value>" secondary lines under the title, in order. */
    secondaryFields?: string[];
  };
  /**
   * The type's LIFECYCLE: every STATUS one of its instances can be in, and which one a brand-new
   * instance starts at. See lifecycle.ts's header for the full design (why `availableWhen` below is
   * derived from `DocumentActionDescriptor.transitions` rather than the other way around, and how
   * the runtime enforces that a handler's write actually lands on the declared status).
   *
   * Optional, deliberately: a descriptor built only to exercise an UNRELATED concern (a field kind,
   * a row-selection cross-check, a widget contribution) in a test has no lifecycle to declare and
   * should not have to invent one just to keep compiling — `lifecycle.ts`'s `validateLifecycle` (run
   * by `DocumentTypeRegistry.register()`) treats an ABSENT `statuses` as "this type opts out of the
   * lifecycle model entirely" and validates nothing for it. Every SHIPPED type (quote, invoice,
   * credit-note, expense) declares one.
   */
  statuses?: DocumentStatusDescriptor[];
  /** Which `statuses[].id` a brand-new, never-saved instance of this type starts at — required, and
   *  checked against `statuses`, whenever `statuses` itself is declared (see `validateLifecycle`). */
  initialStatus?: string;
  /**
   * Declares AT WHICH TRANSITION this type's instances receive a NUMBER — see numbering/ for the
   * full mechanism (format, atomic sequence, the runtime hook in documents.service.ts's `runAction`).
   * `onEnterStatus` names one of THIS type's own `statuses`, checked by `validateLifecycle` below the
   * exact same way `initialStatus`/`transitions` already are.
   *
   * A number is taken the FIRST time a record's persisted status actually EQUALS `onEnterStatus` —
   * never before (a draft has none) and never again afterward, however many different ways there
   * might be to reach that status: once `DocumentInstance.number` is set it is never cleared, so
   * "status matches AND number is still null" already means "first time", with no need to track
   * which transition edge fired.
   *
   * Absent means this type is NEVER numbered, on any record, by anything — the deliberate state for
   * "expense" (no status a number would even make sense to hang off, and no legal text requiring
   * one). "credit-note" DOES declare this now (issue #471: CGI art. 289, I, 5 assimilates a
   * correcting document to an invoice, which must carry a sequential number - see
   * credit-note.descriptor.ts's own header, and country-policy/'s per-country `numbering` facts for
   * the full picture across the five shipped countries). This is the numbering equivalent of
   * `contributions`/`statuses` themselves being optional: a type that never declares a concern gets
   * none of that concern's machinery.
   *
   * `string | string[]` (issue #581): a SINGLE status for every type that numbers at exactly one
   * place in its lifecycle (every type but the invoice, today), or a SET for a type whose lifecycle
   * can reach the "first number" moment through more than one route. The invoice is the first: it now
   * numbers at "sending" (the ordinary async "send") AND at "validated" (the new "Validate" action,
   * issue #581 - numbers and locks without sending) - the SAME `number == null` once-only guarantee
   * holds regardless of which of the two a given record actually reaches first, since `number` is
   * never cleared once set (see this comment's own "first time" paragraph above). Every reader of this
   * field goes through `onEnterStatuses` below rather than comparing to this field directly, so a type
   * that only ever needs the single-status case (the overwhelming majority) never has to think about
   * the array shape at all.
   */
  numbering?: {
    onEnterStatus: string | string[];
    /**
     * Restricts numbering to a record whose status IMMEDIATELY BEFORE this transition (never the
     * type's `initialStatus` alone - a genuinely fresh record has no "before" at all, see below) was
     * one of these - added for issue #471, so far the ONLY consumer. Absent means "any prior status",
     * the original, unrestricted behaviour every OTHER numbered type (quote, invoice) still has: their
     * own SEND_TRANSITIONS already only ever reach `onEnterStatus` from a status this type's own
     * lifecycle intends to number, so no such list was ever needed for them.
     *
     * Exists for exactly one problem: a record that reached `onEnterStatus` BEFORE this type declared
     * `numbering` at all (a credit note issued before issue #471 shipped) must NEVER be numbered
     * retroactively - a number handed out after the fact is not the number the document was actually
     * issued with, and backdating one would be a false legal fact, worse than the honest gap it
     * replaces. Since `number` is set exactly once and never cleared, such a record is
     * indistinguishable from a brand-new one by `number == null` alone; the ONLY thing that still
     * tells them apart is the status the record is arriving FROM. `credit-note.descriptor.ts` sets
     * this to `['draft']`: numbering fires when the record genuinely leaves "draft" - the same
     * "sending" arrival a "send_failed" RETRY of an ALREADY-numbered record also reaches, which stays
     * a no-op regardless (`number` is already set) - but is refused for a legacy record arriving at
     * "sending" FROM "send_failed" while still unnumbered, because a status that predates this feature
     * cannot itself be trusted to mean "genuinely leaving draft".
     *
     * `documents.service.ts#runAction`'s post-handler hook and `actions/async-send.ts`'s own
     * `numberOnEnqueue` gate both read this alongside `onEnterStatus` - see each call site's own
     * comment. Not declared for quote/invoice: leaving it absent keeps their existing, unrestricted
     * behaviour exactly as it was before this field existed.
     */
    onlyFrom?: string[];
  };
  /**
   * Whether ISSUING this type moves stock, and which way: an EXPLICIT descriptor fact (issue #579),
   * never inferred from whether a line CAN reference an article. Before this field existed,
   * `stock/apply-stock-on-issuance.ts#declaresArticleReference` (a purely STRUCTURAL check: "does one
   * of this type's 'array' fields declare a `hiddenReference`/`entity: 'article'` row field") was used
   * to gate the decrement itself, which was wrong: the quote's own `lines` declares that exact field
   * too, for the catalog-prefill picker (quote.descriptor.ts), with no intention of ever delivering
   * goods, so sending a quote decremented stock exactly like sending an invoice, and converting it
   * into an invoice and sending THAT decremented it a second time for the same sale.
   * `declaresArticleReference` still answers its own, narrower, structural question, kept for
   * whatever else might need "can a line of this type reference an article" (the catalog-prefill
   * picker's own wiring); it is simply never again what the stock engine's own call sites
   * (`documents.service.ts#runAction`, `actions/async-send.ts`, `actions/send-document-email.ts`;
   * see `stock/apply-stock-on-issuance.ts#decrementsStockOnIssuance`) read to decide whether to run.
   *
   * `'decrement'` is the only value today, the invoice's, the one type that actually delivers goods.
   * Absent means NO stock effect, the safe default: a type this codebase does not yet know about must
   * never move stock by accident, the same posture `numbering` above already holds for "never
   * numbered". A later goods-receipt stock INCREASE (issue #579's own "out of scope here") is a
   * DIFFERENT value this union is expected to grow into, never a reuse of `'decrement'`.
   */
  stockEffect?: 'decrement';
  /**
   * This type's DEFAULT email — subject/body, sent when the document is delivered by mail (the
   * quote's own unconditional "send", the invoice's "email" transport — see actions/generic-actions.ts
   * and transports/email-transport.ts). Plain, sober ENGLISH text, same convention as `label`: a
   * descriptor is data, not an i18n key, and every SHIPPED type (quote/invoice/credit-note/expense)
   * declares one so "no template configured" never actually happens for a core type.
   *
   * `subject`/`body` are PLAIN TEXT with `{placeholder}` interpolation (a company override MAY add an
   * `html` part — no shipped type declares one, so what a type sends by default is text-only and
   * unchanged by that capability existing) — see
   * actions/email-template.ts's `renderEmailTemplate` for the pure interpolation mechanism, and
   * `buildEmailTemplateParts` for the fixed vocabulary it fills in (`displayNumber`, `typeLabel`,
   * `companyName`, `totalGross`, `recipientName`). A company MAY override this per type — see
   * `Company.documentEmailTemplates` (schema.prisma) — which takes priority over this field when
   * present; this is only the FALLBACK a type ships with. A type that declares NO `email` at all
   * (a third-party type, none shipped here) falls back further still, to
   * `actions/email-template.ts`'s own `GENERIC_FALLBACK_EMAIL_TEMPLATE` — visibly, in code, never a
   * silently-borrowed default.
   */
  email?: DocumentEmailTemplate;
  /**
   * Per-recipient document language ("langue du document par destinataire") — per-language variants of
   * `email` above, keyed by `rendering/language/supported-languages.ts#RenderLanguage`. Deliberately
   * NEVER carries an `'en'` entry: `email` above already IS the English default, so
   * `actions/email-template.ts#resolveEmailTemplate` only ever consults this map for a NON-English
   * resolved language, and falls straight through to `email` (English) both when the resolved language
   * is `'en'` and when this type has not been translated into the resolved language at all — the
   * documented missing-translation policy (silent fallback to English, never a blocked send) applies
   * here exactly the same way it does in `rendering/language/pdf-chrome-strings.ts`.
   *
   * A company's own override (`Company.documentEmailTemplates`) still wins over BOTH this and `email`
   * — see `resolveEmailTemplate`'s own header: a company that wrote its own wording for this type gets
   * exactly that wording sent, in whatever language the company itself wrote it in, regardless of the
   * recipient's resolved language. Only the DEFAULT a company never touched varies by recipient.
   *
   * Absent (the default for every type, including third-party ones) means exactly what it always
   * meant before this field existed: `email`'s own English content is what every send uses, whatever
   * the resolved recipient language — no behavior change for a type that never added translations.
   */
  emailTranslations?: Partial<Record<RenderLanguage, DocumentEmailTemplate>>;
  /**
   * "mandatory mentions" — opts this type into the country-mandated-mentions
   * mechanism (`mentions/`): `rendering/render-instance-pdf.ts` resolves the seller's own country and
   * this instance's own `issueDate` field ONLY when this flag is set, and passes the result to
   * `rendering/render-html.ts`'s own `legalMentions` block. EN 16931's BG-1 (the mentions' natural
   * home in the CII/UBL export — `formats/semantic/build-semantic-invoice.ts`) is an INVOICE concept;
   * this flag is what keeps that same country-is-data mechanism from being wired, unconditionally,
   * into a document type that has no `issueDate` field at all (e.g. "expense") or where a per-line
   * VAT rate has a different meaning entirely — the exact same "no business code names a document
   * type" discipline `usesVatRateCatalog` already holds for a FIELD, scaled to a document TYPE.
   * Declared here (not inferred from the presence of an `issueDate` field) because a type could
   * plausibly track an issue date without being one this country's law actually addresses.
   *
   * Only `invoice.descriptor.ts` sets this today. Absent (the default for every other type,
   * including third-party ones) means exactly what it always meant before this flag existed: no
   * mentions block, ever — the existing PDF of every other document type is byte-for-byte unchanged.
   */
  usesLegalMentions?: boolean;
  /**
   * "SEPA QR / GiroCode" — opts this type into the SEPA-credit-transfer QR
   * mechanism (`rendering/sepa-qr.ts`): `rendering/render-instance-pdf.ts` builds and renders an
   * EPC069-12 payload ONLY when this flag is set (and its own further gates — an IBAN on file, a EUR
   * amount, a positive total — all hold too), and passes the result to `rendering/render-html.ts`'s
   * own `paymentQr` block. Same discipline as `usesLegalMentions` right above, scaled to a different
   * concern: this is a fact about the document TYPE (does it request payment at all?), not something
   * inferred from field presence — an invoice requests payment, a quote is not yet a request, a credit
   * note reduces what is owed rather than asking for more, an expense records money the COMPANY paid
   * OUT (a QR on it would invite a scan-to-pay TO the wrong party entirely), and a received invoice is
   * itself the incoming bill this company owes, not one it is asking to be paid for.
   *
   * Only `invoice.descriptor.ts` sets this today. Absent (the default for every other type, including
   * third-party ones) means no QR block, ever — the existing PDF of every other document type is
   * byte-for-byte unchanged.
   */
  usesPaymentQr?: boolean;
  /**
   * "Payment methods" — opts this type into `payment-methods/`'s own presentation
   * mechanism: `rendering/render-instance-pdf.ts` resolves the active company's ENABLED payment
   * methods (payment-methods/persistence.ts's `resolveEnabledPaymentMethodPresentations`) ONLY when
   * this flag is set, and passes the result to `rendering/render-html.ts`'s own `paymentMethods`
   * block; `actions/send-document-email.ts` appends the SAME presentations to the covering email.
   * Same discipline as `usesLegalMentions`/`usesPaymentQr` right above, scaled to a THIRD, orthogonal
   * payment-related concern: `usesPaymentQr` is ONE specific method (SEPA bank transfer) rendered as a
   * scannable code; this flag is the general "which of the company's OWN accepted methods does this
   * document tell the payer about" section, covering every method the company has enabled — bank
   * transfer included, printed as text here rather than (only) a QR.
   *
   * Only `invoice.descriptor.ts` sets this today, for the identical reason `usesPaymentQr` gives:
   * an invoice is the one document type that actually REQUESTS payment. Absent (the default for every
   * other type, including third-party ones) means no "Payment methods" block, ever — the existing PDF
   * and email of every other document type are unchanged.
   */
  usesPaymentMethods?: boolean;
}

/**
 * One document type's default (or company-overriding) EMAIL template — see
 * `DocumentTypeDescriptor.email` and `Company.documentEmailTemplates` (schema.prisma) for the two
 * places this exact shape is used, and actions/email-template.ts for how it gets interpolated.
 *
 * ALSO the shape of the two SYSTEM emails that are not about a document at all (the signature request
 * and the verification code — `mail/system-email-templates.ts`): one template shape, one interpolation
 * engine, one set of warn-and-pass-through semantics for every email this application composes.
 */
export interface DocumentEmailTemplate {
  subject: string;
  /**
   * The PLAIN-TEXT body — the part every mail client can render, and the only part a stored override
   * was ever required to carry, which is what keeps every `{subject, body}` value already persisted in
   * `Company.documentEmailTemplates` valid unchanged.
   *
   * May be empty for a template that carries only `html`: `renderEmailTemplate` then DERIVES the text
   * part from the interpolated html rather than sending a message with no text alternative at all (see
   * its own header).
   */
  body: string;
  /**
   * The optional HTML body, sent ALONGSIDE `body` as the rich alternative (never instead of it) — see
   * actions/send-document-email.ts for the send, and `mail/sanitize-email-html.ts` for the filter
   * every stored html part passes through on the WRITE path.
   *
   * Absent means exactly what it meant before this field existed: a text-only email. No shipped
   * descriptor declares one (see `DocumentTypeDescriptor.email`), so a type's DEFAULT email is
   * text-only until a company writes an html part of its own for it.
   */
  html?: string;
}

/** One status a document TYPE's instances can be in — see `DocumentTypeDescriptor.statuses`. Plain
 *  data, not an i18n key, same convention as `DocumentTypeDescriptor.label`. */
export interface DocumentStatusDescriptor {
  id: string;
  label: string;
  /**
   * Whether an authenticated CLIENT PORTAL session (`client-portal/`) may see an instance parked in
   * this status at all — the ONE flag `client-portal/client-visibility.ts#clientVisibleStatusIds`
   * reads, so "which documents does a client portal show" is a fact this descriptor states, never a
   * per-type `if (typeId === 'invoice')` branch living in the portal's own code (the same discipline
   * `usesLegalMentions`/`usesPaymentQr` already hold for a document TYPE, scaled to one of its
   * STATUSES).
   *
   * Absent/false (the default for every status of every type, including third-party ones): a portal
   * session never lists, and never fetches by id, an instance parked here — correct for every
   * pre-delivery status ("draft", "sending", "send_failed": nothing a company has not actually sent
   * has any business reaching a client's own screen) and for any internal-only status a type declares.
   *
   * True marks a status as "this document has left the company's hands, or is a legitimate state
   * reached only after that" — invoice/credit-note's own "sent", quote's "sent" (awaiting the
   * client's own response) /"signed" (accepted, via the EXISTING OTP signature path — see
   * `signatures/signatures.service.ts`) /"refused" (declined, `client-portal/portal.service.ts`'s own
   * `refuseQuote`). Deliberately NOT set on invoice's own "cancelled": `client-portal/portal.service.ts`'s
   * own header names this scope cut — the exact same "no longer legally exists" reasoning
   * `settlement/client-statement.ts`'s own header already gives for excluding it from a statement.
   */
  clientVisible?: boolean;
}

/** The two aggregation screens a document type may contribute WIDGETS to — see contributions/. Kept
 *  as a closed union (not an open string) because, unlike a field KIND or an action id, these two
 *  screens are a property of the CORE app's navigation, not something a plugin adds one of. */
export type WidgetLocation = 'dashboard' | 'statistics';

/**
 * One field of a document. `kind` selects both how the value is validated (FieldKindRegistry,
 * backend) and how it is rendered (the frontend's field-renderer registry) — neither one hard-codes
 * the document TYPE, only the field KIND.
 *
 * The kind-specific hints below are all optional and interpreted only by the kind that needs them;
 * a kind that has no use for a hint simply ignores it. This keeps `DocumentFieldDescriptor` a single
 * flat shape instead of a per-kind union, which is what lets a generic renderer iterate `fields`
 * without a switch on the document type.
 */
export interface DocumentFieldDescriptor {
  /** Key under which the value is stored in the document instance's `data` object. */
  key: string;
  /**
   * One of CORE_FIELD_KINDS, or a plugin-registered kind. Plugin kinds MUST be prefixed
   * (e.g. "plugin:acme.rating") so a future core kind can never collide with one.
   */
  kind: string;
  label: string;
  required?: boolean;
  /**
   * Makes this field required ONLY once a named SIBLING field (elsewhere in the SAME document) is
   * itself present — e.g. a correction invoice's own `correctionReason` (`countries/data/pl.json (section "countryFields")`),
   * required on THIS SCREEN once `correctsInvoiceId` actually names an original invoice (a product
   * choice, not a legal one — see that file's own header for why art. 106j ustawy o VAT leaves the
   * reason OPTIONAL); an ordinary, non-correcting Polish invoice needs no reason at all, so
   * `required: true` unconditionally would be over-broad (forcing every invoice, correcting or not, to
   * carry one). This is the conditional counterpart to `required` above — the two are never
   * both meaningful at once (an unconditionally required field has no business also naming a sibling
   * that could excuse it), but nothing here enforces that mutual exclusion; a descriptor author simply
   * has no reason to set both. `descriptors/validate.ts#validateAgainstDescriptor` is the ONE place
   * that reads this (folded into the same "is this field required right now" decision `required`
   * already drives), so a scripted client posting a mismatched submission is refused server-side
   * exactly like any other required-field gap — the frontend's own visual "required" marker
   * (field-renderers/primitive-fields.tsx) is the screen convenience on top, never the enforcement.
   */
  requiredIfPresent?: string;
  /**
   * The mirror image of `requiredIfPresent` just above: makes this field required ONLY once a named
   * SIBLING field is itself ABSENT — e.g. a credit note's own `reason` (`credit-note.descriptor.ts`),
   * required only once its `invoice` is left unset (a "free" credit note, with nothing else to
   * explain what it is for — an invoice-linked one already carries that explanation in the correction
   * itself). The two hints are never both meaningful on the same field for the same sibling (one asks
   * "the sibling is there", the other "it is not") but nothing here enforces that either way — same
   * posture as `requiredIfPresent`. Read by the same single place, `descriptors/validate.ts`'s
   * `isRequiredFor`, folded into the identical "is this field required right now" decision; the
   * frontend's own mirror (`schema.ts`, `field-renderers/primitive-fields.tsx`) is the screen
   * convenience on top, never the enforcement.
   */
  requiredIfAbsent?: string;
  helpText?: string;
  /** Translation key for `label`, for a field whose text depends on data rather than on its type
   *  (a country overlay). Without it the frontend derives the key from the type id and field path. */
  labelKey?: string;
  /** Same as `labelKey`, for `helpText`. */
  helpTextKey?: string;
  /**
   * "client reference / PO number" — ANY kind, not just this field's
   * own 'text': skips this field ENTIRELY (never a label + em-dash placeholder) wherever a consumer
   * honors the hint, when its value is missing on this instance. Every other field in this core shows
   * its row unconditionally (see render-html.ts's own fields loop, field-value.tsx) — including one
   * that is optional and empty, like a quote's own `dueDate` — because for THOSE fields the absence
   * itself is a fact worth a reader seeing ("no due date was set"). `clientReference` is different: an
   * unset buyer-side convenience reference has NOTHING to communicate, so a permanent, empty
   * "Client reference: —" on every single document that never had one would be noise, not
   * information — this is what lets a consumer opt a field OUT of the otherwise-universal
   * "always show the row" rule, without that consumer ever having to know WHICH field key this is.
   * Honored by `rendering/render-html.ts` (the PDF's own field loop) and the frontend's
   * `document-list.tsx` (the card's secondary-info line) and `document-detail.tsx` (the record
   * page's header) — deliberately NOT by the FORM itself (the user needs to see the empty input to
   * fill it in). Absent/false: unchanged, universal behavior for every field that existed before
   * this hint did.
   */
  hideWhenEmpty?: boolean;
  /** Never printed as a field on the PDF: a mention prints it where it applies. */
  notPrinted?: boolean;
  /**
   * 'text' only, and only inside an 'array' row's own `fields` (never a top-level field - there are
   * no "sibling rows" to suggest from outside one): opts THIS row subfield into a plain HTML5
   * `<datalist>` of values already typed for the SAME subfield on OTHER rows of the SAME array - see
   * `field-renderers/primitive-fields.tsx#useOptionSuggestions`, the only place that reads this hint.
   * Deliberately an explicit opt-in, never inferred from "any 'text' subfield inside an array": the
   * mechanism itself is generic (any array, any 'text' subfield), but the UX change it makes is
   * real and unrequested on a type that never asked for it - an invoice's own `description` line
   * would start suggesting every OTHER line's designation mid-typing, which nobody asked this issue
   * for. Set ONLY on the quote's own `option` line subfield today (issue #373, "quotes with
   * options") - a company typing "Basic" on one line and "Basic" again on another is exactly the
   * repetition this hint exists to make less tedious; a quote's own `description` field does NOT set
   * it, on purpose, even though the mechanism would work for it identically. Absent/false: no
   * datalist at all, byte-for-byte the render this field always had.
   */
  suggestSiblingValues?: true;
  /**
   * 'text' only: a fixed list of stored values offered through the same `<datalist>` mechanism as
   * `suggestSiblingValues`, while any other typed text stays valid. `value` is what is stored, `label`
   * its English display text: the screen and the PDF show the label of a stored value that matches
   * one entry and the raw text of any other.
   */
  suggestedValues?: readonly { value: string; label: string }[];
  /** 'select': the choices offered. */
  options?: {
    value: string;
    label: string;
    /** Translation key for `label`, for an option whose text comes from a country file. Without it
     *  the frontend derives the key from the type id, the field path and the value. */
    labelKey?: string;
  }[];
  /**
   * 'select' only: additional values the VALIDATOR (field-kinds.ts) still accepts, but the frontend
   * never renders as a choice — backward compatibility for a value ALREADY PERSISTED under a
   * convention this field's `options` no longer offers going forward, never a second list of
   * user-facing choices. Introduced for `usesVatRateCatalog` fields (`vat-rates/registry.ts
   * #vatRateFieldOptions`'s own header): `options` now carries each rate's stable `id` as its
   * `value` — the ONLY way to keep two same-percentage rates (Italy's 0% "esente" and "non
   * imponibile") distinguishable in a dropdown — but every invoice line saved BEFORE that change
   * stored the bare percentage itself (e.g. "20") as `vatRate`; re-opening (or merely re-validating on
   * a "send" retry) one of those must not suddenly 400 on a value the descriptor's own catalog used to
   * accept. Absent for every field that never needed this migration.
   */
  legacyOptions?: { value: string; label: string }[];
  /** 'select' only: a currency choice. A stored code may lie outside `options`, so the server alone
   *  decides whether it is still accepted (`descriptors/kept-currencies.ts`). */
  isCurrency?: boolean;
  /**
   * 'select' only: whether a value NOT among `options` is still accepted — but ONLY when `options`
   * is itself EMPTY, never as a way to bypass a known, non-empty list. This is the escape hatch for
   * "no known catalog for this field at all" (see vat-rates/ and descriptors/company-view.ts, which
   * is what actually fills `options` per company for a field like the invoice line's `vatRate`): a
   * select with zero options is a dead control, so this field is what tells both the backend
   * validator (field-kinds.ts) and the frontend renderer to fall back to a plain input instead of
   * leaving the user stuck. It does NOT relax anything once a real catalog IS known — a scripted
   * client must be refused exactly what the screen would refuse, the same discipline
   * country-policy's own runAction check already holds for actions.
   */
  allowCustomValue?: boolean;
  /**
   * 'select' only: this field's `options` are populated PER COMPANY, from the VAT rate catalog
   * (vat-rates/) for the active company's resolved country — see descriptors/company-view.ts, the
   * only code that interprets this hint. Declared as a hint on the field (the same treatment
   * `currencyField`/`entity` already get) rather than hardcoded into any one document type's
   * descriptor, so it stays reusable the day a second field (or a second document type) also needs a
   * VAT-rate choice.
   */
  usesVatRateCatalog?: boolean;
  /** 'money': a fixed ISO 4217 currency code for this field. Ignored when `currencyField` is set. */
  currency?: string;
  /**
   * 'money': the KEY of a field elsewhere in the SAME document whose current value is the currency
   * to show — e.g. a quote line's `unitPrice` follows the quote's own top-level `currency` field.
   * Always resolved against the document root, even for a field nested inside an 'array' row: a
   * per-row currency would be a business rule (mixed-currency lines), which this descriptor does
   * not encode. Takes priority over `currency`.
   */
  currencyField?: string;
  /**
   * 'select': locks this field's value to a SIBLING 'reference' field's
   * resolved entity, e.g. a credit note's own `currency` following the `invoice` it corrects
   * (settlement/credits.ts credits a claim structurally denominated in the invoice's OWN currency —
   * see that file's own header; a credit note declaring a DIFFERENT currency has no business
   * meaning at all). `field` names the sibling 'reference' field elsewhere in this SAME document;
   * `entity` is which EntityReferenceRegistry entry it resolves against — duplicated here rather
   * than cross-read off `field`'s own descriptor, the SAME self-containment discipline
   * `sourceField`/`sourceEntity` (the 'rowSelection' kind, below) already holds, for the identical
   * reason (every kind here stays self-contained; a mismatch between the two is a misconfiguration
   * a test can catch, never a runtime cross-read). `sourceKey` is the key to copy off that entity's
   * raw `getFields()` result — the exact same OPTIONAL provider method `prefillFrom` above already
   * calls, never a second mechanism.
   *
   * DELIBERATELY A UI-ONLY CONVENIENCE, never the actual rule: this hint only drives
   * field-renderers/primitive-fields.tsx's 'select' renderer (pre-fills the value, disables the
   * control once the reference resolves) — a scripted client posting a mismatched `currency`
   * directly is refused independently, server-side, by whichever "save-draft" handler the
   * document type registers (see actions/credit-note-actions.ts's own header for the credit note's
   * own named validation). Screen and server enforce the SAME rule through two different paths on
   * purpose (the screen for a good experience, the server because the screen is never trusted
   * alone) — never make one a substitute for the other.
   */
  /** Read-only on screen while the named top-level `data` value is truthy. The action that writes the
   *  field is what enforces it (e.g. received-invoice-actions.ts re-reads supplier XML lines). */
  readOnlyWhen?: string;

  /** A value of this field not worth a place in a record's summary line (list row, page header). */
  summaryHiddenValue?: string;
  lockedFromReference?: { field: string; entity: string; sourceKey: string };
  /**
   * 'reference', SINGLE target: which EntityReferenceRegistry entry resolves/searches values for
   * this field. The stored value is a plain non-empty id string (e.g. `data.client = "client-1"`) —
   * unchanged since before `entities` existed, and every existing single-target field (the "client"
   * field on both the quote and the invoice) keeps this exact shape.
   *
   * ALSO the target hint for 'hiddenReference' (below the closed kind list) — basic stock
   * management: a ROW-scoped bookkeeping pointer, e.g. an invoice/quote line's
   * `articleId`. Same stored shape as above (a plain, optional, non-empty id string) but never a
   * second, user-facing picker — it is normally populated by a SIBLING field's own `prefillFrom` (add
   * its key to that field's `map`, e.g. `{ articleId: 'id', description: 'name', ... }` — the
   * provider's `getFields` must return an `id`, which article-reference.provider.ts does precisely
   * for this). This is the "dedicated hidden/reference field kind" chosen over merely
   * flagging an ordinary 'reference' field: `hideWhenEmpty` above is an opt-OUT from the "always show
   * a row" rule that still prints a value once one IS set — the exact opposite of what a pure
   * bookkeeping id needs, which must never print, set or not. Skipped ENTIRELY — no label, no value,
   * no table column when nested in an 'array' row — by every human-facing renderer:
   * `rendering/render-html.ts`'s own field loop (top-level AND inside its 'array' case's row/header
   * loop) for the PDF, and the frontend's `field-renderers/index.ts` registers a renderer that draws
   * nothing at all for the form (there is nothing for a human to see or edit — the value only ever
   * moves via the prefill mechanism above).
   */
  entity?: string;
  /**
   * 'reference', MULTIPLE possible targets (e.g. an invoice's origin can be a quote OR another
   * invoice): the EntityReferenceRegistry entries a value may resolve against. Mutually exclusive
   * with `entity` — a field sets one or the other, never both. Set this (even to a single-element
   * array) and the field's STORED value stops being a bare id string; a bare id alone can no longer
   * say which entity it targets, so it becomes `{ entity: string; id: string }` instead, `entity`
   * being one of the strings listed here. See `targetEntitiesOf` and field-kinds.ts's 'reference'
   * validator, the only two places that branch on "is this multi-target or not".
   */
  entities?: string[];
  /** 'array': the shape of one row. */
  fields?: DocumentFieldDescriptor[];
  /** 'money': refuse more decimals than the currency has. For amounts actually paid or owed, never for
   *  unit prices or rates, which can be finer than a cent. */
  currencyPrecision?: boolean;
  min?: number;
  max?: number;
  /**
   * 'array' only: makes each ROW's text designation (its first subfield) search a catalog and fill
   * the row from the picked entry. `entity` names the EntityReferenceRegistry entry that backs the
   * search (e.g. "article", see references/article-reference.provider.ts); `map` pairs a ROW
   * subfield KEY with the name of a field on THAT entity's own raw record (e.g.
   * `{ description: 'name', unitPrice: 'unitPrice', vatRate: 'vatRate' }`). The core never
   * interprets `map`'s values itself, and never mentions "article" anywhere in this file or in
   * field-kinds.ts/validate.ts; it only carries the shape. The frontend
   * (field-renderers/array-field.tsx) resolves the picked entity's raw fields (via the provider's
   * OPTIONAL `getFields`, see reference-registry.ts) and copies the mapped ones onto the row, with a
   * coercion keyed by the target FIELD KIND, never by which entity or document type is involved.
   *
   * Declaring this on a field whose entity has no `getFields` implementation degrades to "a
   * suggestion can still be picked, but nothing gets filled" rather than a crash.
   */
  prefillFrom?: { entity: string; map: Record<string, string> };
  /**
   * 'rowSelection' — the three hints together say "pick a subset of another document instance's own
   * repeatable rows". Full design (why this needed a 10th kind, the identity/pointer/moving-source
   * decisions) lives in row-selection/row-selection.ts, not here — this is only the flat, declarative
   * shape a descriptor fills in, the same treatment `currencyField`/`entity`/`entities` already get.
   *  - `sourceField`: the KEY of a 'reference' field ELSEWHERE IN THIS SAME DOCUMENT whose current
   *    value names the source document instance (e.g. the credit note's own "invoice" field).
   *  - `sourceEntity`: which EntityReferenceRegistry entry `sourceField` must resolve to — required
   *    even though `sourceField`'s own descriptor already declares this, because this kind never
   *    cross-reads another field's descriptor (every kind here stays self-contained); the async
   *    validator cross-checks the two agree, so a typo here is a caught misconfiguration, not a
   *    silent mismatch. Only a SINGLE-target `sourceField` is supported (an `entity`, not `entities`)
   *    — deliberately: nothing in this core needs a row selection sourced from an ambiguous set of
   *    possible document types, and supporting it would double this kind's branching for no case at
   *    hand.
   *  - `sourceArrayField`: the KEY of the 'array' field on the SOURCE document TYPE's own descriptor
   *    whose rows may be selected.
   * The stored value is `string[]` — the stable ids (see ROW_ID_KEY) of the selected source rows, a
   * POINTER into the source document, never a copy of its values.
   */
  sourceField?: string;
  sourceEntity?: string;
  sourceArrayField?: string;
}

/** A multi-target 'reference' field's stored value: `entity` says which EntityReferenceRegistry
 *  entry `id` resolves against — see `DocumentFieldDescriptor.entities`. */
export interface MultiTargetReferenceValue {
  entity: string;
  id: string;
}

/**
 * Every entity a 'reference' field may target, whichever of `entity`/`entities` it was declared
 * with — the one place that reconciles the two so callers (the validator, a future consumer) never
 * duplicate the "which one is set" branch. Empty for a field that is not a 'reference' at all, or a
 * misconfigured one that sets neither.
 */
export function targetEntitiesOf(field: DocumentFieldDescriptor): string[] {
  if (field.entities) return field.entities;
  if (field.entity) return [field.entity];
  return [];
}

/** Whether `field` was declared with `entities` (multi-target) rather than a single `entity` — the
 *  one predicate that decides which shape the field's stored value takes. See `entities`'s comment. */
export function isMultiTargetReference(field: DocumentFieldDescriptor): boolean {
  return !!field.entities;
}

/**
 * `DocumentTypeDescriptor.numbering.onEnterStatus` normalized to an array - the one place that
 * reconciles its two shapes (a bare string, the original and still most common case, or a set, issue
 * #581's own widening) so every caller checks membership the same way instead of hand-rolling
 * "is this a string or an array" three times over (`lifecycle.ts`'s boot check,
 * `documents.service.ts`'s post-handler numbering hook, `send-document-email.ts`'s own defensive
 * fallback). Returns an empty array for a type that declares no `numbering` at all - callers already
 * gate on `descriptor.numbering` being present before this is worth calling, the same way they always
 * did before this helper existed.
 */
export function onEnterStatuses(numbering: DocumentTypeDescriptor['numbering']): string[] {
  if (!numbering) return [];
  return Array.isArray(numbering.onEnterStatus) ? numbering.onEnterStatus : [numbering.onEnterStatus];
}

/**
 * The numbering flags `actions/async-send.ts`'s `runAsyncSendAction` takes, derived from the type's
 * own `numbering` declaration instead of being retyped at every "send" call site: `numberOnEnqueue`
 * holds when the type numbers on entering "sending", and `numberingOnlyFrom` is the descriptor's own
 * `onlyFrom` (left `undefined` for a type that declares none - async-send tests `=== undefined`).
 */
export function asyncSendNumbering(descriptor: DocumentTypeDescriptor): {
  numberOnEnqueue: boolean;
  numberingOnlyFrom: string[] | undefined;
} {
  return {
    numberOnEnqueue: onEnterStatuses(descriptor.numbering).includes('sending'),
    numberingOnlyFrom: descriptor.numbering?.onlyFrom,
  };
}

export interface DocumentActionDescriptor {
  id: string;
  label: string;
  /**
   * 'always': offered regardless of the record's status, including a brand-new record that has not
   * been saved yet (which therefore has no status at all).
   * string[]: offered only once the record's current status is one of these — a not-yet-saved
   * record never satisfies this, since it has no status to match.
   */
  availableWhen: 'always' | string[];
  /** Not offered on a record whose `data[field]` equals this. The action's handler must refuse too. */
  unavailableWhen?: { field: string; equals: string };
  /**
   * The action's OWN inputs — reusing the exact same field vocabulary as a document's `fields`
   * (DocumentFieldDescriptor), validated by the same FieldKindRegistry and rendered by the same
   * frontend field renderers. This is a deliberately separate namespace from the document's `data`:
   * a "send" action's `recipient` is a parameter of the OPERATION, not a value stored on the
   * document. Absent or empty means the action takes no parameters (e.g. "duplicate").
   */
  params?: DocumentFieldDescriptor[];
  /**
   * Declares the STATUS EFFECT this action has on the ACTED-UPON record — see lifecycle.ts's header
   * for the full contract. In short: each entry's `from` names the starting status(es) it applies to
   * ('always' = any, including a brand-new, never-saved record), `to` is the resulting status (or,
   * for a transition with more than one honest outcome — see `DocumentActionTransition.to` — every
   * status it may result in); the runtime (documents.service.ts's runAction, via lifecycle.ts's
   * `checkTransitionResult`) refuses to let a handler persist any OTHER status once this is declared.
   *
   * Absent means this action never changes the status of the record it acts on — its effect, if any,
   * lands on a DIFFERENT record entirely ("convert-to-invoice" writes a fresh invoice; "duplicate"
   * writes a fresh copy rather than modifying the source it read), or it has no implementation to
   * observe yet ("export-accounting"). `availableWhen` then stays the sole, explicit, hand-declared
   * fact about when it may run — exactly as before this field existed.
   *
   * When PRESENT, `availableWhen` must be exactly `lifecycle.ts`'s `transitionsAvailableWhen(transitions)`
   * - descriptors build the action with `lifecycle.ts`'s `transitionAction`, which fills it in (never
   * a hand-typed second, possibly-drifting copy), and `validateLifecycle` re-derives it at registration
   * to catch a mismatch.
   */
  transitions?: DocumentActionTransition[];
  /**
   * Statuses of an EXISTING record from which the TYPE ITSELF refuses this action, no matter what
   * any country policy says - issue #468. Before this field existed, every descriptor's "save-draft"
   * declared `SAVE_DRAFT_TRANSITIONS = [{ from: 'always', to: 'draft' }]`, so `availableWhen` was
   * `'always'` and NOTHING in the type stopped a "save-draft" from demoting an already-issued
   * document (sent, cancelled, signed...) back to "draft" and silently rewriting it. The only thing
   * that ever stopped it was per-country DATA (country-policy's own `statuses: ["draft"]` restriction
   * on `invoice.save-draft`, present in all five shipped country files) - a country that forgot to add that line, or a country the
   * catalog never covers at all, reopened the hole. A credit note is legally an invoice (CGI art.
   * 289, I, 5) and had NO such line anywhere, so an issued credit note could always be rewritten. The
   * fix belongs in CODE, not in one more country file that a sixth country could omit.
   *
   * Why not `transitions`/`availableWhen`: both only ever express "every status" (`'always'`,
   * which ALSO matches a brand-new, never-saved record - see `isActionAvailable`) or a closed list of
   * EXISTING statuses. There is no way to say "a never-saved record OR exactly these existing
   * statuses" with either shape - `availableWhen: ['draft']` would revoke the never-saved allowance
   * too (the exact bug lifecycle.ts's own closing comment documents for `policyRestrictedToStatuses`).
   * `lockedStatuses` is therefore its own, third, orthogonal fact: it only ever narrows an ALREADY
   * available action, and only for a record that has actually been saved - `isActionAvailable` checks
   * it after `availableWhen`, and `status === undefined` (never-saved) never matches it.
   *
   * `isActionAvailable` denies the action once `status` is in this list, exactly as a country
   * policy's `restrictedToStatuses` does - but this one can never be widened or bypassed by data,
   * because nothing outside this file's own descriptors sets it.
   */
  lockedStatuses?: string[];
  /** Statuses of a source record that may run this action by hand but cannot feed a recurrence. */
  noRecurrenceFrom?: string[];
}

/** One entry of `DocumentActionDescriptor.transitions` — see that field's own comment, and
 *  lifecycle.ts's header for the full design. */
export interface DocumentActionTransition {
  /** Which starting status(es) this entry applies to. 'always' matches every status, INCLUDING a
   *  brand-new record that has no status yet (`fromStatus === undefined`) — the same "no status to
   *  match" case `isActionAvailable`'s own 'always' branch already treats as satisfied. */
  from: string[] | 'always';
  /**
   * The status the record must be in immediately after this action runs, given a `from` match — OR,
   * for an action whose SAME invocation can legitimately land on more than one outcome from the SAME
   * starting status, every status it is allowed to land on. This is what an asynchronous "send"
   * needs (documents/queue/): the exact same action, replayed by the worker once a
   * record is already "sending", either succeeds (-> "sent") or, after every retry is exhausted,
   * fails (-> "send_failed") — two honestly different outcomes of ONE declared transition, not two
   * separate actions. `checkTransitionResult` (lifecycle.ts) accepts EITHER as valid; a single string
   * stays the common case (the record's next status is fully determined by `from` alone) and every
   * transition declared before this array form existed keeps meaning exactly what it always meant.
   */
  to: string | string[];
}

/**
 * The closed core: every kind a document field can be without a plugin. Deliberately small — see
 * FieldKindRegistry (field-kinds.ts) for how a plugin extends it.
 */
export const CORE_FIELD_KINDS = [
  'text',
  'longText',
  'number',
  'money',
  'date',
  'boolean',
  'select',
  'reference',
  'array',
  // The 10th: a selection of rows belonging to ANOTHER document instance — see
  // row-selection/row-selection.ts for the mechanism (registered separately, not inline here) and
  // this file's own `sourceField`/`sourceEntity`/`sourceArrayField` for the declared shape.
  'rowSelection',
  // The 11th — a reference stored but never shown to a human anywhere:
  // see `entity`'s own doc comment above for the full "why a dedicated kind, not just a flag" account.
  'hiddenReference',
  // The 12th (Enriched expense categories, "notes de frais enrichies") — a company-scoped, content-
  // addressed attachment (a photo or PDF of a receipt, first). The stored value is
  // `{ fileRef, fileName, mime }` — `fileRef` a SHA-256 (see `attachments/attachments.service.ts`,
  // which reuses `received-invoices/storage.ts`'s own persistence rather than a second one), never
  // the bytes themselves — the same "a stored pointer, not a copy of the data" shape 'reference'
  // already holds for an entity id. Deliberately GENERIC, not "expense's own" field kind: the upload/
  // download HTTP surface lives on the generic `documents.controller.ts`
  // (`POST /documents/attachments/upload`, `GET /documents/attachments/:fileRef`), company-scoped
  // only, never document-id-scoped — exactly the same genericity 'reference' already holds for
  // `/documents/references/:entity/...`, so a FUTURE document type can declare a 'file' field of its
  // own with zero new backend wiring. `expense.descriptor.ts`'s `attachment` field is the first (and,
  // today, only) consumer.
  'file',
] as const;

/** Whether `action` may run on a record currently at `status` (undefined = not saved yet). Checks
 *  `availableWhen` first, then `lockedStatuses` (issue #468) as a second, code-only narrowing that
 *  only ever applies to an EXISTING record - a never-saved one (`status === undefined`) can never be
 *  locked, since `lockedStatuses` only ever names statuses a record can actually be persisted at. */
export function isActionAvailable(action: DocumentActionDescriptor, status: string | undefined): boolean {
  if (action.availableWhen === 'always') {
    if (status !== undefined && action.lockedStatuses?.includes(status)) return false;
    return true;
  }
  if (status === undefined || !action.availableWhen.includes(status)) return false;
  return !action.lockedStatuses?.includes(status);
}

export function findShareLinkAction(
  descriptor: DocumentTypeDescriptor,
): DocumentActionDescriptor | undefined {
  return descriptor.actions.find((action) => action.id === 'share-link');
}

export interface DocumentInstanceResult {
  /** True for a document issued while the unit price was rounded before multiplying: its totals keep
   *  that rule (`totals/compute-totals.ts#totalsRuleOf`). */
  linePriceRoundedFirst?: boolean;
  id: string;
  typeId: string;
  status: string;
  data: unknown;
  createdAt: Date;
  updatedAt: Date;
  /** See `DocumentInstance`'s own schema comment and numbering/ - null until this type's own
   *  declared `numbering.onEnterStatus` is first reached (or forever, for a type that never declares
   *  `numbering` at all), never cleared or reassigned afterward. */
  number?: number | null;
  displayNumber?: string | null;
  /** See `DocumentInstance.atcud`'s own schema comment - Portugal's ATCUD, frozen the same moment
   *  `displayNumber` above is (`actions/atcud-issuance.ts`). Null/undefined for every document that is
   *  not a numbered Portuguese invoice, exactly like `displayNumber` itself is absent before numbering. */
  atcud?: string | null;
  /** See `DocumentInstance.vatNationalCurrency*`'s own schema comment: issue #517's VAT-in-national-
   *  currency conversion, frozen the same moment `atcud` above is. Read by
   *  `formats/shared-build.ts#buildEuInvoiceForDocument` (BT-6/BT-111, `vatNationalCurrency`/
   *  `vatNationalCurrencyVatMinor` only) and by `rendering/render-instance-pdf.ts` (all six, to print
   *  the converted line and, for Italy, the converted taxable amount too). Each caller Picks only
   *  the subset it actually needs, the same narrowing convention every other caller of this
   *  interface already follows. */
  vatNationalCurrency?: string | null;
  vatNationalCurrencyTaxableMinor?: number | null;
  vatNationalCurrencyVatMinor?: number | null;
  /** Prisma's `Decimal` narrowed to its own `toString()`, same convention
   *  `currency-rates.store.ts#toResult`'s own `rate` param already uses, so this interface never
   *  needs to import the generated Prisma `Decimal` runtime class just to describe this one field. */
  vatNationalCurrencyRate?: { toString(): string } | null;
  vatNationalCurrencyRateAsOf?: Date | null;
  vatNationalCurrencyRateSource?: string | null;
  /** See `DocumentInstance.buyerIdentifiers`'s own schema comment: the buyer's identifiers frozen at
   *  numbering. Read through `buyer-identifiers/frozen-buyer-identifiers.ts`, never directly. */
  buyerIdentifiers?: unknown;
  /** See `DocumentInstance.acceptedOption`'s own schema comment - issue #373 ("quotes with
   *  options"): the option name the client chose when accepting a quote that offers 2+ of them, null
   *  until an acceptance path writes it (or forever, for a quote that never had 2+ options). Read by
   *  `options/quote-options.ts#resolveInvoiceableLines` at conversion time and shown read-only on the
   *  quote's own detail page. */
  acceptedOption?: string | null;
  /** See `DocumentInstance.lastActionError`'s own schema comment - the error from the most recent
   *  FAILED asynchronous action (queue/mark-send-failed.ts), or null/undefined once cleared by any
   *  later write. Absent from a result that never re-reads this column (most action handlers don't
   *  need to) - never assume its absence means "no error", only that this particular result didn't
   *  carry it. */
  lastActionError?: string | null;
  /** See `DocumentInstance.lastArchiveError`'s own schema comment - set when this document was
   *  DELIVERED and its legal archiving did not succeed (⚖ `archive/archive-on-send.ts`), cleared the
   *  moment a later attempt does. Deliberately a SEPARATE fact from `lastActionError` above: the send
   *  succeeded, it is the preservation that has a gap. Declared here because `findOwnedDocument`
   *  returns the whole row and the document screen reads this straight off it - same "absent ≠ no
   *  error, only that this result didn't carry it" convention as the field above. */
  lastArchiveError?: string | null;
  /** See `DocumentInstance.transportRef`'s own schema comment - the identifier a TRANSPORT handed
   *  back on successful delivery (e.g. a PDP deposit id), or null/undefined for a document no
   *  transport has ever reported one for. Same "absent ≠ no reference, only that this result didn't
   *  carry it" convention `lastActionError` above already holds. */
  transportRef?: string | null;
  /** See `DocumentInstance.conformityRejectedAt`'s own schema comment. */
  conformityRejectedAt?: Date | null;
  conformityRejectedReason?: string | null;
  /** See `DocumentInstance.channelProviderId`'s own schema comment - the transport ("ksef"/"pdp"/…)
   *  that ACTUALLY delivered this document, or null/undefined for one email delivered (no concept of
   *  a channel) or never sent at all. Read by `formats/national/fa3-kor.ts` to tell "sent through KSeF
   *  but not yet CLEARED" (refuse - see that file's own header) apart from "genuinely never went
   *  through KSeF at all" (the corrected invoice's own KOR falls back to the FA(3) schema's own
   *  `NrKSeFN` marker, per art. 106j ust. 2 pkt 2a's own exception for exactly this case) - the same
   *  "absent ≠ unset, only that this result didn't carry it" convention `transportRef` above holds. */
  channelProviderId?: string | null;
  /** See `DocumentInstance.deliveryConfirmedAt`'s own schema comment - non-null means `deliver()`
   *  (`actions/async-send.ts`) already genuinely succeeded for this document's current "sending"
   *  episode, durably, across processes. Same "absent ≠ unset, only that this result didn't carry it"
   *  convention `transportRef`/`channelProviderId` above already hold. */
  deliveryConfirmedAt?: Date | null;
}
