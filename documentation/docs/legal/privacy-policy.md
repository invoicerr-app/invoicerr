---
title: Privacy Policy
sidebar_position: 2
version: 2026-10-25
effectiveDate: 2026-10-25
---

:::warning[Draft]
Draft — not yet reviewed by counsel.
:::

This Privacy Policy explains how personal data is handled in connection with the **hosted offering**
of Invoicerr — the version of the Service operated at our own domain(s), as defined in the
[Terms of Service](./terms-of-service.md). **It does not apply to the self-hosted software.** When
you run Invoicerr on your own infrastructure, we never receive, see, or process any of your data —
there is nothing for us to be a controller or processor of, and this Policy describes nothing that
happens to you. Everything below concerns the hosted Service only.

## 1. Who We Are

The data controller for the account and billing data described in Section 3 is **INVOICERR**, a
société par actions simplifiée (**SAS**) under French law, with a share capital of 100
euros, registered office at **63 avenue Jules Guesde, 69200 Vénissieux, France**, registered with the
Lyon Trade and Companies Register (RCS Lyon) under number **133 235 085**,
represented by its president, **Roméo Chevrier** ("**we**", "**us**", "**the Provider**"). Contact:
**contact@invoicerr.app**.

Given the nature and scale of our processing, we are not required by **GDPR Article 37** to appoint a
Data Protection Officer. Use the contact above for any question or request under this Policy.

## 2. Two Roles, Two Kinds of Data

Like the Terms of Service (Section 15.1), this Policy distinguishes two roles:

- **We are the data controller** for your own **account data** — the information about you and your
  Company needed to operate your subscription (Section 3 below).
- **We are only the data processor**, acting on your documented instructions, for the personal data
  **you** put into documents you create or receive through the Service — your customers' or contacts'
  names, addresses, and similar details on an invoice or quote. That processing is governed by the
  [Data Processing Agreement](./data-processing-agreement.md), not by this Policy: **you** remain the
  controller of that data, and you are responsible for your own privacy notice to your customers.

## 3. What We Collect, as Controller, and Why

We collect all of the data below **directly from you**, either when you provide it (registration,
configuration, support, or the waiting-list form described under the table) or automatically as you
use the Service (connection and security data).

| Data | Examples | Purpose | Legal basis (GDPR Art. 6) |
| --- | --- | --- | --- |
| Account data | name, email, hashed password, session tokens | let you sign in and use the Service | Performance of a contract (Art. 6(1)(b)) |
| Company data | company name, address, national identifiers you configure (e.g. SIREN/VAT) | operate your Company's workspace, populate the documents you issue | Performance of a contract (Art. 6(1)(b)) |
| Subscription data | plan, seat count, subscription status, trial dates, billing details | run and invoice your subscription; Stripe processes your means of payment (card, or the bank details of a SEPA direct debit mandate), see Section 4 | Performance of a contract (Art. 6(1)(b)) |
| Connection & security data | IP address, timestamps of authentication events, application logs, the short-lived per-IP counter behind the waiting-list form | detect abuse, keep the Service secure, diagnose incidents | Legitimate interest (Art. 6(1)(f)) |
| Proof of acceptance | which legal document and version you accepted, when, and the IP address and browser user agent you accepted it from | show that you agreed to the text that was in force when you agreed to it | Performance of a contract (Art. 6(1)(b)), and our legitimate interest in being able to evidence that agreement (Art. 6(1)(f)) |
| Support communications | the content of emails you send to contact@invoicerr.app | answer your request | Legitimate interest (Art. 6(1)(f)), or performance of a contract where the request concerns your subscription |
| Invoicing records for our own accounting | your Company's identity, VAT number, and the invoices we issue to it for the Fees | our own statutory invoicing and bookkeeping obligations | Legal obligation (Art. 6(1)(c)) |
| Waiting-list data | e-mail address, country, company size, sign-up date and time | tell you when the hosted version of the Service opens | Consent (Art. 6(1)(a)), given by submitting the form and withdrawable at any time; the sign-up date and time is the record of that consent (Art. 7(1)) |

