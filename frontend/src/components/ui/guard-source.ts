// Source-text helpers shared by the text-based guards (field-help.guard.ts, prose-help.guard.ts).

/** The 1-based line of `index` in `source`. */
export function lineOf(source: string, index: number): number {
  return source.slice(0, index).split("\n").length
}

/** The index just past the `>` closing the JSX opening tag that starts at `start`; a `>` inside a
 *  `{...}` prop expression does not count. `source.length` when the tag never closes. */
export function openingTagEnd(source: string, start: number): number {
  let depth = 0
  for (let i = start; i < source.length; i++) {
    const char = source[i]
    if (char === "{") depth++
    else if (char === "}") depth--
    else if (char === ">" && depth === 0) return i + 1
  }
  return source.length
}
