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

  it("keeps the number outside the truncation of a very long name", () => {
    const name = "Northwind Industrial Equipment, Calibration and Maintenance Services International Ltd"
    const descriptor = {
      id: "received-invoice",
      label: "Received invoice",
      fields: [
        { key: "supplier", kind: "text" },
        { key: "supplierNumber", kind: "text" },
      ],
      listItem: { titleFields: ["supplier", "supplierNumber"] },
    }
    render(
      <MemoryRouter>
        <DocumentRowTitle
          descriptor={descriptor as unknown as DocumentTypeDescriptor}
          instance={
            {
              id: "cmbx12340000aaaa2222",
              data: { supplier: name, supplierNumber: "INV-2026-0002" },
            } as unknown as DocumentInstance
          }
        />
      </MemoryRouter>,
    )

    const nameLine = screen.getByText(name).closest(".truncate")
    const numberLine = screen.getByText("INV-2026-0002").closest(".truncate")
    expect(nameLine).not.toBeNull()
    expect(numberLine).not.toBeNull()
    expect(numberLine).not.toBe(nameLine)
    expect(nameLine).not.toHaveTextContent("INV-2026-0002")
    expect(screen.getByRole("link")).not.toHaveClass("line-clamp-2")
    expect(screen.getByRole("link")).not.toHaveTextContent("·")
  })
})
