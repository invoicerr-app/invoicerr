import { fireEvent, render, screen, waitFor } from "@testing-library/react"
import { beforeEach, describe, expect, it, vi } from "vitest"

import AccountingExportSettings from "@/pages/(app)/settings/_components/accounting-export.settings"
import { fetchBlob } from "@/lib/download"

vi.mock("@/lib/download", () => ({ fetchBlob: vi.fn(async () => new Blob()), downloadBlob: vi.fn() }))
vi.mock("@/components/date-picker", () => ({
  DatePicker: ({ onChange, ...props }: { onChange: (date: Date) => void; "data-cy": string }) => (
    <button type="button" onClick={() => onChange(new Date(2026, 2, 1))}>
      {props["data-cy"]}
    </button>
  ),
}))

async function download() {
  fireEvent.click(screen.getByRole("button", { name: "accounting-export-from" }))
  fireEvent.click(screen.getByRole("button", { name: "accounting-export-to" }))
  fireEvent.click(screen.getByRole("button", { name: "Download CSV" }))
  await waitFor(() => expect(fetchBlob).toHaveBeenCalled())
}

const RANGE_URL = "/api/accounting-export?from=2026-03-01&to=2026-03-01"

describe("<AccountingExportSettings>", () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it("leaves imported documents out unless the box is ticked", async () => {
    render(<AccountingExportSettings />)
    expect(screen.getByRole("checkbox", { name: "Include imported documents" })).not.toBeChecked()

    await download()

    expect(fetchBlob).toHaveBeenCalledWith(RANGE_URL)
  })

  it("asks for imported documents when the box is ticked", async () => {
    render(<AccountingExportSettings />)
    fireEvent.click(screen.getByRole("checkbox", { name: "Include imported documents" }))

    await download()

    expect(fetchBlob).toHaveBeenCalledWith(`${RANGE_URL}&includeImported=true`)
  })
})
