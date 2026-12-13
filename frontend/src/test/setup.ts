/**
 * Vitest global setup — loaded once per test file (see `test.setupFiles` in vite.config.ts).
 */
import "@testing-library/jest-dom/vitest"

// The REAL i18next instance, not a mock. Mocking `react-i18next` would make every assertion pass
// against a `t` that returns its own key, which proves nothing about interpolation: a component
// that dropped `{{years}}` on the floor would still look green. Importing the app's own instance
// costs one module load and means a component rendering a number is actually rendering it.
import "@/lib/i18n"
import "@/lib/zod-messages"
import { configure } from "@testing-library/dom"
import i18n from "i18next"
import { beforeAll } from "vitest"

// Same side-effect import as main.tsx: registers the core document field renderers. It is loaded in
// beforeAll, after the spec file has been collected, so the vi.mock calls of that spec (for example
// "@/hooks/queries") also apply to the renderers' own imports. A static import here would load the
// real modules first, before any mock is registered.
beforeAll(async () => {
  await import("@/components/documents/field-renderers")
})

// Pin the language. The browser language detector would otherwise read jsdom's navigator (and, in
// CI, whatever the runner reports), so a spec could pass locally and fail elsewhere.
await i18n.changeLanguage("en")

// This codebase marks its testable nodes with `data-cy`, for Cypress. Pointing testing-library at
// the same attribute means unit and e2e tests break together when a hook is renamed, instead of
// the unit test silently passing on an attribute nobody else uses.
configure({ testIdAttribute: "data-cy" })

// input-otp (the six-box code field) measures itself with a ResizeObserver and probes for
// password-manager badges with elementFromPoint; jsdom implements neither.
if (typeof globalThis.ResizeObserver !== "function") {
  globalThis.ResizeObserver = class {
    observe = () => undefined
    unobserve = () => undefined
    disconnect = () => undefined
  } as unknown as typeof ResizeObserver
}
if (typeof document.elementFromPoint !== "function") {
  document.elementFromPoint = () => null
}
