/**
 * The generic DECLARE-side interface every declarative-reporting channel implements — the read/
 * report-side twin of `transports/transport-registry.ts`'s `DocumentTransport` (delivery) and a
 * close cousin of `conformity/authority-status-poller.ts`'s `AuthorityStatusPoller` (post-deposit
 * conformity polling): same "one small interface, a registry, a provider registers itself under its
 * own id" shape, same reuse of `RawAuthorityEvent`/`ChannelNotConnectedError` from that file (a
 * declaration outcome journals into the exact same `DocumentAuthorityEvent` table a poll result
 * does — see `reporting-runner.ts`'s own header for why that reuse, rather than a parallel table, is
 * the whole point of this mechanism).
 *
 * ## Why this is NOT `AuthorityStatusPoller` — a genuinely different shape, not a rename
 *
 * A poller answers "what does the platform now say about a deposit I ALREADY MADE" — it needs only
 * `(companyId, transportRef)`, because the deposit itself already happened through a TRANSPORT
 * (`transports/superpdp-transport.ts`, …). A `DeclarationProvider` answers a different question: "declare
 * THIS invoice's data to the tax authority" — there is no prior deposit to reference (NAV/myDATA are
 * never how the invoice reaches the buyer, see `report-on-send.ts`'s own header), so it needs the
 * invoice's own DATA instead of a `transportRef`, and it produces exactly ONE event per call rather
 * than "every event the platform now reports".
 */
import { ChannelNotConnectedError, RawAuthorityEvent } from '../conformity/authority-status-poller';
import { assertDemoSendingAllowed } from '@/modules/demo/demo-blocked';

/** One line's declared arithmetic — see `build-declared-invoice.ts`'s own header: every figure here
 *  comes from `totals/compute-totals.ts`, NEVER recomputed by a provider. Major currency units
 *  (e.g. 1200.50), matching `SemanticLineInput`'s own convention for `unitPrice`. */
export interface DeclaredInvoiceLine {
  description: string;
  quantity: number;
  unitPrice: number;
  /** `null` when `totals/compute-totals.ts` could not resolve a usable rate for this line (see that
   *  file's own header) — a provider must treat this as "cannot be declared", never guess a rate. */
  vatRatePercent: number | null;
  netAmount: number;
  vatAmount: number;
  grossAmount: number;
  /** The EN 16931 VAT category the tax engine resolved for this line (S, AE, K, G, E, O, Z), when the
   *  issued record carries one; absent for an ordinary domestic line, whose rate alone says it. */
  vatCategory?: string;
  /** The exemption reason the tax engine resolved with that category, when it gave one. */
  exemptionReason?: string;
  /** Set when the line is under a domestic reverse charge: its key in the seller country's catalogue. */
  domesticReverseChargeCategory?: string;
}

/** One party's identity, as far as a declarative provider needs it — deliberately narrower than
 *  `formats/format-provider.ts`'s own `DocumentFormatParty` (no IBAN, no raw `partyIdentifiers`
 *  array): `build-declared-invoice.ts` extracts exactly the two identifiers (`vatNumber`/`legalId`)
 *  a tax-authority declaration ever needs, via the SAME `@/utils/entity-identifiers#getIdentifier`
 *  helper the CII/UBL bridge already uses, never a second, parallel extraction. */
export interface DeclaredParty {
  name: string;
  countryCode: string | undefined;
  vatNumber: string | undefined;
  legalId: string | undefined;
  address: string;
  city: string;
  postalCode: string;
}

/**
 * One invoice, ready to be declared — built ONCE by `build-declared-invoice.ts` from
 * `totals/compute-totals.ts` and the document's own data, handed identically to whichever provider
 * `reporting-runner.ts` resolves. Never re-derived by a provider itself: "maps from compute-totals/
 * the document, never recalculated" is enforced by construction — a provider that wanted a
 * different number would have to lie about what is actually on the invoice.
 */
