---
title: "Germany e-invoicing in Invoicerr"
description: "Invoicerr ships Germany country data — policy, identifiers, tax, corrections, B2G routing and channel policy. Which mechanisms are covered, read from the application's own files."
sidebar_label: "Germany (supported)"
keywords: [Germany e-invoicing, XRechnung, ZRE, OZG-RE]
---

# Germany e-invoicing in Invoicerr

:::tip[Invoicerr supports Germany]
Germany is one of five countries with data files in the per-country catalogues, so the application
runs for a company established there. Support is per mechanism, not a single yes or no.
:::

Germany's entries name ZRE and OZG-RE as the public-sector invoice receipt platforms, and XRechnung
as the format they carry.

This page is a pointer by design. Everything Invoicerr knows about Germany lives in its own data
files, and two pages already say it without anyone retyping it:

- [Germany in the country compliance matrix](../country-support/de.md) — every mechanism, and the
  catalogue each answer comes from, regenerated from those files on every docs build.
- [Compliance — Germany](/compliance/de) — the same coverage, written for someone deciding whether
  to use Invoicerr in Germany.

To widen that coverage, or to add a country of your own, see [Adding a
country](../adding-a-country.md): the catalogue files listed on every other page in this directory
are the ones Germany already has.

## Fallback payment term

The `paymentTerms.fallbackTerm` entry of `countries/data/de.json` is the 30 days an invoice's due
date falls back to when the company has no default term of its own (see [Payment
terms](../../user-guide/settings/payment-terms.md)). BGB § 286 Abs. 3 puts a debtor in default at
the latest 30 days after the due date and receipt of the invoice (`basis: "latePaymentThreshold"`).
It sets no payment term: without an agreed date a claim is due at once (BGB § 271 Abs. 1). The
application counts the 30 days from the invoice date, not from receipt of the invoice.

## Company-law mentions

The `companyLaw` section of `countries/data/de.json` prints, under the seller's name on invoices,
quotes, credit notes and purchase orders (Geschäftsbriefe and Bestellscheine):

| Legal forms | Printed | Source |
| --- | --- | --- |
| GmbH, UG (haftungsbeschränkt) | "GmbH, Registergericht: Amtsgericht München, HRB 12345", "Geschäftsführer: …" | § 35a Abs. 1 GmbHG, § 5a Abs. 1 GmbHG |
| GmbH, UG (haftungsbeschränkt) | "Vorsitzender des Aufsichtsrats: …", only when filled in | § 35a Abs. 1 GmbHG ("sofern die Gesellschaft einen Aufsichtsrat gebildet …") |
| AG | register line, "Vorstand: …", "Vorsitzender des Aufsichtsrats: …" | § 80 Abs. 1 AktG |
| e.K. | register line | § 37a Abs. 1 HGB, § 19 Abs. 1 Nr. 1 HGB |
| OHG, KG | register line | § 125 Abs. 1 HGB, § 177a HGB |
| Einzelunternehmen (not registered), other forms | nothing | § 37a HGB binds a registered Kaufmann |

The register number is the `LEGAL_ID` identifier (Handelsregisternummer), quoted by the template; the
Sitz is the company address. Capital is printed by no mention: § 35a and § 80 only ask for it when the
company states it. The texts speak of Geschäftsbriefe, not invoices; an invoice addressed to a client
is read as one, which this research did not settle against case law. Not modelled: the partners'
details of a KG with no natural person as partner (GmbH & Co. KG, § 125 Abs. 1 Satz 2 HGB),
liquidation, branches of foreign companies. All texts were read at gesetze-im-internet.de on
2026-10-25.

## Recapitulative statement codes

The `codeLists` section of `countries/data/de.json` carries `zmUmsatzart`, the three letters a
Zusammenfassende Meldung line puts in its `umsatzart` element: `D` (Dreiecksgeschäft, triangular
trade), `L` (innergemeinschaftliche Lieferung, intra-Community supply of goods) and `S` (sonstige
Leistung, intra-Community service). The list is read only through `code-lists/lookup.ts`; the
CSV export below writes `L` and `S` itself. Source: BZSt, Massendatenschnittstelle ELMA,
Fachverfahrensspezifische Schnittstellenbeschreibung (SSB) 1.0.2, 11.12.2025, section 2.7 Tabelle 7,
read on 2026-11-11.

## Recapitulative statement export (ZM)

