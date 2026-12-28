import { cleanup, render, screen } from "@testing-library/react"
import { createMemoryRouter, RouterProvider } from "react-router"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { Catch } from "@/pages/_app"

const reload = vi.fn()

beforeEach(() => {
  sessionStorage.clear()
  vi.stubGlobal("location", { ...window.location, reload })
  vi.spyOn(console, "error").mockImplementation(() => {})
  vi.spyOn(console, "warn").mockImplementation(() => {})
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  reload.mockReset()
})

/** A lazy route that fails the way a chunk that did not load does. */
async function renderFailingRoute(message: string) {
  const lazy = () => Promise.reject(new TypeError(message))
  const router = createMemoryRouter([{ path: "/", lazy, errorElement: <Catch /> }])
  render(<RouterProvider router={router} />)
  await screen.findByRole("heading")
}

const CHROME = "Failed to fetch dynamically imported module: http://localhost/assets/_layout-abc.js"

describe("route error screen on a module that did not load", () => {
  it.each([
    CHROME,
    "error loading dynamically imported module: http://localhost/assets/_layout-abc.js",
    "Importing a module script failed.",
    "Unable to preload CSS for /assets/_layout-abc.css",
  ])("reloads the page: %s", async (message) => {
    await renderFailingRoute(message)

    await vi.waitFor(() => expect(reload).toHaveBeenCalledTimes(1))
  })

  it("reloads only once, then keeps the error screen", async () => {
    await renderFailingRoute(CHROME)
    await vi.waitFor(() => expect(reload).toHaveBeenCalledTimes(1))
    cleanup()

    await renderFailingRoute(CHROME)

    expect(screen.getByRole("button")).toBeVisible()
    expect(reload).toHaveBeenCalledTimes(1)
  })

  it("does not reload for another error", async () => {
    await renderFailingRoute("boom")

    expect(reload).not.toHaveBeenCalled()
  })

  it("does not reload when storage is unavailable, as nothing would stop a loop", async () => {
    vi.stubGlobal("sessionStorage", {
      getItem: () => {
        throw new Error("blocked")
      },
    })

    await renderFailingRoute(CHROME)

    expect(reload).not.toHaveBeenCalled()
  })

  // Last: nothing un-leaves a document.
  it("does not reload a page that is already leaving, which would cancel that navigation", async () => {
    window.dispatchEvent(new Event("beforeunload"))

    await renderFailingRoute(CHROME)

    expect(reload).not.toHaveBeenCalled()
  })
})
