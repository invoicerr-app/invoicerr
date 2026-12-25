/**
 * The reporting OBLIGATION format: the only shape a country file's `reporting` section may hold.
 * An obligation says what KIND of duty it is, what TRIGGERS it, when it is DUE, and through which
 * EQUIVALENT channels it can be discharged (an accredited platform, a provider API, a file the user
 * uploads, or a manual step), each with its own unit (one document, or one period).
 *
 * Vocabulary (also in `documentation/docs/developer-guide/declarations.md`):
 *   - obligation: one legal duty to tell an authority something, identified by `id` in its file;
 *   - kind: `data` (per-document data, e.g. Portugal's invoice communication), `summary` (a
 *     recapitulative statement, e.g. an EC sales list), `return` (a tax return);
 *   - trigger: the document event, or the period end, that makes the obligation due;
 *   - scope: the document types and transaction slices it covers;
 *   - seller conditions: answers from the company profile (`countries/data/*.json#companyProfile`)
 *     the seller must match for the obligation to bind at all;
 *   - applicability windows: dated windows, optionally conditioned on the company profile;
 *   - legal basis: where the duty comes from, with its own validity dates;
 *   - timing: a deadline after the trigger (a number of days, or a day of a later month), or the
 *     period the declaration covers; `periods.ts` turns a deadline into a due date;
 *   - channel: one way to discharge the obligation, and who discharges it;
 *   - aggregation: for a `summary` obligation with a per-period `export` channel, how the app builds
 *     the file's rows (what to group by, which amount, in which currency, how to round, when due).
 *
 * Every rule here refuses at load with a named error and a message naming the file and the
 * obligation, the same discipline every sibling catalog holds. Nothing has a silent default.
 */
import { PolicyProvenance } from '../country-policy/schema';
import { isDateOnly } from './date-only';
import {
  assertValidProvenance,
  assertValidReportingScopeEntry,
  REPORTABLE_DOCUMENT_TYPES,
  ReportableDocumentType,
  ReportingScopeEntry,
} from './schema';

const KINDS = ['data', 'summary', 'return'] as const;
export type ObligationKind = (typeof KINDS)[number];

/**
 * What makes the obligation due. `sent` is fired by the async send, `payment` by the
 * "record-payment" action, `issued` by the "validate" action and by every send
 * (`on-document-event.ts`); `period-end` is read by nothing yet.
 */
const TRIGGERS = ['issued', 'sent', 'payment', 'period-end'] as const;
export type ObligationTrigger = (typeof TRIGGERS)[number];

/**
 * Who discharges a channel:
 *   - `transport`: the delivery channel carries the data to the authority as a legal side effect of
 *     sending the document (France's accredited platform for a B2B-domestic invoice); nothing is
 *     enqueued for it;
 *   - `provider`: a `DeclarationProviderRegistry` id the app calls itself (Portugal's `pt-at`);
 *   - `export`: the app produces a file the user files with the authority;
 *   - `manual`: the user files it themselves; the app only records that it is owed.
 */
const DISCHARGERS = ['transport', 'provider', 'export', 'manual'] as const;
export type ChannelDischarger = (typeof DISCHARGERS)[number];

/** What one discharge of a channel covers: one document, or one whole period. */
const UNITS = ['document', 'period'] as const;
export type ChannelUnit = (typeof UNITS)[number];

const PERIODS = ['month', 'quarter', 'year'] as const;
export type ObligationPeriod = (typeof PERIODS)[number];

export interface ObligationChannel {
  dischargedBy: ChannelDischarger;
  /** The id the discharger resolves: a transport id, a provider id, an export format id, or a
   *  short manual-step id. Not checked against any live registry here. A provider id is the key of a
   *  `DocumentAuthorityEvent`, so a reader must never treat a transport channel's id as one. */
  id: string;
  unit: ChannelUnit;
  /** The platform the settings card groups this channel under, when it is not `id` itself: a
   *  transport and a declaration provider that are the same legal entity, such as France's "pdp"
   *  transport and "fr-pa" provider. A display key only, never resolved at runtime. */
  platformId?: string;
  /**
   * The document lifecycle status that discharges a payment obligation, when the law carries payment
   * data as a status of the e-invoice already deposited on the platform rather than as a separate
   * record. Only on a `provider` channel of a `payment` obligation; the provider attaches it to the
   * deposited document and refuses a document that was never deposited.
   */
  lifecycleStatus?: string;
  /**
   * The platform flow that carries the declaration, when the platform publishes one route per flow
   * (France's external specifications number them). Only on a `provider` channel; the provider routes
   * on it and refuses a flow it does not implement.
   */
  flow?: string;
}

