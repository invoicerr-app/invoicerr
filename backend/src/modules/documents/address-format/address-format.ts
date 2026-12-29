import { BadRequestException } from '@nestjs/common';

import { guessCountryCode } from '@/utils/country-name-to-iso';

import { defaultComposedCountryCatalog } from '../countries/registry';
import { serverMessage, withServerMessage } from '../messages/server-message';

/** Refuses a postal code or state the country's own file does not allow. Empty values pass. */
export function assertAddressFormat(
  address: { postalCode?: string | null; state?: string | null },
  country: string | null | undefined,
): void {
  const code = guessCountryCode(country);
  const format = code ? defaultComposedCountryCatalog.get(code)?.addressFormat : undefined;
  if (!code || !format) return;

  const postalCode = address.postalCode?.trim();
  if (postalCode && !new RegExp(format.postalCode.pattern).test(postalCode)) {
    throw withServerMessage(
      new BadRequestException(
        `Invalid postal code "${postalCode}" for ${code} (expected like ${format.postalCode.example}).`,
      ),
      serverMessage('documents.messages.clientImport.invalidPostalCode', {
        value: postalCode,
        country: code,
        example: format.postalCode.example,
      }),
    );
  }
  const state = address.state?.trim();
  if (state && !format.subdivisions.includes(state.toUpperCase())) {
    const example = format.subdivisions[0];
    throw withServerMessage(
      new BadRequestException(
        `Unknown state "${state}" for ${code} (expected a two-letter code like ${example}).`,
      ),
      serverMessage('documents.messages.clientImport.unknownState', { value: state, country: code, example }),
    );
  }
}

type AddressFields = {
  postalCode?: string | null;
  state?: string | null;
  country?: string | null;
  countryCode?: string | null;
};

/** Only what the edit changes is checked, so a row already holding a bad value stays editable. */
export function assertEditedAddressFormat(next: AddressFields, stored: AddressFields): void {
  const before = guessCountryCode(stored.countryCode || stored.country);
  // An edit that omits `countryCode` keeps the stored one, whatever `country` says.
  const code = next.countryCode === undefined ? stored.countryCode : next.countryCode;
  const after = guessCountryCode(code || next.country) ?? before;
  const edited = (value: string | null | undefined, current: string | null | undefined) => {
    if (after !== before) return value === undefined ? current : value;
    return value === current ? undefined : value;
  };
  assertAddressFormat(
    { postalCode: edited(next.postalCode, stored.postalCode), state: edited(next.state, stored.state) },
    after,
  );
}
