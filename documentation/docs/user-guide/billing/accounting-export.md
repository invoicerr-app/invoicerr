---
sidebar_position: 4.8
---

# Accounting export

**Settings → Accounting export** downloads a CSV of the invoices, credit notes and payments of a date
range, both days included.

## Which invoices it lists

Every issued invoice dated in the range, whether or not it reached the client: **Validated**,
**Sending**, **Sent** and **Send failed**. Your numbering therefore has no gap caused by a delivery
that is still pending or that failed.

Drafts and cancelled invoices are left out.

## Which credit notes it lists

Every credit note issued in Invoicerr and dated in the range, linked to an invoice or free, whether or
not it reached the client: **Sending**, **Sent** and **Send failed**. A credit note on an imported
invoice is listed too. Drafts are left out, and so is a credit note on a cancelled invoice.

A linked credit note has the amounts of the invoice lines it corrects, and a free one those of its
own lines. An invoice's settled or outstanding status only takes **Sent** credit notes into account.

## Imported documents

[Imported documents](migrating-from-another-tool.md) are left out by default, because the tool you
imported them from already exported them. Tick **Include imported documents** to add the imported
invoices and imported credit notes dated in the range. Each payment is listed once, whether the box is
ticked or not. Through the API, add `includeImported=true` to `GET /api/accounting-export`.
