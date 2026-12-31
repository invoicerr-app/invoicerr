import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { fireEvent, render, screen, waitFor } from "@testing-library/react"
import { beforeEach, describe, expect, it, vi } from "vitest"

import { DocumentLockConfirmDialog } from "@/components/documents/document-lock-confirm-dialog"
import type { DocumentTypeDescriptor } from "@/components/documents/types"
import { queryKeys } from "@/lib/query-keys"
import { jsonResponse } from "@/test/json-response"

const action = { id: "validate", label: "Validate", availableWhen: ["draft"], transitions: [] }
const descriptor: DocumentTypeDescriptor = {
  id: "invoice",
  label: "Invoice",
  statuses: [{ id: "draft", label: "Draft" }],
  initialStatus: "draft",
  fields: [],
  actions: [action],
}

const fetchMock = vi.fn()
let queryClient: QueryClient

function renderDialog({ documentId }: { documentId: string | undefined } = { documentId: "doc-1" }) {
  render(
    <QueryClientProvider client={queryClient}>
      <DocumentLockConfirmDialog
        descriptor={descriptor}
        documentId={documentId}
        action={action}
        status="draft"
        onCancel={vi.fn()}
        onConfirm={vi.fn()}
        loading={false}
        dataCy="lock"
      />
    </QueryClientProvider>,
  )
}

const confirm = () => screen.getByTestId("lock-confirm")

beforeEach(() => {
  // The app's own 30 s freshness window: the preview must not inherit it.
  queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 30_000 } } })
  fetchMock.mockReset()
  vi.stubGlobal("fetch", fetchMock)
})

describe("<DocumentLockConfirmDialog> - transmission preview", () => {
  it("holds Confirm, not Cancel, until the preview answers", async () => {
    let answer: (response: Response) => void = () => {}
    fetchMock.mockReturnValue(new Promise<Response>((resolve) => (answer = resolve)))
    renderDialog()

    expect(confirm()).toBeDisabled()
    expect(screen.getByTestId("lock-cancel")).toBeEnabled()
    expect(screen.getByTestId("document-action-transmission-checking")).toBeInTheDocument()

    answer(jsonResponse({ transmits: true, channelLabel: "Test channel" }))

    await waitFor(() => expect(confirm()).toBeEnabled())
    expect(screen.getByTestId("document-action-transmission-alert")).toHaveTextContent("Test channel")
  })

  it("says so when the preview fails, retries on demand, and still allows confirming", async () => {
    fetchMock.mockResolvedValue(jsonResponse({ message: "boom" }, 500))
    renderDialog()

    expect(await screen.findByTestId("document-action-transmission-unverified")).toBeInTheDocument()
    expect(confirm()).toBeEnabled()

    fetchMock.mockResolvedValue(jsonResponse({ transmits: true, channelLabel: "Test channel" }))
    fireEvent.click(screen.getByTestId("document-action-transmission-retry"))

    expect(await screen.findByTestId("document-action-transmission-alert")).toBeInTheDocument()
    expect(screen.queryByTestId("document-action-transmission-unverified")).not.toBeInTheDocument()
  })

  it("asks again instead of trusting an earlier 'no transmission'", async () => {
    queryClient.setQueryData(queryKeys.documents.transmissionPreview("invoice", "doc-1", "validate"), {
      transmits: false,
    })
    fetchMock.mockResolvedValue(jsonResponse({ transmits: true, channelLabel: "Test channel" }))
    renderDialog()

    expect(confirm()).toBeDisabled()
    expect(await screen.findByTestId("document-action-transmission-alert")).toBeInTheDocument()
  })

  it("shows nothing more once the answer is 'no transmission'", async () => {
    fetchMock.mockResolvedValue(jsonResponse({ transmits: false }))
    renderDialog()

    await waitFor(() => expect(confirm()).toBeEnabled())
    expect(screen.queryByRole("alert")).not.toBeInTheDocument()
    expect(screen.queryByTestId("document-action-transmission-checking")).not.toBeInTheDocument()
  })

  it("does not wait for a preview that cannot be asked", () => {
    renderDialog({ documentId: undefined })

    expect(confirm()).toBeEnabled()
    expect(fetchMock).not.toHaveBeenCalled()
  })
})
