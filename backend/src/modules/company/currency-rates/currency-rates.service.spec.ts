import { vi } from 'vitest';

import { CurrencyRatesService } from './currency-rates.service';
import * as store from './currency-rates.store';

vi.mock('./currency-rates.store');

describe('CurrencyRatesService.create', () => {
  afterEach(() => vi.resetAllMocks());

  const rate = (from: string, to: string) =>
    ({ from, to, companyId: 'company-1' }) as Parameters<CurrencyRatesService['create']>[0];

  it('refuses a code ISO 4217 never had, on either side', async () => {
    const service = new CurrencyRatesService();

    await expect(service.create(rate('BTC', 'EUR'))).rejects.toThrow('"BTC" is not a currency in force');
    await expect(service.create(rate('EUR', 'BTC'))).rejects.toThrow('"BTC" is not a currency in force');
    expect(store.createCurrencyRate).not.toHaveBeenCalled();
  });

  it('stores a rate with a withdrawn code on either side', async () => {
    const service = new CurrencyRatesService();

    await service.create(rate('EUR', 'BGN'));
    await service.create(rate('HRK', 'EUR'));

    expect(store.createCurrencyRate).toHaveBeenCalledTimes(2);
  });

  it('stores a rate between two currencies in force', async () => {
    await new CurrencyRatesService().create(rate('EUR', 'USD'));

    expect(store.createCurrencyRate).toHaveBeenCalledTimes(1);
  });
});
