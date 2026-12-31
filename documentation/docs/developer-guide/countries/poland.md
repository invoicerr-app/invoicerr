---
title: "Poland e-invoicing in Invoicerr"
description: "Invoicerr ships Poland country data: policy, identifiers, tax, corrections, B2G routing, channel policy and declarations. Which mechanisms are covered, read from the application's own files."
sidebar_label: "Poland (supported)"
keywords: [Poland e-invoicing, FA(3), KSeF]
---

# Poland e-invoicing in Invoicerr

:::tip[Invoicerr supports Poland]
Poland is one of five countries with data files in the per-country catalogues, so the application
runs for a company established there. Support is per mechanism, not a single yes or no.
:::

Poland's entries name KSeF as its invoice transmission platform, and FA(3) as the format it carries.
A Polish seller's foreign-currency invoice also states its VAT in PLN, sourced to the NBP's own
Table A rather than the ECB, frozen at issue.

This page is a pointer by design. Everything Invoicerr knows about Poland lives in its own data
files, and two pages already say it without anyone retyping it:

- [Poland in the country compliance matrix](../country-support/pl.md): every mechanism, and the
  catalogue each answer comes from, regenerated from those files on every docs build.
- [Compliance, Poland](/compliance/pl): the same coverage, written for someone deciding whether
  to use Invoicerr in Poland.

To widen that coverage, or to add a country of your own, see [Adding a
country](../adding-a-country.md): the catalogue files listed on every other page in this directory
are the ones Poland already has.

## NIP

Art. 106e ust. 1 of the VAT act asks every invoice for the seller's tax number (pkt 4) and for the
number under which the buyer received the supply (pkt 5). For a Polish business both are its NIP, the
`LEGAL_ID` scheme of the `identifiers` section of `countries/data/pl.json`. The scheme applies to a
company only and is `required: true`: your company's NIP must be filled in to save Settings or finish
onboarding, and a Polish company client's NIP to save the client. A private client has no NIP and is
not offered the field.

:::info[Clients saved before]
A Polish company client saved without its NIP keeps its record. The client form asks for it at the
next edit, and Validate and Send keep refusing an invoice to it until it is filled in.
:::

## Buyer identifier in FA(3)

The FA(3) file identifies the buyer (`Podmiot2`) from the prefix of the buyer's VAT number, not from
its address:

- a Polish number, with or without the `PL` prefix, is sent as `NIP`;
- a number from another EU member state is sent as `KodUE` (the prefix, so `EL` for Greece and `XI`
  for Northern Ireland) and `NrVatUE` (the number without it), the codes accepted being the
  `TKodyKrajowUE` list of the vendored `schemat_FA3.xsd`;
- any other tax identifier is sent as `NrID`, with `KodKraju` set to the buyer's country when it is
  known;
- a buyer with no VAT number is sent as `BrakID`.

## A deposit whose answer is lost

The invoice deposit (`POST /sessions/online/{ref}/invoices`) is posted once per send attempt: the
HTTP client does not retry it. The queue can still attempt the send again, and KSeF then refuses the
second copy with code 440 (same seller NIP, invoice type and number).

On a 440 the status poller reads the invoice KSeF already holds (`originalKsefNumber`, which needs
the `invoice:read` permission) and compares its SHA-256 with the XML just sent:

| Original invoice | Result |
| --- | --- |
| Same hash | Accepted, under the original KSeF number |
| Different hash | Rejected: another invoice holds this number |
| Not named or not readable | "To verify in KSeF", neither accepted nor rejected; the next sweep tries again |

## KSeF and private buyers

Art. 106ga ust. 2 pkt 4 of the VAT act lifts the KSeF obligation for an invoice « na rzecz nabywcy
towarów lub usług będącego osobą fizyczną nieprowadzącą działalności gospodarczej », a natural
person not carrying on a business. The `ksef` fact in the `channelPolicy` section of
`countries/data/pl.json` records it with `scope.buyerType: ["COMPANY"]`. The fact is `mandated`
from 2027-01-01, and the scope keeps an invoice to a private client outside KSeF.

## Cash method, split payment and exemption basis

Three facts no invoice line can tell are declared by the user, all described in
`countries/data/pl.json`:

- the `cashAccounting` attribute of the `companyProfile` section;
- the `splitPayment` invoice field and the `exemptionBasis` line field of the `countryFields` section;
- the `pl-exempt-other` rate of the `vatRates` section, whose `exemptionBasisField` names that line
  field. The art. 113 rate states its own `exemptionBasis`.

The `mentions` section turns them into the printed wording, and `fa3-provider.ts` reads the same
rules to set `P_16` and `P_18A`, so the PDF and the FA(3) file agree. A corrective invoice goes
through the same rules. `P_17` (self-billing) is always `2`: the seller issues every invoice.

## Fallback payment term

The `paymentTerms.fallbackTerm` entry of `countries/data/pl.json` is the 30 days an invoice's due
date falls back to when the company has no default term of its own (see [Payment
terms](../../user-guide/settings/payment-terms.md)). Art. 6 ust. 1 of the Act of 8 March 2013 on
preventing excessive delays in commercial transactions starts statutory interest 30 days after the
creditor's performance when the contract sets no payment date (`basis: "latePaymentThreshold"`). It
sets no payment term. The application counts the 30 days from the invoice date, not from the
creditor's performance.

## Company-law mentions

The `companyLaw` section of `countries/data/pl.json` prints, under the seller's name on invoices,
quotes, credit notes and purchase orders (pisma i zamówienia handlowe), from the Kodeks spółek
handlowych:

