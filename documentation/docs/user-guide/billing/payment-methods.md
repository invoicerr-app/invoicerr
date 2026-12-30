---
sidebar_position: 1
---

# Payment Methods

The **Payment Methods** page is where you turn on the ways clients can pay you. Every enabled
method prints on your invoices automatically — there is nothing to attach per document.

## How it works

Unlike Clients or Articles, this isn't a list you add entries to. Invoicerr ships a fixed set of
payment methods, each shown as one row of a single list:

- **Bank transfer** — IBAN (required) and BIC (optional)
- **PayPal** — the receiving account's e-mail
- **Cash** — nothing to configure; the label alone is enough
- **Cheque** — the payee name a cheque should be made out to
- **Stripe** — turns on card payments through your connected Stripe account (Settings → Payments)
- **Mollie** — turns on payments through your connected Mollie account (Settings → Payments)

## Turning a method on

Flip the switch at the end of a row. If the method needs information it doesn't have yet (an IBAN, a PayPal
e-mail…), the switch opens the configuration dialog instead of failing silently — fill it in and
save, and the method is enabled in the same step. A method already configured just toggles straight
on or off.

## Configuring a method

Click **Configure** on any row to open or change its details, whether it's currently on or off. A
method with nothing to configure (Cash, Stripe, Mollie) shows no fields at all — there's simply
nothing to fill in.

## What shows on a document

Every method's preview, the same "field: value" lines your invoices print, appears under its
name, so what you see here is exactly what a client sees. **Cash**, **Stripe**, and **Mollie**
show nothing beyond their own label; **Bank transfer** shows the IBAN/BIC you set; **PayPal** shows
the account e-mail.

## Online payment in the client portal

Connecting Stripe, Mollie or PayPal in **Settings → Payments** lets clients pay an invoice from the
[Client Portal](../client-portal.md) with a **Pay** button. One provider handles that button, shown
as **Active provider** on the same screen:

- The provider you chose there, if you chose one.
- Otherwise Stripe, if it is connected.
- Otherwise the only provider connected.

If Mollie and PayPal are both connected and you have not chosen, or the provider you chose has been
disconnected, the screen asks you to choose. Until then your clients see no **Pay** button. The
button is also hidden from a client whose
[payment methods are restricted](../clients.md#restricting-payment-methods-for-a-client) to methods
that do not include the active provider.

## What this page doesn't do

- **No adding or removing methods.** The set of six is fixed; a method you don't use simply stays off.
- **No per-document choice.** A quote or invoice doesn't ask "which payment method" — every method
  you've turned on appears on every document that shows payment methods (invoices). You can still
 narrow this per **client** - see [Restricting payment methods for a client](../clients.md#restricting-payment-methods-for-a-client).
- **No search or filter.** There are only ever six rows.

## First use

Every method starts off. Turn on at least one — Bank transfer or PayPal need no external account,
just a field or two — before sending your first invoice.