const AGGREGATION_GROUP_KEYS = ['buyerVatId', 'buyerCountryCode', 'supplyKind'] as const;
/** What a row of a period declaration is grouped by: the buyer's VAT number, the buyer's country, or the
 *  nature of the supply (goods or services, read from each line's article). */
export type AggregationGroupKey = (typeof AGGREGATION_GROUP_KEYS)[number];

const AGGREGATION_AMOUNT_FIELDS = ['net', 'vat', 'gross'] as const;
export type AggregationAmountField = (typeof AGGREGATION_AMOUNT_FIELDS)[number];

const ROUNDING_TARGETS = ['minor', 'major'] as const;
const ROUNDING_METHODS = ['half-up', 'half-even', 'down'] as const;
export type AggregationRoundingTarget = (typeof ROUNDING_TARGETS)[number];
export type AggregationRoundingMethod = (typeof ROUNDING_METHODS)[number];

/**
 * How a period declaration's rows are built from the issued documents of one period. Every figure
 * is in the obligation's own currency (`currency`); a document in another currency is only counted
 * when it carries a frozen conversion into it.
 */
export interface ObligationAggregation {
  /** One row per distinct combination of these keys, in this order. Non-empty, no key twice. */
  groupBy: AggregationGroupKey[];
  /** The amount summed per row. A credit note counts negatively. */
  amountField: AggregationAmountField;
  /** ISO 4217 code the obligation is counted in. */
  currency: string;
  /**
   * Applied once to each row's sum, never to a document. `to: "minor"` keeps the currency's smallest
   * unit; `to: "major"` rounds to a whole unit. `half-up` and `half-even` round a tie away from zero
   * and to the even unit; `down` truncates toward zero.
   */
  rounding: { to: AggregationRoundingTarget; method: AggregationRoundingMethod };
  /** When the period's declaration is due: a day of a later month, counted from the period's last day. */
  due: { monthsAfterPeriodEnd: number; dayOfMonth: number };
}

export interface ObligationAuthority {
  /** ISO 3166-1 alpha-2 of the authority's country. */
  countryCode: string;
  /** Human-read name, e.g. the authority's own name. */
  name?: string;
}

export interface ObligationScope {
  documentTypes: ReportableDocumentType[];
  /** Which transaction slices it covers. Absent means every transaction of those types. */
  transactions?: ReportingScopeEntry[];
}

export interface ProfileCondition {
  companyProfile: Record<string, string[]>;
}

export interface ObligationApplicabilityWindow {
  /** Inclusive, `YYYY-MM-DD`. */
  from: string;
  /** Exclusive, `YYYY-MM-DD`. Absent means open-ended. */
  until?: string;
  when?: ProfileCondition;
  provenance: PolicyProvenance;
}

export interface ObligationLegalBasis {
  provenance: PolicyProvenance;
  /** Inclusive, `YYYY-MM-DD`: when the cited text entered into force. */
  validFrom?: string;
  /** Exclusive, `YYYY-MM-DD`: when the cited text was repealed or replaced. */
  validUntil?: string;
}

/**
 * A per-document deadline, counted from the trigger date: either a number of days after it, or a day
 * of a later calendar month ("by the 5th of the month after the document is issued" is
 * `{ monthsAfterTrigger: 1, dayOfMonth: 5 }`). `dayOfMonth` stops at 28 so every month has that day
 * and no rule ever has to say what "the 31st of February" means.
 */
export type ObligationDeadline =
  | { daysAfterTrigger: number }
  | { monthsAfterTrigger: number; dayOfMonth: number };

/** The facts of an operation that can move its deadline. Every declared one has to hold. */
export interface ObligationDeadlineCondition {
  buyerTaxUnion?: 'EU' | 'GCC';
  /** Holds only when every line is of this nature; unclassified lines never match. */
  onlyLineNature?: 'goods' | 'service';
}

