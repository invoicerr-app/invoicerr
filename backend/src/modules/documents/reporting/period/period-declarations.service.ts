import { resolveCompanyCountryCode } from '../../country-policy/country-policy';
import { defaultReportingObligationCatalogV2 } from '../obligation-catalog';
import { loadPeriodSources } from './load-period-sources';
import {
  exportPeriodDeclaration,
  listPeriodDeclarations,
  markPeriodFiled,
  PeriodDeclarationDeps,
  PeriodDeclarationRecord,
  PeriodExportRequest,
  PeriodExportResult,
  PeriodListEntry,
} from './period-declarations';
import { prismaPeriodDeclarationStore } from './period-declarations.persistence';
import { defaultPeriodExportFormats } from './period-export-formats';

const deps: PeriodDeclarationDeps = {
  store: prismaPeriodDeclarationStore,
  async obligationsFor(companyId) {
    const countryCode = await resolveCompanyCountryCode(companyId);
    return defaultReportingObligationCatalogV2
      .obligationsFor(countryCode)
      .filter((obligation) => obligation.aggregation !== undefined);
  },
  loadSources: loadPeriodSources,
  formats: defaultPeriodExportFormats,
  today: () => new Date().toISOString().slice(0, 10),
  now: () => new Date(),
};

export function listPeriods(companyId: string): Promise<PeriodListEntry[]> {
  return listPeriodDeclarations(deps, companyId);
}

export function exportPeriod(companyId: string, request: PeriodExportRequest): Promise<PeriodExportResult> {
  return exportPeriodDeclaration(deps, companyId, request);
}

export function markPeriodAsFiled(
  companyId: string,
  request: Pick<PeriodExportRequest, 'obligationId' | 'periodKey'>,
): Promise<PeriodDeclarationRecord> {
  return markPeriodFiled(deps, companyId, request);
}
