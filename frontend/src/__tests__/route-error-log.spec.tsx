import { render } from "@testing-library/react"
import { createMemoryRouter, RouterProvider } from "react-router"
import { afterEach, expect, it, vi } from "vitest"

import { Catch } from "@/pages/_app"

afterEach(() => {
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
})

it("writes the route error to the console in a production build", async () => {
  vi.stubEnv("DEV", false)
  const log = vi.spyOn(console, "error").mockImplementation(() => {})
  const error = new Error("boom")
  function Broken(): never {
    throw error
  }

  const route = { path: "/", element: <Broken />, errorElement: <Catch /> }

  render(<RouterProvider router={createMemoryRouter([route])} />)

  await vi.waitFor(() => expect(log).toHaveBeenCalledWith(error))
})
