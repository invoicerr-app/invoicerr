---
sidebar_position: 6.5
---

# Declarations

Some countries require you to tell the tax authority about your invoices or payments yourself,
whatever way the invoice reached your client. Invoicerr files these declarations for you when your
country requires one and the matching channel is connected.

## When Invoicerr files a declaration

| What you do | What gets declared |
| --- | --- |
| **Validate** an invoice (numbered and locked, not sent) | Declarations due on issue, such as Portugal's communication to the AT |
| **Send** an invoice | Declarations due on issue, if not already filed, and declarations due on sending, such as France's e-reporting of sales to private clients |
| **Record a payment** | Declarations due on payment, such as France's payment data |

An invoice you validate and send later is declared once, not twice.

If Invoicerr cannot tell whether a declaration is due (for example the client has no type, or your
company has not declared its size category), it does not guess: the declaration shows as blocked
with the reason, and you can complete the missing information.

## Following your declarations

The **Declarations** page (route `/declarations`) lists every declaration attempt, most recent
first, with the authority's answer. A declaration that could not be filed (missing credentials, an
authority error after every retry) shows there as blocked or failed, so nothing fails silently.

## Period declarations

Some obligations are not filed document by document but once per period (a month, a quarter or a
year): a summary of your sales. For these, the **Periods** tab of the Declarations page lists the
recent periods, each with a status:

| Status | Meaning |
| --- | --- |
| Due | The filing date is not reached and nothing has been exported |
| Overdue | The filing date has passed and nothing has been exported |
| Exported | You exported the period and the documents have not changed since |
| Changed since export | A document was issued or corrected after your export |
| Filed | You marked the export as filed |

Documents count on their issue date. Credit notes are subtracted. **Export** downloads a CSV file of
the period, grouped as the obligation requires, and keeps it as a numbered version. Once you have
filed it with the authority, use **Mark as filed**. If the period changes afterwards, the status
becomes "Changed since export" and exporting again creates version 2, which you file in turn.

A period lists no row until it holds at least one document. A document in a currency other than the
one the obligation counts in is not converted by guesswork: the period shows the document with the
reason, and the export is refused until you fix it.

:::info[Nothing is sent for you]
Invoicerr prepares and tracks the period file. You file it with the authority yourself, then mark it
as filed.
:::