/** Another deadline than the default one, for the operations its condition names. */
export interface ObligationDeadlineException {
  when: ObligationDeadlineCondition;
  deadline: ObligationDeadline;
  provenance: PolicyProvenance;
}

/**
 * Exactly one of a deadline after the trigger, or the period a declaration covers. `exceptions` only
 * go with a deadline, and the first one that matches the operation wins.
 */
export type ObligationTiming =
  | { deadline: ObligationDeadline; exceptions?: ObligationDeadlineException[] }
  | { period: ObligationPeriod };

export interface ReportingObligation {
  id: string;
  authority: ObligationAuthority;
  kind: ObligationKind;
  trigger: ObligationTrigger;
  scope: ObligationScope;
  sellerConditions?: ProfileCondition;
  applicability?: ObligationApplicabilityWindow[];
  legalBasis: ObligationLegalBasis;
  timing?: ObligationTiming;
  /** Free-form, human-read timing description. Never parsed. */
  timingNote?: string;
  channels: ObligationChannel[];
  /** Only for a `summary` obligation with a per-period `export` channel. */
  aggregation?: ObligationAggregation;
  notes?: string;
}

/** The export channels of an obligation that cover a whole period: the formats a period file can take. */
export function periodExportChannels(obligation: ReportingObligation): ObligationChannel[] {
  return obligation.channels.filter(
    (channel) => channel.dischargedBy === 'export' && channel.unit === 'period',
  );
}

export interface CountryReportingObligationFileV2 {
  countryCode: string;
  obligations: ReportingObligation[];
}

export class InvalidReportingObligationError extends Error {}

const COUNTRY_CODE = /^[A-Z]{2}$/;
const CURRENCY_CODE = /^[A-Z]{3}$/;

// biome-ignore lint/suspicious/noExplicitAny: validators read JSON values the types forbid.
type Loose = Record<string, any>;

function fail(message: string): never {
  throw new InvalidReportingObligationError(message);
}

function assertDateRange(
  from: unknown,
  until: unknown,
  where: string,
  fromLabel: string,
  untilLabel: string,
) {
  if (from !== undefined && !isDateOnly(from)) fail(`${where}: "${fromLabel}" is not a YYYY-MM-DD date.`);
  if (until !== undefined && !isDateOnly(until)) fail(`${where}: "${untilLabel}" is not a YYYY-MM-DD date.`);
  if (typeof from === 'string' && typeof until === 'string' && until <= from) {
    fail(`${where}: "${untilLabel}" (${until}) is not after "${fromLabel}" (${from}).`);
  }
}

function assertProfileCondition(condition: unknown, where: string, label: string): void {
  const profile = (condition as ProfileCondition | undefined)?.companyProfile;
  if (
    !profile ||
    typeof profile !== 'object' ||
    Array.isArray(profile) ||
    Object.keys(profile).length === 0
  ) {
    fail(`${where}: "${label}.companyProfile" must be a non-empty object.`);
  }
  for (const [key, values] of Object.entries(profile)) {
    if (!key.trim() || !Array.isArray(values) || values.length === 0) {
      fail(
        `${where}: "${label}.companyProfile" condition "${key || '(empty)'}" has no non-empty value list.`,
      );
    }
    if (values.some((value) => typeof value !== 'string' || !value.trim())) {
      fail(`${where}: "${label}.companyProfile" condition "${key}" holds an empty or non-string value.`);
    }
  }
}

/**
 * Every rule a v2 obligation must pass. `context` names the file (e.g. `countries/data/pt.json#reporting`).
 */
