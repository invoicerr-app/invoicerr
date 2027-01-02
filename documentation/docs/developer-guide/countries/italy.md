---
title: "Italy e-invoicing in Invoicerr"
description: "Invoicerr ships Italy country data — policy, identifiers, tax, corrections, B2G routing and channel policy. Which mechanisms are covered, read from the application's own files."
sidebar_label: "Italy (supported)"
keywords: [Italy e-invoicing, FatturaPA, SdI]
---

# Italy e-invoicing in Invoicerr

:::tip[Invoicerr supports Italy]
Italy is one of five countries with data files in the per-country catalogues, so the application
runs for a company established there. Support is per mechanism, not a single yes or no.
:::

Italy's entries name SdI as its invoice transmission platform, and FatturaPA as the format it
carries. An Italian seller's foreign-currency invoice also states both its VAT and its taxable
amount in euros, at the ECB's rate, frozen at issue.

## Validate and the SdI mandate

Invoicerr's **Validate** action normally only assigns an invoice's legal number and locks it, with
no email or transmission of any kind (see the [user guide](../../user-guide/billing/invoices.md)).
Issue #581's first owner decision (2026-10-01) named France only - the only country whose own legal
question had been reviewed at that point - and flagged Italy as an unreviewed CONSEQUENCE: reusing
the existing, country-blind channel-mandate check `send` already runs
(`transports/channel-policy/`) meant a domestic Italian B2B invoice would also transmit through SdI
on Validate, without that being a deliberate legal finding about Italian law.

