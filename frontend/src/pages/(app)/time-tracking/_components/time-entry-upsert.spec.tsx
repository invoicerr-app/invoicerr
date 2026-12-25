import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { fireEvent, render, screen, waitFor } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"

import { jsonResponse } from "@/test/json-response"
import type { TimeEntry } from "@/types"

import { TimeEntryUpsert } from "./time-entry-upsert"

vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

function entryOf(durationMinutes: number): TimeEntry {
  return {
    id: "entry-1",
    companyId: "company-1",
    projectId: "project-1",
    project: { id: "project-1", name: "Website", clientId: "client-1" },
    date: "2026-10-13",
    durationMinutes,
    description: "Call",
    billable: true,
    hourlyRate: null,
    effectiveHourlyRate: null,
    invoiceId: null,
    createdAt: "2026-10-13T00:00:00.000Z",
    updatedAt: "2026-10-13T00:00:00.000Z",
  }
}

function renderEdit(entry: TimeEntry) {
  const saved = vi.fn()
  vi.stubGlobal(
    "fetch",
    vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      if (!init?.body) return jsonResponse({ id: "company-1", currency: "EUR" })
      saved(JSON.parse(init.body as string))
      return jsonResponse(entry)
    }),
  )
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <TimeEntryUpsert
        projectId="project-1"
        projectName="Website"
        entry={entry}
        open
        onOpenChange={vi.fn()}
      />
    </QueryClientProvider>,
  )
  return saved
}

describe("<TimeEntryUpsert> editing an entry", () => {
  afterEach(() => vi.unstubAllGlobals())

  it.each([
    [10, 0.17],
    [1, 0.02],
    [50, 0.83],
    [90, 1.5],
  ])("shows %i minutes as %f h and saves the same duration back", async (minutes, hours) => {
    const saved = renderEdit(entryOf(minutes))

    fireEvent.click(await screen.findByTestId("time-entry-dialog-step-duration"))
    expect(screen.getByTestId("time-entry-hours-input")).toHaveValue(hours)

    fireEvent.click(screen.getByTestId("time-entry-dialog-step-billing"))
    fireEvent.click(await screen.findByTestId("time-entry-submit"))
    await waitFor(() =>
      expect(saved).toHaveBeenCalledWith(expect.objectContaining({ durationMinutes: minutes })),
    )
  })
})
