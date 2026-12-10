/**
 * Norway — Enhetsregisteret (Brønnøysundregistrene).
 * Docs: https://data.brreg.no/enhetsregisteret/api/dokumentasjon/ (no credentials).
 *
 * The VAT number is the organisation number plus "MVA", but only for entities in the VAT register:
 * the `registrertIMvaregisteret` flag decides, never the number's shape.
 */
import { defaultLookupCoverage } from '../coverage/registry';
import { DEFAULT_TIMEOUT_MS, digits, fetchJson, toDate } from '../http';
import { credentialsPresent } from './shared';
import { CompanyLookupCompany, CompanyLookupQuery, CompanyRegistryProvider, LookupScheme } from '../types';

const BRREG_URL = 'https://data.brreg.no/enhetsregisteret/api/enheter';

export class NorwayBrregProvider implements CompanyRegistryProvider {
  readonly id = 'no-brreg';
  readonly label = 'Enhetsregisteret (Brønnøysundregistrene)';
  readonly schemes: readonly LookupScheme[] = ['LEGAL_ID', 'VAT'];
  readonly identifierLabel = 'Organisasjonsnummer (9 digits)';
  readonly docsUrl = 'https://data.brreg.no/enhetsregisteret/api/dokumentasjon/';
  readonly credentialEnvVars = [] as const;

  constructor(private readonly timeoutMs = DEFAULT_TIMEOUT_MS) {}

  isConfigured(): boolean {
    return credentialsPresent(this.credentialEnvVars);
  }

  supports(query: CompanyLookupQuery): boolean {
    if (!defaultLookupCoverage.serves(this.id, query.countryCode)) return false;
    return digits(query.value).length === 9;
  }

  async lookup(query: CompanyLookupQuery): Promise<CompanyLookupCompany | null> {
    const orgnr = digits(query.value);
    const data = await fetchJson<any>(`${BRREG_URL}/${encodeURIComponent(orgnr)}`, {
      timeoutMs: this.timeoutMs,
    });
    if (!data?.organisasjonsnummer) return null;

    const addr = data.forretningsadresse ?? data.postadresse ?? {};
    const mva = data.registrertIMvaregisteret === true;
    return {
      name: data.navn,
      legalId: data.organisasjonsnummer,
      legalIdScheme: 'ORGNR',
      VAT: mva ? `NO${data.organisasjonsnummer}MVA` : undefined,
      address: Array.isArray(addr.adresse) ? addr.adresse.filter(Boolean).join(', ') : addr.adresse,
      postalCode: addr.postnummer,
      city: addr.poststed,
      country: addr.land ?? 'Norge',
      countryCode: query.countryCode.toUpperCase(),
      foundedAt: toDate(data.stiftelsesdato ?? data.registreringsdatoEnhetsregisteret),
      status: data.konkurs || data.underAvvikling ? 'INACTIVE' : 'ACTIVE',
      vatRegistered: mva,
    };
  }
}
