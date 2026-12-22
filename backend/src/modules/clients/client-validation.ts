/**
 * Pre-create checks shared by `createClient` and the CSV import preview, so both reject a row with
 * the same messages before either writes anything.
 */
import { BadRequestException } from '@nestjs/common';

import { isValidEmailAddress } from '@/mail/is-valid-email';
import { ClientContactDto, IdentifierEntry } from '@/modules/clients/dto/clients.dto';
import { ISO_COUNTRY_CODES } from '@/modules/company-lookup/data/iso-countries';
import { Currency } from '../../../prisma/generated/prisma/client';
import { assertClientCustomFieldValuesValid } from '../documents/company-custom-fields/persistence';
import { assertIdentifiersMatchPatterns } from '../documents/country-identifiers/validate-identifier-value';
import { normalizeClientContacts } from './contacts/normalize-contacts';

export interface ClientCreatableCheckInput {
  type?: string;
  name?: string;
  // The identity is the primary contact's names; the flat fields are the legacy shape.
  contactFirstname?: string;
  contactLastname?: string;
  contacts?: ClientContactDto[];
  customFields?: Record<string, unknown>;
  currency?: string | null;
  countryCode?: string | null;
  contactEmail?: string | null;
}

/** Rejects codes and addresses that exist nowhere. Empty values pass: every one of these is optional. */
export function assertClientValuesValid(data: ClientCreatableCheckInput): void {
  if (data.currency && !Object.hasOwn(Currency, data.currency)) {
    throw new BadRequestException(`Unknown currency: "${data.currency}".`);
  }
  if (data.countryCode && !ISO_COUNTRY_CODES.includes(data.countryCode.toUpperCase())) {
    throw new BadRequestException(`Unknown country code: "${data.countryCode}".`);
  }
  // Same precedence as the write: `contacts`, when present, replaces the flat legacy field.
  const emails =
    data.contacts !== undefined ? data.contacts.map((contact) => contact.email) : [data.contactEmail];
  for (const email of emails) {
    if (email?.trim() && !isValidEmailAddress(email)) {
      throw new BadRequestException(`Invalid email address: "${email}".`);
    }
  }
}

/** `contacts`, when present, is authoritative even as `[]`; the flat fields are the fallback. */
function resolveIdentityContactNames(data: ClientCreatableCheckInput): {
  firstName?: string | null;
  lastName?: string | null;
} {
  if (data.contacts !== undefined) {
    const { primary } = normalizeClientContacts(data.contacts);
    return { firstName: primary?.firstName, lastName: primary?.lastName };
  }
  return { firstName: data.contactFirstname, lastName: data.contactLastname };
}

/** An individual client is the person on the identity step: a different primary would rename it. */
function assertIndividualPrimaryMatchesIdentity(
  data: ClientCreatableCheckInput,
  rawPayload: Record<string, unknown>,
): void {
  if (data.contacts === undefined) return;
  if (!('contactFirstname' in rawPayload) && !('contactLastname' in rawPayload)) return;

  const { primary } = normalizeClientContacts(data.contacts);
  if (!primary) return;

  const identityFirst = (data.contactFirstname ?? '').trim();
  const identityLast = (data.contactLastname ?? '').trim();
  const primaryFirst = (primary.firstName ?? '').trim();
  const primaryLast = (primary.lastName ?? '').trim();

  if (primaryFirst !== identityFirst || primaryLast !== identityLast) {
    throw new BadRequestException(
      'The primary contact of an individual client must be the person on the identity step - ' +
        'edit the identity step instead of flagging a different contact primary',
    );
  }
}

/** The individual-identity gate shared by create, edit and the CSV import. */
export function assertIndividualIdentity(
  data: ClientCreatableCheckInput,
  rawPayload: Record<string, unknown>,
): void {
  const { firstName, lastName } = resolveIdentityContactNames(data);
  if (!firstName || firstName.trim() === '') {
    throw new BadRequestException('First name is required for individual clients');
  }
  if (!lastName || lastName.trim() === '') {
    throw new BadRequestException('Last name is required for individual clients');
  }
  assertIndividualPrimaryMatchesIdentity(data, rawPayload);
}

/** The name/type, identifier-pattern and custom-field checks `createClient` always ran. */
export async function assertClientCreatable(
  companyId: string,
  data: ClientCreatableCheckInput,
  identifiers: IdentifierEntry[] | undefined,
  countryCode: string | null | undefined,
): Promise<void> {
  assertClientValuesValid(data);

  const type = data.type || 'COMPANY';

  if (type === 'INDIVIDUAL') {
    assertIndividualIdentity(data, data as unknown as Record<string, unknown>);
  } else {
    if (!data.name || data.name.trim() === '') {
      throw new BadRequestException('Company name is required for company clients');
    }
  }

  // Checked before any row exists, so a rejected import never leaves a half-written client.
  if (identifiers) {
    await assertIdentifiersMatchPatterns(identifiers, countryCode);
  }

  await assertClientCustomFieldValuesValid(companyId, data.customFields);
}
