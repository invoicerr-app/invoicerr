import { render, screen } from "@testing-library/react"
import { describe, expect, it } from "vitest"

import { ClientImportDetail } from "./client-import-detail"

describe("ClientImportDetail", () => {
  it("renders one translated line per server refusal, without joining them", () => {
    render(
      <ClientImportDetail
        status="rejected"
        errors={["raw"]}
        errorMessages={[
          { key: "documents.messages.clientImport.unknownCurrency", params: { value: "XXQ" } },
          { key: "documents.messages.clientImport.invalidDate", params: { value: "31/02/2010" } },
        ]}
      />,
    )

    expect(screen.getByText(/Unknown currency: "XXQ"/)).toBeInTheDocument()
    expect(screen.getByText(/Invalid date: "31\/02\/2010"/)).toBeInTheDocument()
    expect(screen.queryByText("raw")).not.toBeInTheDocument()
  })
})
