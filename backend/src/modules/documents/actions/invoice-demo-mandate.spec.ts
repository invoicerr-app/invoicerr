/**
 * A demo instance simulates sends, so a mandated channel must not block one. Runs against the shipped
 * channel-policy data, not a mocked mandate.
 */
import { vi, type Mock } from 'vitest';
import { NotImplementedException } from '@nestjs/common';

import * as countryPolicy from '../country-policy/country-policy';
import * as persistence from '../persistence';
import * as companyTransport from '../transports/company-transport';
import { TransportRegistry } from '../transports/transport-registry';
import {
  NUMBERED,
  invoiceData,
  invoiceRow,
  mockAtomicNumbering,
  mockNeutralIssuanceContext,
  runInvoiceAction,
} from '../__tests__/invoice-action-fixtures';

vi.mock('../persistence');
vi.mock('../transports/company-transport');
vi.mock('../country-policy/country-policy');
vi.mock('../b2g-routing/b2g-routing');
vi.mock('../numbering/take-number');
vi.mock('../tax/load-and-resolve');

const documentData = invoiceData('2026-09-15');

function send(countryCode: string) {
  (countryPolicy.resolveCompanyCountryCode as Mock).mockResolvedValue(countryCode);
  (countryPolicy.resolveClientCountryCode as Mock).mockResolvedValue(countryCode);
  (countryPolicy.resolveClientType as Mock).mockResolvedValue('COMPANY');
  (countryPolicy.resolveCompanyProfile as Mock).mockResolvedValue({});
  (companyTransport.getCompanyInvoiceTransportId as Mock).mockResolvedValue('email');
  (persistence.findOwnedDocument as Mock).mockResolvedValue(invoiceRow(documentData, 'draft'));
  mockAtomicNumbering(invoiceRow(documentData, 'sending', NUMBERED));

  const transportRegistry = new TransportRegistry();
  transportRegistry.register('email', 'Email', { send: vi.fn() });
  return runInvoiceAction('send', documentData, {}, transportRegistry);
}

describe('invoice "send" of a domestic B2B invoice under a channel mandate', () => {
  beforeEach(() => mockNeutralIssuanceContext());
  afterEach(() => {
    vi.resetAllMocks();
    vi.unstubAllEnvs();
  });

  it.each([
    ['FR', 'pdp'],
    ['IT', 'sdi'],
  ])('goes through on a demo instance for %s and names the "%s" channel', async (countryCode, channel) => {
    vi.stubEnv('DEMO_MODE', 'true');

    const result = await send(countryCode);

    expect(result.document).toMatchObject({ status: 'sending' });
    expect(result.message).toContain(`a real instance would require the "${channel}" channel`);
  });

  it.each(['FR', 'IT'])('is still refused outside demo mode for %s', async (countryCode) => {
    vi.stubEnv('DEMO_MODE', '');

    await expect(send(countryCode)).rejects.toBeInstanceOf(NotImplementedException);
  });
});
