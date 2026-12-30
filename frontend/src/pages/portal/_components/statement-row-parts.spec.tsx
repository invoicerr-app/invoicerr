import { fireEvent, render, screen } from "@testing-library/react"
import { beforeEach, describe, expect, it, vi } from "vitest"

vi.mock("sonner", () => ({ toast: { error: vi.fn() } }))
import { toast } from "sonner"

const mutate = vi.fn()
vi.mock("@/hooks/queries", () => ({
  useCreatePortalCheckoutSession: () => ({ mutate, isPending: false }),
}))

import { PayButton } from "@/pages/portal/_components/statement-row-parts"
import type { ClientStatementDocumentRow } from "@/types"

const ROW: ClientStatementDocumentRow = {
  id: "inv-1",
  typeId: "invoice",
  displayNumber: "INV-1",
  status: "sent",
  issueDate: "2026-08-31",
  dueDate: "2026-09-30",
  currency: "EUR",
  amountMinor: 12000,
  paidMinor: 0,
  outstandingMinor: 12000,
  settled: false,
}

describe("<PayButton>", () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it("is absent when online payment is not available for this client", () => {
    render(<PayButton row={ROW} available={false} />)

    expect(screen.queryByTestId("portal-pay-button-inv-1")).not.toBeInTheDocument()
  })

  it("shows the client the translated message, never the server's", () => {
    mutate.mockImplementation((_vars, { onError }) =>
      onError(new Error('Online payment via "stripe" is not connected for this company yet.')),
    )
    render(<PayButton row={ROW} available />)

    fireEvent.click(screen.getByTestId("portal-pay-button-inv-1"))

    expect(toast.error).toHaveBeenCalledWith("Could not open the payment page. Please try again.")
  })
})