Providing your account, Company and subscription data is necessary to enter into the contract: without
it we cannot open your account. The waiting-list form is optional.

We do not send marketing email beyond what is transactional to your account and subscription (e.g.
sign-in, billing, and service notices) — there is no separate marketing-consent flow to describe.

**The waiting list.** The hosted version of the Service is not open yet. Until it opens,
**my.invoicerr.app** serves a waiting-list form instead of the Service, and the three fields that form
asks for (your e-mail address, your country, and your company size) are processed for one purpose
only: telling you when the hosted version opens. It is not a newsletter and it is not a marketing
list. Nothing you leave there is used to profile you, combined with any other data, sold, or shared
with anyone beyond the sub-processors named in Section 4. A fourth item is stored with them, the date
and time you signed up, and it is the only one you did not type: it is the record that you
consented, which **Art. 7(1)** requires us to be able to produce for as long as we rely on that
consent. Nothing else you tell us is kept. The page does read your browser's language and the page
you arrived from, but only to decide which language version to show you, and it stores neither; your
browser user agent is not stored at all. Your IP address is, for one reason: each submission costs
us one stored entry and one e-mail, so submissions are counted per IP address to keep the form from
being abused. That counter is connection and security data of the kind the table above already
describes, on the same ground, our legitimate interest in keeping the Service usable
(**Art. 6(1)(f)**). It is a record separate from your waiting-list entry, the two are never joined,
and it expires on its own about an hour after the submission it counted. Your entry is kept in
**Cloudflare
Workers KV**, and a copy of it is sent to **contact@invoicerr.app** through **Resend**, both described
in Section 4, for the period stated in Section 6. Write to **contact@invoicerr.app** at any time to
have it deleted; you do not have to give a reason.

## 4. Sub-processors

We use the following sub-processors, each engaged under its own data-processing terms; each entry says
what it receives:

- **OVHcloud (OVH SAS)**: hosting of the Service, in France: the managed Kubernetes cluster it runs on,
  the managed PostgreSQL database (two nodes) that stores the Company and account data described in
  Section 3 and the documents you create through the Service, the object storage that holds those
  documents, and the backups, kept on OVHcloud Object Storage for thirty-five (35) days. OVHcloud also
  hosts the mailbox where support correspondence sent to **contact@invoicerr.app** is received, and
  where the copy of each waiting-list entry described in Section 3 arrives. **The Service and Customer
  Data, including the database and its backups, are hosted in the European Union, in France.**
- **Stripe**: processing of the payment of your subscription, by card or SEPA direct debit (Terms of
  Service, Section 7.1). Stripe receives your means of payment and the billing details needed to
  charge it, never the data contained in the documents you create through the Service.
- **Resend**: delivery of the transactional email sent by the Service (sign-in links, notifications,
  documents sent on your instruction, Company data exports), and delivery of the copy of each
  waiting-list entry sent to **contact@invoicerr.app** (Section 3). When you send a document, its PDF
  is attached to the email; the end-of-subscription archive is emailed as a zip file, and a self-service
  export is emailed the same way when it is too large to be downloaded directly from the Service. No
  open or click tracking is used.
- **Cloudflare, Inc.**: DNS for our domains; while its proxy is enabled in front of the Service, relay
  of all traffic between your browser and the Service, which Cloudflare decrypts and re-encrypts on
  its way (see the [International Access Transparency](./international-access-transparency.md) page);
  and the waiting list described in Section 3: the waiting-list page runs as a Cloudflare Worker, and
  each waiting-list entry is stored in **Cloudflare Workers KV**.
- **GitHub, Inc.**: hosting of our source code and of the public issue tracker (Section 10). It never
  receives the account, billing, or document data of the Service.
- **Weblate**: translation of the Service's interface. It receives no customer data.

**OCR (optical character recognition) runs within the Service's own infrastructure; no document is
sent to a third-party OCR provider.**

