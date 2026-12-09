/**
 * The period declarations of a company: which periods of which obligation there are to declare, what
 * state each is in, building the export file, and marking the latest export as filed. Everything it
 * touches comes in through `PeriodDeclarationDeps` (the store, the document reader, the formats, the
 * clock), so every rule here is exercised without a database; `period-declarations.service.ts` wires
 * the real ones.
 *
 * What a version is: each export that differs from the last one (or follows a filing) is stored as the
 * next version of its period, with a fingerprint of the documents it was built from. Re-downloading an
 * unchanged, unfiled export rebuilds the same file under the same version.
 */
import {
  BadRequestException,
  ConflictException,
  NotFoundException,
  NotImplementedException,
  UnprocessableEntityException,
} from '@nestjs/common';

import { byCodeUnit } from '@/lib/compare';

import {
  ObligationAggregation,
  ObligationPeriod,
  periodExportChannels,
  ReportingObligation,
} from '../obligation-v2';
import {
  AggregatedRow,
  aggregatePeriod,
  fingerprintSource,
  PeriodSource,
  UndeterminedDocument,
} from './aggregate';
import {
  PeriodExportFile,
  PeriodExportFormatRegistry,
  PeriodExportInput,
  PeriodExportRefusedError,
  UnknownPeriodExportFormatError,
} from './export-format';
import { endedPeriodKeys, InvalidPeriodKeyError, periodBounds, periodDueDate } from './period-calendar';
import { computePeriodStatus, PeriodStatus, StoredPeriodStatus } from './period-status';

/** How many ended periods back an obligation's list reaches. */
export const PERIOD_LIST_WINDOW = 12;

export interface PeriodDeclarationRecord {
  id: string;
  companyId: string;
  obligationId: string;
  channelId: string;
  periodKey: string;
  version: number;
  status: StoredPeriodStatus;
  sourceHash: string;
  rowCount: number;
  filename: string;
  exportedAt: Date;
  filedAt: Date | null;
}

export type NewPeriodDeclaration = Pick<
  PeriodDeclarationRecord,
  | 'companyId'
  | 'obligationId'
  | 'channelId'
  | 'periodKey'
  | 'version'
  | 'sourceHash'
  | 'rowCount'
  | 'filename'
>;

export interface PeriodDeclarationStore {
  /** The highest version of every stored period of an obligation. */
  latestPerPeriod(companyId: string, obligationId: string): Promise<PeriodDeclarationRecord[]>;
  latest(companyId: string, obligationId: string, periodKey: string): Promise<PeriodDeclarationRecord | null>;
  /** Stores a new version with status `exported`. */
  create(input: NewPeriodDeclaration): Promise<PeriodDeclarationRecord>;
  markFiled(id: string, filedAt: Date): Promise<PeriodDeclarationRecord>;
}

export interface PeriodDeclarationDeps {
  store: PeriodDeclarationStore;
  /** The obligations of the company's country that have an aggregation block. */
  obligationsFor(companyId: string): Promise<ReportingObligation[]>;
  /** The documents of each requested period, read once for all of them. */
  loadSources(
    companyId: string,
    obligation: ReportingObligation,
    periodKeys: string[],
  ): Promise<Map<string, PeriodSource>>;
  /** The declaring company's identity, read when a file is built. */
  loadCompany(companyId: string): Promise<PeriodExportInput['company']>;
  formats: PeriodExportFormatRegistry;
  /** `YYYY-MM-DD`. */
  today(): string;
  now(): Date;
}

export class PeriodObligationNotFoundError extends NotFoundException {}
export class PeriodNotEndedError extends BadRequestException {}
export class PeriodHasNoDocumentsError extends ConflictException {}
export class PeriodNotExportedError extends ConflictException {}
export class PeriodChangedSinceExportError extends ConflictException {}

export class PeriodHasUndeterminedDocumentsError extends ConflictException {
  constructor(undetermined: UndeterminedDocument[]) {
    super({
      message:
        `${undetermined.length} document(s) in this period cannot be counted without a guess, so no file is ` +
        'built until each is resolved.',
      undetermined,
    });
  }
}

