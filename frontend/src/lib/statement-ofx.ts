// Preview mirror of the backend's OFX value reading (bank-reconciliation/parse-ofx.ts).

const NAMED_ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
}

export function decodeOfxText(value: string): string {
  return value.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (entity, name: string) => {
    if (name[0] !== "#") return NAMED_ENTITIES[name.toLowerCase()] ?? entity
    const hex = name[1].toLowerCase() === "x"
    const code = Number.parseInt(name.slice(hex ? 2 : 1), hex ? 16 : 10)
    return code <= 0x10ffff ? String.fromCodePoint(code) : entity
  })
}

export function parseOfxAmount(raw: string | null): number | null {
  if (raw === null || !/^[+-]?(\d+([.,]\d*)?|[.,]\d+)$/.test(raw)) return null
  return Number(raw.replace(",", "."))
}
