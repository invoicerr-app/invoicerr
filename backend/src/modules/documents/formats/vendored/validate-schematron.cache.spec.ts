import { renderMetrics } from '../../../../observability/metrics';
import { clearSchematronResultCache, PEPPOL_BIS_UBL_SCH, validateSchematron } from './validate-schematron';

function ublWithEndpoint(schemeID: string, value: string): string {
  return `<?xml version="1.0" encoding="UTF-8"?>
<ubl-invoice:Invoice
    xmlns:ubl-invoice="urn:oasis:names:specification:ubl:schema:xsd:Invoice-2"
    xmlns:cbc="urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2"
    xmlns:cac="urn:oasis:names:specification:ubl:schema:xsd:CommonAggregateComponents-2">
  <cbc:EndpointID schemeID="${schemeID}">${value}</cbc:EndpointID>
</ubl-invoice:Invoice>`;
}

const COUNT_PREFIX = 'invoicerr_schematron_validation_duration_seconds_count{';
const RULESET_LABEL = 'ruleset="PEPPOL-EN16931-UBL"';

async function validationCount(cache: 'hit' | 'miss'): Promise<number> {
  const { body } = await renderMetrics(undefined, { enabled: true, token: undefined });
  const wanted = `cache="${cache}"`;
  const line = body
    .split('\n')
    .find((l) => l.startsWith(COUNT_PREFIX) && l.includes(RULESET_LABEL) && l.includes(wanted));
  return line ? Number(line.split(' ').pop()) : 0;
}

describe('validateSchematron result cache', () => {
  beforeEach(() => clearSchematronResultCache());

  it('serves the same document twice from one evaluation, with the same result', async () => {
    const xml = ublWithEndpoint('0088', '5412345678908');
    const missesBefore = await validationCount('miss');
    const hitsBefore = await validationCount('hit');

    const first = validateSchematron(xml, PEPPOL_BIS_UBL_SCH);
    const second = validateSchematron(xml, PEPPOL_BIS_UBL_SCH);

    expect(second).toEqual(first);
    expect(await validationCount('miss')).toBe(missesBefore + 1);
    expect(await validationCount('hit')).toBe(hitsBefore + 1);
  });

  it('evaluates a different document again', async () => {
    const missesBefore = await validationCount('miss');

    const valid = validateSchematron(ublWithEndpoint('0088', '5412345678908'), PEPPOL_BIS_UBL_SCH);
    const invalid = validateSchematron(ublWithEndpoint('0088', '5412345678909'), PEPPOL_BIS_UBL_SCH);

    expect(await validationCount('miss')).toBe(missesBefore + 2);
    expect(valid.errors.map((e) => e.id)).not.toContain('PEPPOL-COMMON-R040');
    expect(invalid.errors.map((e) => e.id)).toContain('PEPPOL-COMMON-R040');
  });

  it('returns a copy, so a caller mutating its result never alters the next one', () => {
    const xml = ublWithEndpoint('0088', '5412345678909');
    const first = validateSchematron(xml, PEPPOL_BIS_UBL_SCH);
    const expected = structuredClone(first);

    first.errors.push({ id: 'mutated', flag: 'fatal', message: 'mutated' });
    first.valid = !first.valid;

    expect(validateSchematron(xml, PEPPOL_BIS_UBL_SCH)).toEqual(expected);
  });
});
