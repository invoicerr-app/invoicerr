/**
 * Every country's reporting section, read from `countries/data/<cc>.json` through the composed
 * catalog (`countries/data/all.ts` already validated each one at load, and refuses a section that is
 * not in the v2 `obligations` shape). A country with no section has no obligation at all.
 */
import { defaultComposedCountryCatalog } from '../../countries/registry';
import { CountryReportingObligationFileV2 } from '../obligation-v2';

function reportingFromComposedCatalog(): CountryReportingObligationFileV2[] {
  const files: CountryReportingObligationFileV2[] = [];
  for (const countryCode of defaultComposedCountryCatalog.countries()) {
    const reporting = defaultComposedCountryCatalog.get(countryCode)?.reporting;
    if (reporting) files.push(reporting);
  }
  return files;
}

/** Every wired jurisdiction's reporting obligations, one file per country, in load order. */
export const ALL_REPORTING_OBLIGATION_FILES: CountryReportingObligationFileV2[] =
  reportingFromComposedCatalog();
