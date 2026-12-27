import { readdirSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { describe, expect, it } from "vitest"
import {
  answerOf,
  buildContexts,
  buildRequest,
  DEFAULT_MODEL,
  estimateCost,
  findUsages,
  flatten,
  glossaryOf,
  mergeGlossaries,
  missingKeys,
  parseGlossary,
  placeholders,
  pluralBase,
  pluralForms,
  requestedKeys,
  screenOf,
  sourceFor,
  unflatten,
  uploadable,
  validateAnswer,
  validateString,
  weblateLanguage,
} from "./translate.ts"

const SETTINGS_FILE = "src/pages/(app)/settings/_components/branding.settings.tsx"

const source = flatten({
  settings: {
    title: "Branding",
    save: "Save",
    hint: "Shown on {{count}} documents",
  },
  invoices: { items_one: "{{count}} item", items_other: "{{count}} items" },
})

const files = new Map([
  [
    SETTINGS_FILE,
    ['<h2>{t("settings.title")}</h2>', "<Button>", '  {t("settings.save")}', "</Button>"].join("\n"),
  ],
  ["src/pages/(app)/invoices/index.tsx", 'const label = t("invoices.items", { count })'],
])

describe("flatten and unflatten", () => {
  it("round-trips a nested catalog through dotted keys", () => {
    const catalog = { a: { b: "B", c: { d: "D" } }, e: "E" }
    const flat = flatten(catalog)
    expect([...flat]).toEqual([
      ["a.b", "B"],
      ["a.c.d", "D"],
      ["e", "E"],
    ])
    expect(unflatten(flat)).toEqual(catalog)
  })

  it("refuses a key that would nest under a string", () => {
    const entries: [string, string][] = [
      ["a", "A"],
      ["a.b", "B"],
    ]
    expect(() => unflatten(entries)).toThrow(/collides/)
  })
})

describe("plurals", () => {
  it("recognises i18next plural suffixes only", () => {
    expect(pluralBase("invoices.items_few")).toBe("invoices.items")
    expect(pluralBase("invoices.items")).toBeNull()
    expect(pluralBase("settings.one")).toBeNull()
  })

  it("asks the runtime which forms a language needs", () => {
    expect(pluralForms("en")).toEqual(["one", "other"])
    expect(pluralForms("pl")).toEqual(["one", "few", "many", "other"])
    expect(pluralForms("ja")).toEqual(["other"])
    expect(pluralForms("ar")).toEqual(["zero", "one", "two", "few", "many", "other"])
  })
})

describe("placeholders", () => {
  it("collects interpolations by name, nesting and Trans tags, sorted", () => {
    expect(placeholders("Hi {{name}}, {{ count, number }} $t(common.ok) <0>x</0>")).toEqual([
      "$t(common.ok)",
      "</0>",
      "<0>",
      "{{count}}",
      "{{name}}",
    ])
    expect(placeholders("No placeholder here")).toEqual([])
  })
})

describe("missingKeys", () => {
  it("lists absent or empty keys and every plural form the target language needs", () => {
    const target = flatten({
      settings: { title: "Marka", save: "" },
      invoices: { items_one: "{{count}} pozycja" },
    })
    expect(missingKeys(source, target, "pl")).toEqual([
      "settings.save",
      "settings.hint",
      "invoices.items_few",
      "invoices.items_many",
      "invoices.items_other",
    ])
  })

  it("asks Japanese for its single plural form only", () => {
    expect(missingKeys(source, new Map(), "ja")).toEqual([
      "settings.title",
      "settings.save",
      "settings.hint",
      "invoices.items_other",
    ])
  })
})

describe("sourceFor", () => {
  it("gives a plural form the English one and other strings", () => {
    expect(sourceFor("settings.save", source)).toBe("Save")
    expect(sourceFor("invoices.items_few", source)).toBe("one: {{count}} item | other: {{count}} items")
  })
})

describe("usages and screens", () => {
  it("finds where a key is rendered, plural groups by their base", () => {
    const usages = findUsages(files, source.keys())
    const snippet = '<h2>{t("settings.title")}</h2>\n<Button>\n  {t("settings.save")}'
    expect(usages.get("settings.save")).toEqual([{ file: SETTINGS_FILE, line: 3, snippet }])
    expect(usages.get("invoices.items")?.[0].file).toBe("src/pages/(app)/invoices/index.tsx")
    expect(usages.has("settings.hint")).toBe(false)
  })

  it("names the screen from the route file", () => {
    expect(screenOf(SETTINGS_FILE)).toBe("settings / branding")
    expect(screenOf("src/pages/(app)/invoices/index.tsx")).toBe("invoices")
  })
})

describe("buildContexts", () => {
  const usages = findUsages(files, source.keys())
  const [save, few] = buildContexts(["settings.save", "invoices.items_few"], source, usages)

  it("caps the length of a string that sits in a button", () => {
    expect(save.screens).toEqual(["settings / branding"])
    expect(save.maxLength).toBe(12)
    expect(save.neighbours.map((neighbour) => neighbour.key)).toEqual(["settings.title", "settings.hint"])
  })

  it("carries the English placeholders of a plural form", () => {
    expect(few.source).toBe("one: {{count}} item | other: {{count}} items")
    expect(few.placeholders).toEqual(["{{count}}"])
    expect(few.maxLength).toBeNull()
  })
})

describe("validation", () => {
  const usages = findUsages(files, source.keys())
  const [save, hint] = buildContexts(["settings.save", "settings.hint"], source, usages)

  it("accepts a string with the same placeholders that fits its element", () => {
    expect(validateString(save, "Speichern")).toEqual([])
    expect(validateString(hint, "Auf {{count}} Dokumenten angezeigt")).toEqual([])
  })

  it("rejects a lost or renamed placeholder, an empty string and a string too long", () => {
    expect(validateString(hint, "Auf {{anzahl}} Dokumenten")[0]).toMatch(/placeholders differ/)
    expect(validateString(save, " ")).toContain("empty")
    expect(validateString(save, "Diese Einstellungen speichern")[0]).toMatch(/too long/)
  })

  it("checks a whole answer: missing, extra and duplicate keys are rejected", () => {
    const result = validateAnswer(
      [save, hint],
      [
        { key: "settings.save", text: "Speichern" },
        { key: "settings.save", text: "Sichern" },
        { key: "settings.other", text: "Andere" },
      ],
    )
    expect([...result.accepted]).toEqual([["settings.save", "Speichern"]])
    expect(result.rejected).toEqual([
      { key: "settings.save", problems: ["returned twice"] },
      { key: "settings.other", problems: ["not requested"] },
      { key: "settings.hint", problems: ["missing from the answer"] },
    ])
  })
})

describe("buildRequest", () => {
  it("builds one structured output request with the glossary in the cached system block", () => {
    const contexts = buildContexts(["settings.save"], source, new Map())
    const request = buildRequest({
      customId: "t-de-0",
      locale: "de",
      languageName: "German",
      glossary: [{ term: "invoice", definition: "A bill." }],
      localGlossary: { invoice: "Rechnung" },
      contexts,
      model: DEFAULT_MODEL,
    })
    const params = request.params as {
      model: string
      output_config: { format: { type: string } }
      system: { text: string; cache_control?: unknown }[]
      messages: { content: string }[]
    }
    expect(request.custom_id).toBe("t-de-0")
    expect(params.model).toBe("claude-sonnet-5-5")
    expect(params.output_config.format.type).toBe("json_schema")
    expect(params.system[1].cache_control).toEqual({ type: "ephemeral" })
    expect(params.system[1].text).toContain("German (de)")
    expect(params.system[1].text).toContain("Rechnung")
    expect(JSON.parse(params.messages[0].content).strings[0].key).toBe("settings.save")
    expect(estimateCost([request], DEFAULT_MODEL)).toBeGreaterThan(0)
  })
})

describe("upload helpers", () => {
  it("never offers a string for a key a translator filled since the job ran", () => {
    const accepted = new Map([
      ["settings.save", "Speichern"],
      ["settings.title", "Marke"],
    ])
    const target = flatten({ settings: { title: "Branding (de)" } })
    expect([...uploadable(accepted, target)]).toEqual([["settings.save", "Speichern"]])
  })

  it("uses Weblate's underscore language codes", () => {
    expect(weblateLanguage("pt-BR")).toBe("pt_BR")
    expect(weblateLanguage("zh-Hans")).toBe("zh_Hans")
    expect(weblateLanguage("de")).toBe("de")
  })
})

describe("committed glossaries", () => {
  const readJson = (path: string) => JSON.parse(readFileSync(path, "utf8"))
  const terms: string[] = readJson("translate-glossary.json").map((entry: { term: string }) => entry.term)
  const files = readdirSync("translate-glossaries")
  // Terms without an established Kabyle translation are left to a speaker.
  const PARTIAL = ["kab.json"]

  it("has a glossary for every locale folder but the source one", () => {
    const locales = readdirSync("src/locales", { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && entry.name !== "en")
      .map((entry) => `${entry.name}.json`)
    // zh-Hant's glossary is committed ahead of its locale folder, which Weblate adds (#1212).
    expect(files.sort()).toEqual([...new Set([...locales, "zh-Hant.json"])].sort())
  })

  it.each(files)("%s translates known terms only, with no empty value", (file) => {
    const glossary: Record<string, string> = readJson(join("translate-glossaries", file))
    expect(Object.keys(glossary).filter((term) => !terms.includes(term))).toEqual([])
    expect(Object.values(glossary).filter((translation) => !translation.trim())).toEqual([])
    if (!PARTIAL.includes(file)) expect(Object.keys(glossary).sort()).toEqual([...terms].sort())
  })
})

describe("glossary merge", () => {
  const merge = (committed: string | undefined, drafted: string | undefined) => {
    const warnings: string[] = []
    const warn = (message: string) => warnings.push(message)
    const glossary = mergeGlossaries(
      parseGlossary("committed.json", committed, warn),
      parseGlossary("drafted.json", drafted, warn),
    )
    return { glossary, warnings }
  }

  it("lets the committed term win and the draft fill the gaps", () => {
    const { glossary, warnings } = merge('{"quote":"devis"}', '{"quote":"citation","receipt":"reçu"}')
    expect(glossary).toEqual({ quote: "devis", receipt: "reçu" })
    expect(warnings).toEqual([])
  })

  it("accepts a missing file silently", () => {
    expect(merge(undefined, '{"quote":"devis"}')).toEqual({ glossary: { quote: "devis" }, warnings: [] })
  })

  it("ignores a broken file, names it and keeps the other one", () => {
    const { glossary, warnings } = merge("{", '{"quote":"devis"}')
    expect(glossary).toEqual({ quote: "devis" })
    expect(warnings).toHaveLength(1)
    expect(warnings[0]).toContain("committed.json")
  })
})

describe("batch replies", () => {
  const source = new Map([
    ["menu.save", "Save"],
    ["menu.cancel", "Cancel"],
  ])
  const contexts = buildContexts([...source.keys()], source, new Map())
  const request = buildRequest({
    customId: "t-fr-0",
    locale: "fr",
    languageName: "French",
    glossary: [],
    localGlossary: {},
    contexts,
    model: DEFAULT_MODEL,
  })
  const reply = (stop_reason: string, text: string) => ({ stop_reason, content: [{ type: "text", text }] })

  it("reads back the keys a request asked for", () => {
    expect(requestedKeys(request)).toEqual(["menu.save", "menu.cancel"])
  })

  it("returns the strings of a finished reply", () => {
    const translations = [{ key: "menu.save", text: "Enregistrer" }]
    expect(answerOf(reply("end_turn", JSON.stringify({ translations })))).toEqual(translations)
  })

  it.each(["max_tokens", "refusal"])("holds no string when the reply stopped on %s", (stop) => {
    expect(answerOf(reply(stop, '{"translations":[{'))).toEqual([])
  })

  it("returns the glossary of a finished reply", () => {
    const text = JSON.stringify({ terms: [{ term: "quote", translation: "devis" }] })
    expect(glossaryOf(reply("end_turn", text))).toEqual({ quote: "devis" })
  })

  it("drafts no glossary from a cut reply, nor from a refusal without text", () => {
    expect(glossaryOf(reply("max_tokens", '{"terms":[{'))).toBeNull()
    expect(glossaryOf({ stop_reason: "refusal", content: [] })).toBeNull()
  })
})
