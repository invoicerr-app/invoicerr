---
title: "Netherlands e-invoicing in Invoicerr"
description: "Invoicerr ships Netherlands country data: document policy, KVK and btw-id identifiers, VAT, corrections and retention, and what is not implemented."
sidebar_label: "Netherlands (supported)"
keywords: [Netherlands e-invoicing, KVK, btw-id, NLCIUS, Peppol Netherlands]
---

# Netherlands e-invoicing in Invoicerr

:::tip[Invoicerr supports the Netherlands]
The Netherlands has a data file, `countries/data/nl.json`, so the application runs for a company
established there. Support is per mechanism, not a single yes or no.
:::

## What the file covers

- **Identifiers:** the KVK number is required in the company and company client forms (ISO 6523
  scheme `0106`), and on every invoice for the seller. The btw-id is required of a seller under the
  standard VAT scheme, of a KOR seller invoicing a service to a VAT-registered business in another
  member state, and of that buyer.
- **VAT:** 21, 9 and 0 percent, the standard and small-business (KOR) schemes, VAT stated in euro,
  the `btw verlegd` mention and the domestic reverse-charge categories.
- **KOR mention:** `Vrijgesteld: kleineondernemersregeling toegepast`. It names no tax, because
  article 25a, paragraph 4 of the Wet OB 1968 forbids any mention of VAT on a KOR invoice.
- **Corrections:** credit notes and corrective invoices. The other routes are `unverified`.
- **Retention:** seven years, counted from one calendar year after the issue date, because the legal
  starting point can fall later than the issue date and cannot be resolved here.
- **Payment terms:** the 60-day ceiling and the 30-day fallback of an invoice with no agreed date.

## What is not implemented

- **Government clients:** the file declares no B2G routing rule, so an invoice to a client marked as
  a government body is refused by name instead of falling back to email. The rule itself is described
  below.
- **Opgaaf intracommunautaire prestaties:** the country file records this periodic
  list ([Declarations](../declarations.md) explains how), and you file it yourself. Invoicerr builds and
  sends nothing.
- **Business to business e-invoicing:** no mandate is in force, so none is modelled. The government
  has announced one from 2030, which is not law.
- **Domestic reverse charge:** never applied. When it applies (construction subcontracting and the
  other listed categories), do not charge VAT and state `btw verlegd`: do not issue these invoices
  with Invoicerr.

## Limits to know before invoicing

**Goods or services.** Set the supply type on each line of a sale abroad. A line that declares
nothing is treated as a service.

**Goods sold abroad.**

- The customer's country stands for where the goods go: goods sold to a customer abroad but delivered
  in the Netherlands are still invoiced as a sale abroad.
- An EU business whose VAT number is not validated is invoiced as a consumer.
- A distance sale taxed in the customer's country is charged that country's standard rate, even for
  goods it taxes at a reduced rate. If Invoicerr has no data file for that country, the invoice is refused.
- Goods and services sold abroad at 0% on the same invoice fail Peppol validation: issue two
  invoices.

**Services to a customer outside the EU.** Invoicerr always charges 0%.

- **Business customer:** usually right, because the place of supply is where the customer is
  established (article 6, paragraph 1). It is wrong for services related to Dutch immovable property
  (including hotel accommodation), and for passenger transport, restaurant and catering services,
  short-term hire of a means of transport and admission to events in the Netherlands (articles 6b,
  6c, 6d, 6f and 6g).
- **Consumer:** wrong by default. The place of supply is where the seller is established (article 6,
  paragraph 2), so Dutch VAT is due. The main exceptions are digital services (article 6h), the
  services listed in article 6i (such as licences, advertising, consultancy, legal and accountancy
  work), long-term hire of a means of transport (article 6g, paragraph 2), virtual events (article
  6e) and services performed or located outside the Netherlands.

**Services to a customer in another EU country.** A business with a valid VAT number is always
reverse charged, and a consumer is charged Dutch VAT. That includes digital services, which Invoicerr
cannot mark as such: wrong when they are taxed where the consumer lives. Both can be wrong for the
exceptions above. For a consumer in another EU country, long-term hire of a means of transport and
virtual events are taxed where the consumer lives. Article 6i does not apply: it only covers consumers
outside the EU.

