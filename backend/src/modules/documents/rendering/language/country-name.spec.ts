import { countryNameIn } from './country-name';

describe('countryNameIn', () => {
  it.each([
    ['en', 'US', 'États-Unis', 'United States'],
    ['de', 'DE', 'Allemagne', 'Deutschland'],
    ['it', 'IT', 'Italie', 'Italia'],
    ['pl', 'PL', 'Pologne', 'Polska'],
    ['fr', 'DE', 'Germany', 'Allemagne'],
    ['pt', 'DE', 'Germany', 'Alemanha'],
  ] as const)('in %s, names %s however it was typed', (language, countryCode, country, expected) => {
    expect(countryNameIn(language, { country, countryCode })).toBe(expected);
  });

  it('reads the country from its name when no code is stored', () => {
    expect(countryNameIn('en', { country: 'Allemagne', countryCode: null })).toBe('Germany');
  });

  it.each([null, 'ZZZZ', 'QX'])('keeps the text on file when the code is %s', (countryCode) => {
    expect(countryNameIn('en', { country: 'Sampleland', countryCode })).toBe('Sampleland');
  });

  it('returns nothing for a party with no country', () => {
    expect(countryNameIn('en', { country: null, countryCode: null })).toBeNull();
  });
});
