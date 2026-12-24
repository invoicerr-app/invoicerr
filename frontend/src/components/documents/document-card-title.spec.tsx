import { render } from "@testing-library/react"
import { describe, expect, it, vi } from "vitest"

import { DocumentCardTitle } from "@/components/documents/document-card-title"
import type { DocumentInstance, DocumentTypeDescriptor } from "@/components/documents/types"

vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (_key: string, values: { id: string }) => `#${values.id}` }),
}))

const descriptor = { label: "Received invoice", fields: [] } as unknown as DocumentTypeDescriptor

function title(id: string) {
  const instance = { id, data: {} } as unknown as DocumentInstance
  return render(<DocumentCardTitle descriptor={descriptor} instance={instance} />).container.textContent
}

describe("DocumentCardTitle fallback", () => {
  it("tells apart two records whose ids start alike", () => {
    expect(title("cmbx12340000aaaa1111")).toBe("#aaaa1111")
    expect(title("cmbx12340000bbbb2222")).toBe("#bbbb2222")
  })
})
