---
sidebar_position: 2
sidebar_label: "🇵🇱 KSeF"
---

# KSeF Setup Guide

**KSeF** (Krajowy System e-Faktur) is the Polish mandatory national e-invoicing system. It requires invoices issued in Poland to be transmitted and stored electronically through the government-run platform, except, among others, invoices to a private person not carrying on a business (art. 106ga ust. 2 pkt 4 of the VAT act).

Follow the steps below to obtain the credentials needed to connect Invoicerr to KSeF.

---

## 1. Obtain your NIP number

Your company must have a Polish **NIP** (Numer Identyfikacji Podatkowej) tax identification number.

- If you are already registered for tax purposes in Poland, your NIP is your tax ID.
- If you are a foreign company, you may need to register for a Polish NIP through your local tax office or appoint a Polish fiscal representative.

---

## 2. Obtain KSeF access tokens via the Ministry API

KSeF uses an **API-based authentication** model. To send invoices you need:

- **NIP** — your Polish tax ID
- **Invoice token** or **authorisation certificate** (depending on the integration method)

### Get a KSeF token

Invoicerr's own KSeF channel only ever authenticates with a **token** — its connection form has no
certificate upload at all, so a qualified electronic signature / authorisation certificate (an
option KSeF itself offers for other integrations) is not something you can use here.

1. Log in to the Polish e-Tax portal ([podatki.gov.pl](https://podatki.gov.pl)).
2. Navigate to **KSeF → Token management**.
3. Generate a new **API token** for invoice submission.
4. Set the appropriate permissions (at minimum: `invoice:send`, `invoice:read`).
5. Copy and store the token securely.

---

## 3. Configure the KSeF environment

KSeF has two environments:

| Environment | URL | Purpose |
|-------------|-----|---------|
| **Test** | `https://ksef-test.mf.gov.pl` | Development and testing |
| **Production** | `https://ksef.mf.gov.pl` | Live invoice submission |

Start with the **Test** environment, validate your integration, then switch to **Production**.

---

## 4. Connect Invoicerr to KSeF

Once you have your credentials, configure the KSeF channel in Invoicerr:

1. Go to **Settings → E-invoicing**. The screen shows legal channels on the left and, for the
   selected one, the operators that implement it on the right. For a Polish company, **KSeF** is
   the country's own legal channel; it carries a "Recommended for your country" badge until
   31 December 2026 and a "Mandatory" one from 1 January 2027 (see the note below).
2. Select **KSeF** on the left, then find **KSeF (Krajowy System e-Faktur)**, the direct operator
   and Poland's own platform, in the operator list on the right and click **Connect**:

   <img src="/img/settings-channels-ksef.png" alt="The KSeF legal channel, with the KSeF operator to connect" width="700" />

3. In the side sheet that opens, fill in the two fields this channel actually asks for:
   - **NIP** — your Polish tax ID
   - **KSeF token** — the API token from step 2 above
   - **Environment** — `TEST` or `PRODUCTION` (the same selector every channel offers)
4. Click **Connect** at the bottom of the side sheet.

:::info[Mandatory from 1 January 2027]
Invoices dated 1 January 2027 or later from a Polish company to a business must go through KSeF
(art. 106ga of the VAT act); Invoicerr refuses to send them through another channel. Earlier dates are
not blocked, because the transitional reliefs of art. 145l and 145m end on 31 December 2026. Invoices
to a private person are not concerned. Invoicerr cannot detect the other exclusions of art. 106ga
ust. 2 (special procedures, supplies exempted by regulation).
:::

:::note[What the FA(3) file does not declare]
Split payment, cash accounting and self-billing are not recorded by Invoicerr, so their FA(3) flags
and mentions are never set. An exempt line is only accepted for the art. 113 small-business exemption.
KSeF keeps the invoices it receives for 10 years (art. 112aa).
:::

Invoicerr will use these credentials to authenticate with the KSeF API and transmit invoices on your behalf.

---

## Additional resources

- [KSeF official documentation (Polish)](https://www.podatki.gov.pl/ksef)
- [KSeF API specification](https://ksef-test.mf.gov.pl/api)
