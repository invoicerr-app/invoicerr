---
title: "Non-Union One-Stop-Shop"
description: "How Invoicerr taxes a seller established outside the EU, registered for the non-Union One-Stop-Shop, when it supplies services to EU consumers: the company declaration, the tax engine branch and its limits."
sidebar_label: "Non-Union OSS"
keywords: [non-Union OSS, One-Stop-Shop, EU VAT non-EU seller, Directive 2006/112/EC article 358a]
---

# Non-Union One-Stop-Shop

A seller established outside the European Union that supplies electronically supplied,
telecommunications or broadcasting services to consumers in the Union owes the VAT of each
consumer's Member State (Directive 2006/112/EC art. 58). The non-Union scheme (art. 358a to 369k)
lets it register in a single Member State, the Member State of identification, and declare there
the VAT due in every Member State. That Member State allocates it an identification number
(art. 362).

## The company declaration

The rule turns on a legal act of the seller, its registration, which no invoice shows. So it is a
declaration on the company, never derived from its country:

| Field | Meaning |
|---|---|
| `nonUnionOssMemberState` | ISO 3166-1 alpha-2 code of the Member State of identification, or empty when the company is not registered. |

`POST /api/company/info` stores it trimmed and upper-cased. A code that is not an EU Member State is
refused with a 400 rather than stored and silently ignored; empty or `null` clears it. Membership is
read from the tax-unions reference table (`tax/tax-unions/`), never from a list in the code.

The OSS identification number itself is the `OSS_ID` identifier scheme of the seller's country file,
when that file declares one (the [United States](./united-states.md) does).

## What the tax engine does

The engine applies the scheme when all of these hold, whatever the two countries are:

- the company declared a Member State of identification inside the EU;
- the seller's own country is outside the EU;
- the buyer's country is inside the EU, including the Member State of identification itself;
- the buyer is a consumer (no validated VAT number);
- the line is not a supply of goods.

Each such line is taxed in the consumer's Member State, category `S` (`Z` at 0%), with the `OSS`
reporting flag and no legal mention. The rate is the one the caller set on the line:

- given as a percentage or as a rate id, it is checked against the consumer's country catalog when
  that country has one, and refused when it is not one of that country's rates;
- for a Member State with no rate catalog, any percentage between 0 and 100 is accepted as given;
- a line with no rate gets the consumer's Member State standard rate, and the invoice carries a
  warning saying so, because a reduced-rated service would then be over-charged;
- a line with no rate, for a Member State whose standard rate is not in the catalogs, is refused by
  name, never guessed.

Outside these conditions nothing changes. A seller with no declaration keeps the out-of-scope
treatment (0%, the customer self-assesses); a business buyer with a validated VAT number keeps the
reverse charge; goods keep the export treatment.

## Limits

:::info[Every service line is treated as in scope]
Invoice lines carry `GOODS` or `SERVICES`, never a finer kind. Art. 58 covers electronically
supplied, telecommunications and broadcasting services only; since July 2021 the scheme also covers
the other B2C services whose place of supply is in the Union. Invoicerr cannot tell a service taxed
where the supplier is established (art. 45) from one taxed where the consumer is, so it applies the
scheme to every service line. A seller supplying such services sets the rate accordingly or does
not invoice them under this declaration.
:::

- Goods are not covered: distance sales of imported goods fall under the import scheme (IOSS,
  art. 369l to 369x), which Invoicerr does not model.
- The scheme's quarterly return to the Member State of identification is not produced. The `OSS`
  flag on each line is what an export would read.
- The invoice content the Directive requires when an invoice is issued (art. 219a(2)(b), 220, 226)
  follows the Member State of identification's rules; printing the OSS number on the PDF depends on
  the seller's country file and the PDF template.
