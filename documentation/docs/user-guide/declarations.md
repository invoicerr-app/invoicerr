---
sidebar_position: 6.5
sidebar_label: Declarations
---

# Tax declarations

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

An invoice issued before the date your company's obligation starts is never declared, even when it is
paid after that date. This also applies to invoices imported from another tool.

A declaration shown as blocked on such an invoice is marked **Not required** when Invoicerr starts.
The blocked line stays in the history, and the invoice no longer shows a declaration issue. Lines
blocked on invoices issued from the start date onwards do not change.

Whether a line is goods or a service comes from its catalog article, else from the line's
**Supply type** when your company's invoices have that field. An invoice already imported or sent
with neither cannot be completed afterwards.

## Payments on imported invoices

The tool you used before may already have declared a payment on an invoice you
[imported](billing/migrating-from-another-tool.md). When such a payment would be declared, Invoicerr
asks before recording it, whether you record it from the invoice or by
[reconciling a bank statement](billing/bank-reconciliation.md):

- **Record without declaring**: it was already declared. Nothing is sent, and the Declarations page
  shows the payment as not required, with the reason.
- **Record and declare**: it was not. It is declared like any other payment.
- **Cancel**: nothing is recorded.

Invoices issued in Invoicerr, and payments that are not declared anyway, are not asked about. Through
the API or an automation, a `record-payment` without the answer is refused and nothing is recorded:
send `alreadyDeclared` (`true` or `false`) in the action's `params`, or in the body of the bank
reconciliation request. The refusal carries the code `DECLARATION_ANSWER_REQUIRED`.

For a French professional client, "Record and declare" on an imported invoice shows as blocked with
the accredited platform: a payment status is attached to the invoice the platform holds, and it never
received this one.

## Following your declarations

The **Declarations** page (route `/declarations`) lists every declaration attempt, most recent
first, with the authority's answer. A declaration that could not be filed (missing credentials, an
authority error after every retry) shows there as blocked or failed, so nothing fails silently.

Each line shows the whole reason and, for payment data, the amount and date of the payment.

## Retrying or marking a declaration as done

On the latest blocked or failed line of a declaration, owners and admins can choose:

- **Retry**: sends it again, once you have fixed what the reason says. If it fails again, a new line
  gives the new reason. A cancelled payment cannot be retried.
- **Mark as done**: you checked on the platform that it is there. Nothing is sent, the history keeps
  who said so, and it cannot be retried afterwards.

For an imported invoice, **Retry** first asks whether it was already declared.

:::info[When the reason starts with "To check"]
The platform may already hold this payment. Look at the invoice on the platform before doing
anything, then use **Mark as done** if it is there.
:::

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

Documents count on their issue date. Credit notes are subtracted. **Export** downloads a file (a CSV unless the country has its own format) of
the period, grouped as the obligation requires, and keeps it as a numbered version. Once you have
filed it with the authority, use **Mark as filed**. If the period changes afterwards, the status
becomes "Changed since export" and exporting again creates version 2, which you file in turn.

A period lists no row until it holds at least one document. A document in a currency other than the
one the obligation counts in is not converted by guesswork: the period shows the document with the
reason, and the export is refused until you fix it.

### Filing the Polish VAT-UE statement

A Polish company registered as a VAT UE taxpayer files a monthly summary statement (VAT-UE) of its
supplies to businesses in other EU countries, by the 25th of the following month. This applies to a
company exempt from VAT as well, when it supplies services taxed in the buyer's country.

1. In the company settings, set **Intra-EU VAT registration** to registered, then choose your **Tax
   office**. Your NIP must also be filled in.
2. In **Periods**, open the month and press **Export**. Invoicerr downloads the VAT-UE(5) XML file:
   goods in part C and services in part E, one line per buyer with its country code and VAT number,
   in whole zloty.
3. File it yourself with e-Deklaracje or the Klient KaS portal, then press **Mark as filed**.

The amounts are the zloty conversion saved on each invoice when you issued it. An invoice that has no
such conversion, or whose buyer has no VAT number, is shown with the reason and blocks the export until
you fix it. A company that has not answered the registration question sees its invoices flagged for
the same reason. Acquisitions (part D), call-off stock (part F) and triangular transactions are not
covered: complete them in the form before filing if you have any.

:::info[Nothing is sent for you]
Invoicerr prepares and tracks the period file. You file it with the authority yourself, then mark it
as filed.
:::

### Filing a German recapitulative statement (ZM)

If your company is in Germany and sells goods or services to businesses in other EU countries, the
Periods tab lists the quarters of the **Zusammenfassende Meldung**. A company under the small-business
rule of § 19 UStG (the VAT exemption setting) sees none.

1. Open the Periods tab once the quarter has ended and choose **Export**. The file lists one line per
   buyer VAT ID and kind of supply (`L` goods, `S` services), in whole euros, credit notes negative.
2. In Mein ELSTER, open the Zusammenfassende Meldung form and import the CSV file.
3. Check the imported lines, send the statement, then use **Mark as filed** in Invoicerr.

The statement is due by the 25th day after the quarter. A client without a VAT number, or a document
Invoicerr cannot classify, blocks the export with the reason. More than 1 500 lines are refused; a
company that must file monthly (above 50 000 EUR of goods in a quarter) builds those months outside
Invoicerr for now.
