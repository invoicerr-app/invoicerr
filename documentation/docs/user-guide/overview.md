---
sidebar_position: 1
---

# Overview

This guide walks you through Invoicerr one screen at a time. Each page below mirrors a screen in the app, so you can follow along with the interface in front of you.

## Signing in

Open your Invoicerr instance and sign in from the **Sign in** page with your email and password. If your instance uses single sign-on (OIDC), use the SSO button instead.

## First-time setup

The very first time you open the app, if your company name isn't set yet, Invoicerr automatically opens an onboarding dialog that takes you to **Settings → Company**.

:::tip[Do this first]
Complete it before anything else: your company name, address, currency, and document numbering appear on every quote and invoice you issue.
:::

### A country Invoicerr does not support yet

You can pick any country, but a company in a country that Invoicerr does not support yet cannot create quotes, invoices or other documents. The onboarding dialog and **Settings → Company** say so under the country field. The **Documents** section of the sidebar and the documents page explain why it is empty, and a link to a new document brings you to that page.

If the company's country is not recognized at all, the message asks you to choose it in the company settings. The [list of countries](../developer-guide/countries/index.md) shows which ones are supported.

### When the company register is slow

After you pick your country and type your registration number, **Next** asks your country's business register for your company's details and fills them in for you. If the register does not answer within about 5 seconds, Invoicerr stops waiting: you reach the company step with the fields empty and a short message saying the register could not be reached. Type your company's name and address yourself and carry on; nothing else changes. Your administrator can change that wait with `COMPANY_LOOKUP_BUDGET_MS` (see `.env.example`).

A good order for getting started:

1. **[Settings → Company](settings/company-branding.md)** — your business identity and numbering
2. **[Clients](clients.md)** — the people and companies you bill
3. **[Articles](articles.md)** — reusable catalog items for your line items (optional)
4. **[Payment Methods](billing/payment-methods.md)** — how clients pay you
5. **[Quotes](billing/quotes.md)** → **[Quote signing](billing/quote-signing.md)** → **[Invoices](billing/invoices.md)** → **[Recording payments](billing/invoices.md#recording-payments)** — the document flow

## The sidebar

Once signed in, the left sidebar is your main navigation. The items appear in this order:

| Item | What it's for |
| --- | --- |
| **Dashboard** | At-a-glance revenue, quotes, invoices, and client totals |
| **Quotes** | Create estimates and send them for signature |
| **Invoices** | Bill clients and track payment |
| **Clients** | Manage the people and companies you bill |
| **Articles** | Reusable catalog items you can drop into quote and invoice line items |
| **Payment Methods** | Reusable payment options shown on documents |
| **Statistics** | Revenue analytics over time |
| **Settings** | Company identity, templates, integrations, and account |

The sidebar footer holds the theme toggle (Light / Dark / System) and your profile menu (Account, Logout).

On a phone, the sidebar folds away and a bar at the bottom of the screen takes its place: **Home**
(the dashboard), **Documents** (your invoices), **Clients**, and **More**, which opens the full
sidebar.

Ready? Start with [Clients](clients.md).
