import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { fireEvent, render, screen } from "@testing-library/react"
import { beforeEach, describe, expect, it, vi } from "vitest"

import { AddressAutocompleteInput } from "@/components/address-autocomplete-input"
import { jsonResponse } from "@/test/json-response"

beforeEach(() => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL) =>
      jsonResponse(
        String(input).includes("/capability")
          ? { enabled: true }
          : { suggestions: [{ label: "12 Rue de la Paix, 75002 Paris, France" }] },
      ),
    ),
  )
})

async function openSuggestions() {
  const onBlur = vi.fn()
  render(
    <QueryClientProvider client={new QueryClient()}>
      <AddressAutocompleteInput aria-label="Address" value="12 rue" onChange={vi.fn()} onBlur={onBlur} />
      <button type="button">Next field</button>
    </QueryClientProvider>,
  )
  const input = screen.getByRole("textbox", { name: "Address" })
  fireEvent.focus(input)
  await screen.findByRole("option")
  return { input, onBlur }
}

const attribution = () => screen.queryByRole("link", { name: "© OpenStreetMap contributors" })

describe("AddressAutocompleteInput attribution", () => {
  it("credits OpenStreetMap under the suggestions, outside the list of options", async () => {
    await openSuggestions()

    expect(attribution()?.getAttribute("href")).toBe("https://www.openstreetmap.org/copyright")
    expect(screen.getByRole("listbox").contains(attribution())).toBe(false)
  })

  it("stays open while focus moves to the link, and closes once focus leaves", async () => {
    const { input, onBlur } = await openSuggestions()
    const link = attribution() as HTMLElement

    fireEvent.blur(input, { relatedTarget: link })
    expect(onBlur).toHaveBeenCalledTimes(1)
    expect(attribution()).not.toBeNull()

    fireEvent.blur(link, { relatedTarget: screen.getByRole("button", { name: "Next field" }) })
    expect(attribution()).toBeNull()
  })
})
