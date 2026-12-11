---
title: "United States in Invoicerr"
description: "Invoicerr ships United States country data: policy, identifiers, sales-tax system and correction routes. What a company established in the United States can do today, and the API flow to invoice an EU consumer."
sidebar_label: "United States (supported)"
keywords: [United States invoicing, US company EU VAT, non-Union OSS, sales tax invoice]
---

# United States in Invoicerr

:::tip[Invoicerr supports the United States]
The United States has a data file, `backend/src/modules/documents/countries/data/us.json`, so the
application runs for a company established there. Support is per mechanism, not a single yes or no:
the [United States in the country compliance matrix](../country-support/us.md) is regenerated from
that file on every docs build and is the only page that can say which mechanism is covered.
:::

There is no federal e-invoicing mandate and no federal invoice-content statute in the United States.
An invoice between two private parties is a commercial document, so the data file holds what an
invoicing application needs to issue one, and leaves out what no source established.

## What the data file declares

| Section | What it says |
|---|---|
| `policy` | Every document action is allowed, with the number formats used when nothing else is configured. |
| `identifiers` | Three optional schemes: the EIN (`LEGAL_ID`), a state sales-tax permit number (`STATE_TAX_ID`), and the identification number an EU Member State allocates under the non-Union One-Stop-Shop (`OSS_ID`). None is required, because no federal rule requires one on an invoice. |
| `taxSystem` | `SALES_TAX`. Sales tax is levied by the states, not the federal government, and is not a VAT. |
| `correctionRoutes` | All eleven canonical routes, each `unverified`: there is no federal rule on how an issued invoice is corrected. A local cancel is therefore refused. |
| `companyLookup` | The register search used by the onboarding wizard. |

Nothing else is declared: no B2G routing, no channel mandate, no retention rule, no mentions and no
reporting obligation. Each of those is absent because no source gave it content, not because it was
forgotten. See [Adding a country](../adding-a-country.md) for what each section would have to prove.

## Selling to EU consumers

A company established in the United States that supplies services to consumers in the European Union
owes the VAT of each consumer's Member State. The non-Union One-Stop-Shop lets it register in one
Member State and declare that VAT there. Invoicerr handles that case through a company declaration,
described on [Non-Union One-Stop-Shop](./non-union-oss.md). Without the declaration, a sale to an EU
consumer keeps the out-of-scope treatment (0%, the customer self-assesses).

Sales tax between US states, and the US address, currency and identifier fields of the screens, are
not part of this page.

## The API flow: create, send, fetch the PDF

Every request carries an API key (`Authorization: Bearer <api-key>`, see
[Authentication](../authentication.md#api-key-authentication)). The base URL is your instance's, with
`/api` in front of each path.

**1. Declare the company once.** `nonUnionOssMemberState` is the Member State of identification of
the OSS registration. A code outside the European Union is refused with a 400.

```bash
curl -X POST "$INVOICERR/api/company/info" \
  -H "Authorization: Bearer $API_KEY" -H "Content-Type: application/json" \
  -d '{"name":"Acme Software Inc","country":"United States","countryCode":"US","currency":"EUR",
       "invoiceTransportId":"email","nonUnionOssMemberState":"IE"}'
```

**2. Create the consumer.** A private person with no VAT number is a consumer.

```bash
curl -X POST "$INVOICERR/api/clients" \
  -H "Authorization: Bearer $API_KEY" -H "Content-Type: application/json" \
  -d '{"type":"INDIVIDUAL","contactFirstname":"Lena","contactLastname":"Verbraucher",
       "address":"Alexanderplatz 1","postalCode":"10178","city":"Berlin","country":"Germany",
       "countryCode":"DE","currency":"EUR","isActive":true,
       "contacts":[{"firstName":"Lena","lastName":"Verbraucher","email":"lena@example.com","isPrimary":true}]}'
```

**3. Save the draft.** Each line carries the VAT rate of the consumer's Member State, as a percentage
or as a rate id of that country's catalog. The response holds `document.id` and `document.data`.

```bash
curl -X POST "$INVOICERR/api/documents/types/invoice/actions/save-draft" \
  -H "Authorization: Bearer $API_KEY" -H "Content-Type: application/json" \
  -d '{"data":{"client":"<client-id>","issueDate":"2026-12-01","dueDate":"2026-12-31","currency":"EUR",
       "lines":[{"description":"Software subscription","quantity":1,"unit":"unit","unitPrice":100,
                 "vatRate":"19","supplyType":"SERVICES"}]}}'
```

**4. Send it.** Sending numbers the invoice, resolves its tax and emails the PDF to the client's
primary contact. It runs through the queue: the response says `sending`, and the document reaches
`sent` shortly after.

```bash
curl -X POST "$INVOICERR/api/documents/types/invoice/actions/send" \
  -H "Authorization: Bearer $API_KEY" -H "Content-Type: application/json" \
  -d '{"documentId":"<document-id>","data":<document.data from step 3>}'

curl "$INVOICERR/api/documents/<document-id>?typeId=invoice" -H "Authorization: Bearer $API_KEY"
```

**5. Fetch the PDF.**

```bash
curl -o invoice.pdf "$INVOICERR/api/documents/<document-id>/pdf?typeId=invoice" \
  -H "Authorization: Bearer $API_KEY"
```

`e2e/cypress/e2e/131-us-non-union-oss-api.cy.ts` runs this exact flow against a real stack.
