import { BadRequestException, ForbiddenException } from '@nestjs/common';

/**
 * Seller countries this instance refuses, read from `DISABLED_SELLER_COUNTRIES` (comma-separated ISO
 * 3166-1 alpha-2 codes). The country data files still ship, so one build can serve a country on one
 * instance and refuse it on another. Only the company's own country is concerned: clients, suppliers
 * and buyers established there stay possible everywhere.
 */

export const SELLER_COUNTRY_DISABLED_CODE = 'SELLER_COUNTRY_DISABLED';

/**
 * Actions a company established in a disabled country keeps: reading and exporting what it already
 * has, receiving supplier documents and recording payments on invoices issued before. Everything else
 * creates or issues a document and is refused.
 */
const ACTIONS_KEPT_WHEN_SELLER_COUNTRY_DISABLED: ReadonlySet<string> = new Set([
  'download-xml',
  'export-accounting',
  'share-link',
  'record-payment',
  'annotate',
  'archive',
  'restore',
  'receive',
]);

/** Read on every call, not at boot, so a test or a restart with a new value needs no module reload. */
export function disabledSellerCountries(env: NodeJS.ProcessEnv = process.env): string[] {
  const raw = env.DISABLED_SELLER_COUNTRIES ?? '';
  const codes = raw
    .split(',')
    .map((code) => code.trim().toUpperCase())
    .filter((code) => code.length > 0);
  return [...new Set(codes)].sort((a, b) => a.localeCompare(b));
}

export function isSellerCountryDisabled(countryCode: string | null | undefined): boolean {
  const code = (countryCode ?? '').trim().toUpperCase();
  return code.length > 0 && disabledSellerCountries().includes(code);
}

/** 400 with `code: SELLER_COUNTRY_DISABLED` when a company would be established in a disabled country. */
export function assertSellerCountryEnabled(countryCode: string | null | undefined): void {
  if (!isSellerCountryDisabled(countryCode)) return;
  throw new BadRequestException({
    code: SELLER_COUNTRY_DISABLED_CODE,
    message:
      `Companies established in "${(countryCode ?? '').trim().toUpperCase()}" are not available on this ` +
      'instance. Clients and buyers in that country remain possible.',
  });
}

/**
 * The refusal reason for a document action of a company whose own country is disabled, or `undefined`
 * when the action may run.
 */
export function sellerCountryActionRefusal(
  countryCode: string | null | undefined,
  actionId: string,
): string | undefined {
  if (!isSellerCountryDisabled(countryCode) || ACTIONS_KEPT_WHEN_SELLER_COUNTRY_DISABLED.has(actionId)) {
    return undefined;
  }
  return (
    `Issuing documents is not available on this instance for companies established in ` +
    `"${(countryCode ?? '').trim().toUpperCase()}". Existing documents stay readable and exportable.`
  );
}

/** The same refusal as an exception carrying the machine-readable code. */
export function sellerCountryDisabledForbidden(reason: string): ForbiddenException {
  return new ForbiddenException({ code: SELLER_COUNTRY_DISABLED_CODE, message: reason });
}
