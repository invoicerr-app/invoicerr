/** The CSV files offered by "Download the CSV template", one example row each. */
export const INVOICE_TEMPLATE =
  "originalNumber,originalFileName,clientId,issueDate,dueDate,currency,clientReference,notes," +
  "lineDescription,lineQuantity,lineUnit,lineUnitPrice,lineVatRate,lineDiscountPercent,lineSupplyType," +
  "transmissionSdiId,transmissionKsefNumber,transmissionPaReference,transmissionAtcud\n" +
  "OLD-2024-0142,invoice-142.pdf,clx0000000000000000000001,2024-03-15,2024-04-15,EUR,PO-9,Migrated from the previous tool," +
  "Consulting,2,hour,150,20,0,,,,,\n"

export const CREDIT_NOTE_TEMPLATE =
  "originalNumber,originalFileName,issueDate,currency,reason,notes," +
  "lineDescription,lineQuantity,lineUnit,lineUnitPrice,lineVatRate,lineDiscountPercent,lineSupplyType," +
  "transmissionSdiId,transmissionKsefNumber,transmissionPaReference,transmissionAtcud\n" +
  "OLD-AV-2024-0007,credit-142.pdf,2024-02-01,EUR,Commercial gesture,Migrated from the previous tool," +
  "Discount,1,unit,50,20,0,,,,,\n"