export interface PeriodListEntry {
  obligationId: string;
  authorityName: string | null;
  periodKind: ObligationPeriod;
  periodKey: string;
  start: string;
  end: string;
  dueDate: string;
  status: PeriodStatus;
  version: number | null;
  exportedAt: string | null;
  filedAt: string | null;
  documentCount: number;
  undetermined: UndeterminedDocument[];
  currency: string;
  formatIds: string[];
}

export interface PeriodExportRequest {
  obligationId: string;
  periodKey: string;
  channelId?: string;
}

export interface PeriodExportResult {
  file: PeriodExportFile;
  record: PeriodDeclarationRecord;
}

interface PeriodObligation {
  obligation: ReportingObligation;
  aggregation: ObligationAggregation;
  kind: ObligationPeriod;
}

function asPeriodObligation(obligation: ReportingObligation): PeriodObligation | undefined {
  const timing = obligation.timing;
  if (!obligation.aggregation || !timing || !('period' in timing)) return undefined;
  return { obligation, aggregation: obligation.aggregation, kind: timing.period };
}

async function findPeriodObligation(
  deps: PeriodDeclarationDeps,
  companyId: string,
  obligationId: string,
): Promise<PeriodObligation> {
  const found = (await deps.obligationsFor(companyId))
    .map(asPeriodObligation)
    .find((entry) => entry?.obligation.id === obligationId);
  if (!found) {
    throw new PeriodObligationNotFoundError(
      `No period declaration is defined for obligation "${obligationId}" in this company's country.`,
    );
  }
  return found;
}

function boundsOf(entry: PeriodObligation, periodKey: string) {
  try {
    return periodBounds(entry.kind, periodKey);
  } catch (error) {
    if (error instanceof InvalidPeriodKeyError) throw new BadRequestException(error.message);
    throw error;
  }
}

async function loadPeriod(
  deps: PeriodDeclarationDeps,
  companyId: string,
  entry: PeriodObligation,
  periodKey: string,
): Promise<PeriodSource> {
  const sources = await deps.loadSources(companyId, entry.obligation, [periodKey]);
  return sources.get(periodKey) ?? { documents: [], undetermined: [] };
}

export async function listPeriodDeclarations(
  deps: PeriodDeclarationDeps,
  companyId: string,
): Promise<PeriodListEntry[]> {
  const today = deps.today();
  const entries: PeriodListEntry[] = [];

  for (const candidate of await deps.obligationsFor(companyId)) {
    const entry = asPeriodObligation(candidate);
    if (!entry) continue;
    const { obligation, aggregation, kind } = entry;

    const stored = new Map(
      (await deps.store.latestPerPeriod(companyId, obligation.id)).map((record) => [
        record.periodKey,
        record,
      ]),
    );
    const keys = [...new Set([...endedPeriodKeys(kind, today, PERIOD_LIST_WINDOW), ...stored.keys()])].sort(
      (a, b) => byCodeUnit(b, a),
    );
    const sources = await deps.loadSources(companyId, obligation, keys);

    for (const key of keys) {
      const source = sources.get(key) ?? { documents: [], undetermined: [] };
      const documentCount = source.documents.length + source.undetermined.length;
      const latest = stored.get(key);
      // A period with nothing in scope is not a declaration to make, unless one was already exported.
      if (documentCount === 0 && !latest) continue;

      const bounds = periodBounds(kind, key);
      const dueDate = periodDueDate(bounds.end, aggregation.due);
      entries.push({
        obligationId: obligation.id,
        authorityName: obligation.authority.name ?? null,
        periodKind: kind,
        periodKey: key,
        start: bounds.start,
        end: bounds.end,
        dueDate,
        status: computePeriodStatus({
          today,
          dueDate,
          latest,
          currentHash: fingerprintSource(source),
        }),
        version: latest?.version ?? null,
        exportedAt: latest?.exportedAt.toISOString() ?? null,
        filedAt: latest?.filedAt?.toISOString() ?? null,
        documentCount,
        undetermined: aggregatePeriod(aggregation, source).undetermined,
        currency: aggregation.currency,
        formatIds: periodExportChannels(obligation).map((channel) => channel.id),
      });
    }
  }
  return entries;
}

