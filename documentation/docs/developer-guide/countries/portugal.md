---
title: "Portugal e-invoicing in Invoicerr"
description: "Invoicerr ships Portugal country data — policy, identifiers, tax, corrections, B2G routing and channel policy. Which mechanisms are covered, read from the application's own files."
sidebar_label: "Portugal (supported)"
keywords: [Portugal e-invoicing, FE-AP, UBL]
---

# Portugal e-invoicing in Invoicerr

:::tip[Invoicerr supports Portugal]
Portugal is one of five countries with data files in the per-country catalogues, so the application
runs for a company established there. Support is per mechanism, not a single yes or no.
:::

:::warning[AT-certified software is required from the first invoice]
Decreto-Lei n.º 28/2019 art. 4.º n.º 1 binds a taxpayer to AT-certified invoicing software as soon as
any one of three alternative conditions holds, and condition (b) is using invoicing software at all.
The AT confirms that reading in its binding information PIV 29974, point 11. The €50,000 turnover of
condition (a) is therefore not the trigger for anyone invoicing with Invoicerr. Invoicerr is not
AT-certified today, so a Portuguese company issuing its invoices with it does not meet this
obligation. See [Compliance - Portugal](/compliance/pt).
:::

Portugal's B2G entry (selling to a government client) names FE-AP as the transmission platform, and
UBL 2.1 as the format it carries; there is no channel mandate for an ordinary B2B seller. `fe-ap` is
not backed by a transport this app talks to yet, so a send to a government client is refused, naming
the channel, rather than silently falling back to email. The AT monthly declaration now carries each
document's real ATCUD and declares credit notes too (as `NC`, referencing the invoice they correct).
Both obligations are triggered by `issued` (DL 198/2012, art. 3: the communication covers documents
issued, by the 5th of the following month), so an invoice validated and never sent is declared too,
and one validated then sent is declared once. That deadline is data (`timing.deadline`,
`{ "monthsAfterTrigger": 1, "dayOfMonth": 5 }`), read by `reporting/periods.ts`. See
[Declarations](../declarations.md).

The `TaxCode` of each declared VAT-rate group (e-Fatura field 1.6.14.7.3) is read from the
`ptAtTaxCode` table in the `codeLists` section of `countries/data/pt.json`, through the shared
`code-lists/lookup.ts`, keyed on the category the `vatRates` section gives that rate: `NOR` for the
taxa normal (23%), `INT` for the taxa intermédia (13%), `RED` for the taxa reduzida (6%), `ISE` for
0%. A rate the catalogue does not list, or a line with no resolved rate, matches nothing and is
refused (`report:failed`), never declared under a code it resembles.

Every group declared at 0% also carries its `TaxExemptionCode` (field 1.6.14.8, which the manual makes
mandatory there), from the `ptAtTaxExemptionCode` table, keyed on the VAT category and exemption
reason the tax engine resolved for the line: `M16` for an intra-Community supply of goods, `M40` for a
service to a business in another member state, `M05` for an export of goods, `M10` for a small
business under CIVA art. 53.º, and `M07` for a domestic line at the catalogue's art. 9.º option. Lines
are grouped by rate and by exemption code, one `LineSummary` each, as field 1.6.14 requires.

Not covered yet, each refused rather than guessed:

- a service to a buyer outside the European Union: the tax engine gives business and consumer
  buyers the same category (`O`), and the AT table separates them (`M40`, `M44`, `M99`);
- the Azores and Madeira: their regional rates are not in the `vatRates` catalogue, and the seller
  carries no tax region, so `TaxCountryRegion` is always the seller's country, never `PT-AC` or `PT-MA`;
- the AT software certification (Portaria n.º 363/2010): `SoftwareCertificateNumber` and
  `HashCharacters` stay `0`, the manual's value for a program that is not certified. Certification is
  an application the software producer files with the AT, not something code can do.

None of this has made a round trip on the AT test environment: the provider has never run against
the real endpoint.
See [Compliance - Portugal](/compliance/pt) for the full, sourced picture.

This page is a pointer by design. Everything Invoicerr knows about Portugal lives in its own data
files, and two pages already say it without anyone retyping it:

- [Portugal in the country compliance matrix](../country-support/pt.md) — every mechanism, and the
  catalogue each answer comes from, regenerated from those files on every docs build.
- [Compliance — Portugal](/compliance/pt) — the same coverage, written for someone deciding whether
  to use Invoicerr in Portugal.

To widen that coverage, or to add a country of your own, see [Adding a
country](../adding-a-country.md): the catalogue files listed on every other page in this directory
are the ones Portugal already has.

## Fallback payment term

The `paymentTerms.fallbackTerm` entry of `countries/data/pt.json` is the 30 days an invoice's due
date falls back to when the company has no default term of its own (see [Payment
terms](../../user-guide/settings/payment-terms.md)). Decreto-Lei n.º 62/2013, art. 4.º, n.º 3,
alínea a) makes late-payment interest due 30 days after the debtor receives the invoice when the
contract sets no date (`basis: "latePaymentThreshold"`). It sets no payment term. The application
counts the 30 days from the invoice date, not from receipt of the invoice.

## Private clients and the NIF

The NIF/NIPC scheme (`LEGAL_ID` in the `identifiers` section of `countries/data/pt.json`) is
required of a company and optional for an individual (`requiredFor: ["COMPANY"]`). Código do IVA
art. 36.º, n.º 5, alínea a) asks for the identification number of the acquirer only when it is a
taxable person (« adquirente sujeito passivo do imposto »), and n.º 16 makes a private buyer's NIF
mandatory on the invoice only when that buyer asks for it. A private client can therefore be saved,
and invoiced, without a NIF; one entered is printed on the invoice.

## Domestic reverse charge

Set **Domestic reverse charge** on a line when a Portuguese buyer owes the VAT (CIVA art. 2.º n.º 1
alíneas i), j), l), m), n)). On send the line goes out at 0% with "IVA - autoliquidação", and the AT
declaration carries M30 to M35. M35 is refused on an invoice issued before 2 July 2026.

A client recorded as an individual is accepted only with a VAT number on the client record: that is
how the product tells a sole trader (a taxable person) from a private individual. Without one, the
invoice is refused. The number is not verified for this, and the buyer's declaration that the services
are for their taxable activity (Ofício Circulado 25132/2026, §12) is not recorded. The other legal
conditions on the seller and buyer are not checked.

2027 changes to the construction and fuel reverse charge (Lei n.º 65/2026) are not applied yet.

## Company-law mentions

The `companyLaw` section of `countries/data/pt.json` prints, under the seller's name on invoices,
quotes, credit notes and purchase orders, from Código das Sociedades Comerciais artigo 171.º:

| Legal forms | Printed | Number |
| --- | --- | --- |
| every sociedade | "Sociedade por quotas, matriculada na Conservatória do Registo Comercial de Lisboa sob o número de matrícula e de identificação de pessoa coletiva 500000000" | 1 |
| por quotas, unipessoal por quotas, anónima, em comandita por ações | "Capital social 5000.00 EUR" | 2 |
| same | "Capital realizado …", only when filled in ("se for diverso") | 2 |
| Empresário em nome individual, other forms | nothing | artigo 171.º binds sociedades |

The registration number is the NIPC, the `LEGAL_ID` identifier, since artigo 171.º names one
"número de matrícula e de identificação de pessoa colectiva". The sede is the company address. Not
modelled: the capital próprio owed when it is at most half the share capital, and liquidation. Text
read at pgdlisboa.pt (56.ª versão, DL n.º 171/2026) on 2026-10-25.
