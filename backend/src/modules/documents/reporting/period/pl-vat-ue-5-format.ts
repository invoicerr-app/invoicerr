import { byCodeUnit } from '@/lib/compare';
import { decimalsFor } from '@/utils/financial';

import { defaultTaxUnionRegistry } from '../../tax/tax-unions/registry';
import {
  PeriodExportFile,
  PeriodExportFormat,
  PeriodExportInput,
  PeriodExportRefusedError,
} from './export-format';

export const PL_VAT_UE_5_FORMAT_ID = 'pl-vat-ue-5-xml';

// XML namespace identifiers fixed by the VAT-UE(5) schema: compared as opaque strings, never fetched,
// and an https form would make the file invalid against the schema.
const SCHEMA_NAMESPACE = 'http://crd.gov.pl/wzor/2020/07/03/9690/'; // NOSONAR: schema-mandated xmlns
const TYPES_NAMESPACE = 'http://crd.gov.pl/xml/schematy/dziedzinowe/mf/2020/03/11/eD/DefinicjeTypy/'; // NOSONAR: schema-mandated xmlns
const REQUIRED_KEYS = ['buyerCountryCode', 'buyerVatId', 'supplyKind'];
const TAXPAYER_ID = /^[1-9]((\d[1-9])|([1-9]\d))\d{7}$/;
const COUNTERPARTY_ID = /^[0-9A-Z+*]{1,12}$/;
const MAX_NAME_LENGTH = 240;

interface Position {
  country: string;
  vatId: string;
  amountWhole: number;
}

