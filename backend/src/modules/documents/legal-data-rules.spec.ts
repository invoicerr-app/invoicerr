/**
 * The README rules that live in the SHIPPED legal data, pinned so that a data edit which breaks one
 * turns CI red by itself. Every value below is read from the real catalogs
 * (`countries/data/fr.json` through their registries), never from a fixture: a fixture keeps
 * passing while the shipped rule has silently changed, which is exactly the failure this file
 * exists to catch.
 */
import { resolvePaymentTerms } from '@/modules/company/payment-terms/resolve-payment-terms';

import { defaultRetentionCatalog } from './archive/retention/registry';
import { buildInvoiceDescriptor } from './descriptors/invoice.descriptor';
import { fallbackPaymentTermFor, paymentTermsCapFor } from './payment-terms/registry';

describe('payment terms, France', () => {
  it('caps an agreed term at 60 days net, or 45 days end of month', () => {
    expect(paymentTermsCapFor('FR')).toMatchObject({ maxNetDays: 60, maxEndOfMonthDays: 45 });
  });

  it('defaults a new invoice to 30 days net when nothing was agreed', () => {
    expect(fallbackPaymentTermFor('FR')).toMatchObject({
      days: 30,
      basis: 'maximumWhenNotAgreed',
    });
    expect(resolvePaymentTerms({ countryCode: 'FR' }).countryInvoiceFallback).toEqual({
      days: 30,
      mode: 'net',
    });
  });

  it('flags a term past the cap, and not one at it', () => {
    const netAtCap = resolvePaymentTerms({ countryCode: 'FR', invoiceDueDays: 60 });
    const netOverCap = resolvePaymentTerms({ countryCode: 'FR', invoiceDueDays: 61 });
    const eomAtCap = resolvePaymentTerms({
      countryCode: 'FR',
      invoiceDueDays: 45,
      invoiceDueMode: 'endOfMonth',
    });
    const eomOverCap = resolvePaymentTerms({
      countryCode: 'FR',
      invoiceDueDays: 46,
      invoiceDueMode: 'endOfMonth',
    });

    expect(netAtCap.exceedsCap.invoice).toBe(false);
    expect(netOverCap.exceedsCap.invoice).toBe(true);
    expect(eomAtCap.exceedsCap.invoice).toBe(false);
    expect(eomOverCap.exceedsCap.invoice).toBe(true);
  });
});

describe('retention, France', () => {
  it('keeps an invoice six years for the tax authority, counted from its issue date', () => {
    expect(defaultRetentionCatalog.fileFor('FR')?.rules).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ years: 6, origin: 'issueDate', legalRef: 'LPF art. L102 B' }),
      ]),
    );
  });

  it('keeps it ten years as an accounting record, counted to the financial year end', () => {
    expect(defaultRetentionCatalog.fileFor('FR')?.rules).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          years: 10,
          origin: 'fiscalYearEndUnknownSafe',
          legalRef: 'C. com. art. L123-22',
        }),
      ]),
    );
  });
});

describe('an issued invoice is corrected, never deleted', () => {
  const invoice = buildInvoiceDescriptor();
  const action = (id: string) => invoice.actions.find((candidate) => candidate.id === id);

  it('offers delete on a draft only', () => {
    expect(action('delete')?.availableWhen).toEqual(['draft']);
  });

  it('offers cancel once the invoice left the draft, so a correction has a route', () => {
    expect(action('cancel')?.availableWhen).toEqual(['sent', 'send_failed']);
  });
});