**Not sub-processors of ours:** payment providers you connect so **your own customers** can pay the
invoices **you** issue (Stripe, Mollie, PayPal) are **your own accounts**, contracted directly between
you and them (Terms of Service Section 14.3). The **national e-invoicing and government platforms**,
and any accredited e-invoicing platform (the French PDP, Poland's KSeF, Italy's SdI, Portugal's AT,
France's Chorus Pro), are chosen and contracted by you, under your own account, and act on your own
instruction and mandate to transmit the documents you send; see the
[Data Processing Agreement](./data-processing-agreement.md), Notes to Annex IV.

## 5. International Transfers

Some of the sub-processors above (Stripe, Resend, Cloudflare, GitHub) may process data outside the
European Economic Area, including in the United States. Where that is the case, the transfer relies on
that provider's own appropriate safeguards under GDPR Chapter V (such as the European Commission's
Standard Contractual Clauses). This section is a general statement, not a representation about any
individual provider's current certification: write to contact@invoicerr.app for the specific mechanism
a given provider relies on today. While Cloudflare's proxy is enabled, the traffic between your
browser and the Service, including the documents you create, passes through Cloudflare's network,
which may handle it outside France. **OVHcloud is not in this list**: OVH SAS is a French company and
stores the Service's database, documents and backups in France; no part of the chain that **stores**
the documents you create, or your Company's account and database records, involves a non-EU entity.

## 6. Retention

