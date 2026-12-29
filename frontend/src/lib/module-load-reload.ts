export const MODULE_RELOADED_KEY = "invoicerr-module-reloaded"

// What Chrome, Firefox, Safari and Vite's CSS preload say when a lazy chunk does not load.
const MODULE_LOAD_ERROR =
  /Failed to fetch dynamically imported module|error loading dynamically imported module|Importing a module script failed|Unable to preload CSS/i

// Firefox cancels pending imports as soon as the page starts to leave: reloading then would cancel
// the navigation the user asked for. A navigation that ends up not happening only costs the recovery.
let leaving = false
window.addEventListener("beforeunload", () => {
  leaving = true
})

/**
 * A lazy route whose chunk did not load (request cancelled by the browser, or a tab still on the
 * previous build) stays broken for this document, so the page is reloaded, once. Only the route error
 * screen calls this: a global `vite:preloadError` listener would also fire on background prefetches and
 * wipe what the user is typing.
 *
 * The flag is separate from the service worker's `WORKER_RELOADED_KEY`, which `main.tsx` clears on every
 * `load` and would let this loop. It is cleared once the app layout is on screen. Without storage
 * nothing could stop a loop, so the page is not reloaded.
 *
 * This holds because everything under the app layout loads with its route. A `React.lazy` below that
 * layout would fail after it mounted and cleared the flag, and reload forever.
 */
export function reloadOnceOnModuleError(error: unknown): void {
  if (leaving || !(error instanceof Error) || !MODULE_LOAD_ERROR.test(error.message)) return
  try {
    if (sessionStorage.getItem(MODULE_RELOADED_KEY) === "1") return
    sessionStorage.setItem(MODULE_RELOADED_KEY, "1")
  } catch {
    return
  }
  // A string, so that the CSP audit can read it: it flags every automatic reload.
  console.warn(`Reloading once after a module load error: ${error.message}`)
  window.location.reload()
}

export function clearModuleReloadFlag(): void {
  try {
    sessionStorage.removeItem(MODULE_RELOADED_KEY)
  } catch {
    // Without storage no flag was ever set.
  }
}
