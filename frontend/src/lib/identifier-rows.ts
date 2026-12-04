export interface IdentifierRow {
  scheme: string
  value: string
}

/**
 * Adds a blank row for every newly required scheme and prunes only the EMPTY rows of schemes no
 * longer required. A filled row is always kept: on submit, a scheme missing from the payload is
 * deleted server-side, so dropping it here would silently erase a saved identifier.
 */
export function syncIdentifierRows(
  current: IdentifierRow[],
  requiredSchemes: ReadonlySet<string>,
): { rows: IdentifierRow[]; changed: boolean } {
  const present = new Set(current.map((row) => row.scheme))
  const added = [...requiredSchemes].filter((scheme) => !present.has(scheme))
  const kept = current.filter(
    (row) => !row.scheme || requiredSchemes.has(row.scheme) || row.value.trim() !== "",
  )
  const changed = added.length > 0 || kept.length !== current.length
  return { rows: [...kept, ...added.map((scheme) => ({ scheme, value: "" }))], changed }
}

/** Filled rows whose scheme the current requirements no longer name, with their form index. */
export function identifiersOnFile(
  rows: IdentifierRow[],
  requiredSchemes: ReadonlySet<string>,
): (IdentifierRow & { index: number })[] {
  return rows
    .map((row, index) => ({ ...row, index }))
    .filter((row) => row.value.trim() !== "" && !requiredSchemes.has(row.scheme))
}

/** The rows without the one at `index`: an identifier the user removed on purpose. */
export function withoutIdentifierAt(rows: IdentifierRow[], index: number): IdentifierRow[] {
  return rows.filter((_, i) => i !== index)
}

/**
 * A same-origin, best-effort echo of the server's own identifier pattern gate, for one value. VAT is
 * exempt (validated by its own checksum), an empty value is the required check's business, and a value
 * equal to the one already on file is grandfathered so an old record stays editable. A pattern that is
 * not a valid RegExp never blocks the user.
 */
export function identifierFailsPattern(
  req: { scheme: string; pattern?: string },
  value: string | undefined,
  originals: ReadonlyMap<string, string>,
): boolean {
  if (!req.pattern || req.scheme === "VAT") return false
  if (!value || value.trim() === "") return false
  if (value === originals.get(req.scheme)) return false
  try {
    return !new RegExp(req.pattern).test(value)
  } catch {
    return false
  }
}