See the [Wet op de omzetbelasting 1968](https://wetten.overheid.nl/BWBR0002629), articles 6 to 6j.

**Small-business scheme (KOR).**

- The 0% VAT rate still appears on the invoice lines, although a KOR invoice must not mention VAT.
- For a service to a business with a valid VAT number in another EU country, the invoice states
  `btw verlegd`. The KOR does not cover that service, so the invoice needs your btw-id and the
  customer's (articles 34d(2) and 35a).
- For a service to a consumer in another EU country, and for goods sold to such a consumer and taxed in
  your own country, the KOR mention is printed, as it is for goods sent to an EU business.
- For exports of goods and services outside the EU, the mentions printed are the generic English
  ones, which name VAT.

**Exempt supplies (article 11).** There is no exempt rate, and the zero rate is not an exemption. A
business that only makes exempt supplies has no matching setting either. Do not issue these invoices
with Invoicerr.

**Trade register.** The KVK number is required on every invoice, so a taxable person who is not
entered in the trade register cannot issue one.

**Ten-year retention.** Sales under the EU One-Stop-Shop (Union or import scheme) and records on
immovable property must be kept for ten years. Invoicerr does not apply that longer period: keep them
yourself.

**Payment term.** The maximum is 30 days when a small or medium-sized business or a self-employed
person invoices a large company, and a longer clause is void (Civil Code, article 6:119a, paragraph
6). Invoicerr only warns above 60 days.

**Identifiers stricter than the law.** A btw-id is asked of a standard-scheme seller even on an
invoice of EUR 100 or less, and of a VAT-registered business buyer in another member state even when
that buyer does not owe the tax. The client form asks a KVK number of every Dutch company client,
which the law does not require of a buyer.

**Territory.** The Netherlands means its European part for VAT. Bonaire, Sint Eustatius, Saba,
Aruba, Curaçao and Sint Maarten have their own country codes and are treated as outside the EU, so
no territory is declared.

## Peppol

With a connected Billit access point, Invoicerr deposits a Peppol BIS invoice, without delivery
status. Billit's Peppol offer is listed for Belgium only, so a deposit for a Dutch seller is not
confirmed, and the key is for non-commercial use.

- A party with a btw-id and no Peppol address gets one built from that number (scheme `9944`), which
  does not prove it is registered. A party without a btw-id needs a Peppol address entered.
- A KOR seller's exempt invoice (category E) with no btw-id fails Peppol validation: send it by email.
- An export of goods (category G) by a KOR seller with no btw-id fails Peppol validation: send it by
  email.
- A service to a customer outside the EU (category O) fails Peppol validation: send it by email.
- Your IBAN must be filled in the company settings: a Dutch seller's invoice with an amount to pay is
  refused without a payment means.
- A credit note that is not linked to an invoice is refused.

## Invoicing the Dutch government

A supplier to the Rijksoverheid must invoice electronically
([Logius, E-factureren](https://www.logius.nl/onze-dienstverlening/gegevensuitwisseling/e-factureren)).
The government prefers to receive over Peppol, and a direct Digipoort connection also exists
([Logius, sending through Digipoort](https://www.logius.nl/onze-dienstverlening/gegevensuitwisseling/e-factureren/e-factuur-via-logius)).
The Ministry of Justice and Security states that a PDF by email is not an e-invoice and is returned,
and that an e-invoice cannot be sent without the buyer's OIN
([ministry page](https://www.rijksoverheid.nl/ministeries/ministerie-van-justitie-en-veiligheid/contact/e-factureren-bij-het-ministerie-van-justitie-en-veiligheid)).
These pages were read on 2026-12-22.

Invoicerr declares no routing rule for this: the Peppol deposit above is not confirmed for a Dutch
seller, and there is no Digipoort transport.

## Sources

Every rule in the file carries its provenance. The statutes are cited from the official repository
behind wetten.overheid.nl.

- [Netherlands in the country compliance matrix](../country-support/nl.md): every mechanism,
  regenerated from the file on every documentation build.
- [Adding a country](../adding-a-country.md): the contract each section satisfies.
