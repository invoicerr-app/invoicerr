---
sidebar_position: 0
---

# Introduction

Open-source invoicing and e-invoicing for freelancers, small businesses and their accountants.

Invoicerr provides a clean interface for creating, sending, and tracking quotes and invoices.

## Features

- Quotes, invoices, credit notes, purchase orders, goods receipts, expenses and received invoices:
  one document engine, one lifecycle, one list and detail screen for every type.
- Payments, partial payments, deposits, instalments and settlement states computed from the record,
  never stored on the document.
- Clients with their own portal, account statements and aged balance.
- An article catalogue with stock counts, project time tracking that turns into invoice lines, and
  recurring documents.
- Bank statement import (CSV/OFX) with reference and amount matching, plus online payment methods.
- PDF generation, e-invoice XML (Factur-X, UBL, CII, XRechnung, Peppol BIS, FatturaPA, FA(3)) and
  national transmission channels.
- A legal archive per issued document, with the retention duration and its starting point taken from
  the country's own rule.
- Encrypted, scheduled backups of every archived document and uploaded file to a separate bucket,
  with a key the storage provider never holds.
- Sign-in by e-mail/password, OIDC/SSO (instance-wide or per company) or API key; multi-company,
  role-based access; webhooks, a REST API, an MCP server and a plugin system.
- 18 interface languages, per-recipient document language, multi-currency with rate history.
- Installable as a PWA, light and dark themes.

## Tech stack

- **Frontend**: React, TypeScript, Vite, TailwindCSS
- **Backend**: NestJS, TypeScript, Prisma
- **Database**: PostgreSQL
- **Containerization**: Docker & Docker Compose

## Community

Questions, self-hosting help and e-invoicing per-country questions are welcome on our
[Discord server](https://discord.gg/6sDwqXFqnK). Bugs and feature requests go on
[GitHub Issues](https://github.com/invoicerr-app/invoicerr/issues).

## License

Invoicerr is open source under the
[GNU Affero General Public License v3.0](https://github.com/invoicerr-app/invoicerr/blob/main/LICENSE),
free for any use, commercial included. Running a modified version as a network service means offering
its source to the people who use it (AGPL-3.0, section 13).

## Support the project

Invoicerr is maintained in spare time. If it saves you time or money, consider supporting its
development through [GitHub Sponsors](https://github.com/sponsors/invoicerr-app).
