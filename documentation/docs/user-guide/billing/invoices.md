---
sidebar_position: 4
---

# Invoices

The **Invoices** page is where you bill your clients. You can create invoices from scratch or convert a signed [quote](quotes.md).

Invoices are grouped by month of their date, in the order you sorted them. Each row leads with the
client (initials and name), then the invoice number and dates, its status, and its total **including
VAT**, labelled "incl. VAT" under the figure, before any payment or credit note. What is still owed
on it is in its settlement panel.

A status is always a small shape next to a word, never a colour alone: an open circle for a draft, a
half disc for an invoice on its way, a check for an approved one, a full disc for a paid one, a
triangle for a late one and a circled cross for a rejection.

## Actions

- **New Invoice**: create an invoice, on its own page
- **Import** / **Import CSV**: record a past invoice from a previous tool; see
  [Migrating from another tool](migrating-from-another-tool.md)
- **Search** — find an invoice by its number or client name
- **Filter**: pick one or more statuses in the segmented control above the list: **Draft**, **Validated**, **Sending**, **Sent**, **Send failed**, **Cancelled**, **Imported**
- **View** (eye icon) — read-only details
- **Preview PDF** / **Download PDF** - open the invoice's PDF in a new tab, or save it to your computer as a file named after the invoice's number (see [PDF file name](#pdf-file-name))
- **Download normalized XML** - once the invoice has been numbered: **CII**, **UBL**, **Factur-X**, **FA(3)** (Polish KSeF), **FatturaPA** (Italian SdI), **Peppol BIS Billing 3.0**, and **XRechnung**. An **Imported** invoice also offers **Download original** - see [Migrating from another tool](migrating-from-another-tool.md#downloading-the-original)
- **Validate** - assign the invoice's legal number and lock it, without sending anything. A warning
  appears first: this is final, correct a mistake with a credit note afterwards, the same as for a sent
  invoice. For a French domestic invoice to a business client, or any Italian domestic invoice,
  validating also transmits it through your accredited channel (PDP for France, SdI for Italy). A
  French invoice to a private client needs no PDP and is only numbered and locked. Each country's own law treats the invoice
  as not genuinely issued until it reaches that channel - the warning dialog says so explicitly in
  that case, naming the channel and stating it cannot be undone; see
  [France](../../developer-guide/countries/france.md#validate-and-the-pdp-mandate) and
  [Italy](../../developer-guide/countries/italy.md#validate-and-the-sdi-mandate). For every other
  invoice, **Send** stays a separate, later step. Validating is refused while the client has no
  address or no city, and while your company or the client lacks an identifier your country's law
  requires on this invoice (see
  [Identifiers on the PDF](#identifiers-on-the-pdf)); the message names what is missing
  and links to the client
- **Send**: deliver the invoice through email or, once connected, a country's e-invoicing channel (KSeF, SdI, PDP…). Available both before and after validating; sending an already-validated invoice never re-assigns its number, it only delivers it
- **Record payment**: enter a payment received (amount, date, method), or use
  [Bank Reconciliation](bank-reconciliation.md) to confirm one from an imported bank statement. See
  [Recording payments](#recording-payments)
- **Edit** — available only while the invoice is still a **Draft**; once sent, a mistake is fixed with a correction, not a re-edit
- **Delete** - available only on a **Draft**, after a confirmation; see [Deleting a draft](#deleting-a-draft)
- **Correct** (scale icon, appears once an invoice is **Validated**, **Sent** or **Send failed**): opens the correction routes for this invoice; see below. This is also where **cancelling** an invoice lives: an invoice that reached "Sent" is never removed, only cancelled, and only where this country's law allows it
- **Issue credit note** - start a [credit note](credit-notes.md) correcting this invoice's own lines

## Creating an invoice

Click **New Invoice**. A page of its own opens (its address ends in `/new`): every field on the left,
in sections, and the invoice building itself on the right as you type, the lines, the totals and the
client as your client will read them. The save action stays at the bottom of the page. A draft you
open later shows the same sheet beside its form. On a phone, **Edit** and **Preview** at the top
switch between the two, a filled line folds into one summary (tap it to edit it again), the
**Options** section stays folded until you open it, and the total stays in view next to the save
action. Everything is checked when you save; a field that needs attention is brought into view with
its message under it. Fill in:

- **Client** (required): pick an existing client, or use **Create new client** to add one on the spot
  with just a name and a country. The client must be complete before the invoice is validated or sent;
  see [Clients](../clients.md#completing-a-client-before-invoicing)
- **Date** and **Due date** (both required). The due date is filled in as soon as you pick the date, from your [payment terms](../settings/payment-terms.md); you can still change it. The due date cannot be before the invoice date: an invoice with an earlier due date is refused when you save it
- **Currency** (required)
- **Origin document** and **Corrects invoice** (optional) - links back to the quote/invoice this one was raised from, or the invoice it corrects. Draft invoices are not offered
- **Client reference / PO number** (optional) — the buyer's own reference, shown only once you fill it in
- **Line items** — Designation, Quantity, Unit, Unit price, VAT rate, and a per-line **Discount %**; drag to reorder, or add a line straight from your [article catalog](../articles.md)
- **Notes** (optional)

The **Unit** field is a list you can also type into. Clicking it, or reaching it with the keyboard,
opens the common units (piece, unit, hour, day, week, month, year, kilogram, gram, litre, metre,
kilometre, set, box) in your language; typing narrows the list, the arrow keys and Enter pick an
entry, and any other text you type is kept as it is. Unit is optional.

A unit picked from the list is stored as its UN/ECE Recommendation 20 code (for example `HUR` for
hour or `H87` for piece): the e-invoice XML carries that code, and the PDF prints the unit's name in
the document's language. A unit typed by hand is printed as typed and exported as the generic code
`C62` ("one"), so the XML stays valid. Units typed in English before the list existed (`hour`,
`day`, `kg`, `m` and similar) keep the code they were always exported with, so the XML of an
invoice already issued does not change.

Quotes, invoices, credit notes and received invoices all offer the same line fields, Unit included.

:::info[Units typed before the list existed]
On upgrade, units typed as free text on draft quotes, invoices and credit notes are converted to
their code when the text names exactly one unit (`h` becomes hour). Anything ambiguous, such as `m`
(metre or minute), stays as typed. A quote that was sent, signed or accepted, and an issued invoice
or credit note, are never modified.
:::

When you type a **Designation**, matching items from your [article catalog](../articles.md) are
offered under the field. A small spinner shows at the right of the field while the search is
running, and the list says so when nothing in the catalog matches.

There is no per-document "Payment Method" field: every enabled [payment method](../billing/payment-methods.md) your company has turned on is printed on the invoice automatically - unless the client has its own [restriction](../clients.md#restricting-payment-methods-for-a-client), in which case only the methods you allowed for that client are printed. The one actually used is only recorded afterwards, when you record the payment.

### Work date and delivery date

A line's work date is printed on the PDF and carried into the CII, UBL, Factur-X, XRechnung and
Peppol files:

- no line is dated: the delivery date is the invoice date;
- every line has the same date: that date is the delivery date;
- the dates differ: the file states an invoicing period from the earliest to the latest, and each
  line its own date. A line without a date counts as the invoice date.

A credit note linked to an invoice keeps the work dates of the lines it corrects. There, a line
without a date counts as the corrected invoice's date, never the credit note's.

When the dates differ, and on an intra-Community supply, the file also states a delivery address: the
buyer's city, post code and country. No field lets you enter another delivery address.

The KSeF FA(3) file states the delivery date only when it differs from the invoice date:

- no line is dated, or every line has the invoice date: the file states no separate delivery date;
- every line has the same other date: it is the invoice's delivery date (`P_6`);
- the dates differ: each line dated other than the invoice date states its own (`P_6A`), with no
  invoicing period.

A Polish corrective invoice (KOR) states only the dates entered on its own lines, compared to its own
invoice date. To show the work dates of the corrected invoice, enter them again on the KOR.

FatturaPA files do not carry the work dates of the lines. They state the invoice date only.

### Creating from a quote

Once a quote is **Signed**, click **Create invoice** on the quote. The client, currency, notes and
every line field (unit, discount, work date and the rest) carry over. The invoice is dated today and
its due date is filled from your [payment terms](../settings/payment-terms.md), never from the
quote's validity date. You can adjust everything before finalising.

**Duplicate** on an invoice makes a new draft dated today, with its due date recalculated the same
way. It is offered on draft, validated, sent, send failed and cancelled invoices, but not while an
invoice is being sent, and not on an imported one. Quotes offer it on draft, sent, send failed, signed,
accepted and refused: a duplicate of a quote is dated today and stays valid for as long as the source
was.

A duplicate of an invoice raised from a quote, including each recurring occurrence, is not linked to
that quote and is not a deposit: see [Quotes](quotes.md#cancelled-credited-and-duplicated-invoices).

### Recurring invoices

There is no "recurring" choice at creation time. Once an invoice exists, its row menu offers a
**duplicate/recurrence** action that schedules a fresh copy on a cadence you set (with an optional
"then send" step) — see the row's own action menu on an existing invoice.

[Deleting a client](../clients.md#deleting-a-client) pauses the recurrences of its invoices and quotes.

A recurrence can be created from any status that offers **Duplicate**, except cancelled: a cancelled
invoice can be copied by hand, but cannot feed a recurrence. If the source of an existing recurrence is
cancelled, its next occurrences are refused.

Each occurrence is dated the day it is created, with the due date moved by the same delay. The work
date of the source lines is not copied: it describes a service already billed.

A first occurrence in the past creates one copy for each date already passed, one after another. The
dialog states how many before you confirm. Those copies are dated the day they are created, and their
lines carry the passed date as work date. With "then send" on, they are all sent.

Turning a recurrence off and on again does not catch up: it starts again at its next date, today
included.

## Deleting a draft

A draft invoice has no number yet, so you can delete it: choose **Delete** in the row's menu or on the
invoice's own page, then confirm. The draft is removed permanently.

The delete is refused, with a message saying why, while something still depends on the draft:

- a credit note names it as the invoice it corrects: delete that credit note first;
- a recurrence uses it as its template: delete the recurrence first;
- another invoice names it as its origin: delete that invoice first.

Time entries that were billed into the draft become unbilled again, ready for another invoice.

:::info[Why a numbered invoice cannot be deleted]
Validating or sending an invoice gives it a number from your continuous sequence, and an issued number
must never disappear from it. From then on **Delete** is no longer offered, and the server refuses it
even when asked directly through the API. Correct the invoice with a [credit note](credit-notes.md)
or, where your country allows it, cancel it; see [Correcting an invoice](#correcting-an-invoice).
:::

## Correcting an invoice

Click the scale icon on a **Validated**, **Sent** or **Send failed** invoice to see the correction routes your seller country's law allows for it. Only routes you can actually consider are listed. Each route carries a short, plain-language explanation of what it means for you and, where the law provides one, a short legal reference (for example "Art. 106j ust. 1, VAT Act"), never the raw legal research notes behind the app's own country data.

- **Required** or **Allowed** routes are choosable. Picking one that this app implements (an internal credit note, a local cancellation, or, for Poland, a corrective invoice) takes you straight to the pre-linked screen (for a credit note, with all of the invoice's lines already checked); picking one your country's law permits but this app doesn't implement yet shows an honest "not implemented" message instead of pretending to run something.
- **Not established** routes are shown but not choosable: the law hasn't settled whether this country allows them.
- Routes your country's law forbids outright are never shown. If every route for this country is forbidden, the dialog says so in one sentence instead of leaving an empty list.

Choosing a local cancellation asks you to confirm first: it is irreversible, and the invoice's number is never reused. If the invoice took stock, the confirmation also lets you choose whether to put the items back; see [Stock tracking](../articles.md#stock-tracking).

## Rejected by the e-invoicing platform

When you send through an e-invoicing platform (SuperPDP, KSeF, Chorus Pro), the platform can refuse the invoice. Its status stays **Sent**, but the invoice is marked **Rejected by the platform** everywhere it appears:

- on the dashboard, in a red alert counting the rejected invoices;
- on its row in the invoice list, with the reason the platform gave;
- on the invoice itself, in a banner with that reason and a **Correct and resend** button, which opens the same correction routes as the scale icon;
- in the client statement and in the bank reconciliation suggestions.

:::info[Still owed, but not chased]
A rejection does not cancel what your client owes you, so a rejected invoice still counts in your receivables. It is however left out of automatic payment reminders and of the dashboard's **To chase** list until it is corrected.
:::

The mark disappears on its own once the platform accepts the invoice, or accepts the credit note or corrective document issued for it.

## Negative amounts on a received invoice

A received invoice accepts negative totals, quantities and unit prices, whether uploaded or imported:
it records what your supplier billed. The documents you issue keep their usual limits.

## Credit notes from a supplier

A received document has a **Document type**: invoice or credit note. It is read from the type code of
a structured file (UBL, CII or Factur-X), whether uploaded or received from your accredited platform,
and then cannot be changed. For a scan or a plain PDF, choose it yourself.

| Read as | Type codes |
| --- | --- |
| Invoice | 380, 384, 386, 389, 393, 471, 472, 473, 500, 501 |
| Credit note | 261, 262, 381, 396, 502, 503 |

A credit note is labelled in the list and on its page. No payment can be recorded on it, and it is not
added to the received amounts pending on the dashboard. It is not deducted from them either, and is not
offset against the supplier's invoices.

A file with any other code gets an **Unknown document type** warning: choose the type and save.

Documents recorded before this distinction existed are corrected from their original file when the
server starts.

## The same supplier invoice twice

Saving a received invoice is refused when the same supplier invoice is already on record, for example
when you upload the UBL file and then the Factur-X of one invoice. Two records match when they have:

- the same document type (a credit note may carry the number of the invoice it corrects),
- the same supplier invoice number,
- the same supplier: the linked supplier when both records have one, the printed name otherwise,
- an issue date in the same year, when both records have a date.

Rejected records never block.

An invoice deposited by your accredited platform (PDP) is never refused on arrival, because it was
legally delivered. It is checked when you approve it, and approval is refused if the same invoice is
already approved.

When you are refused, open the record named in the message. Keep one of the two, and reject or delete
the other.

## Statuses

| Status | Meaning |
| --- | --- |
| **Draft** | Created, not yet sent — editable |
| **Validated** | Numbered and locked, not sent from Invoicerr. The balance is tracked from here |
| **Sending** | Send in progress |
| **Sent** | Delivered to the client. The balance (**Unpaid**, **Partially paid**, **Settled**) is shown alongside the status rather than replacing it |
| **Send failed** | The last delivery attempt failed. The invoice is still owed |
| **Cancelled** | Voided; no longer legally in force |

## Recording payments

**Record payment** is offered on a validated, sent, send failed or imported invoice, in its row and on
its own page, for as long as something is still owed. An invoice can be paid in several instalments: each
payment is listed in the invoice's settlement panel, and the settlement mark reads **Partially paid** (a
half-filled circle) until the balance reaches zero.

A **Validated** or **Send failed** invoice can be paid without being delivered by Invoicerr, for example
when you downloaded the PDF and mailed it yourself. It counts as unpaid or overdue like a sent one, but
automatic reminders never email it and it does not appear in the [client portal](../client-portal.md).

The same payment sent twice within a few seconds (for instance by a double-clicked **Confirm**) is recorded
once: the second request is refused.

An invoice with nothing paid yet whose due date has passed reads **Late**, with a triangle, in the list
and on its page.

Once nothing is owed any more, whether through payments, [credit notes](credit-notes.md) or both, the
settlement mark reads **Settled** and a check takes the place of **Record payment**, in the list and
on the invoice's page. The action is no longer offered there.

:::info[Money received after the invoice is settled]
A payment that still arrives afterwards, through an online payment link or
[Bank Reconciliation](bank-reconciliation.md), is recorded rather than refused. The settlement panel
then shows the amount paid on top as an **Excess**, so you can refund it or issue a
[credit note](credit-notes.md).
:::

## Download formats

| Format | Use case |
| --- | --- |
| **PDF** | Standard printable invoice |
| **CII** | UN/CEFACT Cross Industry Invoice XML |
| **UBL** | Universal Business Language 2.1 XML |
| **Factur-X** | French e-invoicing standard (PDF/A-3 with embedded CII) |
| **FA(3)** | Polish KSeF national schema |
| **FatturaPA** | Italian SdI national schema |
| **Peppol BIS Billing 3.0** | Pan-European Peppol network format |
| **XRechnung** | German public-sector e-invoicing (KoSIT) |

The XML formats are available once the invoice has its number: validated, sending, sent or send failed.

### PDF file name

**Download PDF** saves the file under the document's number, for example `INVOICE-2026-0001.pdf`. A
document with no number yet (a draft) is saved as its type, status and the first eight characters of
its identifier, for example `Invoice Draft cmvoks8p.pdf`. Characters a file name cannot hold, such as
`/`, become `-`. **Preview PDF** saves nothing: it opens the same PDF in a new browser tab. The same
rule applies to every document type.

## Identifiers on the PDF

The PDF prints, under each party's address, every identifier filled in on your company and on the
client (SIREN, VAT number, NIF, Partita IVA, ...), each under the name its own country gives it.

Some of them are mandatory on an invoice, depending on your country's law and on the sale. For
example, in France: your SIREN always, your VAT number unless you use the small-business VAT
exemption, the SIREN of a French business client (never of a private client, who has none), and both
VAT numbers when you invoice a business in another EU country. While the invoice is a draft, its PDF
marks each mandatory identifier that is still empty as missing, in red and in the language of the
PDF. The PDF the client receives never shows that marker.

**Validate** and **Send** refuse an invoice while one of those mandatory identifiers, or one of the
[company-law mentions](#company-law-mentions-on-the-pdf) your legal form requires, is empty. The
message names each one, under its country's name and with whose it is (your company or the client),
and offers a button to the place to fill it in: **Edit company** when your company lacks one, **Edit
client** otherwise. A draft can always be saved.

:::info[Where the list comes from]
The rules for each country are sourced to its invoicing law and listed on its
[country support page](../../developer-guide/country-support/index.md), under "Required identifiers".
The app reads a client of type **Company** as a business and a client of type **Individual** as a
private person: it does not know whether a client is registered for VAT.
:::

## Company-law mentions on the PDF

Right under your company name, the PDF prints the company-law mentions your country requires of your
legal form: for example "SAS au capital de 1000.00 EUR" and "RCS Lyon" in France, the register court,
register number and managing directors of a German GmbH, or the registry office and share capital of
a Portuguese sociedade por quotas. They are printed in the language of the document, on the document
types your country's law names (invoices, quotes, credit notes and purchase orders for the European
countries, invoices only for Algeria). You fill them in under
[Company-law details](../settings/company-branding.md#company-law-details).

A form without share capital, such as a French individual entrepreneur, never prints a capital line.
While the invoice is a draft, a required value still empty is marked as missing, like an identifier,
and the PDF the client receives leaves that mention out. **Validate** and **Send** refuse the invoice
until it is filled in, with the same message and the same **Edit company** button as a missing
identifier. A company that has not chosen its legal form yet is asked for it first.

:::info[Where the list comes from]
Each mention is sourced to its country's company law (Code de commerce, GmbHG and HGB, codice civile,
Código das Sociedades Comerciais, Kodeks spółek handlowych, Algerian invoicing decree) and explained on
that country's page under "Company-law mentions".
:::

## Payment terms on the PDF

The invoice PDF prints its payment terms under the date, counted in calendar days from the invoice
date to the due date: **Net 30** for a due date 30 days later, **Due on receipt** when both dates are
the same day. An end-of-month term prints the actual number of days it gives, for example **Net 46**
for an invoice dated 15 October and due on 30 November. No line is printed when the due date is
missing or earlier than the invoice date. Quotes never print one: their due date is a validity, not an
agreed term. The line is printed in the language of the document.

## Name of the tax on the PDF

The PDF names the tax the way your company's country levies it. A country with a sales tax instead
of a VAT (its country file declares a `SALES_TAX` tax system) prints **Sales tax 8.25% on ...** in the
totals and **Sales tax rate** as the line column, on every document type; every VAT country keeps
**VAT**. On a received invoice, the net amount, tax amount, gross amount and unit price say **sales
tax** too. The wording follows the language of the document.

In a sales tax country the same name is used on screen, on the form and in the totals. On an invoice
only, a blank **Sales tax rate** is filled with the buyer's state rate when the invoice is sent. Until
then, the totals exclude sales tax for that line. On a credit note, the rate is required. On a quote
and a received invoice, it is optional, and no state rate is filled in. On an invoice, quote or credit
note for a sale within your own country, each tax line of the PDF also names the buyer's state, for
example **Sales tax (CA) 7.25% on ...**.

## Amounts in the email

The amounts in the covering email and in payment reminders are written in your company's document
locale, the same way as on the PDF. A company with no document locale keeps the plain form, such as
**1379.00 USD**.

## VAT in your own country's currency

If your company is established in France, Poland or Italy and you invoice a client in a foreign currency, the law requires the VAT amount (and, in Italy, the taxable amount too) to also be stated in your own country's currency. When this applies, the invoice's PDF and detail page print that converted figure next to the invoice's own currency, together with the exchange rate and its date.

The rate is looked up once, at the moment the invoice is numbered, and frozen from then on: it never changes on a later read, even if your exchange rate table is updated afterwards. France and Italy use the daily European Central Bank rate; Poland uses the National Bank of Poland's Table A rate for the business day before the invoice, as its own law requires. If no rate exists yet for the currency you're invoicing in (for example a currency Poland's own source doesn't publish), sending is refused rather than guessing: pick a different currency or wait for the source to publish one.

This only applies to invoices for now: a credit note correcting such an invoice does not yet carry the conversion. See the [country compliance matrix](../../developer-guide/country-support/index.md) and the per-country pages under [Countries](../../developer-guide/countries/index.md) for the exact sourced rule behind each country.

## First use

With no invoices yet, the page shows *"No invoices yet"* and a **New Invoice** button. If you have a signed quote, use **Create invoice** from the [Quotes](quotes.md) page to skip data entry.
