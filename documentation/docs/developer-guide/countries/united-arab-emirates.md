---
title: "United Arab Emirates in Invoicerr"
description: "Invoicerr ships United Arab Emirates country data: policy, identifiers, VAT rates, correction routes and retention. It does not transmit e-invoices to an accredited service provider."
sidebar_label: "United Arab Emirates (supported)"
keywords: [United Arab Emirates invoicing, UAE VAT invoice, TRN, UAE e-invoicing, PINT AE]
---

# United Arab Emirates in Invoicerr

:::tip[Invoicerr supports the United Arab Emirates]
The United Arab Emirates has a data file, `backend/src/modules/documents/countries/data/ae.json`, so
the application runs for a company established there. Support is per mechanism, not a single yes or
no: the [United Arab Emirates in the country compliance matrix](../country-support/ae.md) is
regenerated from that file on every docs build.
:::

:::warning[No e-invoice transmission]
Invoicerr has no connection to an Accredited Service Provider and does not build the PINT AE format.
It cannot meet the electronic invoicing obligation of Ministerial Decision No. 243 of 2025, as
scheduled by Ministerial Decision No. 244 of 2025 and its amendment. A business in scope needs
another tool for that transmission.
:::

## What the data file declares

| Section | What it says |
|---|---|
| `policy` | Which document actions are allowed, and the number formats used when nothing else is configured. |
| `identifiers` | The trade licence number (`LEGAL_ID`), the Tax Identification Number (10 digits) and the Tax Registration Number (15 digits). The TRN is required on an invoice from a seller under the standard VAT regime. |
| `taxSystem` and `vatRates` | VAT: 5% standard, 0% zero-rated, and exempt. |
| `localizedMentions` | The wordings for a reverse charge, for an export of goods and for a seller who is not registered. Only the reverse charge statement is required by a text read; the two others are Invoicerr's. All are in English. |
| `countryFields` | A "Goods / Services" choice on the lines of invoices, quotes, credit notes and received invoices. |
| `domesticReverseCharge` | Electronic devices, precious metals and stones, oil, gas and hydrocarbons, and metal scrap. |
| `correctionRoutes` | All eleven canonical routes. The tax credit note is sourced to law; the others are `unverified`. |
| `retention` | Five years, counted from the end of the year of issue. |
| `channelPolicy` | No channel mandate is declared. The legal dates are recorded in the section notes. |

Every rule carries its source in the file's `provenance`, or is marked `unverified` with what is
missing.

## Tax invoices

