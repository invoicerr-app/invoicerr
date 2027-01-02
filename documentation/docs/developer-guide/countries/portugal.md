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
issued, by the 7th of the following month), so an invoice validated and never sent is declared too,
and one validated then sent is declared once. That deadline is data (`timing.deadline`,
`{ "monthsAfterTrigger": 1, "dayOfMonth": 7 }`), read by `reporting/periods.ts`. The day comes from
Lei n.º 71-D/2026, art. 123.º, in force 2027-01-01. The catalog holds a single deadline, so day 7
also shows for documents issued before that date. See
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

The AT test and production endpoints are fixed; the channel's environment picks one.

`InvoiceType` (field 1.6.4), `FT` or `NC`, comes from the `ptSaftDocumentType` table of the same
section, which also names the series type an ATCUD is registered under. A document whose seller has no
country is refused.

Not covered yet:

- a service to a buyer outside the European Union: the tax engine gives business and consumer
  buyers the same category (`O`), and the AT table separates them (`M40`, `M44`, `M99`);
- the Azores and Madeira: their regional rates are not in the `vatRates` catalogue, and the seller
  carries no tax region, so `TaxCountryRegion` is always the seller's country, never `PT-AC` or `PT-MA`;
- the AT software certification (see below): `SoftwareCertificateNumber` and `HashCharacters` stay
  `0`, the manual's value for a program that is not certified.

None of this has made a round trip on the AT test environment: the provider has never run against
the real endpoint.
See [Compliance - Portugal](/compliance/pt) for the full, sourced picture.

## AT software certification: what it requires

Invoicerr is not certified. Sources, all read on the AT portal on 2026-12-21:
[Portaria n.º 363/2010](https://info.portaldasfinancas.gov.pt/pt/informacao_fiscal/legislacao/diplomas_legislativos/Documents/Portaria_363_2010.pdf)
(consolidated text), [Despacho n.º 8632/2014](https://info.portaldasfinancas.gov.pt/pt/informacao_fiscal/legislacao/diplomas_legislativos/Documents/Despacho_n%C2%BA_8632_2014_03_07.pdf)
(technical requirements) and the [e-Fatura webservice manual, general aspects](https://info.portaldasfinancas.gov.pt/pt/apoio_ao_contribuinte/Outras_entidades/Suporte_tecnologico/Webservice/e_Fatura/Documents/Comunicacao_dos_elementos_dos_documentos_de_faturacao_aspetos_gerais.pdf).

### Conditions (Portaria, art. 3.º, all cumulative)

| Requirement | Invoicerr today |
| --- | --- |
| Export the SAF-T (PT) file (Portaria n.º 321-A/2007) | Not built |
| Sign invoices and correcting documents with an asymmetric key only the producer knows | Not built |
| Authenticate every user | Login exists, not checked against Despacho 3.1.1 |
| No function that alters fiscal data without leaving evidence on the original | Not assessed |
| The technical requirements of Despacho n.º 8632/2014 | See below |

### Signature chain (Portaria, art. 6.º and 7.º; Despacho, points 2 and 4 to 7)

- RSA with a 1024-bit private key and SHA-1, PKCS#1 v1.5, giving 172 base64 characters.
- Signed message: `InvoiceDate;SystemEntryDate;InvoiceNo;GrossTotal;previous signature`, chained
  within one document type and series. The first document of a series has no previous signature.
  `GrossTotal` has two decimals, in EUR even for a foreign-currency document.
- The signature and the private key version are stored with the document.
- Printed and sent documents carry characters 1, 11, 21 and 31 of the signature, a hyphen, then
  `Processado por programa certificado n.º 0000/AT`. Documents that are not signed, such as receipts,
  carry `Emitido por programa certificado n.º 0000/AT`.
- Transport documents and documents shown to a customer to check a delivery or a service are signed too.
- The private key must be protected inside the software (Despacho 3.1.4 and 4.3).

### Other technical requirements (Despacho, points 1 to 3)

Among them: a document that is not an invoice says so, and one that can be shown to a customer prints
`Este documento não serve de fatura`; numbering is continuous within a series and follows the issue
date; exempt lines print the exemption mention; a training mode uses its own series; password change
at first login; mandatory backups; screens available in Portuguese; no edit of a customer's NIF, or of
a product description, once documents exist. The Despacho is the full list, to be checked point by
point before applying.

### Application and timeline

1. The software producer files the official declaration (modelo 24) on the Portal das Finanças, with
   the public key in PEM format in a `.txt` file (Portaria art. 4.º, Despacho 4.2).
2. The AT issues the certificate within 30 days of receipt. It may first run conformity tests, which
   suspend that period (art. 5.º n.º 1 and 2). No total duration is published in these texts.
3. A new key pair needs a new modelo 24 (Despacho 2.1.4). A certificate can be revoked (art. 10.º).

The AT publishes the certified programs and offers a signature validation tool on its
[certification page](https://info.portaldasfinancas.gov.pt/pt/apoio_ao_contribuinte/Negocios/Faturacao/Regras_mecanismos_comunicacao/Certificacao_programas/Certificacao_software_faturacao/Paginas/default.aspx).

### e-Fatura access (webservice manual, sections 2.1 and 2.3)

- Test: the producer emails `asi-cd@at.gov.pt` for the test SSL certificate and the authentication
  public key, following the manual's template. Test endpoint port 723, production port 423.
- Production: the producer joins the service from the e-Fatura software producer page and sends a CSR
  (2048-bit key). The AT signs the certificate, valid 12 months.
- Each taxpayer creates a portal sub-user with the `WFA` permission and enters it in the software.

Invoicerr still asks each company for the SSL certificate as well as the sub-user.

### Open question

The signature key is to be known to the producer only. Invoicerr is open source and self-hosted, and
none of these texts says how such a distribution can hold the key. It has to be settled with the AT
before the signature is built.

This page is otherwise a pointer by design. Everything Invoicerr knows about Portugal lives in its own data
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

On a quote the choice is copied to the invoice when the quote is converted; the quote itself keeps the
VAT rate you type. Deposit and installment invoices do not copy it. A credit note takes the treatment
of the invoice it corrects. Credit notes and received invoices do not offer the field.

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

## See also

- [What the EU ViDA package changes for invoices](https://invoicerr.app/europe/vida/)
- [The EN 16931 e-invoicing standard](https://invoicerr.app/e-invoicing/en-16931/)
