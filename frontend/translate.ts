// Pure building blocks of the machine translation job (issue #688): which keys a locale is missing,
// the UI context each key is sent with, the batch request for the model, and the checks a returned
// string must pass before it may be offered to Weblate as a suggestion. No network and no file
// writes here: `translate-run.ts` does those, so everything below is unit tested in
// `translate.spec.ts`.
//
// The job never writes a locale file. Its output goes to Hosted Weblate as suggestions only, where
// a speaker accepts or rewrites it, and Weblate's own commit brings it into the repository.

export type Catalog = { [key: string]: string | Catalog }

/** i18next plural suffixes (`count` keys): `item_one`, `item_other`, `item_few`... */
const PLURAL_CATEGORIES = ["zero", "one", "two", "few", "many", "other"] as const
const PLURAL_SUFFIX = new RegExp(`_(${PLURAL_CATEGORIES.join("|")})$`)

export function flatten(catalog: Catalog, prefix = ""): Map<string, string> {
  const out = new Map<string, string>()
  for (const [key, value] of Object.entries(catalog)) {
    const path = prefix ? `${prefix}.${key}` : key
    if (typeof value === "string") out.set(path, value)
    else for (const [k, v] of flatten(value, path)) out.set(k, v)
  }
  return out
}

/** Rebuilds the nested shape `translation.json` uses, from dotted keys. */
export function unflatten(entries: Iterable<[string, string]>): Catalog {
  const root: Catalog = {}
  for (const [key, value] of entries) {
    const parts = key.split(".")
    let node = root
    for (const part of parts.slice(0, -1)) {
      const next = node[part]
      if (typeof next === "string") throw new Error(`Key ${key} collides with the string at ${part}`)
      node[part] = next ?? {}
      node = node[part] as Catalog
    }
    node[parts.at(-1) as string] = value
  }
  return root
}

/** `item_one` -> `item`; null for a key that is not a plural form. */
export function pluralBase(key: string): string | null {
  return PLURAL_SUFFIX.test(key) ? key.replace(PLURAL_SUFFIX, "") : null
}

/** The plural forms a language needs, from the runtime's CLDR data (`ar` needs six, `ja` one). */
export function pluralForms(locale: string): string[] {
  const categories = new Intl.PluralRules(locale).resolvedOptions().pluralCategories as string[]
  return PLURAL_CATEGORIES.filter((category) => categories.includes(category))
}

/**
 * Everything in a string that must come back unchanged: i18next interpolations (`{{count}}`,
 * `{{value, number}}` counted by name), nesting (`$t(other.key)`) and the numbered or named tags a
 * `<Trans>` component fills in (`<0>`, `</strong>`). Sorted, so two strings compare as multisets.
 */
export function placeholders(text: string): string[] {
  const found: string[] = []
  for (const match of text.matchAll(/\{\{([^}]*)\}\}/g)) {
    // The name is the first token: `{{ count, number }}` -> `count`.
    const name = match[1].trim().split(/[\s,]/)[0]
    if (name) found.push(`{{${name}}}`)
  }
  for (const match of text.matchAll(/\$t\(([^)]+)\)/g)) found.push(`$t(${match[1]})`)
  for (const match of text.matchAll(/<\/?[a-zA-Z0-9]+\s*\/?>/g)) found.push(match[0].replace(/\s/g, ""))
  // Code-unit order, not locale order: only a stable order matters here, and it must not
  // depend on the runtime's collation.
  return found.sort((a, b) => {
    if (a === b) return 0
    return a < b ? -1 : 1
  })
}

/**
 * The target keys a locale lacks. A plain key is missing when absent or empty. A plural group is
 * expanded to the forms the TARGET language needs (Polish has `few` and `many`, English has not),
 * and each absent form is missing on its own.
 */
export function missingKeys(
  source: Map<string, string>,
  target: Map<string, string>,
  locale: string,
): string[] {
  const missing: string[] = []
  const forms = pluralForms(locale)
  const seenBases = new Set<string>()
  for (const key of source.keys()) {
    const base = pluralBase(key)
    if (base === null) {
      if (!target.get(key)?.trim()) missing.push(key)
      continue
    }
    if (seenBases.has(base)) continue
    seenBases.add(base)
    for (const form of forms) {
      const formKey = `${base}_${form}`
      if (!target.get(formKey)?.trim()) missing.push(formKey)
    }
  }
  return missing
}

