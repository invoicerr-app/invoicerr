/**
 * Pre-create checks shared by `createClient` and the CSV import preview, so both reject a row with
 * the same messages before either writes anything.
 */
import { BadRequestException } from '@nestjs/common';

import { isValidEmailAddress } from '@/mail/is-valid-email';
import { ClientContactDto, IdentifierEntry } from '@/modules/clients/dto/clients.dto';
import { ISO_COUNTRY_CODES } from '@/modules/company-lookup/data/iso-countries';
import { assertCurrencyInForce } from '../../utils/currencies';
import { assertClientCustomFieldValuesValid } from '../documents/company-custom-fields/persistence';
import { assertAddressFormat } from '../documents/address-format/address-format';
import { assertIdentifiersMatchPatterns } from '../documents/country-identifiers/validate-identifier-value';
import { serverMessage, withServerMessage } from '../documents/messages/server-message';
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
  postalCode?: string | null;
  state?: string | null;
  contactEmail?: string | null;
  contactPhone?: string | null;
}

const TEXT_FIELDS = [
  'name',
  'contactFirstname',
  'contactLastname',
  'contactEmail',
  'contactPhone',
  'currency',
  'countryCode',
  'postalCode',
  'state',
] as const;
const CONTACT_TEXT_FIELDS = ['firstName', 'lastName', 'role', 'email', 'phone'] as const;

/** The API has no runtime validation, so a declared string can arrive as anything. */
function assertTextValue(value: unknown, field: string): void {
  if (value !== undefined && value !== null && typeof value !== 'string') {
    throw new BadRequestException(`Field "${field}" must be a string.`);
  }
}

/** `null` reads as an empty list, like `normalizeClientContacts` does. */
function assertContactsShape(contacts: unknown): ClientContactDto[] {
  if (contacts === null) return [];
  if (!Array.isArray(contacts)) throw new BadRequestException('Field "contacts" must be a list.');
  for (const contact of contacts) {
    if (typeof contact !== 'object' || contact === null) {
      throw new BadRequestException('Each entry of "contacts" must be an object.');
    }
    for (const field of CONTACT_TEXT_FIELDS) assertTextValue(contact[field], `contacts.${field}`);
  }
  return contacts;
}

/**
 * Rejects values of the wrong type, and codes and addresses that exist nowhere. Empty values pass: every
 * one of these is optional.
 */
export function assertClientValuesValid(
  data: ClientCreatableCheckInput,
  storedCurrency?: string | null,
): void {
  for (const field of TEXT_FIELDS) assertTextValue(data[field], field);
  const contacts = data.contacts === undefined ? undefined : assertContactsShape(data.contacts);
  assertCurrencyInForce(data.currency, storedCurrency);
  if (data.countryCode && !ISO_COUNTRY_CODES.includes(data.countryCode.toUpperCase())) {
    throw new BadRequestException(`Unknown country code: "${data.countryCode}".`);
  }
  // Same precedence as the write: `contacts`, when present, replaces the flat legacy field.
  const emails = contacts ? contacts.map((contact) => contact.email) : [data.contactEmail];
  for (const email of emails) {
    if (email?.trim() && !isValidEmailAddress(email)) {
      throw withServerMessage(
        new BadRequestException(`Invalid email address: "${email}".`),
        serverMessage('documents.messages.clientImport.invalidEmail', { value: email }),
      );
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
    throw withServerMessage(
      new BadRequestException('First name is required for individual clients'),
      serverMessage('documents.messages.clientImport.firstNameRequired'),
    );
  }
  if (!lastName || lastName.trim() === '') {
    throw withServerMessage(
      new BadRequestException('Last name is required for individual clients'),
      serverMessage('documents.messages.clientImport.lastNameRequired'),
    );
  }
  assertIndividualPrimaryMatchesIdentity(data, rawPayload);
}

/** The name/type, identifier-pattern and custom-field checks `createClient` always ran. */
export async function assertClientCreatable(
  companyId: string,
  data: ClientCreatableCheckInput,
  identifiers: IdentifierEntry[] | undefined,
  countryCode: string | null | undefined,
  options: { trustAddress?: boolean } = {},
): Promise<void> {
  assertClientValuesValid(data);
  if (!options.trustAddress) assertAddressFormat(data, countryCode);

  const type = data.type || 'COMPANY';

  if (type === 'INDIVIDUAL') {
    assertIndividualIdentity(data, data as unknown as Record<string, unknown>);
  } else {
    if (!data.name || data.name.trim() === '') {
      throw withServerMessage(
        new BadRequestException('Company name is required for company clients'),
        serverMessage('documents.messages.clientImport.companyNameRequired'),
      );
    }
  }

  // Checked before any row exists, so a rejected import never leaves a half-written client.
  if (identifiers) {
    await assertIdentifiersMatchPatterns(identifiers, countryCode);
  }

  await assertClientCustomFieldValuesValid(companyId, data.customFields);
}
