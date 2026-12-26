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

## Imported documents

[Imported documents](migrating-from-another-tool.md) are left out by default, because the tool you
imported them from already exported them. Tick **Include imported documents** to add the imported
invoices and imported credit notes dated in the range, and the credit notes issued on imported
invoices. Each payment is listed once, whether the box is ticked or not. Through the API, add
`includeImported=true` to `GET /api/accounting-export`.
