---
sidebar_position: 15.5
---

# Translations

How the interface strings get into other languages: English is written in the code, every other
language goes through Hosted Weblate, and a machine translation job can pre-fill Weblate with
suggestions a speaker then reviews.

## Where the strings live

| What | Where | Who writes it |
| --- | --- | --- |
| English source | `frontend/src/locales/en/translation.json` | The pull request that adds the `t()` call. `npm run i18n:check` fails on a used key missing here. |
| Other languages | `frontend/src/locales/<code>/translation.json` | Hosted Weblate only (project `invoicerr`). Never edit these files in a pull request: Weblate would overwrite the change or conflict with it. |
| Languages the picker offers | `SUPPORTED_LANGUAGES` in `frontend/src/lib/i18n.ts` | A pull request, once a catalog is complete enough to show. `beta` marks a partial or machine-translated one. |

i18next loads with `load: "languageOnly"`, so a regional catalog (`pt-BR`, `zh-Hans`) is only used once
the lookup is changed to keep the region. A new language should start as its base code (`pt`, `zh`)
unless that change is made first.

## The machine translation job

Files at the root of `frontend/`:

- `translate.ts`: the logic, with no network and no file writes (missing keys, context, validation,
  the batch request). Unit tested in `translate.spec.ts`.
- `translate-run.ts`: the command line. It reads the catalogs and the source tree, calls the Claude
  Message Batches API and Hosted Weblate, and keeps its state in `frontend/.translate/` (gitignored).
- `translate-glossary.json`: the English domain terms (invoice, credit note, reverse charge,
  accredited platform...) every language must translate the same way on every screen.
- `translate-glossaries/<code>.json`: the translation of those terms in each language. They were
  machine drafted, following the existing Weblate translations where there were any, so a speaker
  should correct them there by pull request. `kab.json` only holds the terms with a known Kabyle
  translation.

### What each string is sent with

The model never gets a bare string. For each missing key it receives:

- the English source (both English plural forms for a plural key);
- the screens that render it, named from the route file (`settings / branding`);
- up to three source lines around each `t()` call that uses it;
- the neighbouring keys of the same group, with their English text;
- the placeholders that must come back unchanged (`{{count}}`, `$t(...)`, `<0>`);
- a maximum length when the string sits in a button, table header, badge, tab or menu item.

Plural keys are expanded to the forms the target language needs, read from the runtime's CLDR data
(`Intl.PluralRules`): Polish gets `_one`, `_few`, `_many` and `_other`, Japanese only `_other`.

### What is checked before a string can be suggested

A returned string is rejected, and listed in `.translate/<code>/rejected.json`, when it is empty, when
its placeholders differ from the English ones, when it is longer than its element allows, or when the
answer misses a requested key or adds one. Rejected keys can be sent again with a stronger model
(`submit --retry-rejected`, which uses `claude-opus-5-5`).

### Running it

From `frontend/`, with Node 26 (it runs the TypeScript files directly):

```bash
node translate-run.ts plan                      # contexts and a cost estimate, no network
node translate-run.ts glossary                  # batch: draft a glossary for a new language or term
node translate-run.ts collect <batchId>         # once the batch has ended (up to 24 hours)
# .translate/<code>/glossary.json only fills terms absent from translate-glossaries/<code>.json
node translate-run.ts submit                    # batch: the missing strings
node translate-run.ts collect <batchId>
node translate-run.ts submit --retry-rejected   # optional, for rejected keys
node translate-run.ts upload --component <slug> --dry-run
node translate-run.ts upload --component <slug>
```

To keep a drafted term, copy it into `translate-glossaries/<code>.json`.

`--locales de,es` limits any command to some languages. Environment: `ANTHROPIC_API_KEY` for the
batch commands, `WEBLATE_TOKEN` for `upload` (a Weblate account token with permission to suggest),
`WEBLATE_URL` and `WEBLATE_PROJECT` if they differ from `https://hosted.weblate.org` and `invoicerr`.
The component slug is the one shown in the Weblate URL of the interface component.

`collect` checks the batch once and returns: run it again later if the batch is still processing.

### Cost

`plan` prints the estimate before anything is sent, and `collect` prints the tokens actually used.
The job uses the Message Batches API (half the standard price) and caches the instructions and
glossary between requests of one language. With `claude-sonnet-5-5` at the batch price of $1 per
million input tokens and $5 per million output tokens, a language that misses most of the catalog
(about 3,900 strings, sent 40 per request with their context) is in the order of a few dollars. Run
`plan` for the real figure: it depends on how many strings are missing.

### What reaches the repository

`upload` posts to Weblate with the `suggest` method only. Any other method is refused by the
command, so a machine string never counts as translated until a speaker accepts or rewrites it in
Weblate. Before posting, it drops every key the catalog has filled since the job ran, so a human
translation is never touched. The strings then reach `frontend/src/locales/` through Weblate's own
commits, like any other translation.

## Adding a language to the picker

When a catalog is reviewed far enough to be useful, add it to `SUPPORTED_LANGUAGES` with its native
name and `beta: true`, and drop `beta` once it is complete. A right-to-left language also needs its
code in `RTL_LOCALES` in the same file.
