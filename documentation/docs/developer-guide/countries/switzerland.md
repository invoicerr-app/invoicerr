---
title: "Switzerland in Invoicerr"
description: "Invoicerr ships Switzerland country data: policy, identifiers, VAT rates, correction routes, retention and company lookup. No Swiss QR-bill or eBill yet."
sidebar_label: "Switzerland (supported)"
keywords: [Switzerland invoicing, Swiss VAT, MWST number, UID, QR-bill, eBill]
---

# Switzerland in Invoicerr

:::tip[Invoicerr supports Switzerland]
Switzerland has a data file, `backend/src/modules/documents/countries/data/ch.json`, so the
application runs for a company established there. Support is per mechanism, not a single yes or no:
the [Switzerland in the country compliance matrix](../country-support/ch.md) is regenerated from
that file on every docs build and is the only page that can say which mechanism is covered.
:::

:::warning[No QR-bill payment part]
Invoicerr does not print the Swiss QR-bill payment part, and has no eBill or Swiss national
syntax. A Swiss seller has to add the payment part with another tool.
:::

## Sending an invoice

Invoicerr sends a PDF by email, or a Peppol BIS invoice through [Billit](https://www.billit.be) if a
Billit account is connected, with these limits:

- The seller and the customer each need a Peppol address entered in Invoicerr. Without it the
  invoice is refused. No Swiss address scheme is offered; a GLN (scheme 0088) can be entered.
- Billit's Peppol offering is listed for Belgium. Sending for a Swiss seller is not confirmed.
- No delivery tracking: a deposit accepted by Billit counts as sent.
- The Billit API key is allowed for non-commercial integrations only.

## What the data file declares

| Section | What it says |
|---|---|
| `policy` | Every document action is allowed, with number formats. Only sending an invoice and a credit note rest on the VAT Act; the other rules are `unverified`. |
| `identifiers` | The UID (`CHE-123.456.789`) and the VAT number (the UID followed by MWST, TVA or IVA). The VAT number is required on the invoice of a registered seller. |
| `vatRates` | 8.1% standard, 2.6% reduced, 3.8% for accommodation, and 0% for supplies exempt without credit (art. 21 MWSTG), with no mention printed. |
| `taxSystem` | `VAT`; the rates are those of `vatRates`. Liechtenstein is inside the Swiss VAT territory: a sale there is taxed as a domestic sale. |
| `correctionRoutes` | Credit note and corrective invoice rest on art. 27 al. 4 MWSTG: a document that refers to the original invoice and revokes it. ESTV practice also accepts a document that supplements the original, so a partial credit is covered. Cancelling an issued invoice locally is refused. |
| `vatCurrency` | CHF, no conversion requirement declared (`unverified`). |
| `channelPolicy` | No mandate. |
| `localizedMentions` | An export of goods states the exemption of art. 23 al. 2 MWSTG, in German and French. A line under the domestic reverse charge states that the recipient owes the acquisition tax (art. 45 al. 1 lit. e MWSTG), in German and French; the Act prescribes no wording. A seller outside the VAT register prints nothing about the tax. |
| `retention` | Ten years, under both the VAT Act and the Code of Obligations. |
| `domesticReverseCharge` | Transfer of emission rights and energy certificates. The invoice screen does not offer the field. A line sent through the API with this category goes out at 0% with the mention above, without checking whether the recipient is liable (registered, or more than CHF 10,000 of such supplies in a calendar year). |
| `companyLookup` | Zefix. The instance needs `ZEFIX_USER` and `ZEFIX_PASSWORD`. |

Each rule names its source, or the question that would settle it, in the data file.

## What it does not do

- **Goods or services.** Set the supply type on each line of a sale abroad. A line that declares
  nothing is treated as a service.
- Goods and services sold abroad at 0% on the same invoice fail Peppol validation: issue two
  invoices.
- **Federal suppliers.** Contracts above CHF 5,000 must be invoiced electronically
  ([federal rule](https://www.vtg.admin.ch/de/e-rechnung)). The Federal Finance Administration accepts a
  [PDF by email or a structured invoice through a service provider](https://www.efv.admin.ch/de/e-rechnungen-zustellen).
  Invoicerr has no route to such a provider.
- **Services to a customer abroad.** Invoicerr always charges 0%. This is wrong for services taxed
  where they are supplied in Switzerland (art. 8 al. 2 MWSTG): accommodation, catering, care given in
  person, events, and services related to Swiss real estate. The printed mention refers to EU VAT, not
  to Swiss VAT.
- **Büsingen.** The German commune is inside the Swiss VAT territory, but its address is German, so
  Invoicerr treats a sale there as an export.
- **Export of goods.** The exemption mention is printed for every sale of goods to a customer abroad,
  even when the goods are delivered in Switzerland. The exemption requires them to be sent directly
  abroad.
- **Emission rights and energy certificates.** The customer owes this tax. Do not charge VAT on such a
  line: a seller who shows it owes it (art. 27 al. 2 MWSTG).
- **Foreign currency.** The tax is computed in CHF at the rate published by the ESTV (art. 45 MWSTV).
  Invoicerr does not do this conversion.
- **Not verified.** The accommodation rate after 2031 and the evidentiary value of the product's
  signature on quotes.

See [Adding a country](../adding-a-country.md) for what each section has to prove.