The `reporting` section of `countries/data/de.json` declares the obligation `bzst:zm` (§ 18a UStG): a
`summary` due at `period-end`, discharged by the `export` channel `elster-zm-csv-v3`, counted per
quarter and due on the 25th day after the quarter. Periods count on the invoice issue date (§ 18a
Abs. 8 UStG). Invoicerr builds the file and you import it in Mein ELSTER; nothing is filed for you.

- **Lines.** The scope is the tax engine's `EC_SALES_LIST` classification: an invoice or credit note to
  a business buyer established in another member state of the seller's tax union
  (`sameTaxUnion` on the scope entry, read from `tax/tax-unions/`). The buyer must carry a VAT ID.
- **Small businesses.** The company profile attribute `vatRegime` derives from the `exemptVat` setting
  (`SMALL_BUSINESS` or `REGULAR`); the obligation's seller condition keeps only `REGULAR`, so a § 19
  company sees no ZM.
- **Rows.** One row per buyer VAT ID and kind of supply, the net amount summed and rounded half-up to
  whole euros, a credit note counted negatively. Goods are `L`, services `S`. Triangular transactions
  (`D`) are not produced.
- **File.** `period/elster-zm-csv-format.ts`: a `#v3.0` version line, the header
  `Laenderkennzeichen,USt-IdNr.,Betrag(EUR), Art der Leistung`, then `country,number,amount,kind`
  lines, comma separated, LF line endings, ASCII only (so UTF-8 and ISO 8859-15 agree). At most 1 500
  rows; a larger period is refused with `ZmRowLimitExceededError`, an empty one with `ZmNoRowsError`.
- **Monthly filers.** A company above 50 000 EUR of intra-Community supplies of goods in a quarter
  files monthly (§ 18a Abs. 1); the Periods tab lists quarters, so such a company cannot export a
  single month yet.

:::warning[Unverified details]
Source of the layout: the ELSTER user guide "CSV-Format der Import-Datei im BZSt-Verfahren
Zusammenfassende Meldung", 03.11.2015,
https://download.elster.de/bop/importsheet/Benutzeranleitung_ZM_Import.pdf (read 2026-12-06). It gives
the version line (`#v` plus the version), the header, the four columns, the kinds `D`, `L`, `S`, whole-euro
amounts with a minus sign, and ISO 8859-15 as the expected encoding. It dates from 2015 and states 1 000
rows and does not state the current version number. The `3.0` and the 1 500-row limit (also given by
https://www.steuerschroeder.de/Zusammenfassende-Meldung.html) are not confirmed against a current
ELSTER document, and § 18a UStG states no rounding method to whole euros: half-up is a choice. Import
a test file in Mein ELSTER before relying on it.
:::

## Small businesses (§ 19 UStG)

A company with the `exemptVat` setting is a small business.

- Its domestic invoices print "Steuerbefreiung für Kleinunternehmer gemäß § 19 UStG". UStDV § 34a
  Satz 1 Nr. 5 prescribes the content of that mention, not its wording.
- Goods sold to a business in another member state stay under its own exemption, with the same
  mention, never as an intra-Community supply (Directive 2006/112/EC art. 139(1), as replaced by
  [Directive (EU) 2020/285](https://eur-lex.europa.eu/eli/dir/2020/285/oj)). No VAT ID is required of
  either party (UStG § 19 Abs. 1 Satz 2).
- A service to such a business still requires both VAT IDs: no official source read settles that
  § 19 Abs. 1 Satz 2 reaches a service taxed in the buyer's member state.

## E-invoice issuance from 2027

A small business is never required to issue an e-invoice: its invoices for supplies exempt under
§ 19 Abs. 1 may always be sent as another kind of invoice, on paper or, with the recipient's consent,
in another electronic format ([UStDV § 34a](https://www.gesetze-im-internet.de/ustdv_1980/__34a.html),
last sentence; UStG § 14 Abs. 1).

For other sellers, [UStG § 27 Abs. 38](https://www.gesetze-im-internet.de/ustg_1980/__27.html) lets an
invoice other than an e-invoice be issued until 31 December 2026. It stays allowed until 31 December
2027 for a seller whose prior-year turnover was at most 800 000 EUR, and for EDI formats whatever the
turnover.

None of this is carried as data: `channelPolicy.facts` describes a mandated transmission channel, and
German law imposes a format with no channel. It is recorded in the notes of `channelPolicy`.

## See also

- [What the EU ViDA package changes for invoices](https://invoicerr.app/europe/vida/)
- [The EN 16931 e-invoicing standard](https://invoicerr.app/e-invoicing/en-16931/)
- [XRechnung explained, in German](https://invoicerr.app/e-rechnung/xrechnung/)
