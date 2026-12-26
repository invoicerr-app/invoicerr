/** The `addressFormat` section of a country file: what an address in that country has to look like. */
export interface CountryAddressFormatFile {
  countryCode: string;
  postalCode: { pattern: string; example: string };
  /** The codes a state may take; the frontend names them in `lib/reference/subdivisions.json`. */
  subdivisions: string[];
}

export function assertValidAddressFormat(section: CountryAddressFormatFile, context: string): void {
  const { pattern, example } = section.postalCode ?? {};
  if (!pattern?.startsWith('^') || !pattern.endsWith('$') || !example?.trim()) {
    throw new Error(`${context}: "postalCode" needs an anchored "pattern" and an "example".`);
  }
  const rule = new RegExp(pattern);
  if (!example.split(',').every((value) => rule.test(value.trim()))) {
    throw new Error(`${context}: an "example" does not match "pattern".`);
  }
  if (!Array.isArray(section.subdivisions) || section.subdivisions.length === 0) {
    throw new Error(`${context}: "subdivisions" must be a non-empty array.`);
  }
}