- **Account and Company data** is kept for as long as your Company exists on the Service, then
  handled exactly as the Terms of Service, Section 13 describe: a Company that never converts from
  trial is deleted **no earlier than 30 days** after its end-of-trial archive has been sent
  (Section 13.3, first bullet — `billing/lifecycle.ts`'s own `MIN_RETRIEVAL_DAYS` constant); a Company
  that had a paid subscription is deleted **no earlier than 180 days** after that archive is sent
  (Section 13.3, second bullet — that same file's `PAID_ZIP_GRACE_DAYS` constant). Both figures are the
  minimum data-retrieval window Regulation (EU) 2023/2854 (the EU Data Act), Article 25(2)(g) requires
  before we may erase Your Data once you stop using the Service.
- **Deleting your Company deletes everything, once your data has been returned to you.**
  When your Company is deleted, by you, from your Company's settings, at any time and without us
  blocking your exit, or at the end of the schedule above, every record scoped to it and every stored
  file goes, including the archived copies of the documents you sent. We return your data to you first
  (Terms of Service, Sections 8.2 and 13.2), and erase nothing until that complete archive has been
  delivered. Keeping your invoices for any statutory retention period is your responsibility alone
  (Terms of Service, Section 13.4).
- **Backups** are kept for **thirty-five (35) days**, then deleted automatically. Data
  deleted from the Service therefore disappears from the backups within thirty-five days.
- **Our own invoices to your Company**, and the accounting records behind them, are kept for the period
  French law requires of us for accounting documents (10 years, C. com. art. L123-22), including after
  your Company is deleted.
- **Application logs** are kept for **90 days**, then deleted automatically by a recurring purge —
  long enough to investigate a security incident or a support question that surfaces weeks later, and
  no longer.
- **Session records** — one row per sign-in, carrying the IP address and browser user agent it was
  created from — are deleted when you sign out, and otherwise kept for as long as your account
  exists. Deleting your account deletes them with it.
- **Your acceptance of these documents** — the date, the document and version accepted, and the IP
  address and user agent it was accepted from — is kept for as long as your account exists. We keep it
  because it is the proof that you agreed to the version you agreed to; it is deleted with your
  account.
- **Support communications** are kept for as long as needed to resolve your request and for a
  reasonable period afterward in case you follow up.
- **Waiting-list entries** are kept until the hosted version of the Service opens and for **twelve
  months** after that, and in every case no longer than **one year after you signed up**, whichever
  of the two comes first; then they are deleted. The one-year limit runs from the moment you signed
  up and starts again if you submit the form again, so an early sign-up can fall away before the
  first limit is reached, never after it. That covers the e-mail address, country, and company size
  you left on the form, and the date and time you left them (Section 3). The per-IP counter that
  protects the form, described in Section 3, is a separate record with its own life of about an hour.
  Writing to **contact@invoicerr.app** deletes your entry at any time before then, and is also how
  you withdraw the consent it rests on.

## 7. Security

Credentials and tokens used to connect your Company to third-party channels and platforms are
encrypted at rest (AES-256-GCM); all traffic to and from the Service is encrypted in transit (TLS) —
the same measures the Terms of Service describe in Section 15.3. Access to your data within our own
organization is restricted to what is needed to operate and support the Service.

## 8. Your Rights

Under the GDPR, you have the right to: access the personal data we hold about you (**Art. 15**);
have it corrected (**Art. 16**); have it erased (**Art. 17**); restrict its processing (**Art. 18**);
receive a portable copy of it (**Art. 20**); and object to processing based on our legitimate
interest (**Art. 21**). You can exercise any of these by writing to **contact@invoicerr.app**; we
will respond within the timeframe the GDPR sets for a controller. The right to erasure has the limits
the GDPR itself sets: in particular, the invoices we issue to your Company and our accounting records are
kept for the period the law requires of us (Section 6; GDPR Article 17(3)(b)). You also have the right to
lodge a complaint with the French data protection authority, the **CNIL** (www.cnil.fr), or with the
supervisory authority of your own EU member state.

Where we rely on your consent, which today means the waiting list described in Section 3 and nothing
else, you may withdraw it at any time (**Art. 7(3)**) by writing to **contact@invoicerr.app**.
Withdrawing is as easy as giving it, and it does not affect the lawfulness of the processing carried
out before the withdrawal.

We do not carry out any processing described in **GDPR Article 22** — there is no automated
decision-making, including profiling, that produces legal or similarly significant effects on you.

For the self-service full-data export, the accounting ledger export, and the automatic
end-of-subscription data export, see Terms of Service Sections 8.2 and 13.2 — all three are also how
you exercise portability in practice.

## 9. Cookies and Other Browser Storage

The Service sets two cookies — one to keep you signed in, one to remember whether you left the
navigation sidebar open — and keeps a handful of interface preferences in your browser's own local
storage. None of it is used for audience measurement, advertising, or profiling, and no third party
sets anything through the Service. See the
[Cookies & Acceptable Use Policy](./cookies-and-acceptable-use.md) for the full list, each item's
purpose and duration, and why no consent banner is shown.

## 10. Websites We Operate

The Service itself runs at **my.invoicerr.app**, hosted by OVHcloud as described in Section 4. Until
the hosted version opens, that address serves the waiting-list page described in Section 3, which
runs on Cloudflare rather than on OVHcloud.
Separately from the Service, we publish two public, static websites, both served by **GitHub
Pages**, a hosting service operated by **GitHub, Inc.**, 88 Colin P. Kelly Jr. Street, San
Francisco, CA 94107, USA, a wholly-owned subsidiary of Microsoft Corporation:

- **invoicerr.app**: our public marketing website. It sets no cookie. We measure visits with a
  self-hosted, cookieless tool, described on the [Website
  privacy](https://docs.invoicerr.app/website-privacy) page, and keep the statistics for 25 months.
  The dark/light theme you pick is remembered only in your browser's `localStorage`, a purely local
  preference that never reaches us and carries no personal data. The page does make one call from
  **your own browser** to `api.github.com` (GitHub's public API) to display our current GitHub star
  count; that request is made directly by your browser, not routed through us, so GitHub sees the
  visitor's IP address the same way it would for any direct visit to github.com (see [GitHub's
  Privacy
  Statement](https://docs.github.com/site-policy/privacy-policies/github-general-privacy-statement)).
- **docs.invoicerr.app**: our documentation website, built with Docusaurus. It sets no cookie. We
  measure visits with a self-hosted, cookieless tool, described on the [Website
  privacy](https://docs.invoicerr.app/website-privacy) page, and keep the statistics for 25 months.
  Its on-page search runs entirely in your browser (see the [Cookies & Acceptable Use
  Policy](./cookies-and-acceptable-use.md)).

Visiting either site sends your IP address and standard HTTP request headers to GitHub so it can
serve the page; that is GitHub's own technical access log, which we do not receive and do not
control. **No account, billing, or other Service data described in Section 3 ever transits through,
or is stored on, either site.**

Our source code is also published on GitHub, at
[github.com/invoicerr-app/invoicerr](https://github.com/invoicerr-app/invoicerr). Issues and
discussions posted there are public and are governed by GitHub's own privacy statement and terms, not
by this Policy.

GitHub, Inc. has self-certified to the U.S. Department of Commerce that it adheres to the EU-U.S. Data
Privacy Framework (DPF), including the UK Extension to the EU-U.S. DPF, for personal data it receives
from the EU/UK in this capacity — the same Chapter V safeguard referenced in Section 5 for our other
US-based providers.

## 11. Children

The Service is offered strictly business-to-business (Terms of Service Section 1.2) and is not
directed at, or knowingly used by, individuals acting outside a professional capacity.

## 12. Changes to This Policy

We may update this Policy from time to time; the version and effective date at the top of this page
identify the version in force. Where a change is material, we will tell you by email before it takes
effect, the same way the Terms of Service, Section 20.1 describes for that document.

## 13. Contact

Questions about this Policy, or a request under Section 8, can be sent to **contact@invoicerr.app**,
or by post to the address in Section 1.

## 14. Governing Language

This document is drafted and executed in English. Where we provide a translation or a summary in
another language for your convenience and understanding, it is not a substitute for the English
text: in the event of any inconsistency, ambiguity, or conflict between the English version and a
translated or summarized version, **the English version prevails** and is the version that governs the
rights and obligations of the parties. Translations and summaries are provided in good faith to help
each audience understand this document; they create no separate or additional rights.

Nothing in this Section reduces a right the GDPR gives you.

---

### Changelog

- **2026-09-16** — Initial draft.
- **2026-09-17** — Restructured against the `legal-tos-privacy`/`gdpr-compliance` skill checklists; no
  fact changed. Updated every Terms of Service cross-reference to match that document's 2026-09-17
  renumbering (Sections 5→7, 8.1→12.1, 8.3→12.3, 7→11, 7.3→11.3, 9.1→13.1, 9.3→13.3, 9.4→8.2/11.2,
  12.1→18.1). Added: a Data Protection Officer statement in Section 1 (none required, GDPR Art. 37,
  given our size); a "collected directly from you" statement opening Section 3 (GDPR Art. 14 does not
  apply — nothing here is sourced from a third party); an explicit GDPR Art. 22 statement in Section 8
  that no automated decision-making or profiling with legal or similarly significant effect takes
  place. Deliberately did **not** add CCPA/LGPD-specific sections: the Service is marketed strictly
  B2B out of France/the EU, and no representation targeting California or Brazilian customers exists
  today to ground one — add them if that changes.
- **2026-09-17** — Owner decisions applied. Section 4: added **Cloudflare, Inc.** (inbound routing for
  **contact@invoicerr.app**) and **Google LLC (Gmail)** (the mailbox that receives it) as
  sub-processors, both scoped to support correspondence only — neither ever sees the data contained in
  the documents you create through the Service. Removed **Mistral AI**: OCR no longer calls any
  third-party API — it now runs entirely on infrastructure we operate, so there is nothing left to
  disclose as a sub-processor for that feature (the `OCR_ENGINE=mistral` option this used to describe
  is gone from the product, not just from this Policy). Section 4's hosting bullet and Section 5 updated
  to match. Section 4: added an explicit commitment that the Service and Customer Data are hosted in
  the European Union. Section 5: the named US-based sub-processors list dropped Mistral AI and gained
  Cloudflare and Google LLC.
- **2026-09-17** — Owner decision applied: hosting provider resolved. Section 4's hosting bullet now
  names **Scaleway SAS** (Kubernetes infrastructure and document object storage, Paris/France region)
  and **Neon, LLC** (a Databricks, Inc. affiliate; managed PostgreSQL database, EU region — AWS Europe,
  Frankfurt) in place of the `[HOSTING PROVIDER, COUNTRY]` placeholder. Section 5's US-based-provider
  list gained **Neon/Databricks**: Neon, LLC's parent, Databricks, Inc., is a US company, even though
  the Company's own database runs in Neon's EU region — the same distinction already drawn for the
  other named US-based sub-processors.
- **2026-09-17** — GitHub added as hosting provider for the documentation website. New Section 10
  ("Websites We Operate") discloses **GitHub, Inc.** (address, Microsoft parent, self-certified EU-U.S.
  DPF membership including the UK Extension) as the GitHub Pages host of **docs.invoicerr.app** and of
  our public source repository, with the same "receives only visitor IP/request headers, no Service
  data, no cookie, no analytics" scoping already given to Cloudflare/Google for support email in
  Section 4. At the time, `invoicerr.app` itself was believed to be the Ingress host for the
  Scaleway-hosted Service (same domain as the app, not a second site) — superseded by the entry below.
- **2026-09-19** — Owner decision: the public website moved to **GitHub Pages** at **invoicerr.app**;
  the Service now lives at **my.invoicerr.app**. The 2026-09-17 entry above assumed `invoicerr.app` was
  the app's own Ingress host — that was correct at the time but is no longer the current setup.
  Section 10 rewritten to describe **invoicerr.app** as a second static, GitHub Pages-hosted site
  (public repository `invoicerr-app/landing`): no cookie, no analytics or tracking script, a
  theme preference kept only in `localStorage` (no personal data), and one client-side call to
  `api.github.com` for the GitHub star count — made by the visitor's own browser, so GitHub, not us,
  sees that visitor's IP address for that call, per GitHub's own Privacy Statement (now linked). The
  Service's own address is stated explicitly as **my.invoicerr.app** at the top of Section 10.
- **2026-09-19** — Owner decision, on counsel's advice: this document is now translated into French,
  German, Italian, Polish, and Portuguese in full — GDPR Article 12 and WP260 require that information
  about personal data be understandable by the audience it targets, and the product's own interface
  already ships in those five languages. New Section 14 ("Governing Language") states that the English
  text is the one that governs whenever a translation reads differently, so accepting this Policy in
  any language is accepting the same, single English wording — no fact changed by the translation
  itself.
- **2026-09-19** — Owner decision: implemented Regulation (EU) 2023/2854 (the EU Data Act), Chapter VI,
  alongside the matching Terms of Service update. **Changed**: Section 6's first bullet now gives a
  Company that never converts from trial a **minimum thirty (30)-day retention window** after its
  end-of-trial archive is sent, instead of immediate deletion — the one concrete Data Act gap the audit
  found (`billing/lifecycle.ts`'s new `MIN_RETRIEVAL_DAYS` constant, shipped alongside this update).
  Section 8 now also points to the new self-service full-data export
  (`POST /api/companies/export`) as a portability route, not only the accounting-ledger and
  end-of-subscription exports. Updated every Terms of Service cross-reference to match that document's
  2026-09-19 renumbering (Sections 13.1→15.1, 12.3→14.3, 11→13, 11.3→13.3, 13.3→15.3, 11.2→13.2,
  18.1→20.1).
- **2026-09-19** — Owner decision: the managed PostgreSQL database moves from Neon (AWS Europe,
  Frankfurt) to **Scaleway SAS**'s own managed database offering, in the same Paris (France) region
  already used for the Kubernetes infrastructure and object storage, reached over Scaleway's private
  network rather than the public internet. Section 4's separate Scaleway and Neon bullets are merged
  into one: **Neon, LLC** (a Databricks, Inc. affiliate) is no longer a sub-processor. Section 5's
  US-based-provider list drops Neon/Databricks accordingly and now states explicitly that no part of
  the chain storing your documents or your Company's account and database records involves a non-EU
  entity — the one non-EU exposure that list previously carried for that data.
- **2026-09-20** — Corrections, following an audit that compared this Policy against what the
  application actually stores. **Section 3** gains a "Proof of acceptance" row: the record of which
  legal document and version you accepted, when, and from which IP address and user agent, was being
  collected without being described here. **Section 6** now states a concrete retention duration for
  application logs — **90 days**, enforced by a recurring automatic purge — where it previously said
  only "deleted or anonymized on a rolling basis"; GDPR Article 13(2)(a) asks for the period, or the
  criteria to determine it, and a real figure now exists to give. The same section separates out
  session records (kept until sign-out or account deletion) and the acceptance record (kept while the
  account exists) rather than folding all three into one sentence. **Section 9** previously stated
  that the Service "sets exactly one cookie" — that was wrong; the navigation sidebar sets a second
  one. It now summarizes both cookies and the browser-local preferences, and defers to the
  [Cookies & Acceptable Use Policy](./cookies-and-acceptable-use.md), corrected the same day, for the
  itemized list. No new processing was introduced by any of this: every change describes something
  the Service was already doing.
- **2026-09-20** — Owner decision: introduced a separate acceptance environment, used to validate a
  release before it reaches the production infrastructure and, during the beta programme, used by the
  programme's participants. **Section 4**'s Scaleway bullet is now scoped explicitly to the production
  environment, and gains a new paragraph stating that the acceptance environment is hosted by the
  Provider himself, on his own infrastructure, in France — not by Scaleway, and not by any third-party
  sub-processor — and that during the beta programme, participants' Customer Data (including real
  invoices and other real business records) resides there, moving to the production infrastructure only
  once that environment is retired. This is a new fact, not a restatement: it is the first place this
  Policy discloses that a beta participant's Customer Data is stored somewhere other than Scaleway's
  production infrastructure.
- **2026-09-21** — Owner decision: how deleting a Company and statutory retention interact. **Section
  6** gains a bullet stating that a Company can be deleted at any time and that nothing blocks that
  exit, that every record scoped to it and every stored file is then erased **except** archived
  documents whose statutory retention period has not yet run out, and that those files stay on our
  storage — with the expiry date and the citation recorded against each — until that date passes. The
  ground is **GDPR Article 17(3)(b)**, and the bullet lists the four countries for which the Service
  carries a sourced retention rule (Germany, UStG § 14b Abs. 1 and AO § 147 Abs. 3; France, LPF art.
  L102 B and C. com. art. L123-22; Poland, ustawa o VAT art. 112 with Ordynacja podatkowa art. 70 § 1;
  Portugal, CIVA art. 52.º n.º 1), stating that a Company established anywhere else has nothing held
  back. **Section 8** now names that limit on the erasure right where the right itself is described,
  instead of leaving it only in Section 6. This is a new fact, not a restatement: it is the first place
  this Policy discloses that documents you sent through the Service can remain on our storage for years
  after your Company is deleted.
- **2026-09-24** — Owner decision: the waiting list is named as a processing purpose of its own.
  **Section 3** gains a "Waiting-list data" row (e-mail address, country, company size, sign-up date
  and time; one purpose, telling you when the hosted version opens; legal basis consent, Art.
  6(1)(a)) and, under the table, a paragraph describing the form served at **my.invoicerr.app**: that
  it is neither a newsletter nor a marketing list, that nothing is profiled, combined, sold or
  otherwise shared, and that the sign-up date and time, the one item you do not type, is stored
  because Art. 7(1) requires us to be able to show that consent was given. The paragraph also states
  what is **not** kept: not your browser user agent, not your browsing language, and not the page you
  arrived from, the last two being read only to choose which language version to show you. Your **IP
  address is** kept, and the paragraph says so and why: each submission costs one stored entry and
  one e-mail, so submissions are counted per IP address to keep the form from being abused. That
  counter is connection and security data, on the legitimate-interest ground (**Art. 6(1)(f)**) this
  Policy already applies to such data, and the connection-and-security row of the same table now
  names it among its examples; it is never joined to the waiting-list entry, and it expires on its
  own about an hour after the submission it counted.
  **Section 4** extends three existing sub-processor entries rather than adding new ones:
  **Cloudflare, Inc.** now also covers the Worker serving that page and the **Cloudflare Workers KV**
  namespace each entry is stored in, **Resend** the delivery of the copy sent to
  contact@invoicerr.app, and **Google LLC (Gmail)** the mailbox that copy arrives in.
  **Section 6** gains a retention bullet with two bounds, the shorter of the two winning: until the
  hosted version opens and for twelve months after that, and in every case no longer than one year
  after the sign-up itself. That second limit is the one the storage actually enforces, counted from
  the sign-up and restarted by a fresh submission, and the waiting-list page states the same two
  bounds. **Section 8** now names the right to withdraw consent (**Art. 7(3)**), which until now had
  no consent-based processing to attach to. **Section 10** records that **my.invoicerr.app** serves
  that page, on Cloudflare rather than on Scaleway, until the hosted version opens. This is a new
  fact, not a restatement: it is the first processing this Policy describes of personal data
  belonging to someone who has no account on the Service.
- **2026-10-25**: The controller is now **INVOICERR**, a SAS with a share capital of 100 euros,
  registered office in Vénissieux, represented by its president, Roméo Chevrier (Section 1). Section 3:
  Stripe processes the means of payment, and our invoicing records now cover the invoices we issue
  ourselves. Section 4 is rewritten: the sub-processors are OVHcloud (hosting, database, documents,
  backups kept 35 days, and the support mailbox, all in France), Stripe, Resend (email text only,
  documents by download link, no open or click tracking), Cloudflare (DNS, its proxy while enabled,
  and the waiting list), GitHub and Weblate; Polar, Google (Gmail) and Scaleway are removed, as is the
  separate acceptance environment; e-invoicing platforms are chosen and contracted by the customer.
  Section 5: the list of providers that may process data outside the EEA is updated, and the Cloudflare
  proxy is disclosed. Section 6: deleting a Company now deletes archived documents too, the customer
  alone keeps their invoices, backups expire after 35 days, and our own invoices are kept for the
  accounting retention period. Section 8 no longer describes a statutory-retention limit on erasure,
  since none is applied any more. Section 10 names OVHcloud as the host.
- **2026-10-30**: Section 3 now gives the information article 13(2)(e) of the GDPR requires: the account,
  Company and subscription data are necessary to enter into the contract, and the waiting-list form is
  optional. Section 14 covers "a translation or a summary" wherever it covered a translation, and adds
  that it reduces no right the GDPR gives the reader. English-only legal texts: the full French
  translation is replaced by a short French summary, and the German, Italian, Polish and Portuguese
  translations are withdrawn. Section 1 now names the société par actions simplifiée (SAS) rather than
  its single-shareholder form (D-262). Section 6 no longer calls the backups encrypted: they are kept
  for thirty-five days, and encryption is only claimed where it is true (DPA Annex III).
- **2026-11-05**: Factual alignment with the code. Section 4: Resend delivers the PDF of a document you
  send, and a Company data export, as email attachments. Section 6: deleting a Company erases
  everything except an archived document whose statutory retention period has not yet run out, which is
  kept until it does. Section 8 names that limit on the right to erasure.
- **2026-12-01**: INVOICERR is registered. Section 1 gives its RCS Lyon number (133 235 085).
- **2026-12-28**: Section 10: invoicerr.app and docs.invoicerr.app no longer state that they load no
  analytics. Visits are measured with a self-hosted, cookieless tool, described on the Website privacy
  page, and the statistics are kept for 25 months. The application is not measured.
- **2026-12-29**: Section 6: deleting a Company erases everything, archived documents included, once the
  complete archive has been delivered. The statutory-retention exception is removed there and in Section
  8, which now names our own invoices and accounting records as the limit on the right to erasure.
