/** Trims a string and returns `undefined` when nothing is left: a blank value means "not set". */
export function trimToUndefined(value: string | null | undefined): string | undefined {
  const trimmed = (value ?? '').trim();
  return trimmed.length > 0 ? trimmed : undefined;
}