export function assertValidReportingObligation(obligation: ReportingObligation, context: string): void {
  if (typeof obligation?.id !== 'string' || !obligation.id.trim()) {
    fail(`${context}: a reporting obligation is missing its "id".`);
  }
  const where = `${context}: obligation "${obligation.id}"`;

  if (!COUNTRY_CODE.test(obligation.authority?.countryCode ?? '')) {
    fail(`${where} has no valid "authority.countryCode" (ISO 3166-1 alpha-2, uppercase).`);
  }
  if (obligation.authority.name !== undefined && !obligation.authority.name.trim()) {
    fail(`${where} declares an empty "authority.name" - omit it instead.`);
  }
  if (!KINDS.includes(obligation.kind)) {
    fail(`${where} has an unknown "kind" "${String(obligation.kind)}" (must be one of ${KINDS.join(', ')}).`);
  }
  if (!TRIGGERS.includes(obligation.trigger)) {
    fail(
      `${where} has an unknown "trigger" "${String(obligation.trigger)}" (must be one of ${TRIGGERS.join(', ')}).`,
    );
  }

  const types = obligation.scope?.documentTypes;
  if (!Array.isArray(types) || types.length === 0) {
    fail(`${where} has no "scope.documentTypes".`);
  }
  for (const type of types) {
    if (!REPORTABLE_DOCUMENT_TYPES.includes(type)) {
      fail(
        `${where} has an unknown document type "${String(type)}" (must be one of ${REPORTABLE_DOCUMENT_TYPES.join(', ')}).`,
      );
    }
  }
  if (new Set(types).size !== types.length)
    fail(`${where} lists a document type twice in "scope.documentTypes".`);
  const transactions = obligation.scope.transactions;
  if (transactions !== undefined) {
    if (!Array.isArray(transactions) || transactions.length === 0) {
      fail(
        `${where} declares "scope.transactions" that is not a non-empty array - omit it to cover every transaction.`,
      );
    }
    for (const entry of transactions)
      assertValidReportingScopeEntry(entry, context, `obligation "${obligation.id}"`);
  }

  if (obligation.sellerConditions !== undefined) {
    assertProfileCondition(obligation.sellerConditions, where, 'sellerConditions');
  }

  if (obligation.applicability !== undefined) {
    if (!Array.isArray(obligation.applicability) || obligation.applicability.length === 0) {
      fail(`${where} declares "applicability" that is not a non-empty array.`);
    }
    for (const window of obligation.applicability) {
      if (window?.from === undefined) fail(`${where} declares an applicability window with no "from".`);
      assertDateRange(window.from, window.until, `${where}'s applicability window`, 'from', 'until');
      if (window.when !== undefined) assertProfileCondition(window.when, where, 'applicability.when');
      assertValidProvenance(
        window.provenance,
        context,
        `obligation "${obligation.id}"'s applicability window`,
      );
    }
  }

  if (!obligation.legalBasis) fail(`${where} has no "legalBasis".`);
  assertValidProvenance(
    obligation.legalBasis.provenance,
    context,
    `obligation "${obligation.id}"'s legal basis`,
  );
  assertDateRange(
    obligation.legalBasis.validFrom,
    obligation.legalBasis.validUntil,
    `${where}'s legal basis`,
    'validFrom',
    'validUntil',
  );

  const timing = obligation.timing as Record<string, unknown> | undefined;
  if (timing !== undefined) {
    const keys = Object.keys(timing ?? {});
    const kinds = keys.filter((key) => key !== 'exceptions');
    if (kinds.length !== 1 || (kinds[0] !== 'deadline' && kinds[0] !== 'period')) {
      fail(`${where} declares "timing" that is not exactly one of "deadline" or "period".`);
    }
    if (kinds[0] === 'period' && keys.includes('exceptions')) {
      fail(`${where} declares "timing.exceptions" without a "timing.deadline".`);
    }
    if (kinds[0] === 'deadline') {
      assertValidDeadline(timing.deadline, where);
      if (timing.exceptions !== undefined) assertValidDeadlineExceptions(timing.exceptions, where);
    } else if (!PERIODS.includes(timing.period as ObligationPeriod)) {
      fail(
        `${where} has an unknown "timing.period" "${String(timing.period)}" (must be one of ${PERIODS.join(', ')}).`,
      );
    }
  }
  if (obligation.timingNote !== undefined && !obligation.timingNote.trim()) {
    fail(`${where} declares an empty "timingNote" - omit it instead.`);
  }

  if (!Array.isArray(obligation.channels) || obligation.channels.length === 0) {
    fail(`${where} has no "channels": an obligation nobody can discharge cannot be declared.`);
  }
  const seen = new Set<string>();
  for (const channel of obligation.channels) {
    if (!DISCHARGERS.includes(channel?.dischargedBy)) {
      fail(
        `${where} has a channel with an unknown "dischargedBy" "${String(channel?.dischargedBy)}" ` +
          `(must be one of ${DISCHARGERS.join(', ')}).`,
      );
    }
    if (typeof channel.id !== 'string' || !channel.id.trim()) {
      fail(`${where} has a "${channel.dischargedBy}" channel with no "id".`);
    }
    if (!UNITS.includes(channel.unit)) {
      fail(
        `${where}'s channel "${channel.id}" has an unknown "unit" "${String(channel.unit)}" (must be one of ${UNITS.join(', ')}).`,
      );
    }
    if (
      channel.platformId !== undefined &&
      (typeof channel.platformId !== 'string' || !channel.platformId.trim())
    ) {
      fail(`${where}'s channel "${channel.id}" has an empty "platformId".`);
    }
    if (channel.lifecycleStatus !== undefined) {
      if (typeof channel.lifecycleStatus !== 'string' || !channel.lifecycleStatus.trim()) {
        fail(`${where}'s channel "${channel.id}" has an empty "lifecycleStatus".`);
      }
      if (channel.dischargedBy !== 'provider' || obligation.trigger !== 'payment') {
        fail(
          `${where}'s channel "${channel.id}" declares a "lifecycleStatus", which only a provider channel ` +
            'of a payment obligation can discharge.',
        );
      }
    }
    if (channel.flow !== undefined) {
      if (typeof channel.flow !== 'string' || !channel.flow.trim()) {
        fail(`${where}'s channel "${channel.id}" has an empty "flow".`);
      }
      if (channel.dischargedBy !== 'provider') {
        fail(`${where}'s channel "${channel.id}" declares a "flow", which only a provider channel carries.`);
      }
    }
    const key = `${channel.dischargedBy}:${channel.id}`;
    if (seen.has(key)) fail(`${where} lists channel "${key}" twice.`);
    seen.add(key);
    if (channel.unit === 'period' && !(timing && 'period' in timing)) {
      fail(
        `${where}'s channel "${channel.id}" is per period but the obligation declares no "timing.period".`,
      );
    }
    if (channel.unit === 'document' && obligation.trigger === 'period-end') {
      fail(
        `${where}'s channel "${channel.id}" is per document but the obligation is triggered at period end.`,
      );
    }
  }
  assertValidAggregation(obligation, where);
}