export interface DeclaredInvoice {
  documentId: string;
  typeId: string;
  /** The instance's own `displayNumber` — never re-formatted here. */
  number: string;
  /** ISO date-only ("yyyy-mm-dd") — see `formats/shared-build.ts#toDateOnly`, reused. */
  issueDate: string;
  currency: string;
  seller: DeclaredParty;
  buyer: DeclaredParty;
  lines: DeclaredInvoiceLine[];
  /**
   * The nature of each line, when the caller could establish it from the article catalogue
   * (`reporting/operation-context.ts`). Absent when at least one line has no article, exactly like
   * the classifier's own `lineNatures`: a provider that must distinguish goods from services
   * (France's e-reporting category) refuses rather than guessing.
   */
  lineNatures?: ('goods' | 'service')[];
  netTotal: number;
  vatTotal: number;
  grossTotal: number;
  /**
   * The document's own `DocumentInstance.atcud` exactly as frozen at numbering
   * (`actions/atcud-issuance.ts`, the printed form `ATCUD:<code>-<sequential>`), or null when the
   * document carries none (every non-Portuguese document). Passed through, never computed here: a
   * provider that must declare it (`pt-at`) decides what an absent one means for its own authority.
   */
  atcud?: string | null;
  /**
   * Set on a correcting document only (a credit note, issue #501): the invoice it corrects, by its
   * own issued number and issue date, read from that invoice's record
   * (`formats/credit-note-source.ts`, the same resolution the credit note's e-invoicing export uses).
   * Absent on an invoice.
   */
  correctedInvoice?: { number: string; issueDate: string };
  /** The platform flow of the obligation that covers this declaration
   *  (`obligation-v2.ts#ObligationChannel.flow`), set by the runner; absent when it names none. */
  flow?: string;
  /** Whether the seller's VAT on services is due on collection, when the runner established it. */
  vatOnCollection?: boolean;
}

/**
 * What `declare()` hands back — `RawAuthorityEvent` PLUS the one field this whole mechanism's own
 * hard contract turns on: `authorityId`, the authority's own non-empty identifier for THIS
 * declaration (NAV's `transactionId`; myDATA's `invoiceMark`, coerced to a string). A SEPARATE,
 * REQUIRED field rather than something the runner goes digging for inside `rawPayload` — see
 * `reporting-runner.ts#assertNonEmptyDeclarationResult` for the refusal this makes possible without
 * either provider having to agree on a shared JSON shape for their otherwise completely different
 * raw responses. Each provider ALSO includes the same value inside its own `rawPayload` (never only
 * here) — `rawPayload` is what a human reads back in the conformity timeline's raw-payload view;
 * `authorityId` is what THIS CODE asserts on before ever trusting the event enough to journal it.
 */
export interface DeclarationResult extends RawAuthorityEvent {
  authorityId: string;
  /**
   * Who minted `authorityId` (issue #767). Absent means `authority`, the contract this field had
   * before the kind existed, so a provider written against it keeps declaring unchanged.
   */
  referenceKind?: DeclarationReferenceKind;
}

/**
 * - `authority`: the tax administration's own identifier for the declaration (NAV, myDATA).
 * - `platform`: an intermediary's own record id; the platform transmits to the administration later.
 * - `synthesized`: built by this code because the authority returns none (Portugal's AT), never to be
 *   shown as the administration's confirmation number.
 */
export type DeclarationReferenceKind = 'authority' | 'platform' | 'synthesized';

export const DECLARATION_REFERENCE_KINDS: readonly DeclarationReferenceKind[] = [
  'authority',
  'platform',
  'synthesized',
];

/**
 * One payment, ready to declare  -  the payment-data twin of `DeclaredInvoice` (CGI art. 290 A).
 * `subtotals` splits the amount actually received across the invoice's own VAT rates, never
 * recomputed from a rate the invoice did not carry: the split is proportional to each rate's gross
 * share, and `taxableAmount`/`vatAmount` are derived from the same received amount.
 */
export interface DeclaredPayment {
  documentId: string;
  paymentId: string;
  /** ISO date-only (`yyyy-mm-dd`) of the payment. */
  paidAt: string;
  currency: string;
  /** The amount received, major currency units, in the document's own currency. */
  amount: number;
  invoice: DeclaredInvoice;
  subtotals: { vatRatePercent: number; taxableAmount: number; vatAmount: number }[];
  /**
   * Set when the obligation discharges this payment as a lifecycle status of the deposited invoice
   * rather than as a separate record (`obligation-v2.ts#ObligationChannel.lifecycleStatus`).
   */
  lifecycleStatus?: string;
  /**
   * Where the invoice was delivered: the transport that carried it and that transport's own
   * reference, both null when it went by email or was never sent. A lifecycle status can only be
   * attached to a deposit the platform knows.
   */
  deposit?: { transportId: string | null; reference: string | null };
  /**
   * Set with `lifecycleStatus`, so a status already on the platform can be told apart from this
   * payment's own earlier attempt: the platform references journaled for the document's OTHER
   * payments, and whether another payment of the same day and amount has none journaled.
   */
  statusHistory?: { otherReferences: string[]; undeclaredTwin: boolean };
}

/**
 * What a THIRD PARTY implements to add a declarative-reporting channel — registered under its own id
 * (`DeclarationProviderRegistry.register`), the SAME id a `reporting/data/*.json` fact's own
 * `providerId` names.
 */
export interface DeclarationProvider {
  readonly providerId: string;

