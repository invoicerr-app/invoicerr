import { render, screen } from "@testing-library/react"
import { MemoryRouter } from "react-router"
import { describe, expect, it, vi } from "vitest"

import { DocumentRowTitle } from "@/components/documents/document-row-title"
import type { DocumentInstance, DocumentTypeDescriptor } from "@/components/documents/types"

vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: (key: string) => key }) }))

describe("DocumentRowTitle", () => {
  // jsdom lays nothing out, so the clamping is what can be checked.
  it("wraps a long title instead of cutting its end off on one line", () => {
    const descriptor = { id: "received-invoice", label: "Received invoice", fields: [] }
    render(
      <MemoryRouter>
        <DocumentRowTitle
          descriptor={descriptor as unknown as DocumentTypeDescriptor}
          instance={{ id: "cmbx12340000aaaa1111", data: {} } as unknown as DocumentInstance}
        />
      </MemoryRouter>,
    )

    const link = screen.getByRole("link")
    expect(link).toHaveClass("line-clamp-2")
    expect(link).not.toHaveClass("truncate")
    expect(screen.getByRole("heading")).not.toHaveClass("truncate")
  })
})
