// Command line of the machine translation job (issue #688). The logic lives in `translate.ts`;
// this file only reads the catalogs and the source tree, talks to the Claude Message Batches API and
// to Hosted Weblate, and keeps its state under `.translate/` (gitignored).
//
//   node translate-run.ts plan     [--locales de,es]           contexts + cost estimate, no network
//   node translate-run.ts glossary [--locales de,es]           batch: draft each language's glossary
//   node translate-run.ts submit   [--locales de,es] [--model claude-opus-5-5] [--retry-rejected]
//   node translate-run.ts collect  <batchId>                   one status check, results when ended
//   node translate-run.ts upload   --component <slug> [--locales de,es] [--dry-run]
//
// Env: ANTHROPIC_API_KEY (glossary, submit, collect), WEBLATE_TOKEN (upload), WEBLATE_URL (default
// https://hosted.weblate.org), WEBLATE_PROJECT (default invoicerr).
//
// The API is called with `fetch` rather than the Anthropic SDK on purpose: the SDK would be a new
// dependency of the frontend package for a tool that never ships in the bundle.
//
// Upload is suggestion only: Weblate's `suggest` method, so a speaker reviews every string before it
// counts as translated. No other upload method is accepted, and no locale file is ever written here.

import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs"
import { dirname, join, relative } from "node:path"
import { fileURLToPath } from "node:url"
import {
  type Answer,
  answerOf,
  type BatchRequest,
  buildContexts,
  buildRequest,
  type Catalog,
  DEFAULT_MODEL,
  estimateCost,
  FALLBACK_MODEL,
  findUsages,
  flatten,
  type GlossaryTerm,
  glossaryOf,
  type KeyContext,
  mergeGlossaries,
  missingKeys,
  parseGlossary,
  type Reply,
  requestedKeys,
  unflatten,
  uploadable,
  validateAnswer,
  weblateLanguage,
} from "./translate.ts"

const ROOT = dirname(fileURLToPath(import.meta.url))
const LOCALES = join(ROOT, "src", "locales")
const STATE = join(ROOT, ".translate")
const API = "https://api.anthropic.com/v1/messages/batches"
const API_VERSION = "2026-10-21"
const KEYS_PER_REQUEST = 40

function arg(name: string): string | undefined {
  const index = process.argv.indexOf(`--${name}`)
  return index === -1 ? undefined : process.argv[index + 1]
}
const flag = (name: string) => process.argv.includes(`--${name}`)

function readJson<T>(path: string, fallback?: T): T {
  if (!existsSync(path)) {
    if (fallback !== undefined) return fallback
    throw new Error(`${relative(ROOT, path)} not found`)
  }
  return JSON.parse(readFileSync(path, "utf8")) as T
}

