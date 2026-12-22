import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { fireEvent, render, screen } from "@testing-library/react"
import { MemoryRouter, Route, Routes } from "react-router"
import { describe, expect, it, vi } from "vitest"

import { PageHeaderProvider } from "@/components/page-header-provider"
import { DocumentCreateDialog } from "@/components/documents/document-create-dialog"
import type { DocumentTypeDescriptor } from "@/components/documents/types"

import DocumentTypePage from "@/pages/(app)/documents/[typeId]/index"
import { jsonResponse } from "@/test/json-response"

type FetchHandler = (url: URL, init?: RequestInit) => unknown

function installFetchMock(handlers: Record<string, FetchHandler>) {
  const fn = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const raw = typeof input === "string" ? input : input.toString()
    const url = new URL(raw, "http://localhost")
    const method = (init?.method ?? "GET").toUpperCase()
    const key = `${method} ${url.pathname}`
    const handler = handlers[key]
    if (!handler) throw new Error(`Unmocked fetch in test: ${key}${url.search}`)
    const result = handler(url, init)
    if (result && typeof result === "object" && "status" in result && "body" in result) {
      const { status, body } = result as { status: number; body: unknown }
      return jsonResponse(body, status)
    }
    return jsonResponse(result)
  })
  vi.stubGlobal("fetch", fn)
  return fn
}

function renderDocumentTypeScreen(typeId: string) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={queryClient}>
      <PageHeaderProvider>
        <MemoryRouter initialEntries={[`/documents/${typeId}`]}>
          <Routes>
            <Route path="/documents/:typeId" element={<DocumentTypePage />} />
          </Routes>
        </MemoryRouter>
      </PageHeaderProvider>
    </QueryClientProvider>,
  )
}

function renderCreateDialog(descriptor: DocumentTypeDescriptor, initialData?: Record<string, unknown>) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={queryClient}>
      <PageHeaderProvider>
        <MemoryRouter>
          <DocumentCreateDialog
            descriptor={descriptor}
            initialData={initialData}
            open
            onOpenChange={() => {}}
          />
        </MemoryRouter>
      </PageHeaderProvider>
    </QueryClientProvider>,
  )
}

describe("<DocumentCreateDialog> — every declared action blocked by country policy", () => {
  it("disables the wizard's own final button rather than a 'Continue' that silently does nothing", async () => {
    const descriptor: DocumentTypeDescriptor = {
      id: "invoice",
      label: "Invoice",
      statuses: [{ id: "draft", label: "Draft" }],
      initialStatus: "draft",
      // No fields at all — the wizard collapses straight to its one "Summary" step, so this test
      // reaches the final button without walking through Details/Lines/Options first.
      fields: [],
      actions: [
        {
          id: "save-draft",
          label: "Save draft",
          availableWhen: "always",
          policyBlockedReason: "Country policy forbids saving a draft here.",
        },
        {
          id: "send",
          label: "Send",
          availableWhen: "always",
          policyBlockedReason: "Country policy forbids sending here.",
        },
      ],
    }

    const postDraft = vi.fn()
    installFetchMock({
      "GET /api/documents/types/invoice": () => descriptor,
      // `GET /documents`'s own paginated shape (`{ items, total, page, pageSize }`) — see
      // `hooks/queries/use-document-types.ts#DocumentInstancesPage`.
      "GET /api/documents": () => ({ items: [], total: 0, page: 1, pageSize: 25 }),
      "POST /api/documents/types/invoice/actions/save-draft": () => {
        postDraft()
        return { changed: true, document: null, message: "Done." }
      },
    })

    renderDocumentTypeScreen("invoice")

    // The list's own "New" button is disabled up front (`canCreateDocument`, PR #473 review round 2):
    // opening a wizard whose last step can save nothing would only waste the user's time.
    const createButton = await screen.findByTestId("document-create-button")
    expect(createButton).toBeDisabled()
    fireEvent.click(createButton)
    expect(screen.queryByTestId("document-create-dialog")).not.toBeInTheDocument()

    // The dialog itself is still reachable from elsewhere (a correction route opens it pre-filled,
    // `invoice-correction-routes-button.tsx`), so its own guard is checked on its own.
    renderCreateDialog(descriptor)
    await screen.findByTestId("document-create-dialog")

    // No action is runnable — the button must say so rather than reading "Continue" and doing
    // nothing when pressed.
    const submitButton = await screen.findByTestId("document-create-dialog-submit")
    expect(submitButton).toBeDisabled()

    fireEvent.click(submitButton)
    expect(postDraft).not.toHaveBeenCalled()
    expect(screen.getByTestId("document-create-dialog")).toBeInTheDocument()
  })
})

describe("<DocumentCreateDialog> - a type with no line items", () => {
  it("does not ask for a line to see totals, since there is nothing to total", async () => {
    // An expense-shaped type: plain fields, no "lines" field. The preview must not nag for a line.
    const descriptor: DocumentTypeDescriptor = {
      id: "expense",
      label: "Expense",
      statuses: [{ id: "draft", label: "Draft" }],
      initialStatus: "draft",
      fields: [],
      actions: [{ id: "save-draft", label: "Save draft", availableWhen: "always" }],
    }
    installFetchMock({ "GET /api/documents/types/expense": () => descriptor })

    renderCreateDialog(descriptor)
    await screen.findByTestId("document-create-dialog")

    // The preview must be mounted, or the absence below would prove nothing.
    expect(screen.getByTestId("document-paper")).toBeInTheDocument()
    expect(screen.queryByText("Add at least one line to see totals.")).not.toBeInTheDocument()
  })

  it("still asks for a line on a type that has lines", async () => {
    const descriptor: DocumentTypeDescriptor = {
      id: "invoice",
      label: "Invoice",
      statuses: [{ id: "draft", label: "Draft" }],
      initialStatus: "draft",
      fields: [
        {
          key: "lines",
          kind: "array",
          label: "Lines",
          fields: [{ key: "description", kind: "text", label: "Description" }],
        },
      ],
      actions: [{ id: "save-draft", label: "Save draft", availableWhen: "always" }],
    }
    installFetchMock({})

    renderCreateDialog(descriptor)
    await screen.findByTestId("document-create-dialog")

    expect(screen.getByText("Add at least one line to see totals.")).toBeInTheDocument()
  })

  it("shows the amount in the chosen currency in the preview", async () => {
    const descriptor: DocumentTypeDescriptor = {
      id: "expense",
      label: "Expense",
      statuses: [{ id: "draft", label: "Draft" }],
      initialStatus: "draft",
      listItem: { secondaryFields: ["amount"] },
      fields: [
        { key: "amount", kind: "money", label: "Amount", currencyField: "currency" },
        { key: "currency", kind: "select", label: "Currency", options: [{ value: "EUR", label: "EUR" }] },
      ],
      actions: [{ id: "save-draft", label: "Save draft", availableWhen: "always" }],
    }
    installFetchMock({})

    renderCreateDialog(descriptor, { amount: 12, currency: "EUR" })
    await screen.findByTestId("document-create-dialog")

    expect(screen.getByTestId("document-paper")).toHaveTextContent("€")
  })
})