function escapeXml(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function taxpayerId(legalId: string | undefined): string {
  const digits = (legalId ?? '').replace(/\D/g, '');
  if (!TAXPAYER_ID.test(digits)) {
    throw new PeriodExportRefusedError(
      'The company has no valid tax identification number (NIP) in its settings, so the statement cannot name the taxpayer.',
    );
  }
  return digits;
}

function counterpartyId(rawVatId: string, rawCountry: string): { country: string; vatId: string } {
  const country = defaultTaxUnionRegistry.vatPrefixFor(rawCountry);
  const compact = rawVatId.toUpperCase().replace(/[\s.-]/g, '');
  const vatId = compact.startsWith(country) ? compact.slice(country.length) : compact;
  if (!COUNTERPARTY_ID.test(vatId)) {
    throw new PeriodExportRefusedError(
      `The VAT number "${rawVatId}" of a buyer in ${rawCountry} is not one the statement can carry (1 to 12 digits, capital letters, "+" or "*" once the country prefix is removed).`,
    );
  }
  return { country, vatId };
}

function positionsOf(input: PeriodExportInput, supplyKind: 'goods' | 'service'): Position[] {
  const decimals = decimalsFor(input.aggregation.currency);
  const merged = new Map<string, Position>();
  for (const row of input.rows) {
    if (row.keys.supplyKind !== supplyKind) continue;
    const { country, vatId } = counterpartyId(row.keys.buyerVatId ?? '', row.keys.buyerCountryCode ?? '');
    const amountWhole = Math.round(row.amountMinor / 10 ** decimals);
    const key = `${country}\u0000${vatId}`;
    const known = merged.get(key);
    if (known) known.amountWhole += amountWhole;
    else merged.set(key, { country, vatId, amountWhole });
  }
  return [...merged.values()]
    .filter((position) => position.amountWhole !== 0)
    .sort((a, b) => byCodeUnit(a.country, b.country) || byCodeUnit(a.vatId, b.vatId));
}

/**
 * The monthly VAT-UE(5) statement as the official schema defines it: part C (intra-Community supplies
 * of goods, element Grupa1) and part E (services under art. 28b, Grupa3), one entry per buyer, in
 * whole zloty taken from the conversion frozen on each invoice. Parts D and F are not produced, and
 * every goods entry is reported as not triangular.
 */
export const plVatUe5Format: PeriodExportFormat = {
  id: PL_VAT_UE_5_FORMAT_ID,
  build(input: PeriodExportInput): PeriodExportFile {
    const groupBy: string[] = input.aggregation.groupBy;
    const missingKey = REQUIRED_KEYS.find((key) => !groupBy.includes(key));
    if (missingKey) {
      throw new PeriodExportRefusedError(
        `The obligation does not group by "${missingKey}", which the statement needs.`,
      );
    }
    if (input.aggregation.rounding.to !== 'major') {
      throw new PeriodExportRefusedError(
        'The statement carries whole zloty amounts, so the obligation must round to the major unit.',
      );
    }
    const nip = taxpayerId(input.company.legalId);
    const name = input.company.name.trim().replace(/\s+/g, ' ');
    if (!name || name.length > MAX_NAME_LENGTH) {
      throw new PeriodExportRefusedError(
        `The company name must be 1 to ${MAX_NAME_LENGTH} characters to be written in the statement.`,
      );
    }
    const taxOfficeCode = input.company.profile.taxOfficeCode;
    if (!taxOfficeCode) {
      throw new PeriodExportRefusedError(
        'The company has not chosen its tax office in its settings, so the statement has no addressee.',
      );
    }

    const goods = positionsOf(input, 'goods');
    const services = positionsOf(input, 'service');
    if (goods.length + services.length === 0) {
      throw new PeriodExportRefusedError(
        'Every buyer of this period nets to zero, so there is nothing to declare.',
      );
    }

    const [year, month] = input.period.key.split('-');
    const lines = [
      '<?xml version="1.0" encoding="UTF-8"?>',
      `<Deklaracja xmlns="${SCHEMA_NAMESPACE}" xmlns:etd="${TYPES_NAMESPACE}">`,
      '  <Naglowek>',
      '    <KodFormularza kodSystemowy="VAT-UE (5)" wersjaSchemy="1-0E">VAT-UE</KodFormularza>',
      '    <WariantFormularza>5</WariantFormularza>',
      `    <Rok>${year}</Rok>`,
      `    <Miesiac>${Number(month)}</Miesiac>`,
      '    <CelZlozenia>1</CelZlozenia>',
      `    <KodUrzedu>${escapeXml(taxOfficeCode)}</KodUrzedu>`,
      '  </Naglowek>',
      '  <Podmiot1 rola="Podatnik">',
      '    <etd:OsobaNiefizyczna>',
      `      <etd:NIP>${nip}</etd:NIP>`,
      `      <etd:PelnaNazwa>${escapeXml(name)}</etd:PelnaNazwa>`,
      '    </etd:OsobaNiefizyczna>',
      '  </Podmiot1>',
      '  <PozycjeSzczegolowe>',
    ];
    for (const position of goods) {
      lines.push(
        '    <Grupa1>',
        `      <P_Da>${position.country}</P_Da>`,
        `      <P_Db>${escapeXml(position.vatId)}</P_Db>`,
        `      <P_Dc>${position.amountWhole}</P_Dc>`,
        '      <P_Dd>1</P_Dd>',
        '    </Grupa1>',
      );
    }
    for (const position of services) {
      lines.push(
        '    <Grupa3>',
        `      <P_Ua>${position.country}</P_Ua>`,
        `      <P_Ub>${escapeXml(position.vatId)}</P_Ub>`,
        `      <P_Uc>${position.amountWhole}</P_Uc>`,
        '    </Grupa3>',
      );
    }
    lines.push('  </PozycjeSzczegolowe>', '  <Pouczenie>1</Pouczenie>', '</Deklaracja>');

    return {
      filename: `${input.obligationId.replace(/[^A-Za-z0-9._-]+/g, '-')}-${input.period.key}-v${input.version}.xml`,
      mimeType: 'application/xml; charset=utf-8',
      content: `${lines.join('\n')}\n`,
    };
  },
};
