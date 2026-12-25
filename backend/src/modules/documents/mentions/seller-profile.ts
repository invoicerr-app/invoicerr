import { companyProfileValues } from '../company-profile/profile';
import { defaultCompanyProfileCatalog } from '../company-profile/registry';
import { CompanyProfileValues } from '../company-profile/schema';

/** The seller's company profile as the conditional mentions read it, from the company's own row. */
export function mentionSellerProfile(
  countryCode: string | undefined,
  company: { reportingProfile?: unknown; exemptVat?: boolean },
): CompanyProfileValues {
  const attributes = defaultCompanyProfileCatalog.attributesFor(countryCode);
  return companyProfileValues(company.reportingProfile, attributes, {
    exemptVat: company.exemptVat === true,
  });
}
