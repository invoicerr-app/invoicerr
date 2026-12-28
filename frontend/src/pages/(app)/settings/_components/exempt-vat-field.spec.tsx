import { render, screen } from "@testing-library/react"
import { FormProvider, useForm } from "react-hook-form"
import { describe, expect, it, vi } from "vitest"

const useCountryReadiness = vi.fn()
vi.mock("@/hooks/use-country-readiness", () => ({
  useCountryReadiness: (...args: unknown[]) => useCountryReadiness(...args),
}))

import { ExemptVatField } from "./exempt-vat-field"

function Harness({ exemptVat }: { exemptVat: boolean }) {
  const form = useForm({ defaultValues: { exemptVat } })
  return (
    <FormProvider {...form}>
      <ExemptVatField countryCode="XX" />
    </FormProvider>
  )
}

function renderFor(taxSystemKind: string, exemptVat: boolean) {
  useCountryReadiness.mockReturnValue({ data: { taxSystemKind } })
  render(<Harness exemptVat={exemptVat} />)
  return screen.queryByTestId("company-exemptvat-switch")
}

describe("<ExemptVatField>", () => {
  it("is hidden in a sales tax country when the switch is off", () => {
    expect(renderFor("SALES_TAX", false)).not.toBeInTheDocument()
  })

  it("stays in a sales tax country when the switch is already on", () => {
    expect(renderFor("SALES_TAX", true)).toBeInTheDocument()
  })

  it("is shown in a VAT country", () => {
    expect(renderFor("VAT", false)).toBeInTheDocument()
  })
})