function assertValidAggregation(obligation: ReportingObligation, where: string): void {
  const aggregation = obligation.aggregation as Loose | undefined;
  if (aggregation === undefined) return;
  if (obligation.kind !== 'summary') {
    fail(`${where} declares an "aggregation" but is not a "summary" obligation.`);
  }
  if (periodExportChannels(obligation).length === 0) {
    fail(`${where} declares an "aggregation" but has no "export" channel with unit "period".`);
  }
  const groupBy = aggregation.groupBy;
  if (!Array.isArray(groupBy) || groupBy.length === 0) {
    fail(`${where} declares an "aggregation" with no "groupBy" keys.`);
  }
  for (const key of groupBy) {
    if (!AGGREGATION_GROUP_KEYS.includes(key)) {
      fail(
        `${where} has an unknown "aggregation.groupBy" key "${String(key)}" (must be one of ${AGGREGATION_GROUP_KEYS.join(', ')}).`,
      );
    }
  }
  if (new Set(groupBy).size !== groupBy.length) fail(`${where} lists a key twice in "aggregation.groupBy".`);
  if (!AGGREGATION_AMOUNT_FIELDS.includes(aggregation.amountField)) {
    fail(
      `${where} has an unknown "aggregation.amountField" "${String(aggregation.amountField)}" (must be one of ${AGGREGATION_AMOUNT_FIELDS.join(', ')}).`,
    );
  }
  if (typeof aggregation.currency !== 'string' || !CURRENCY_CODE.test(aggregation.currency)) {
    fail(`${where} has no valid "aggregation.currency" (ISO 4217, uppercase).`);
  }
  const rounding = aggregation.rounding;
  if (!ROUNDING_TARGETS.includes(rounding?.to)) {
    fail(
      `${where} has an unknown "aggregation.rounding.to" "${String(rounding?.to)}" (must be one of ${ROUNDING_TARGETS.join(', ')}).`,
    );
  }
  if (!ROUNDING_METHODS.includes(rounding.method)) {
    fail(
      `${where} has an unknown "aggregation.rounding.method" "${String(rounding.method)}" (must be one of ${ROUNDING_METHODS.join(', ')}).`,
    );
  }
  const due = aggregation.due;
  if (!isNonNegativeInteger(due?.monthsAfterPeriodEnd)) {
    fail(`${where} declares "aggregation.due" whose "monthsAfterPeriodEnd" is not a non-negative integer.`);
  }
  if (!isNonNegativeInteger(due.dayOfMonth) || due.dayOfMonth < 1 || due.dayOfMonth > 28) {
    fail(`${where} declares "aggregation.due" whose "dayOfMonth" is not an integer from 1 to 28.`);
  }
}

function isNonNegativeInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0;
}

function assertValidDeadlineExceptions(exceptions: unknown, where: string): void {
  if (!Array.isArray(exceptions) || exceptions.length === 0) {
    fail(`${where} declares "timing.exceptions" that is not a non-empty array.`);
  }
  for (const exception of exceptions as ObligationDeadlineException[]) {
    const when: ObligationDeadlineCondition = exception?.when ?? {};
    const { buyerTaxUnion, onlyLineNature, ...rest } = when;
    if (Object.keys(rest).length > 0 || (buyerTaxUnion === undefined && onlyLineNature === undefined)) {
      fail(`${where} declares a deadline exception whose "when" names no known condition.`);
    }
    if (buyerTaxUnion !== undefined && !['EU', 'GCC'].includes(buyerTaxUnion)) {
      fail(`${where} declares a deadline exception with an unknown "buyerTaxUnion".`);
    }
    if (onlyLineNature !== undefined && !['goods', 'service'].includes(onlyLineNature)) {
      fail(`${where} declares a deadline exception with an unknown "onlyLineNature".`);
    }
    assertValidDeadline(exception.deadline, where);
    assertValidProvenance(exception.provenance, `${where} deadline exception`, 'a deadline');
  }
}

function assertValidDeadline(deadline: unknown, where: string): void {
  const keys = Object.keys((deadline as Record<string, unknown> | null | undefined) ?? {}).sort((a, b) =>
    a.localeCompare(b),
  );
  const value = deadline as Record<string, unknown>;
  if (keys.length === 1 && keys[0] === 'daysAfterTrigger') {
    if (!isNonNegativeInteger(value.daysAfterTrigger)) {
      fail(`${where} declares a deadline whose "daysAfterTrigger" is not a non-negative integer.`);
    }
    return;
  }
  if (keys.length === 2 && keys[0] === 'dayOfMonth' && keys[1] === 'monthsAfterTrigger') {
    if (!isNonNegativeInteger(value.monthsAfterTrigger)) {
      fail(`${where} declares a deadline whose "monthsAfterTrigger" is not a non-negative integer.`);
    }
    const day = value.dayOfMonth;
    if (!isNonNegativeInteger(day) || day < 1 || day > 28) {
      fail(`${where} declares a deadline whose "dayOfMonth" is not an integer from 1 to 28.`);
    }
    return;
  }
  fail(
    `${where} declares a deadline that is neither { "daysAfterTrigger" } nor { "monthsAfterTrigger", "dayOfMonth" }.`,
  );
}

/** A whole v2 file: the country code, every obligation, and no id used twice. */
export function assertValidReportingObligationFileV2(
  file: CountryReportingObligationFileV2,
  context: string,
): void {
  if (!COUNTRY_CODE.test(file?.countryCode ?? '')) {
    fail(`${context}: the reporting section has no valid "countryCode" (ISO 3166-1 alpha-2, uppercase).`);
  }
  if (!Array.isArray(file.obligations)) fail(`${context}: the reporting section has no "obligations" array.`);
  const ids = new Set<string>();
  for (const obligation of file.obligations) {
    assertValidReportingObligation(obligation, context);
    if (ids.has(obligation.id)) fail(`${context}: obligation id "${obligation.id}" is used twice.`);
    ids.add(obligation.id);
  }
}
