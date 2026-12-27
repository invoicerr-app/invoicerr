---
title: "Netherlands e-invoicing"
description: "The Netherlands' Peppol-based e-invoicing and SI-UBL format, and what adding the Netherlands to Invoicerr would involve. Invoicerr does not support the Netherlands today."
sidebar_label: "Netherlands"
keywords: [Netherlands e-invoicing, SI-UBL, NLCIUS, Digipoort, Peppol Netherlands]
---

# Netherlands e-invoicing

:::warning[Invoicerr supports the Netherlands only in part]
`countries/data/nl.json` carries the sections below and nothing else. Every other section is absent on
purpose: an absent section is an honest "not yet". What exists is mostly marked `unverified`; the
Dutch statutes on wetten.overheid.nl answer automated requests with a bot check, so their text was
not read in the browser. The VAT rates (Wet OB art. 9), the retention period, the payment-term
fallback and the domestic reverse-charge cases carry a `legal` source. The countries Invoicerr covers in full are
listed in the [country directory](./index.md).

Present: `policy`, `identifiers`, `correctionRoutes`, `vatRates`, `taxSystem`, `channelPolicy`,
`retention` (AWR art. 52 lid 4), `vatCurrency` (Wet OB art. 35a lid 4: the VAT amount in euro), `companyLookup`, `paymentTerms` (BW 6:119a lid 2 and 5: 30-day default, 60-day agreed maximum), `localizedMentions` ("btw verlegd") and
`domesticReverseCharge` (Uitvoeringsbesluit omzetbelasting 1968 art. 24b and 24ba) and `companyLaw` (Handelsregisterwet 2007 art. 27: the KVK number on invoices; legal forms from art. 5). The small-business mention `Kleineondernemersregeling (KOR)` (Wet OB art. 25a, 35a) is under `localizedMentions`. The statutes for the
last three were read as XML from the official legal repository (repository.officiele-overheidspublicaties.nl),
which needs no bot check.
:::

Dutch government suppliers deliver over the **Peppol** network, addressed with the OIN or KVK
identifier, with Logius operating the Digipoort hub behind it and the NPa (Nederlandse
Peppolautoriteit) regulating the Peppol side. The invoice format is **SI-UBL 2.0**, the Dutch
implementation of EN 16931 (NLCIUS).

## What supporting the Netherlands would involve

| | |
|---|---|
| **System** | Peppol Network, with Logius / Digipoort behind it |
| **Authority** | Logius (Digipoort) and the NPa (Nederlandse Peppolautoriteit) |
| **Format** | EN 16931 (Peppol BIS). This repository already builds and validates it (`formats/peppol-bis-provider.ts`, `formats/ubl-provider.ts`), so the format would not have to be written from scratch. |
| **Transmission** | Peppol Access Point. The Peppol transport was removed from this repository on 2026-09-15 for want of a real Access Point account, so one would have to be built. |

:::note[Inherited, unverified]
Carried over from an earlier research pass in this repository's own history, and never checked
against a primary source. Leads, not facts — confirm every line before writing it into a data file.

- B2G e-invoicing cited as mandatory for Central Government since 2017 and for local government
  since 2019.
- B2B e-invoicing remains voluntary, with no mandate as of 2026.
- Model described as post-audit, not clearance.
:::

## Which catalogues a contributor would add

Adding a country is data, not code. [Adding a country](../adding-a-country.md) is the procedure and
the contract each section has to satisfy; this is only the shopping list of sections the Netherlands would need in
`countries/data/nl.json`.

- `policy` - which document actions the Netherlands allows. Start here: without this
  section every action is refused with a 403, naming the country.
- `identifiers` - which national identifier a party must carry. A Dutch buyer's KVK number is
  already written under ISO 6523 scheme `0106` from `country-identifiers/iso6523/legal-id-reference.json`;
  `nl.json` would take that fact over on its own `LEGAL_ID` entry (`iso6523Scheme`) and the row
  would leave the reference table.
- `taxSystem` and `vatRates` - the tax kind, and the rate ladder
  offered on an invoice line.
- `correctionRoutes` - all eleven canonical correction routes, `unverified` where
  unresearched, never omitted.
- `b2gRouting` - the channel and format a Dutch public buyer requires.
- `channelPolicy` - whether a channel is legally required of a seller
  established in the Netherlands, and from what date.
- `retention` - how long an archived document is kept, and what the duration is
  counted from.

Add `mentions`, `contentRequirements`, `countryFields`, `reporting` and
`domesticReverseCharge` sections only where the law actually gives them content.

Data alone will not finish the job here: the Peppol network is a transmission channel this
repository does not implement, which is code, not a JSON file — see [When a country needs more than
a file](../adding-a-country.md).

## Want the Netherlands supported?

Check the [open compliance
issues](https://github.com/invoicerr-app/invoicerr/issues?q=is%3Aissue+label%3Acompliance) first. If
there is no issue for the Netherlands, [open
one](https://github.com/invoicerr-app/invoicerr/issues/new?template=country_rule.yml) and name which of the files above
you need — a request that names one mechanism is far more actionable than "please add the
Netherlands".

Also present: `reporting` (the monthly ICP return of art. 37a Wet OB, as a CSV the user enters in Mijn Belastingdienst Zakelijk; nothing is filed automatically) and `companyProfile` (ICP period, small-business status). Both identifier formats (`NL…B..` VAT number, 8-digit KVK number) are sourced from official government pages.

Absent on purpose, with what would settle each:

- `b2gRouting`: the Aanbestedingsbesluit art. 6 and the Besluit Digipoort voor e-Facturen were read; both oblige the buyer side to RECEIVE e-invoices (EN 16931, via Digipoort for ministries). Neither obliges a supplier to use a given channel, so there is no mandated routing to declare.
- The btw-aangifte (rubriek 3b etc.) is not modelled as a return: no export format for it exists.
- `countryFields`, `codeLists`, `einvoiceCodes`, `contentRequirements`: nothing read requires a Dutch-specific field, code list or e-invoice business term.
- 33 `policy` rules and four correction routes (`AUTHORITY_ANNULMENT`, `RESUBMIT_SAME_IDENTITY`, `LEDGER_ANNOTATION`, `ANNOTATED_DUPLICATE`) stay `unverified`: no Dutch text was read that forbids or imposes them.

## Prior work

The research behind several sections (rates, the small-business scheme, payment terms, the invoice-currency rule, the 2030 e-invoicing announcement) was first recorded in issue [#898](https://github.com/invoicerr-app/invoicerr/issues/898) and pull request [#1251](https://github.com/invoicerr-app/invoicerr/pull/1251). This file reuses those findings where they were correct, re-checks each quoted passage against the official XML of the law, and adds `companyLaw`, `companyProfile`, the ICP `reporting` obligation, and sourced answers for six correction routes and five policy rules.
