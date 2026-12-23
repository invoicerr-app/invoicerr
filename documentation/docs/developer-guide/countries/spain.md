---
title: "Spain e-invoicing in Invoicerr"
description: "Invoicerr ships Spain country data: policy, identifiers, VAT, corrections, B2G routing and dated e-invoicing and reporting obligations. What is covered and what is not."
sidebar_label: "Spain (supported)"
keywords: [Spain e-invoicing, VeriFactu, SII, FACe, Facturae]
---

# Spain e-invoicing in Invoicerr

:::tip[Invoicerr supports Spain]
Spain has a data file in the per-country catalogue (`countries/data/es.json`), so the application
runs for a company established there. Support is per mechanism, not a single yes or no.
:::

:::warning[None of the Spanish e-invoicing systems is connected]
Invoicerr has no transport for the public e-invoicing solution or for FACe, no Facturae format, no
SII or VeriFactu reporting provider, and it does not chain or sign billing records or print the
VeriFactu QR code. The obligations are recorded as data so that they are visible and dated; meeting
them needs other software until the code exists.
:::

## What the data file covers

- Identifiers: NIF (required for companies), VAT number, and the three DIR3 codes of a public client.
- VAT: 21, 10 and 4 percent for the peninsula and the Balearic Islands, and the domestic
  reverse-charge categories of Ley 37/1992 art. 84.
- Corrections: a corrective invoice (factura rectificativa), in its own series.
- Mandatory wording for reverse charge, intra-Community supplies and exports.
- Company mentions: legal form, Mercantile Register data and share capital for S.L., S.A., S.L.U.
  and S.A.U. A sole trader (autónomo) and any other form can be selected and get no mention; one that
  must be registered adds its register data itself.
- Foreign-currency invoices: the VAT amount is also printed in euros (Real Decreto 1619/2012
  art. 12.1), at the European Central Bank rate of the issue date, the official rate under Ley
  46/1998 art. 36.
- Payment terms (30 days when nothing is agreed) and retention (6 and 4 years).

## Dated obligations

| Obligation | From | Who |
|---|---|---|
| SII (immediate supply of VAT book entries) | 1 July 2017 | Companies that keep their books through SII |
| B2B electronic invoicing | 6 October 2027 | Turnover above 8 million euros |
| B2B electronic invoicing | 6 October 2028 | Everyone else |
| VeriFactu-compliant invoicing software | 6 October 2028 | Companies not on SII |

The SII deadline is four days from issue, not counting Saturdays, Sundays and national holidays,
or eight when the recipient or a third party issues the invoice. Invoicerr computes four calendar
days, so the date it shows can be too early.

The two e-invoicing dates are counted from the entry into force of
[Orden HAC/1028/2026](https://www.boe.es/buscar/act.php?id=BOE-A-2026-20587), 6 October 2026, as
set by Real Decreto 238/2026, disposición final cuarta.

Invoicerr has no transport for e-invoicing yet, so it declares no mandatory channel for Spain: these
dates are informative and sending an invoice is not blocked when they pass.

:::info[The VeriFactu date can still change]
It comes from Real Decreto-ley 43/2026, which has to be validated by Congress. The outcome of that
validation has not been verified here. If the decree is
repealed, the earlier 2027 dates apply again. Check the [consolidated text of Real Decreto
1007/2023](https://www.boe.es/buscar/act.php?id=BOE-A-2023-24840) before relying on the date.
:::

Software producers have their own, earlier deadline under Real Decreto 1007/2023.

## Not covered

- TicketBAI in the Basque Country and the Navarre regime.
- The Canary Islands (IGIC), Ceuta and Melilla (IPSI).
- Private e-invoice exchange platforms and the invoice status reporting of Real Decreto 238/2026.

## Related

- [Spain in the compliance matrix](../country-support/es.md)
- [Adding a country](../adding-a-country.md)