The owner's revised decision, after reviewing that flag, makes it deliberate: Italy now declares its
own `invoiceValidation` fact in its own `policy` section (`countries/data/it.json`), carrying D.Lgs. 127/2015 art. 1 comma
6's own text as `provenance` - without the accredited channel, "la fattura si intende non emessa"
("the invoice is deemed not issued"), the same constitutive-of-issuance reasoning CGI art. 289 bis I
gives France (see [France](./france.md#validate-and-the-pdp-mandate) for the parallel), stronger
here than DPR 633/1972 art. 21's own general electronic-invoice validity clause. Like France's own
fact, it is validated at both load and seed time, and consulted the same way: Validate performs the
real SdI send only when this fact is declared for the seller country AND the operation is bound by
an active channel mandate right now (`activeChannelMandateForOperation`) - never a hand-written
"country is Italy" branch. See [Adding a
country](../adding-a-country.md#maintainer-note-invoicevalidation-whether-validate-also-transmits)
for the full mechanism.

Because the fact is now explicit, the confirmation dialog knows about it BEFORE anyone confirms:
validating a domestic Italian B2B invoice shows a dedicated alert naming SdI and stating the action
cannot be undone, a separate block from the generic "numbering and locking are final" warning every
other locking action already shows.

The SdI mandate binds a private buyer too. D.Lgs. 127/2015 art. 1 comma 3 covers supplies « tra
soggetti residenti o stabiliti nel territorio dello Stato », not only between taxable persons, and
the same comma provides for e-invoices issued to final consumers. An Italian invoice to a client of
type Individual therefore still goes through SdI, and Validate still transmits it, with one exception
below.

### Health professionals

A health professional must not send an invoice for health services to a private patient through
SdI. D.L. 119/2018 art. 10-bis forbids it for everyone who reports to the Sistema tessera sanitaria,
and D.L. 135/2018 art. 9-bis comma 2 extends it to the health services every other provider invoices
to natural persons. Before this rule was data, the mandate refused those invoices for lack of an SdI
channel, so a doctor could not invoice a patient at all.

The mandate is now two facts in `channelPolicy`, same `sdi` channel and start date:

| Fact | Binds |
| --- | --- |
| `buyerType: ["COMPANY"]` | Every domestic invoice to a business, whoever the seller is. |
| `buyerType: ["INDIVIDUAL"]`, `seller: { profession: ["OTHER"] }` | A domestic invoice to a private person, unless the seller declared itself a health professional. |

The seller's answer is the `profession` attribute of Italy's `companyProfile` (`HEALTH` or `OTHER`),
asked on the company settings screen. An unanswered question binds, and an unknown buyer type is
caught by the first fact, so nothing is released by a missing answer. The settings screen still tells
a health professional that the SdI channel is mandated: its invoices to businesses need it.

:::info[Approximation]
The law targets the health-service invoices of a health professional, not every invoice that
professional issues. Invoicerr has no per-invoice notion of a health service, so the seller's
declared profession and the buyer's type decide. A health professional's rare non-health invoice to
a private person is not forced through SdI.
:::

:::info[From 2027-01-01]
Normattiva marks art. 10-bis repealed from 2027-01-01 by D.Lgs. 19 gennaio 2026, n. 10, the VAT
consolidated text. Its art. 78 carries the prohibition forward, and D.L. 135/2018 art. 9-bis comma 2
stays in force.
:::

## Esterometro: sales to buyers abroad

D.Lgs. 127/2015 art. 1 comma 3 binds SdI to operations between parties established in Italy, so an
invoice to a buyer abroad is outside the mandate and may leave by e-mail. Comma 3-bis then asks the
Italian seller to transmit the data of that operation through SdI, in the FatturaPA format, for
operations from 2022-07-01, within the invoice issuing deadline (DPR 633/1972 art. 21 comma 4). This
is the "esterometro".

The deadline is 12 days from the operation. The business obligation has these exceptions (its
`timing.exceptions`):

| Operation | Due | Source |
| --- | --- | --- |
| Goods to a business in another EU state | 15th of the following month | D.L. 331/1993 art. 46 comma 2 |
| Services to a business in another EU state | 15th of the following month | DPR 633/1972 art. 21 comma 4 lett. c) |
| Services with a business outside the EU | 15th of the following month | DPR 633/1972 art. 21 comma 4 lett. d) |

`reporting/periods.ts#declarationDueDate` resolves it from the buyer country and the nature of the
lines. No screen or job reads that date yet, and it counts from the send, not from the operation.

It is declared as data, in the `reporting` section of `countries/data/it.json`, as two v2 obligations
scoped to invoices, and credit notes correcting them, to a buyer established outside the seller
country:

| Obligation | Buyer | Seller condition |
| --- | --- | --- |
| `transport-copy:invoice:international` | A business | None |
| `transport-copy:invoice:international-individual` | A private person | `profession: ["OTHER"]` |

Both have the same three channels:

- `transport` `sdi` and `transport` `sdi-pec`: an invoice delivered through either one already is
  the transmission, with `CodiceDestinatario` `XXXXXXX` and the buyer's foreign `IdFiscaleIVA`;
- `provider` `transport-copy`: otherwise, the declaration provider in
  `reporting/providers/transport-copy-declaration-provider.ts` runs on send.

The provider reads its transports from the obligation, never from code. It journals
`copy:delivered` when the document went out through one of them, and otherwise deposits the
FatturaPA through the first one the company has connected and journals `copy:deposited` with the
transport's reference (the PEC attachment's file name). The buyer still receives the invoice by
e-mail. SdI receipts arriving in the PEC mailbox are matched to the copy through that reference
(`findOwnedDocumentByDeclarationRef`) and journaled under the provider, so a rejection (`it:NS`)
shows on the invoice.

A linked credit note takes its buyer and lines from the invoice it corrects, both when it is
classified (`reporting/operation-context.ts`) and when its copy is built: the provider passes the
transport the same `TD04` source the credit note's own delivery uses
(`formats/credit-note-source.ts`), and refuses by name a transport that cannot carry a credit note.

It blocks, with a named reason and no retry, when no listed transport is connected or when the
client has neither a VAT number nor a tax identifier to put in `IdFiscaleIVA`. The periods of comma 3
that used to exempt forfettari are repealed, so a forfettario is covered.

