import { assertCompanyCurrencies } from './company.service';

type Picked = Parameters<typeof assertCompanyCurrencies>[0];

const capital = (currency: string) =>
  ({ companyLaw: { values: { capital: { amount: 1000, currency } } } }) as unknown as Picked;

describe('assertCompanyCurrencies', () => {
  const stored = { currency: 'EUR', referenceCurrency: null, companyLaw: null };

  it('refuses a retired reference currency and a retired share capital currency', () => {
    expect(() => assertCompanyCurrencies({ referenceCurrency: 'HRK' } as Picked, stored)).toThrow(
      '"HRK" is not a currency in force',
    );
    expect(() => assertCompanyCurrencies(capital('HRK'), stored)).toThrow('"HRK" is not a currency in force');
  });

  it('keeps the values the company already stores', () => {
    const retired = { currency: 'HRK', referenceCurrency: 'HRK', companyLaw: capital('HRK').companyLaw };

    expect(() =>
      assertCompanyCurrencies(
        { ...capital('HRK'), currency: 'HRK', referenceCurrency: 'HRK' } as Picked,
        retired,
      ),
    ).not.toThrow();
  });
});
