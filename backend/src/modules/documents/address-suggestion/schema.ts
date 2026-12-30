/** The `addressSuggestion` section of a country file: how to tidy what a geocoder answers there. */
export interface CountryAddressSuggestionFile {
  countryCode: string;
  /** Matches what a geocoder appends to a city's name for one of its districts; removed from the city. */
  cityDistrictSuffix: string;
}

export function assertValidAddressSuggestion(section: CountryAddressSuggestionFile, context: string): void {
  const { cityDistrictSuffix } = section;
  if (!cityDistrictSuffix?.endsWith('$')) {
    throw new Error(`${context}: "cityDistrictSuffix" must be a pattern anchored at the end.`);
  }
  if (new RegExp(cityDistrictSuffix).test('')) {
    throw new Error(`${context}: "cityDistrictSuffix" must not match an empty string.`);
  }
}