Article 59 of the [VAT Executive Regulation](https://mof.gov.ae/wp-content/uploads/2026/10/Cabinet-Decision-No.-52-of-2017-of-the-Executive-Regulation-of-Federal-Decree-Law-No-8-of-2017-and-its-amendments_En.pdf) lists what a tax invoice carries, and article 60 does
the same for a tax credit note. Invoicerr does not meet all of it.

:::warning[Document titles]
The PDF prints "Invoice" and "Credit Note", not "Tax Invoice" and "Tax Credit Note". A registered
seller can add the required words to the notes until this is fixed. A seller who is not registered
must not add them.
:::

:::warning[Amounts in dirhams]
Unit prices, amounts, the tax and the total must be expressed in AED, with the exchange rate when the
supply is priced in another currency (art. 59(1)). Invoicerr does not convert. Issue taxed invoices in
AED.
:::

- There is no date of supply field. Write it in the notes when it differs from the issue date
  (art. 59(1)(f)).
- A tax invoice is due within 14 days of the supply (art. 59(13)). Invoicerr does not track that date.
- For a credit note, article 60 asks for the value on the tax invoice, the correct value, the
  difference, the tax on the difference, the reason and the supply concerned. Write what the document
  does not show in its notes.

## Sellers who are not registered

Registration is mandatory above AED 375,000 of supplies and imports over 12 months, or when that is
expected within the next 30 days, and voluntary from AED 187,500
([Decree-Law](https://mof.gov.ae/wp-content/uploads/2025/12/Federal-Decree-Law-No.-8-of-2017-and-amendments-en-3.12.25.pdf) arts. 13 and 17, [Executive Regulation](https://mof.gov.ae/wp-content/uploads/2026/10/Cabinet-Decision-No.-52-of-2017-of-the-Executive-Regulation-of-Federal-Decree-Law-No-8-of-2017-and-its-amendments_En.pdf) arts. 7 and 8). A seller without a
residence in the UAE or another implementing state has no threshold (art. 13(2)).

A seller who is not registered must not charge VAT: an amount received or invoiced as tax has to be
paid to the authority (Decree-Law art. 65(4)). Tick the VAT exemption in the company settings.

- The invoice prints "Not registered for VAT" on a sale in the UAE, and still shows a rate of 0%.
- A sale abroad does not print it: goods get the export wording and services the engine's own mention.

## Zero rated and exempt

They are not the same. Zero-rated supplies (Decree-Law art. 45) are taxable at 0%. Exempt supplies
(art. 46: listed financial services, residential buildings, bare land, local passenger transport) are
not taxed at all. Pick "Zero rated" or "Exempt" on the line. Both print 0%, so state the reason in the
notes.

## Selling to a customer abroad

Set the supply type on each line: a line that declares nothing is treated as a service. For a customer
outside the Gulf Cooperation Council (GCC), Invoicerr charges 0% and does not check the conditions.

**Goods.** Zero rating needs the goods to leave for a place outside the implementing states within 90
days of the supply, with the customs or transport evidence listed in article 30 of the
[Executive Regulation](https://mof.gov.ae/wp-content/uploads/2026/10/Cabinet-Decision-No.-52-of-2017-of-the-Executive-Regulation-of-Federal-Decree-Law-No-8-of-2017-and-its-amendments_En.pdf). Goods delivered in the UAE to a foreign customer are taxable, and Invoicerr
cannot charge VAT on them while the customer has a foreign address: 0% is then wrong.

**Services.** 0% is right only in the cases of article 31. The usual one needs all of these:

- the customer has no place of residence in an implementing state and is outside the UAE when the
  services are performed (a presence of less than 30 days that is not connected with the supply counts
  as outside);
- the services are not directly connected with real estate in the UAE, or with movable goods situated
  in the UAE when they are performed;
- the services are not treated as performed in the UAE under articles 30 (3) to (8) and 31 of the
  [Decree-Law](https://mof.gov.ae/wp-content/uploads/2025/12/Federal-Decree-Law-No.-8-of-2017-and-amendments-en-3.12.25.pdf), for example restaurant, hotel, cultural or educational services performed there.

It is also wrong when a non-resident customer's contract is, or can be expected to be, received in the
UAE by another person who could not recover the VAT in full (art. 31(3)). In all these cases 0% is
false and Invoicerr cannot charge VAT to a foreign address. Article 31 also zero-rates services
actually performed outside the implementing states. The printed mention says "outside the scope of EU
VAT", which is not UAE wording.

**Customers in another GCC state.** Invoicerr treats the six GCC states as one tax union and applies
European rules to them. The UAE treats a GCC state as an implementing state only when that state treats
the UAE the same way in its own law and applies the common VAT agreement
([Executive Regulation](https://mof.gov.ae/wp-content/uploads/2026/10/Cabinet-Decision-No.-52-of-2017-of-the-Executive-Regulation-of-Federal-Decree-Law-No-8-of-2017-and-its-amendments_En.pdf) art. 70(15)); check the current position before invoicing. In Invoicerr,
for a customer in Saudi Arabia, Kuwait, Qatar, Bahrain or Oman without a validated VAT number:

- a services line is taxed at the rate chosen on it, not automatically at 0%. Choose "Zero rated" when
  the export conditions above are met;
- a goods line is refused unless the company declares a distance sales regime, a European setting that
  does not describe UAE law. Do not issue these invoices with Invoicerr.

## Language and records

Tax records and documents are given to the Federal Tax Authority in Arabic when it requires them. It
may accept another language and ask for a translation, at your cost
([Tax Procedures Law, Federal Decree-Law No. 28 of 2022, art. 5](https://tax.gov.ae/Datafolder/Files/Legislation/2025/Federal%20Decree-Law%20No.%2028%20of%202022%20-%20publishing%2003%2012%202025.pdf)).
No text read requires an invoice to be written in Arabic. Invoicerr's own mentions are in English.

Electronic invoices must be kept for the legal period and produced on request
([Ministerial Decision No. 243 of 2025](https://mof.gov.ae/wp-content/uploads/2026/12/Ministerial-Decision-No.-243-of-2025-and-its-amendments-%E2%80%93-Consolidated-version-En.pdf), art. 11).
The ministry's [guidelines](https://mof.gov.ae/wp-content/uploads/2026/10/UAE-Electronic-Invoicing-Guidelines_En.pdf)
(section 16.2.3) set no storage location for them. The record-keeping rules of the Tax Procedures Law
and its Executive Regulation were not read for this point. Records about real estate are kept longer
than the period Invoicerr applies: the VAT Executive Regulation says 15 years (art. 71(2)).

## Sending an invoice

Send the PDF by email. A Peppol invoice from a UAE seller fails validation: a Tax Registration Number
has no country prefix, which rule
[BR-CO-09](https://docs.peppol.eu/poacc/billing/3.0/rules/ubl-tc434/BR-CO-09/) requires, and taxed,
zero-rated and exempt lines all require a seller number. This comes from reading the rules and the
code; it was not tested against a validator.

## Not covered

- **Electronic invoicing.** Declaring a mandate for a channel that does not exist would refuse every
  invoice a UAE company sends, so the file declares none. There is no reporting obligation either.
- **Designated zones.** Some are treated as outside the UAE (Decree-Law arts. 50 to 52). Not modelled.
- **Scope exclusions.** The exclusions of the electronic invoicing decision are not modelled.