/** The English text a target key is translated from: the key itself, or for a plural form the
 *  English `_other` (and `_one`, so the model sees both). */
export function sourceFor(key: string, source: Map<string, string>): string {
  const own = source.get(key)
  if (own !== undefined) return own
  const base = pluralBase(key)
  if (base === null) throw new Error(`No English source for ${key}`)
  const other = source.get(`${base}_other`) ?? ""
  const one = source.get(`${base}_one`)
  return one ? `one: ${one} | other: ${other}` : other
}

export interface Usage {
  file: string
  line: number
  snippet: string
}

/** Elements where a long string breaks the layout. Matched on the usage line and the two above. */
const TIGHT_ELEMENTS = /<(Button|TableHead|th|Badge|TabsTrigger|DropdownMenuItem|SelectItem|Label)\b/

/**
 * Where each key is rendered, from a scan of the source files: every string literal equal to a
 * catalog key (or to the base of a plural group, which is what `t()` receives) is a usage.
 */
export function findUsages(files: Map<string, string>, keys: Iterable<string>): Map<string, Usage[]> {
  const wanted = new Set<string>()
  for (const key of keys) wanted.add(pluralBase(key) ?? key)
  const usages = new Map<string, Usage[]>()
  for (const [file, content] of files) {
    const lines = content.split("\n")
    for (let index = 0; index < lines.length; index++) {
      for (const match of lines[index].matchAll(/["'`]([a-zA-Z0-9_.-]+)["'`]/g)) {
        if (!wanted.has(match[1])) continue
        const start = Math.max(0, index - 2)
        const end = index + 1
        const snippet = lines.slice(start, end).join("\n").trim()
        const list = usages.get(match[1]) ?? []
        list.push({ file, line: end, snippet })
        usages.set(match[1], list)
      }
    }
  }
  return usages
}

/** `src/pages/(app)/settings/_components/branding.settings.tsx` -> `settings / branding`. */
export function screenOf(file: string): string {
  const parts = file
    .replace(/^.*?src\//, "")
    .replace(/\.(spec\.)?tsx?$/, "")
    .split("/")
    .filter((part) => part !== "pages" && part !== "(app)" && !part.startsWith("_") && part !== "index")
    .map((part) => part.replace(/\.settings$/, "").replace(/^-?\[(.+)\]$/, ":$1"))
  return parts.join(" / ") || file
}

export interface KeyContext {
  key: string
  source: string
  screens: string[]
  usages: Usage[]
  neighbours: { key: string; source: string }[]
  placeholders: string[]
  /** Set when the string sits in a button, table header, badge or tab. */
  maxLength: number | null
}

const NEIGHBOURS = 3
const MAX_USAGES = 3

export function buildContexts(
  keys: string[],
  source: Map<string, string>,
  usages: Map<string, Usage[]>,
): KeyContext[] {
  const ordered = [...source.keys()]
  return keys.map((key) => {
    const text = sourceFor(key, source)
    const lookup = pluralBase(key) ?? key
    const found = usages.get(lookup) ?? []
    const prefix = lookup.split(".").slice(0, -1).join(".")
    const anchor = ordered.indexOf(source.has(key) ? key : `${lookup}_other`)
    const neighbours = ordered
      .slice(Math.max(0, anchor - NEIGHBOURS), anchor + NEIGHBOURS + 1)
      .filter((other) => other !== key && other.startsWith(prefix))
      .map((other) => ({ key: other, source: source.get(other) ?? "" }))
    const tight = found.some((usage) => TIGHT_ELEMENTS.test(usage.snippet))
    const english = source.get(key) ?? source.get(`${lookup}_other`) ?? text
    return {
      key,
      source: text,
      screens: [...new Set(found.map((usage) => screenOf(usage.file)))],
      usages: found.slice(0, MAX_USAGES),
      neighbours,
      placeholders: placeholders(english),
      maxLength: tight ? Math.max(12, Math.ceil(english.length * 1.5)) : null,
    }
  })
}

export interface GlossaryTerm {
  term: string
  definition: string
  note?: string
}

/** Problems with one returned string; empty when it may be offered to Weblate. */
export function validateString(context: KeyContext, text: string): string[] {
  const problems: string[] = []
  if (!text.trim()) problems.push("empty")
  const want = context.placeholders.join(" ")
  const got = placeholders(text).join(" ")
  if (want !== got) problems.push(`placeholders differ: expected [${want}], got [${got}]`)
  if (context.maxLength !== null && text.length > context.maxLength) {
    problems.push(`too long for its element: ${text.length} > ${context.maxLength}`)
  }
  return problems
}

export interface ValidatedBatch {
  accepted: Map<string, string>
  rejected: { key: string; problems: string[] }[]
}

/** Checks a whole model answer: no key missing, none added, each string valid. */
export type Answer = { key: string; text: string }[]

export function validateAnswer(contexts: KeyContext[], answer: Answer): ValidatedBatch {
  const accepted = new Map<string, string>()
  const rejected: { key: string; problems: string[] }[] = []
  const byKey = new Map(contexts.map((context) => [context.key, context]))
  const returned = new Map<string, string>()
  for (const item of answer) {
    if (!byKey.has(item.key)) rejected.push({ key: item.key, problems: ["not requested"] })
    else if (returned.has(item.key)) rejected.push({ key: item.key, problems: ["returned twice"] })
    else returned.set(item.key, item.text)
  }
  for (const context of contexts) {
    const text = returned.get(context.key)
    if (text === undefined) {
      rejected.push({ key: context.key, problems: ["missing from the answer"] })
      continue
    }
    const problems = validateString(context, text)
    if (problems.length) rejected.push({ key: context.key, problems })
    else accepted.set(context.key, text)
  }
  return { accepted, rejected }
}

export const DEFAULT_MODEL = "claude-sonnet-5-5"
export const FALLBACK_MODEL = "claude-opus-5-5"

/** Per million tokens, Message Batches price (half the standard one). */
export const BATCH_PRICES: Record<string, { input: number; output: number }> = {
  "claude-sonnet-5-5": { input: 1, output: 5 },
  "claude-opus-5-5": { input: 2, output: 10 },
}

const ANSWER_SCHEMA = {
  type: "object",
  properties: {
    translations: {
      type: "array",
      items: {
        type: "object",
        properties: { key: { type: "string" }, text: { type: "string" } },
        required: ["key", "text"],
        additionalProperties: false,
      },
    },
  },
  required: ["translations"],
  additionalProperties: false,
}

const INSTRUCTIONS = `You translate the user interface of Invoicerr, an open source invoicing application for freelancers and small companies (quotes, invoices, credit notes, e-invoicing, payments, VAT).

You receive a list of interface strings, each with its English source, the screens and source lines that render it, neighbouring strings and its placeholders. Return one translation per requested key, in the target language, as a native speaker would write it for that exact place in the interface:
- Translate the meaning in its context, never word for word. A button label is a short imperative, a table header a noun, a help text a full sentence.
- Keep every placeholder exactly as written: {{name}} interpolations, $t(...) references and <0>/<strong> tags, the same number of times. Never translate what is inside them.
- Use the glossary for every domain term it lists, so a term reads the same on every screen.
- Respect maxLength when it is given: the string sits in a button, header, badge or tab.
- For a key ending in _zero, _one, _two, _few, _many or _other, write the plural form the target language uses for that CLDR category.
- Use the formal register the language uses in business software, and the target language's typography (quotes, spaces before punctuation).
- Return every requested key once, and no other key.`

/** One glossary file: empty when absent, and empty with a warning naming it when it is not valid. */
export function parseGlossary(
  path: string,
  text: string | undefined,
  warn: (message: string) => void,
): Record<string, string> {
  if (text === undefined) return {}
  try {
    const parsed: unknown = JSON.parse(text)
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return parsed as Record<string, string>
    }
    warn(`${path}: not a JSON object, ignored`)
  } catch (error) {
    warn(`${path}: invalid JSON, ignored (${(error as Error).message})`)
  }
  return {}
}

/** The committed glossary wins; a drafted one only fills the terms it lacks. */
export function mergeGlossaries(
  committed: Record<string, string>,
  drafted: Record<string, string>,
): Record<string, string> {
  return { ...drafted, ...committed }
}

export interface BatchRequest {
  custom_id: string
  params: Record<string, unknown>
}

/** One Message Batches request: a slice of a locale's missing keys, answered as structured JSON. */
export function buildRequest(options: {
  customId: string
  locale: string
  languageName: string
  glossary: GlossaryTerm[]
  localGlossary: Record<string, string>
  contexts: KeyContext[]
  model: string
}): BatchRequest {
  const glossary = options.glossary.map((entry) => ({
    term: entry.term,
    definition: entry.definition,
    note: entry.note,
    translation: options.localGlossary[entry.term],
  }))
  const language = `${options.languageName} (${options.locale})`
  return {
    custom_id: options.customId,
    params: {
      model: options.model,
      max_tokens: 16000,
      output_config: { effort: "medium", format: { type: "json_schema", schema: ANSWER_SCHEMA } },
      system: [
        { type: "text", text: INSTRUCTIONS },
        {
          type: "text",
          text: `Target language: ${language}\nGlossary:\n${JSON.stringify(glossary, null, 1)}`,
          cache_control: { type: "ephemeral" },
        },
      ],
      messages: [{ role: "user", content: JSON.stringify({ strings: options.contexts }, null, 1) }],
    },
  }
}

/** The keys a translation request asked for, read back from its payload. */
export function requestedKeys(request: BatchRequest): string[] {
  const { messages } = request.params as { messages: { content: string }[] }
  const { strings } = JSON.parse(messages[0].content) as { strings: KeyContext[] }
  return strings.map((context) => context.key)
}

export interface Reply {
  stop_reason?: string
  content: { type: string; text?: string }[]
}

/** The text of a finished reply; null when it was cut short, refused or empty, so it is never parsed. */
function finishedText(reply: Reply): string | null {
  if (reply.stop_reason !== "end_turn") return null
  return reply.content.find((block) => block.type === "text")?.text || null
}

/** The strings a reply holds. An unfinished one holds none, so all its keys are rejected. */
export function answerOf(reply: Reply): Answer {
  const text = finishedText(reply)
  return text ? (JSON.parse(text) as { translations: Answer }).translations : []
}

/** The glossary a reply drafted; null for an unfinished one, which must not be written. */
export function glossaryOf(reply: Reply): Record<string, string> | null {
  const text = finishedText(reply)
  if (!text) return null
  const { terms } = JSON.parse(text) as { terms: { term: string; translation: string }[] }
  return Object.fromEntries(terms.map((entry) => [entry.term, entry.translation]))
}

/** A rough cost before submitting: four characters per token, output about the size of the input
 *  strings. Good enough to decide; `collect` prints the real usage. */
export function estimateCost(requests: BatchRequest[], model: string): number {
  const price = BATCH_PRICES[model] ?? BATCH_PRICES[DEFAULT_MODEL]
  let inputChars = 0
  let outputChars = 0
  for (const request of requests) {
    const params = request.params as { system: { text: string }[]; messages: { content: string }[] }
    inputChars += params.system.reduce((sum, block) => sum + block.text.length, 0)
    inputChars += params.messages[0].content.length
    outputChars += params.messages[0].content.length / 6
  }
  return (inputChars / 4 / 1e6) * price.input + (outputChars / 4 / 1e6) * price.output
}

/** Weblate names locales with an underscore (`pt_BR`, `zh_Hans`). */
export function weblateLanguage(locale: string): string {
  return locale.replaceAll("-", "_")
}

/**
 * What may be uploaded for a locale: accepted strings for keys the catalog still lacks, re-checked
 * against the catalog at upload time, so a string a translator filled since the job ran is never
 * touched.
 */
export function uploadable(accepted: Map<string, string>, target: Map<string, string>): Map<string, string> {
  const out = new Map<string, string>()
  for (const [key, text] of accepted) if (!target.get(key)?.trim()) out.set(key, text)
  return out
}