function writeJson(path: string, value: unknown): void {
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`)
}

function catalogOf(locale: string): Map<string, string> {
  return flatten(readJson<Catalog>(join(LOCALES, locale, "translation.json"), {}))
}

function targetLocales(): string[] {
  const isFolder = (name: string) => statSync(join(LOCALES, name)).isDirectory()
  const all = readdirSync(LOCALES).filter((name) => name !== "en" && isFolder(name))
  const wanted = arg("locales")?.split(",")
  if (!wanted) return all
  const unknown = wanted.filter((locale) => !all.includes(locale))
  if (unknown.length) throw new Error(`No locale folder for ${unknown.join(", ")} in src/locales`)
  return wanted
}

function languageName(locale: string): string {
  return new Intl.DisplayNames(["en"], { type: "language" }).of(locale) ?? locale
}

function sourceFiles(dir: string, out = new Map<string, string>()): Map<string, string> {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name)
    if (statSync(path).isDirectory()) {
      if (name !== "locales") sourceFiles(path, out)
    } else if (/\.tsx?$/.test(name) && !/\.spec\.tsx?$/.test(name)) {
      out.set(relative(ROOT, path), readFileSync(path, "utf8"))
    }
  }
  return out
}

function glossary(): GlossaryTerm[] {
  return readJson<GlossaryTerm[]>(join(ROOT, "translate-glossary.json"))
}

function readGlossary(path: string): Record<string, string> {
  const text = existsSync(path) ? readFileSync(path, "utf8") : undefined
  return parseGlossary(relative(ROOT, path), text, console.warn)
}

function committedGlossary(locale: string): Record<string, string> {
  return readGlossary(join(ROOT, "translate-glossaries", `${locale}.json`))
}

function localGlossary(locale: string): Record<string, string> {
  return mergeGlossaries(committedGlossary(locale), readGlossary(join(STATE, locale, "glossary.json")))
}

function chunks<T>(items: T[], size: number): T[][] {
  const out: T[][] = []
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size))
  return out
}

function plan(): void {
  const source = catalogOf("en")
  const files = sourceFiles(join(ROOT, "src"))
  const usages = findUsages(files, source.keys())
  let total = 0
  const requests: BatchRequest[] = []
  for (const locale of targetLocales()) {
    const missing = missingKeys(source, catalogOf(locale), locale)
    const contexts = buildContexts(missing, source, usages)
    writeJson(join(STATE, locale, "contexts.json"), contexts)
    total += missing.length
    for (const [n, slice] of chunks(contexts, KEYS_PER_REQUEST).entries()) {
      requests.push(requestFor(locale, slice, n, DEFAULT_MODEL))
    }
    const withUsage = contexts.filter((context) => context.usages.length).length
    console.log(`${locale}: ${missing.length} missing, ${withUsage} with a source usage`)
  }
  const cost = estimateCost(requests, DEFAULT_MODEL)
  console.log(`${total} strings in ${requests.length} requests`)
  console.log(`About $${cost.toFixed(2)} with ${DEFAULT_MODEL}`)
}

function requestFor(locale: string, contexts: KeyContext[], n: number, model: string): BatchRequest {
  return buildRequest({
    customId: `t-${locale}-${n}`,
    locale,
    languageName: languageName(locale),
    glossary: glossary(),
    localGlossary: localGlossary(locale),
    contexts,
    model,
  })
}

async function api(path: string, init?: RequestInit): Promise<Response> {
  const key = process.env.ANTHROPIC_API_KEY
  if (!key) throw new Error("ANTHROPIC_API_KEY is not set")
  const response = await fetch(`${API}${path}`, {
    ...init,
    headers: { "x-api-key": key, "anthropic-version": API_VERSION, "content-type": "application/json" },
  })
  if (!response.ok) {
    const body = await response.text()
    throw new Error(`${init?.method ?? "GET"} ${path}: ${response.status} ${body}`)
  }
  return response
}

interface BatchRecord {
  id: string
  kind: "translate" | "glossary"
  model: string
  submittedAt: string
  /** The keys each translation request asked for, by `custom_id`. */
  keys?: Record<string, string[]>
}

async function send(kind: BatchRecord["kind"], model: string, requests: BatchRequest[]): Promise<void> {
  if (!requests.length) {
    console.log("Nothing to submit")
    return
  }
  console.log(`${requests.length} requests, about $${estimateCost(requests, model).toFixed(2)} with ${model}`)
  const response = await api("", { method: "POST", body: JSON.stringify({ requests }) })
  const batch = (await response.json()) as { id: string }
  const log = readJson<BatchRecord[]>(join(STATE, "batches.json"), [])
  const keys =
    kind === "translate"
      ? Object.fromEntries(requests.map((request) => [request.custom_id, requestedKeys(request)]))
      : undefined
  log.push({ id: batch.id, kind, model, submittedAt: new Date().toISOString(), keys })
  writeJson(join(STATE, "batches.json"), log)
  // The id comes from the API response: keep only id characters before logging it.
  const safeId = String(batch.id).replaceAll(/[^\w-]/g, "")
  console.log(`Submitted ${safeId}. Check it with: node translate-run.ts collect ${safeId}`)
}

async function submit(): Promise<void> {
  const retry = flag("retry-rejected")
  const model = arg("model") ?? (retry ? FALLBACK_MODEL : DEFAULT_MODEL)
  const requests: BatchRequest[] = []
  for (const locale of targetLocales()) {
    let contexts = readJson<KeyContext[]>(join(STATE, locale, "contexts.json"))
    if (retry) {
      const rejectedList = readJson<{ key: string }[]>(join(STATE, locale, "rejected.json"), [])
      const rejected = new Set(rejectedList.map((entry) => entry.key))
      contexts = contexts.filter((context) => rejected.has(context.key))
    } else {
      const accepted = readJson<Record<string, string>>(join(STATE, locale, "accepted.json"), {})
      contexts = contexts.filter((context) => !(context.key in accepted))
    }
    for (const [n, slice] of chunks(contexts, KEYS_PER_REQUEST).entries()) {
      requests.push(requestFor(locale, slice, n, model))
    }
  }
  await send("translate", model, requests)
}

function glossaryInstructions(locale: string): string {
  return [
    "You build the terminology glossary for translating Invoicerr, an open source invoicing application,",
    `into ${languageName(locale)} (${locale}). For each English term, give the one translation business`,
    "software in that language uses for it, matching the existing translations shown when there are any.",
  ].join(" ")
}

/** Asks each language for the glossary terms its committed file lacks, showing the strings a translator already wrote
 *  that use it, so the drafted glossary follows the existing human choices. Saved to
 *  `.translate/<locale>/glossary.json`. A speaker corrects a term by adding it to
 *  `translate-glossaries/<locale>.json`, which wins over the draft. */
async function draftGlossary(): Promise<void> {
  const source = catalogOf("en")
  const terms = glossary()
  const requests: BatchRequest[] = targetLocales().flatMap((locale) => {
    const committed = committedGlossary(locale)
    const lacking = terms.filter((entry) => !committed[entry.term])
    if (!lacking.length) return []
    const target = catalogOf(locale)
    const examples = lacking.map((entry) => ({
      ...entry,
      existing: [...source]
        .filter(([key, text]) => target.get(key) && text.toLowerCase().includes(entry.term.toLowerCase()))
        .slice(0, 5)
        .map(([key, text]) => ({ english: text, translated: target.get(key) })),
    }))
    return {
      custom_id: `g-${locale}`,
      params: {
        model: DEFAULT_MODEL,
        max_tokens: 8000,
        output_config: {
          format: {
            type: "json_schema",
            schema: {
              type: "object",
              properties: {
                terms: {
                  type: "array",
                  items: {
                    type: "object",
                    properties: { term: { type: "string" }, translation: { type: "string" } },
                    required: ["term", "translation"],
                    additionalProperties: false,
                  },
                },
              },
              required: ["terms"],
              additionalProperties: false,
            },
          },
        },
        system: glossaryInstructions(locale),
        messages: [{ role: "user", content: JSON.stringify(examples, null, 1) }],
      },
    }
  })
  await send("glossary", DEFAULT_MODEL, requests)
}

interface ResultLine {
  custom_id: string
  result: {
    type: "succeeded" | "errored" | "canceled" | "expired"
    message?: Reply & { usage: { input_tokens: number; output_tokens: number } }
    error?: unknown
  }
}

async function collect(id: string | undefined): Promise<void> {
  if (!id) throw new Error("Usage: node translate-run.ts collect <batchId>")
  const record = readJson<BatchRecord[]>(join(STATE, "batches.json"), []).find((batch) => batch.id === id)
  if (!record) throw new Error(`${id} is not in .translate/batches.json`)
  // From here on, use the id stored in batches.json rather than the raw command-line argument.
  const batchId = record.id
  const status = await api(`/${batchId}`)
  const batch = (await status.json()) as { processing_status: string; request_counts: unknown }
  if (batch.processing_status !== "ended") {
    // API response data: strip control characters (CR and LF included) before logging.
    const summary = `${batchId}: ${batch.processing_status} ${JSON.stringify(batch.request_counts)}`
    console.log(summary.replaceAll(/\p{Cc}/gu, ""))
    return
  }
  const results = await api(`/${batchId}/results`)
  const body = await results.text()
  let input = 0
  let output = 0
  for (const raw of body.split("\n").filter(Boolean)) {
    const line = JSON.parse(raw) as ResultLine
    const locale = line.custom_id.replace(/^[tg]-/, "").replace(/-\d+$/, "")
    const message = line.result.message
    if (line.result.type !== "succeeded" || !message) {
      console.log(`${line.custom_id}: ${line.result.type}`, line.result.error ?? "")
      continue
    }
    input += message.usage.input_tokens
    output += message.usage.output_tokens
    // API response data: strip control characters (CR and LF included) before logging.
    const unfinished = `${line.custom_id}: stop_reason ${message.stop_reason}`.replaceAll(/\p{Cc}/gu, "")
    if (record.kind === "glossary") {
      const drafted = glossaryOf(message)
      if (!drafted) {
        console.log(`${unfinished}, no glossary written`)
        continue
      }
      writeJson(join(STATE, locale, "glossary.json"), drafted)
      console.log(`${locale}: glossary drafted, review it in translate-glossaries/${locale}.json`)
      continue
    }
    if (message.stop_reason !== "end_turn") console.log(`${unfinished}, its keys are rejected`)
    const answer = answerOf(message)
    // A batch submitted before the keys were recorded can only be checked against what came back.
    mergeTranslations(locale, record.keys?.[line.custom_id] ?? answer.map((item) => item.key), answer)
  }
  console.log(`Usage: ${input} input and ${output} output tokens with ${record.model}`)
}

function mergeTranslations(locale: string, keys: string[], answer: Answer): void {
  const contexts = readJson<KeyContext[]>(join(STATE, locale, "contexts.json"))
  const asked = new Set(keys)
  // A request covered a slice of the contexts: validate against the keys that slice asked for.
  const slice = contexts.filter((context) => asked.has(context.key))
  const { accepted, rejected } = validateAnswer(slice, answer)
  const acceptedPath = join(STATE, locale, "accepted.json")
  const rejectedPath = join(STATE, locale, "rejected.json")
  const previousAccepted = readJson<Record<string, string>>(acceptedPath, {})
  const allAccepted = { ...previousAccepted, ...Object.fromEntries(accepted) }
  const previous = readJson<{ key: string; problems: string[] }[]>(rejectedPath, [])
  const allRejected = [...previous.filter((r) => !asked.has(r.key)), ...rejected]
  writeJson(acceptedPath, allAccepted)
  writeJson(rejectedPath, allRejected)
  console.log(`${locale}: ${accepted.size} accepted, ${rejected.length} rejected`)
}

async function upload(): Promise<void> {
  const component = arg("component") ?? process.env.WEBLATE_COMPONENT
  if (!component) throw new Error("--component <slug> (or WEBLATE_COMPONENT) is required")
  const method = arg("method") ?? "suggest"
  if (method !== "suggest") {
    throw new Error("Only --method suggest is allowed: every string goes through review")
  }
  const base = process.env.WEBLATE_URL ?? "https://hosted.weblate.org"
  const project = process.env.WEBLATE_PROJECT ?? "invoicerr"
  const dryRun = flag("dry-run")
  const token = process.env.WEBLATE_TOKEN
  if (!dryRun && !token) throw new Error("WEBLATE_TOKEN is not set")
  for (const locale of targetLocales()) {
    const acceptedFile = readJson<Record<string, string>>(join(STATE, locale, "accepted.json"), {})
    const accepted = new Map(Object.entries(acceptedFile))
    const strings = uploadable(accepted, catalogOf(locale))
    if (!strings.size) continue
    const file = join(STATE, locale, "upload.json")
    writeJson(file, unflatten(strings))
    const url = `${base}/api/translations/${project}/${component}/${weblateLanguage(locale)}/file/`
    if (dryRun) {
      console.log(`${locale}: would suggest ${strings.size} strings to ${url} (${relative(ROOT, file)})`)
      continue
    }
    const form = new FormData()
    form.set("method", method)
    form.set("file", new Blob([readFileSync(file, "utf8")], { type: "application/json" }), "translation.json")
    const headers = { Authorization: `Token ${token}` }
    const response = await fetch(url, { method: "POST", headers, body: form })
    console.log(`${locale}: ${response.status} ${await response.text()}`)
  }
}

const commands: Record<string, () => void | Promise<void>> = {
  plan,
  glossary: draftGlossary,
  submit,
  collect: () => collect(process.argv[3]),
  upload,
}

const command = commands[process.argv[2] ?? ""]
if (!command) {
  console.error(`Usage: node translate-run.ts <${Object.keys(commands).join("|")}> [options]`)
  process.exit(1)
}
await command()
