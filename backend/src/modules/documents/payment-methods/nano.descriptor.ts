import { decimalsFor } from '@/utils/financial';

import { PaymentMethodDescriptor, PaymentMethodRenderContext, presentFromFields } from './types';

/**
 * "Nano (XNO)" — a receiving Nano address, printed as is, plus a `nano:` payment link that Nano
 * wallets open with the address and the amount already filled in (the Nano URI standard:
 * https://docs.nano.org/integration-guides/the-basics/#uri-and-qr-code-standards). Like PayPal's own
 * link, it is a REDIRECT, not a verified payment: recording that it arrived stays a "record-payment"
 * action. Nano transfers carry no fee, so the payer sends exactly the document total.
 *
 * The amount in the link is in RAW, Nano's smallest unit: 1 XNO = 10^30 raw. It is only built for an
 * XNO document — the amount of a document in any other currency is not an XNO amount, and converting
 * it would need an exchange rate this method does not have — so a non-XNO document prints the address
 * line alone, the same way the payment-methods screen's own preview (no amount at all) does.
 */
const RAW_DECIMALS = 30;

/** `nano_` (or the legacy `xrb_`) prefix, then 60 characters of Nano's base32 alphabet: 52 for the
 *  public key (whose first character is always 1 or 3) and 8 for the checksum. A shape check only —
 *  the checksum needs BLAKE2b, and a wallet verifies it when it opens the link. */
const NANO_ADDRESS = /^(nano|xrb)_[13][13456789abcdefghijkmnopqrstuwxyz]{59}$/;

export function isNanoAddress(value: string): boolean {
  return NANO_ADDRESS.test(value.trim().toLowerCase());
}

/** A minor-unit XNO amount as raw, an exact integer string: no floating point is involved. */
export function minorToRaw(amountMinor: number, currency: string): string {
  const decimals = decimalsFor(currency);
  return (BigInt(Math.round(amountMinor)) * 10n ** BigInt(RAW_DECIMALS - decimals)).toString();
}

function buildNanoLink(address: string, ctx: PaymentMethodRenderContext): string | undefined {
  if (ctx.amountMinor === undefined || ctx.currency === undefined) return undefined;
  if (ctx.currency.toUpperCase() !== 'XNO') return undefined;
  if (!(ctx.amountMinor > 0)) return undefined;
  if (!isNanoAddress(address)) return undefined;
  return `nano:${address.trim().toLowerCase()}?amount=${minorToRaw(ctx.amountMinor, ctx.currency)}`;
}

export const nanoPaymentMethod: PaymentMethodDescriptor = {
  id: 'nano',
  label: 'Nano (XNO)',
  fields: [
    {
      key: 'address',
      kind: 'text',
      label: 'Nano address',
      required: true,
      helpText: 'The nano_ address payments are sent to. XNO invoices also get a nano: payment link.',
    },
  ],
  present(ctx) {
    const base = presentFromFields(nanoPaymentMethod, ctx.config);
    const address = typeof ctx.config.address === 'string' ? ctx.config.address : undefined;
    return { ...base, link: address ? buildNanoLink(address, ctx) : undefined };
  },
};