  /**
   * Declares one invoice to the authority and returns the ONE resulting `DeclarationResult` —
   * `statusCode` drawn from the platform's own vocabulary (NAV: an `InvoiceStatusType` value, e.g.
   * "DONE"; myDATA: this bridge's own classification of the response — see each provider's own
   * header), `rawPayload` carrying the platform's own verbatim response, `authorityId` the
   * non-empty transactionId/MARK this mechanism's own hard contract requires.
   *
   * @throws ChannelNotConnectedError when this company has no usable credentials for `providerId`
   *   right now — caught by the runner and journaled as `report:blocked`, NEVER retried (retrying an
   *   absent credential achieves nothing — same posture `conformity/authority-status-poller.ts`
   *   already holds for its own `poll()`).
   * @throws Error (any other) for a genuine platform/network failure — left to PROPAGATE (never
   *   caught here): the runner lets BullMQ's own retry/backoff run first, exactly like an ordinary
   *   "send" action job (`actions/async-send.ts`), and only journals `report:failed` once every
   *   retry is exhausted.
   */
  declare(companyId: string, invoice: DeclaredInvoice): Promise<DeclarationResult>;

  /**
   * Declares one PAYMENT's data, when the channel's law distinguishes it from the invoice
   * declaration (France's CGI art. 290 A). Optional so a provider that only declares invoices (the
   * Portuguese `pt-at` today) keeps its interface unchanged: the runner journals `report:blocked`
   * when a country's data asks for payment data and the resolved provider cannot declare it, never
   * silently treats it as declared.
   */
  declarePayment?(companyId: string, payment: DeclaredPayment): Promise<DeclarationResult>;

  /**
   * Pushes the company facts the platform's own declaration schedule depends on (VAT regime, option
   * for VAT on debits). Called when the company settings change, so a new answer takes effect before
   * the next declaration. Optional: a provider whose platform keeps no such record does nothing.
   *
   * @throws ChannelNotConnectedError when no connected channel can carry this provider's obligation
   *   right now. A settings write treats that as "nothing to sync yet", never as a save failure.
   */
  syncCompanyProfile?(companyId: string): Promise<void>;
}

/**
 * Registry of declaration providers, keyed by provider id — open by design, the exact same shape
 * `AuthorityStatusPollerRegistry`/`TransportRegistry` already hold. `reporting-runner.ts` asks this
 * registry for a provider by the id a `reporting/data/*.json` fact named — adding a THIRD
 * declarative channel is exactly one more `register()` call, never a change to the runner itself.
 */
export class DeclarationProviderRegistry {
  private readonly providers = new Map<string, DeclarationProvider>();

  /** Demo instance (issue #533): same "wrap at registration, cover a future provider for free"
   *  reasoning as `transports/transport-registry.ts#TransportRegistry.register`'s own header: a
   *  provider registered later is blocked automatically too, because `declare` is wrapped the moment
   *  it is added here, never because `reporting-runner.ts` remembered to check first. */
  register(provider: DeclarationProvider): void {
    if (this.providers.has(provider.providerId)) {
      throw new Error(`A declaration provider for "${provider.providerId}" is already registered.`);
    }
    const { providerId } = provider;
    const guarded: DeclarationProvider = {
      providerId,
      declare: async (companyId, invoice) => {
        assertDemoSendingAllowed(`Declaring to "${providerId}"`);
        return provider.declare(companyId, invoice);
      },
    };
    // The wrapper must carry every optional method over, or it silently turns a provider that can
    // declare payments into one that cannot.
    const declarePayment = provider.declarePayment;
    if (declarePayment) {
      guarded.declarePayment = async (companyId, payment) => {
        assertDemoSendingAllowed(`Declaring to "${providerId}"`);
        return declarePayment(companyId, payment);
      };
    }
    const syncCompanyProfile = provider.syncCompanyProfile;
    if (syncCompanyProfile) {
      guarded.syncCompanyProfile = (companyId) => {
        assertDemoSendingAllowed('Declaration profile sync');
        return syncCompanyProfile(companyId);
      };
    }
    this.providers.set(providerId, guarded);
  }

  /** Never throws for an unknown id — the runner treats `undefined` as "nothing to do" (defensive
   *  only: `report-on-send.ts` only ever enqueues a `providerId` a `reporting/data/*.json` fact
   *  named, and the registry below is built from the SAME set of ids production actually wires). */
  resolve(providerId: string): DeclarationProvider | undefined {
    return this.providers.get(providerId);
  }

  /** Every registered provider's own id, the same enumeration shape `TransportRegistry.list()`/
   *  `PaymentProviderRegistry.list()` already hold, added so a test (or a future settings screen) can
   *  enumerate every declarative-reporting channel without hardcoding the one id this codebase ships
   *  ("pt-at") today. */
  list(): string[] {
    return [...this.providers.keys()];
  }
}
