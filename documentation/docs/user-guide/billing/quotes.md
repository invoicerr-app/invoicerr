---
sidebar_position: 2
---

# Quotes

The **Quotes** page is where you create estimates, send them to clients for signature, and turn them into invoices.

## Actions

- **Add New** — create a quote
- **Search** — find a quote by its number or client name
- **Filter**: pick one or more statuses in the segmented control above the list: **Draft**, **Sending**, **Sent**, **Send failed**, **Signed**, **Accepted**, **Refused**
- **View** (eye icon) — read-only details
- **Preview PDF** / **Download PDF** - open the quote's PDF in a new tab, or save it under the quote's number, for example `QUOTE-2026-0001.pdf` (see [PDF file name](invoices.md#pdf-file-name))
- **Edit** (pencil icon): available while the quote isn't signed or accepted
- **Send for signature** (signature icon) — email the client a secure signing link; click again to resend
- **Convert to invoice**: on a **Draft**, **Sent**, **Signed** or **Accepted** quote, creates a draft invoice from it. A quote with [options](#creating-a-quote) must be signed or accepted first, and the invoice takes the chosen option
- **Request deposit** / **Generate installment invoices**: once **Sent**, **Signed** or **Accepted**, raise a deposit or milestone-split invoices directly from the quote. A quote with [options](#creating-a-quote) must be signed or accepted first, and the amounts follow the chosen option. A quote already converted into an invoice cannot be billed again; see [Cancelled, credited and duplicated invoices](#cancelled-credited-and-duplicated-invoices)

- **Delete** - available only on a **Draft** quote, after a confirmation; see [Deleting a draft](#deleting-a-draft)

A client can also **Decline** a sent quote from their own [Client Portal](../client-portal.md), which is instant and reversible on your side.

## Recurring quotes

**Duplicate** and recurrences work on quotes as they do on [invoices](invoices.md#recurring-invoices):
each copy is dated the day it is created, its due date is moved by the same delay, and the work dates
of the source lines are not copied by a recurrence.

With "then send" on, each copy is emailed to the client's contact email. If the client has none, the
copy stays a draft and the recurrence reports that its last attempt failed.

## Cancelled, credited and duplicated invoices

- A [cancelled invoice](invoices.md#correcting-an-invoice) bills nothing. Its quote can be converted again or get a new deposit, and a cancelled deposit is not deducted from installment invoices.
- A deposit is deducted net of its issued [credit notes](credit-notes.md). A draft credit note does not count.
- A [duplicate](invoices.md#creating-from-a-quote) of an invoice is not linked to the quote and is not a deposit, so it is never counted against the quote.

## Deleting a draft

Choose **Delete** in a draft quote's row menu or on its own page, then confirm: the draft is removed
permanently. The delete is refused while an invoice created from that draft still exists (delete the
invoice first), or while a recurrence uses it as its template.

:::info[Why a sent quote cannot be deleted]
Sending a quote gives it a number, and a numbered quote is never deleted, even if you edit it back
into a draft afterwards: **Delete** is not offered, and the server refuses it even when asked directly
through the API. A client can still decline it, and you can simply leave it unsigned.
:::

## Creating a quote

Click **Add New**. As for an invoice, the quote opens on its own page, every field beside a live preview of the quote ([details](invoices.md#creating-an-invoice)). Fill in:

- **Client** (required): pick an existing client, or use **Create new client** to add one on the spot
  with just a name and a country; see [Clients](../clients.md#creating-a-client-from-a-quote-or-an-invoice)
- **Date** (required) and **Due date** (optional). If you set quote [payment terms](../settings/payment-terms.md), the due date is filled in as soon as you pick the date; you can still change it
- **Currency** (required)
- **Client reference / PO number** (optional) — the buyer's own reference, shown only once you fill it in
- **Line items**: the same fields as an invoice line, Designation, Quantity, [Unit](invoices.md#creating-an-invoice), Unit price, VAT rate (optional on a quote), a per-line **Discount %** and a work date; drag to reorder, or add a line straight from your [article catalog](../articles.md). The quote PDF shows the Unit column like the invoice PDF
- **Notes** (optional)

There is no per-document "Payment Method" field on a quote.

## Statuses

| Status | Meaning |
| --- | --- |
| **Draft** | Created, not yet sent — editable |
| **Sending** | Send in progress |
| **Sent** | Sent to the client for signature |
| **Send failed** | The last delivery attempt failed |
| **Signed** | Approved by the client — ready to convert to an invoice |
| **Accepted** | Accepted outside the signing link and [marked by you](quote-signing.md#marking-a-quote-accepted-manually); ready to convert to an invoice |
| **Refused** | Declined by the client from their [Client Portal](../client-portal.md) |

## The flow

1. Create a quote and click **Send for signature**.
2. The client signs it online — see [Quote signing](quote-signing.md).
3. Once **Signed** or **Accepted**, click **Convert to invoice** to carry everything over to an [invoice](invoices.md). A quote that was priced by rounding each unit price before multiplying it gets those rounded prices on the invoice (0.125 EUR becomes 0.13 EUR), as printed on the quote.

## First use

With no quotes yet, the page shows *"No quotes yet"* and an **Add New** button.