A private person is identified by the tax identifier of its own country (see
[FatturaPA codes](#fatturapa-codes)). Where the client form offers no such field for the buyer's
country, Germany and Poland among the shipped ones, the declaration stays blocked.

The seller condition on private buyers exists because a health professional must not send health
service invoices for natural persons through SdI (see [Health professionals](#health-professionals)).
The Agenzia delle Entrate's [Risposta n. 327/2019](https://www.agenziaentrate.gov.it/portale/documents/20143/1756196/Risposta+all'interpello+n.+327.pdf/3753cef7-dc6a-6033-cc58-7efa8cb8a7b2)
says the ban also covers this data transmission, for patients resident or not (the answer predates the
1 July 2022 move of this transmission to SdI). So nothing is sent for a company that declared itself
a health professional. A company that has not answered gets a blocked declaration that names the
missing answer.

:::info[Not covered yet]
A health professional's sales to private individuals abroad, a free credit note that corrects no
invoice, the customs-declaration exclusion, the purchase side (comma 3-bis letter b), receipts arriving through the SDICoop web
service for a copy, and invoices never sent through Invoicerr. The deposit through a real PEC
mailbox has not been proven live; the specs cover the flow with test doubles only.
:::

## Partita IVA and codice fiscale

DPR 633/1972 art. 21, comma 2 asks every invoice for the seller's Partita IVA (lettera d) and, for
the buyer (lettera f), its Partita IVA, the VAT number of its own member state when it is established
elsewhere in the Union, or its codice fiscale when it is resident in Italy and does not act as a
business. The `identifiers` section of `countries/data/it.json` encodes it with the party's type
standing in for "acts as a business", which the app does not record:

| Party | Must be filled in to save | Scheme |
| --- | --- | --- |
| Your company (Settings, onboarding) | Partita IVA | `VAT`, `required: true` |
| Company client | Partita IVA | `VAT`, `required: true` |
| Individual client | Codice fiscale | `LEGAL_ID`, `requiredFor: ["INDIVIDUAL"]` |

A company client may leave the codice fiscale empty, and an individual client is not offered a
Partita IVA field. A sole trader entered as an individual is therefore asked for a codice fiscale,
not a Partita IVA.

:::info[Clients saved before]
An Italian client saved without the number keeps its record. The client form asks for it at the next
edit, and Validate and Send keep refusing an invoice to it until it is filled in.
:::

This page is a pointer by design. Everything Invoicerr knows about Italy lives in its own data
files, and two pages already say it without anyone retyping it:

- [Italy in the country compliance matrix](../country-support/it.md) — every mechanism, and the
  catalogue each answer comes from, regenerated from those files on every docs build.
- [Compliance — Italy](/compliance/it) — the same coverage, written for someone deciding whether
  to use Invoicerr in Italy.

To widen that coverage, or to add a country of your own, see [Adding a
country](../adding-a-country.md): the catalogue files listed on every other page in this directory
are the ones Italy already has.

## FatturaPA codes

The FatturaPA builder (`formats/national/fatturapa-provider.ts`) reads three kinds of code from the
`einvoiceCodes` section of `countries/data/it.json`, each entry quoting its source:

| FatturaPA element | Section key | What selects the value |
| --- | --- | --- |
| `Natura` and `RiferimentoNormativo` of a 0 % line | `exemptionCodes` | The exemption reason the tax engine resolved for the line (a VATEX code), then the seller's tax scheme, then the VAT rate entry picked on the line (`appliesTo`). |
| `RegimeFiscale` | `taxRegimeCodes` | The seller's tax scheme: `RF19` (regime forfettario) when the company has the VAT exemption toggle on in Settings, `RF01` otherwise. |
| `CodiceDestinatario` without an SdI code | `recipientCodes` | `0000000` for a buyer reached by PEC or through no known channel, `XXXXXXX` for a buyer established abroad. |

What a line gets today:

| Situation | Natura |
| --- | --- |
| Seller under the forfettario | `N2.2` |
| Service to an EU business (reverse charge) or to a buyer outside the EU | `N2.1` |
| Goods to an EU business (intra-Community supply) | `N3.2` |
| Goods to a buyer outside the EU, or the `it-non-imponibile` rate | `N3.1` |
| The `it-esente` rate | `N4` |

A line with `N2.1` for a service to an EU business (exemption reason `VATEX-EU-AE`, art. 21 c. 6-bis
lett. a) DPR 633/72) also carries `AltriDatiGestionali` with `TipoDato` `INVCONT`, as the guide
(version 1.10, N2.1) asks. The entry is the `lineManagementData` of the `N2.1` code in `it.json`, limited
to the exemption reasons it names; a service outside the EU (lett. b) carries none.

`DatiRiepilogo` has one entry per VAT rate and, within the 0 % rate, one per Natura found on the lines.
An invoice mixing `N4` and `N3.1` lines gets two summaries, each with the sum of its own lines and its
own `RiferimentoNormativo`: a single summary would be refused with error 00444.

The other detailed codes the schema accepts (`N1`, `N3.3` to `N3.6`, `N5`, `N6.1` to `N6.9`, `N7`) are
listed with their source but carry no `appliesTo`: nothing on an invoice can select them yet. The N6
codes in particular wait for the `domesticReverseCharge` categories to reach the tax engine.

The same Natura codes, and the full `RegimeFiscale` list, are declared a second time under
`codeLists` (`fatturaPaNatura`, `fatturaPaRegimeFiscale`) for the declarations model, which needs them
without importing the invoice builder. `code-lists/country-data.spec.ts` fails when the Natura copy
stops matching `exemptionCodes`.

:::info[A 0 % line with no code is refused]
A line without VAT that no entry matches (a bare legacy `0` rate, for instance) makes the build
invalid with a message naming the line. The SdI has refused the generic codes `N2`, `N3` and `N6` since
2021-01-01 (error 00445 of its technical specifications), so there is no safe default to fall back on.
:::

The schema the builder validates against, `formats/vendored/it/Schema_VFPR12.xsd`, is the official
version 1.2.3 downloaded from fatturapa.gov.it (`Schema_VFPR12_v1.2.3.xsd`, identical to
`Schema_VFPA12_V1.2.3.xsd`). The only change is its `xmldsig` import, pointed at the local copy of the
W3C schema next to it. The schema does not carry the SdI's own controls: a generic Natura code or an
`XXXXXXX` sent to an Italian buyer (error 00313) pass the XSD and are refused by the SdI. The specs in
`fatturapa-provider.spec.ts` check those controls, and 00444 (a line Natura with no summary of its
own), on every case they build.

`IdCodice` never repeats the country prefix: `IdPaese` carries the country, so `IT12345678901` is sent
as `12345678901` and a Greek `EL094259216` as `094259216` (the prefix comes from the tax union
registry). A buyer established abroad without a VAT number, a consumer for instance, is identified in
`IdFiscaleIVA` by the tax identifier of its own country (its `LEGAL_ID`), which is what control 00313
needs before `XXXXXXX` is accepted. With no identifier at all the build is invalid with a message: no
placeholder value is written, because no primary source read for this guide names one.

:::info[Not proven against the SdI]
These codes follow the SdI technical specifications 1.9.1 and the Agenzia delle Entrate's guide to
filling in electronic invoices (version 1.10). No invoice built with them has been submitted to the
SdI yet, in test or production.
:::

## Stamp duty (`DatiBollo`)

An invoice that carries **no VAT** above a threshold owes a fixed stamp duty, declared in the
FatturaPA `DatiBollo` block. The builder reads every figure from the `stampDuty` entry of
`einvoiceCodes` in `countries/data/it.json`: the amount (2,00 €), the threshold (77,47 €) and the
seller schemes it binds (`STANDARD`, `FRANCHISE_BASE`, `EXEMPT`) - never from a country branch in the code:

- **Who owes it**: the amounts carrying Natura `N2.1`, `N2.2`, `N3.5`, `N3.6` or `N4` exceed 77,47 €
  together (`naturaCodes`). Source: the Agenzia delle Entrate's guide,
  [L'imposta di bollo sulle fatture elettroniche](https://www.agenziaentrate.gov.it/portale/documents/20143/3394067/Guida_Bollo_sulle_fatture_elettroniche2024.pdf)
  (January 2024). A VAT-bearing invoice never owes it (D.P.R. 642/1972, Tabella Allegato B, art. 6),
  and neither does an export of goods (art. 15).
- **What the threshold is measured on**: only those amounts, never `ImportoTotaleDocumento`. Taxed
  lines, and 0% lines under another code (`N3.1` to `N3.4`, `N6.x`), do not count.
- **What is emitted**: `<DatiBollo><BolloVirtuale>SI</BolloVirtuale><ImportoBollo>2.00</ImportoBollo></DatiBollo>`,
  between `Numero` and `ImportoTotaleDocumento`, the position `DatiGeneraliDocumentoType` declares in
  the vendored schema. The amount is **declared, not added** to the document totals: it is a tax the
  seller pays through its quarterly F24, so no line and no total is invented for it.

Two cases are deliberately left without the block, rather than guessed at: a document in a currency
other than the euro (the 2,00 € would need the ECB rate frozen at issue) and an invoice to a public
administration (who bears the duty there is not sourced in this repository yet). `fatturapa-provider.spec.ts`
proves the block appears above the threshold, is absent at exactly 77,47 € and below, and that a
threshold measured on a mixed invoice's exempt part alone does not fire.

## Retention

The `retention` section declares 10 years (Codice civile art. 2220), counted from the issue date plus
one year, which stands in for the unstored date of the last ledger entry. It is a floor: D.P.R.
600/1973 art. 22 keeps the duty open while a tax assessment for the year is, and no schema field can
express that. Archives written before this rule keep their empty retention date.

## Changes announced for 2027 (not implemented)

- The Testo unico IVA (D.Lgs. 19 gennaio 2026, n. 10) takes over on 2027-01-01.
- The temporary reverse charge on mobile phones, electronic products, certificates, gas and
  electricity runs until 2030-12-31, and the data carries that date:
  [legge 30 dicembre 2026, n. 242](https://www.gazzettaufficiale.it/eli/id/2026/12/30/26G00262/sg),
  art. 1, comma 135 (Gazzetta Ufficiale n. 302 of 30-12-2026, S.O. 48/L) moves the date in TU VAT
  art. 64 c. 8.
- FatturaPA technical specifications 1.10 (adds `RF21`) were published on 2026-11-20. The start date
  of 2027-01-11 comes from secondary sources only.

## Fallback payment term

The `paymentTerms.fallbackTerm` entry of `countries/data/it.json` is the 30 days an invoice's due
date falls back to when the company has no default term of its own (see [Payment
terms](../../user-guide/settings/payment-terms.md)). D.Lgs. 231/2002, art. 4, comma 2, lettera a)
caps the payment period at 30 days from the debtor's receipt of the invoice, unless the parties
agree otherwise (`basis: "maximumWhenNotAgreed"`). The application counts the 30 days from the
invoice date, not from receipt of the invoice.

## Company-law mentions

The `companyLaw` section of `countries/data/it.json` prints, under the seller's name on invoices,
quotes, credit notes and purchase orders (atti e corrispondenza), from codice civile art. 2250:

| Legal forms | Printed | Paragraph |
| --- | --- | --- |
| S.r.l., S.p.A., S.a.p.a., S.n.c., S.a.s. | "Registro delle imprese di Milano n. 01234567890" | first |
| S.r.l., S.p.A., S.a.p.a. | "Capitale sociale versato 10000.00 EUR" | second |
| S.r.l. and S.p.A. con unico socio | "Società con unico socio" | fourth |
| Ditta individuale, other forms | nothing | art. 2250 binds società |

The sede is the company address. Text read at normattiva.it on 2026-10-25 (in force since
29-7-2009).

Art. 2250 prints nothing for a sole trader or an unlisted form, but that says nothing about the
registro delle imprese: art. 2188 c.c. makes registration compulsory for every imprenditore. The
`hasRegisterEntry` flag on each legal form of `it.json` states that fact separately from the printed
mentions, and is `true` for every Italian form.

## FatturaPA `IscrizioneREA`

The FatturaPA export fills `CedentePrestatore/IscrizioneREA` from the same `companyLaw` section. The
block is emitted only when every element the format makes mandatory is declared; otherwise it is
omitted (`IscrizioneREAType` is `minOccurs="0"`) rather than guessing a province or asserting that a
company is not in liquidation.

| Element | Source |
| --- | --- |
| `Ufficio` | `registerOfficeProvince`: the two-letter province of the registro delle imprese office |
| `NumeroREA` | `registerNumber`: the registration number codice civile art. 2250 already asks for |
| `CapitaleSociale` | `shareCapital`, when its currency is EUR |
| `SocioUnico` | `SU` or `SM` from the legal form's `singleMember`; omitted for forms the field does not cover |
| `StatoLiquidazione` | `liquidationStatus`, declared as `LN` or `LS` |

`registerNumber`, `registerOfficeProvince` and `liquidationStatus` are marked `asked` in `it.json`,
so the company settings collect them even when no printed mention quotes them. An `asked` field is
collected for a legal form the section covers with a printed mention **or** one that declares
`hasRegisterEntry`. A ditta individuale and an unlisted Italian form therefore collect the register
number, the register office province and the liquidation status too, and `IscrizioneREA` is filled
from them: the two questions are independent, since a form with no printed mention still has a
register entry.

The demo company's `registerOfficeProvince` follows the city it is seeded with (`cityProvinces` in
`it.json`: Milano MI, Torino TO, Bologna BO). A declared value the block cannot carry (a province
that is not two letters, a register number over 20 characters, a liquidation status other than LN or
LS) refuses the export with an error naming the field, rather than dropping `IscrizioneREA` silently.

**The `NumeroREA` decision.** The issue left open whether `NumeroREA` could carry the registro delle
imprese registration number or needed a second field. The specification settles it: Specifiche
tecniche del formato della FatturaPA v1.4 §3.3.4 defines `NumeroREA` as « il numero di repertorio con
il quale la società è iscritta nel Registro delle Imprese », which is the registration number art. 2250
names, not a distinct REA number. No second field is declared.

Text read on 2026-10-31 at fatturapa.gov.it,
https://www.fatturapa.gov.it/export/documenti/fatturapa/v1.4/Specifiche_tecniche_del_formato_FatturaPA_V1.4.pdf
(§3.3.4, pages 42-43).

## Legal references from 2027-01-01

D.Lgs. 10/2026 (VAT), D.Lgs. 123/2025 (stamp duty) and D.Lgs. 141/2026 (assessment) replace the
acts cited above and in `countries/data/it.json` for documents dated 2027-01-01 or later. Documents
dated up to 2026-12-31 keep the old references. The quotes stored in the data file stay those of the
text they were read in.

A FatturaPA file prints the reference of its `Natura` code (`RiferimentoNormativo`) according to the
invoice date: each entry of `einvoiceCodes.exemptionCodes` declares its `successor`.

Read on Normattiva on 2026-12-26. "TU VAT" is D.Lgs. 10/2026.

| Until 2026-12-31 | From 2027-01-01 |
| --- | --- |
| DPR 633/1972 art. 6 c. 5 | TU VAT art. 24 c. 5 |
| DPR 633/1972 art. 7 to 7-septies | TU VAT art. 2, 15, 17 to 20, 22 |
| DPR 633/1972 art. 7-octies | TU VAT art. 23 |
| DPR 633/1972 art. 8, 8-bis, 9 | TU VAT art. 45, 48, 49 |
| DPR 633/1972 art. 10 | TU VAT art. 37 |
| DPR 633/1972 art. 13 c. 4 | TU VAT art. 27 c. 4 |
| DPR 633/1972 art. 15 | TU VAT art. 29 |
| DPR 633/1972 art. 16 c. 2, Tabella A | TU VAT art. 34 c. 2, Tabella A annexed to it |
| DPR 633/1972 art. 17 c. 5 | TU VAT art. 64 c. 5 |
| DPR 633/1972 art. 17 c. 6 lett. a, a-bis, a-ter, a-quinquies | TU VAT art. 64 c. 6 lett. a, b, c, d |
| DPR 633/1972 art. 17 c. 6 lett. b, c, d-bis, d-ter, d-quater | TU VAT art. 64 c. 6 lett. e, f, g, h, i |
| DPR 633/1972 art. 17 c. 8 | TU VAT art. 64 c. 8 |
| DPR 633/1972 art. 21 c. 1, 2, 4 | TU VAT art. 72 c. 1, 2, 4 |
| DPR 633/1972 art. 21 c. 6 lett. b | TU VAT art. 72 c. 6 lett. b |
| DPR 633/1972 art. 21 c. 6-bis lett. a | TU VAT art. 72 c. 7 lett. a |
| DPR 633/1972 art. 26 | TU VAT art. 92 |
| DPR 633/1972 art. 34, 34-bis | TU VAT art. 133, 135 |
| DPR 633/1972 art. 36-bis | TU VAT art. 94 |
| DPR 633/1972 art. 74 c. 1, 6, 7, 8 | TU VAT art. 139 c. 1, 6, 7, 8 |
| DPR 633/1972 art. 74-ter | TU VAT art. 141 |
| DPR 633/1972 art. 74-sexies | TU VAT art. 150 |
| DL 331/1993 art. 41 | TU VAT art. 39 |
| DL 331/1993 art. 46 c. 2 | TU VAT art. 97 c. 2 |
| DL 83/2012 art. 32-bis | TU VAT art. 132 |
| DL 41/1995 art. 36, 40-bis | TU VAT art. 143, 148 |
| D.Lgs. 127/2015 art. 1 c. 3, 3-bis, 6 (penalty) | TU VAT art. 77 c. 3, 4, 10 |
| DL 119/2018 art. 10-bis | TU VAT art. 78 |
| L. 7/2000 art. 3 c. 10 (silver) | TU VAT art. 67 c. 7, with art. 64 c. 5 |
| L. 244/2007 art. 1 c. 209-214 (invoices to the public administration) | TU VAT art. 74 |
| L. 190/2014 art. 1 c. 54-89 (flat-rate scheme, RF19) | D.Lgs. 117/2026, Parte II, Titolo I, Capo XXI (named by TU VAT art. 157) |
| L. 244/2007 art. 1 c. 96-117 (minimum taxpayers, RF02) | repeal confirmed by D.Lgs. 117/2026 |
| DPR 600/1973 art. 25-bis c. 6 (door-to-door sales, RF13) | D.Lgs. 33/2025 art. 39 c. 6 |
| DPR 640/1972, tariff (RF10) | D.Lgs. 174/2024, allegato 2 (named by TU VAT art. 139 c. 6) |
| DPR 600/1973 art. 22 | D.Lgs. 141/2026 art. 29 |
| DPR 642/1972, Tariffa Parte I art. 13 | D.Lgs. 123/2025, Allegato 3, Tariffa Parte I art. 9 (see below) |
| DPR 642/1972, Tabella art. 6, art. 15 | D.Lgs. 123/2025, Allegato 3, Tabella art. 6, art. 19 |

Still in force on 2027-01-01: D.L. 135/2018 art. 9-bis, D.L. 43/2013 art. 7-bis and L. 413/1991
art. 5.

Open points, not guessed:

- TU VAT art. 64 c. 8 applies c. 6 lett. e to i (Natura N6.5, N6.6, N6.8) until 2030-12-31, as
  amended by the 2027 budget law. Directive (EU) 2026/2653, said to allow the reverse charge until
  2030, and the draft Milleproroghe decree were not read here. The quotes stored with the N6.5, N6.6
  and N6.8 successor references still show the 2026 date, as read before the amendment. Nothing on an
  invoice selects these codes today.
- The stamp duty tariff table is not readable as text on Normattiva or in the Gazzetta Ufficiale
  PDF. Art. 9 is confirmed by cross-references to it, and the review of pull request #1364 reports
  reading it in the Gazzetta Ufficiale (2,00 EUR, threshold 77,47 EUR).
- DPR 633/1972 art. 17 c. 6 lett. a-quater (consortium members) has no counterpart in art. 64.

## See also

- [What the EU ViDA package changes for invoices](https://invoicerr.app/europe/vida/)
- [The EN 16931 e-invoicing standard](https://invoicerr.app/e-invoicing/en-16931/)