| Legal forms | Printed | Source |
| --- | --- | --- |
| sp. z o.o. | "Sąd rejestrowy: …, KRS 0000123456", "Kapitał zakładowy 5000.00 PLN" | art. 206 § 1 |
| S.A., S.K.A. | register line, "Kapitał zakładowy …, kapitał wpłacony …" | art. 374 § 1, art. 127 § 5 |
| P.S.A. | register line, "Kapitał akcyjny …" | art. 300^61 § 1 |
| spółka jawna, komandytowa, partnerska, sole trader, other forms | nothing | none of these articles binds them |

The NIP of point 3) is the `LEGAL_ID` identifier; the seat and address of point 1) are the company
address. Not modelled: the group of companies (point 5) and the unpaid contributions of a sp. z o.o.
formed from the model agreement. Text read in the Kancelaria Sejmu consolidated text (t.j. Dz. U. z
2024 r. poz. 18, with the amendments up to Dz. U. z 2026 r. poz. 644) on 2026-10-25.

## Declarations

Polish law asks a VAT-registered company for two periodic filings. Invoicerr builds the VAT-UE
statement as a file you export and file yourself, and builds no JPK_VAT file. The `reporting` section
of `countries/data/pl.json` holds one obligation, `pl-vat-ue:summary`, so no declaration fires on
issue, send or payment, and the only thing a Polish company exports is that statement.

| Filing | What the VAT act asks | In Invoicerr |
| --- | --- | --- |
| JPK_VAT (the JPK_V7M or JPK_V7K file) | The VAT return (art. 99 ust. 1) and the VAT records of art. 109 ust. 3, sent together as one electronic document (art. 99 ust. 11c). Monthly, by the 25th of the following month (art. 109 ust. 3b); a small taxpayer filing quarterly still sends its records for each month (art. 99 ust. 2 and 3, art. 109 ust. 3c). | Not built. |
| VAT-UE (informacja podsumowująca) | A summary of intra-Community supplies and acquisitions of goods, triangular supplies, services taxed in the buyer's member state under art. 28b, and call-off stock transfers (art. 100 ust. 1). Monthly, electronically, by the 25th of the month after the tax point (art. 100 ust. 3). | Built as an export, see below. Parts D and F are not produced. |

Text read in the consolidated VAT act (Dz.U. 2025 poz. 775) at api.sejm.gov.pl on 2026-11-17.

### VAT-UE(5) export

`pl-vat-ue:summary` is a `summary` obligation, triggered at period end, counted per month and due on
the 25th of the following month, discharged by the `export` channel `pl-vat-ue-5-xml`. Its legal basis
quotes art. 100 ust. 1, 3 and 8 of the VAT act. It covers invoices and credit notes to business buyers
established in another EU member state (`buyerTaxUnion: EU`), and only for a company whose
`vatUeRegistration` profile attribute is `REGISTERED`, whatever its VAT regime: a seller exempt from
VAT is bound as well when it supplies art. 28b services to such buyers (art. 97 ust. 3 pkt 2). A company
that has not answered the attribute gets its documents flagged as undetermined, not skipped.

The format (`reporting/period/pl-vat-ue-5-format.ts`) writes the official VAT-UE(5) schema, version
1-0E. Goods go to part C (`Grupa1`) and services to part E (`Grupa3`), one entry per buyer, the line's
article type deciding which. A buyer's country is written as its VAT prefix (Greece is `EL`), and the
VAT number without that prefix. Amounts are whole zloty taken from the PLN conversion frozen on the
invoice when it was issued, never converted again. When one invoice mixes goods and services, its
stored PLN total is shared between the two in proportion to the lines' own amounts, to the grosz, so
the stored total is kept exactly. Two further profile and company facts are needed: the company's NIP
(its `LEGAL_ID`) and the `taxOfficeCode` profile attribute, the 400 tax office codes of the schema.

The schema and the files it imports are vendored in `formats/vendored/pl-vat-ue/` with their
`schemaLocation` rewritten to local file names, and the format's spec validates the output against
them with `validateXsd`.

Not covered: parts D (acquisitions) and F (call-off stock); triangular transactions, always written as
not triangular; correction filings, always written as the first filing; natural-person taxpayers,
always written as a non-natural person; and the exclusion of art. 28b services that are exempt or
taxed at 0 %, because the reverse-charge mark is not stored on an invoice.

### Recapitulative statement parts

The `codeLists` section of `countries/data/pl.json` carries `vatUePart`, the part of the VAT-UE(5)
summary return (informacja podsumowująca) an intra-Community operation is reported in. Each entry is
selected by an `operation` input: `C` for `GOODS_SUPPLY` (wewnątrzwspólnotowe dostawy towarów), `D` for
`GOODS_ACQUISITION` (wewnątrzwspólnotowe nabycia towarów), `E` for `SERVICE_SUPPLY` (the services of
art. 100 ust. 1 pkt 4 of the VAT act) and `F` for `CALL_OFF_STOCK_TRANSFER` (goods moved to another
member state under a call-off stock arrangement). Any other operation throws `UnmappedCodeError`. The
triangular-trade mark of parts C and D (column d, art. 135 to 138 of the VAT act) is a flag on the row,
not a part, so it is not in the list. The list is read only through `code-lists/lookup.ts`; no
export reads it. Source: Dz.U. 2022 poz. 332, the consolidated text of the
Minister of Finance regulation of 26 June 2020, annex 1 (form) and annex 2 (explanations, points 4 to
7), read at api.sejm.gov.pl on 2026-11-13.

## See also

- [What the EU ViDA package changes for invoices](https://invoicerr.app/europe/vida/)
- [The EN 16931 e-invoicing standard](https://invoicerr.app/e-invoicing/en-16931/)