function chooseChannelId(obligation: ReportingObligation, requested: string | undefined): string {
  const ids = periodExportChannels(obligation).map((channel) => channel.id);
  if (requested !== undefined) {
    if (!ids.includes(requested)) {
      throw new BadRequestException(
        `"${requested}" is not an export channel of obligation "${obligation.id}".`,
      );
    }
    return requested;
  }
  if (ids.length !== 1) {
    throw new BadRequestException(
      `Obligation "${obligation.id}" has ${ids.length} export channels (${ids.join(', ')}): name one with "channelId".`,
    );
  }
  return ids[0];
}

function buildFile(
  deps: PeriodDeclarationDeps,
  entry: PeriodObligation,
  channelId: string,
  bounds: { key: string; start: string; end: string },
  version: number,
  rows: AggregatedRow[],
  company: PeriodExportInput['company'],
): PeriodExportFile {
  try {
    return deps.formats.get(channelId).build({
      obligationId: entry.obligation.id,
      channelId,
      period: { kind: entry.kind, ...bounds },
      version,
      aggregation: entry.aggregation,
      rows,
      company,
    });
  } catch (error) {
    if (error instanceof UnknownPeriodExportFormatError) throw new NotImplementedException(error.message);
    if (error instanceof PeriodExportRefusedError) throw new UnprocessableEntityException(error.message);
    throw error;
  }
}

export async function exportPeriodDeclaration(
  deps: PeriodDeclarationDeps,
  companyId: string,
  request: PeriodExportRequest,
): Promise<PeriodExportResult> {
  const entry = await findPeriodObligation(deps, companyId, request.obligationId);
  const bounds = boundsOf(entry, request.periodKey);
  if (bounds.end >= deps.today()) {
    throw new PeriodNotEndedError(`Period ${bounds.key} has not ended yet, so it cannot be declared.`);
  }
  const channelId = chooseChannelId(entry.obligation, request.channelId);

  const source = await loadPeriod(deps, companyId, entry, bounds.key);
  const { rows, undetermined } = aggregatePeriod(entry.aggregation, source);
  if (undetermined.length > 0) throw new PeriodHasUndeterminedDocumentsError(undetermined);
  if (rows.length === 0) {
    throw new PeriodHasNoDocumentsError(
      `Period ${bounds.key} has no document in scope, so there is nothing to export.`,
    );
  }

  const sourceHash = fingerprintSource(source);
  const company = await deps.loadCompany(companyId);
  const latest = await deps.store.latest(companyId, entry.obligation.id, bounds.key);
  const reusable =
    latest &&
    latest.status === 'exported' &&
    latest.sourceHash === sourceHash &&
    latest.channelId === channelId;

  if (reusable) {
    return { file: buildFile(deps, entry, channelId, bounds, latest.version, rows, company), record: latest };
  }

  const version = (latest?.version ?? 0) + 1;
  const file = buildFile(deps, entry, channelId, bounds, version, rows, company);
  const record = await deps.store.create({
    companyId,
    obligationId: entry.obligation.id,
    channelId,
    periodKey: bounds.key,
    version,
    sourceHash,
    rowCount: rows.length,
    filename: file.filename,
  });
  return { file, record };
}

export async function markPeriodFiled(
  deps: PeriodDeclarationDeps,
  companyId: string,
  request: Pick<PeriodExportRequest, 'obligationId' | 'periodKey'>,
): Promise<PeriodDeclarationRecord> {
  const entry = await findPeriodObligation(deps, companyId, request.obligationId);
  const bounds = boundsOf(entry, request.periodKey);
  const latest = await deps.store.latest(companyId, entry.obligation.id, bounds.key);
  if (!latest) {
    throw new PeriodNotExportedError(
      `Period ${bounds.key} has not been exported, so it cannot be marked as filed.`,
    );
  }
  if (latest.status === 'filed') return latest;

  const source = await loadPeriod(deps, companyId, entry, bounds.key);
  if (fingerprintSource(source) !== latest.sourceHash) {
    throw new PeriodChangedSinceExportError(
      `The documents of period ${bounds.key} changed since version ${latest.version} was exported: export it again before marking it as filed.`,
    );
  }
  return deps.store.markFiled(latest.id, deps.now());
}
