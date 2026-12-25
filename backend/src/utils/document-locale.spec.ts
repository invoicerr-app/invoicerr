import { formatDocumentDate, InvalidDocumentLocaleError, normalizeDocumentLocale } from './document-locale';
import { formatAmount, formatMinor } from './financial';

describe('normalizeDocumentLocale', () => {
  it('leaves an absent value untouched and clears a blank one', () => {
    expect(normalizeDocumentLocale(undefined)).toBeUndefined();
    expect(normalizeDocumentLocale(null)).toBeNull();
    expect(normalizeDocumentLocale('  ')).toBeNull();
  });

  it('returns a language and region tag in its canonical case', () => {
    expect(normalizeDocumentLocale('en-US')).toBe('en-US');
    expect(normalizeDocumentLocale('en-us')).toBe('en-US');
    expect(normalizeDocumentLocale(' de-DE ')).toBe('de-DE');
  });

  it.each(['en', 'english', 'en_US', 'not a locale', 'x-US'])('refuses %j', (value) => {
    expect(() => normalizeDocumentLocale(value)).toThrow(InvalidDocumentLocaleError);
  });
});

describe('formatDocumentDate', () => {
  it('writes a calendar date the way en-US does', () => {
    expect(formatDocumentDate('2026-12-10', 'en-US')).toBe('12/10/2026');
    expect(formatDocumentDate('2026-01-02T00:00:00.000Z', 'en-US')).toBe('01/02/2026');
  });

  it('writes the same date the way de-DE does', () => {
    expect(formatDocumentDate('2026-12-10', 'de-DE')).toBe('10.12.2026');
  });

  it('returns the value unchanged without a locale', () => {
    expect(formatDocumentDate('2026-12-10', null)).toBe('2026-12-10');
    expect(formatDocumentDate('2026-12-10')).toBe('2026-12-10');
  });

  it('drops the time part of a stored timestamp without a locale', () => {
    expect(formatDocumentDate('2026-10-31T00:00:00.000Z', null)).toBe('2026-10-31');
  });

  it('returns a value that is not a calendar date unchanged', () => {
    expect(formatDocumentDate('next week', 'en-US')).toBe('next week');
    expect(formatDocumentDate('2026-02-30', 'en-US')).toBe('2026-02-30');
  });
});

describe('formatMinor with a locale', () => {
  it('groups thousands and uses a decimal point in en-US', () => {
    expect(formatMinor(123456789, 'USD', 'en-US')).toBe('1,234,567.89 USD');
    expect(formatAmount(1234.5, 'USD', 'en-US')).toBe('1,234.50');
  });

  it('keeps the currency decimal count', () => {
    expect(formatMinor(123456, 'JPY', 'en-US')).toBe('123,456 JPY');
  });

  it('follows the locale, not the currency', () => {
    expect(formatMinor(123456, 'EUR', 'de-DE')).toBe('1.234,56 EUR');
  });

  it('keeps the plain form without a locale', () => {
    expect(formatMinor(123456, 'USD')).toBe('1234.56 USD');
    expect(formatMinor(123456, 'USD', null)).toBe('1234.56 USD');
    expect(formatAmount(1234.5, 'USD')).toBe('1234.50');
  });
});
