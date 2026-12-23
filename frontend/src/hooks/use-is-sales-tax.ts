import { useCompany } from "@/hooks/queries"

/** Whether the active company's country levies a sales tax, so the screen names it that and not VAT. */
export function useIsSalesTax(): boolean {
  return useCompany().data?.taxSystemKind === "SALES_TAX"
}
