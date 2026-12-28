import { BadRequestException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { DAY_MS } from '@/lib/time';

/** A VALID verdict is re-asked after this long; UNAVAILABLE is retried on every edit. */
const REVALIDATE_AFTER_DAYS = 90;

function needsRevalidation(row?: { validationStatus: string | null; validatedAt: Date | null }): boolean {
  if (!row) return true;
  if (row.validationStatus !== 'VALID') return true;
  if (!row.validatedAt) return true;
  const ageDays = (Date.now() - row.validatedAt.getTime()) / DAY_MS;
  return ageDays > REVALIDATE_AFTER_DAYS;
}

/** Keeps the duplicate match a fixed-cost equality check; longer values are treated as absent. */
const MAX_MATCH_VALUE_LENGTH = 300;

/** Trims `value` and returns it only if non-empty and within `MAX_MATCH_VALUE_LENGTH`; an oversized
 *  input is treated exactly like an absent one, never a thrown 400, so a garbage query parameter
 *  does not get a different error experience from an empty one. */
function boundedOrUndefined(value: string | undefined): string | undefined {
  const trimmed = value?.trim();
  if (!trimmed || trimmed.length > MAX_MATCH_VALUE_LENGTH) return undefined;
  return trimmed;
}

import {
  ClientDuplicateMatch,
  DuplicateMatchReason,
  EditClientsDto,
  FindDuplicatesQuery,
  IdentifierEntry,
} from '@/modules/clients/dto/clients.dto';
import { WebhookDispatcherService } from '../webhooks/webhook-dispatcher.service';
import { dispatchWebhookSafely } from '../webhooks/dispatch-webhook-safely';
import { WebhookEvent } from '../../../prisma/generated/prisma/client';
import { logger } from '@/logger/logger.service';
import { revokeAllPortalTokens } from '@/modules/client-portal/portal-token.persistence';
import prisma from '@/prisma/prisma.service';
import { vatIsoOf } from '@/utils/country-name-to-iso';
import { assertEditedAddressFormat } from '../documents/address-format/address-format';
import { VatValidationPort } from '../documents/tax/vat-validation';
import { validateVat } from '../documents/tax/vat-syntax';
import { assertIdentifiersMatchPatterns } from '../documents/country-identifiers/validate-identifier-value';
import { deleteDroppedIdentifierSchemes } from '@/utils/party-identifiers';
import { assertClientCustomFieldValuesValid } from '../documents/company-custom-fields/persistence';
import { ClientStatement, resolveClientStatement } from '../documents/settlement/client-statement';
import {
  assertClientCreatable,
  assertClientValuesValid,
  assertIndividualIdentity,
} from './client-validation';
import { DUPLICATE_CANDIDATE_SELECT, duplicateCandidateWhere, duplicateIdentityKey } from './duplicate-match';
import { contactSearchWhere, decryptClient, decryptContact } from './contacts/client-contact-codec';
import { CONTACTS_INCLUDE, writeClientContacts } from './contacts/client-contacts';
import { withDerivedContactFields } from './primary-contact';
import { syntaxInvalidVerdict, vatVerdictData } from './vat-verdict';

/** What every client read returns: identifiers, and contacts in their expected order. */
const CLIENT_READ_INCLUDE = { partyIdentifiers: true, contacts: CONTACTS_INCLUDE } as const;

@Injectable()
export class ClientsService {
  constructor(
    private readonly webhookDispatcher: WebhookDispatcherService,
    @Inject('VAT_VALIDATION_CLIENT') private readonly vatValidationClient: VatValidationPort,
  ) {}

  /** Single client by id, scoped to the company; also backs generic reference resolution. */
  async getClientById(companyId: string, id: string) {
    const client = await prisma.client.findFirst({
      where: { id, companyId },
      include: CLIENT_READ_INCLUDE,
    });
    return client ? withDerivedContactFields(decryptClient(client)) : null;
  }

  /** The client's statement. The ownership check comes first: `resolveClientStatement` itself never
   *  reads `Client`, so a guessed id must not reach another tenant's invoices. */
  async getStatement(companyId: string, id: string): Promise<ClientStatement> {
    const client = await prisma.client.findFirst({ where: { id, companyId } });
    if (!client) {
      throw new NotFoundException('Client not found');
    }
    return resolveClientStatement(companyId, id);
  }

  /**
   * One page of the company's clients. Search and filters apply to the whole company, not to the
   * returned page; `counts` ignores them, it feeds the list's filter chips.
   */
  async getClients(
    companyId: string,
    page: string,
    filters: { search?: string; status?: string; role?: string } = {},
  ) {
    const pageNumber = parseInt(page, 10) || 1;
    const pageSize = 10;
    const skip = (pageNumber - 1) * pageSize;

    const term = filters.search?.trim();
    const where = {
      companyId,
      ...(filters.status === 'active' ? { isActive: true } : {}),
      ...(filters.status === 'inactive' ? { isActive: false } : {}),
      ...(filters.role === 'supplier' ? { isSupplier: true } : {}),
      ...(term
        ? {
            OR: [
              { name: { contains: term, mode: 'insensitive' as const } },
              ...(await contactSearchWhere(companyId, term, ['firstName', 'lastName', 'email'])),
            ],
          }
        : {}),
    };

    const [clients, matching, all, active, suppliers] = await Promise.all([
      prisma.client.findMany({
        where,
        skip,
        take: pageSize,
        orderBy: {
          name: 'asc',
        },
        include: CLIENT_READ_INCLUDE,
      }),
      prisma.client.count({ where }),
      prisma.client.count({ where: { companyId } }),
      prisma.client.count({ where: { companyId, isActive: true } }),
      prisma.client.count({ where: { companyId, isSupplier: true } }),
    ]);

    return {
      pageCount: Math.ceil(matching / pageSize),
      counts: { all, active, inactive: all - active, suppliers },
      clients: clients.map((client) => withDerivedContactFields(decryptClient(client))),
    };
  }

  /** `excludeSuppliers` is for the invoice/quote client picker; every other caller sees all roles. */
  async searchClients(companyId: string, query: string, options?: { excludeSuppliers?: boolean }) {
    const supplierFilter = options?.excludeSuppliers ? { isSupplier: false } : {};

    if (!query) {
      const clients = await prisma.client.findMany({
        where: { companyId, isActive: true, ...supplierFilter },
        take: 10,
        orderBy: {
          name: 'asc',
        },
        include: CLIENT_READ_INCLUDE,
      });
      return clients.map((client) => withDerivedContactFields(decryptClient(client)));
    }

    const match = { contains: query, mode: 'insensitive' as const };
    const results = await prisma.client.findMany({
      where: {
        companyId,
        isActive: true,
        ...supplierFilter,
        OR: [
          { name: match },
          // Contacts live on their own relation; any of them matches, not only the primary.
          ...(await contactSearchWhere(companyId, query)),
          { address: match },
          { postalCode: match },
          { city: match },
          { country: match },
        ],
      },
      take: 10,
      orderBy: {
        name: 'asc',
      },
      include: CLIENT_READ_INCLUDE,
    });

    await dispatchWebhookSafely(
      this.webhookDispatcher,
      WebhookEvent.CLIENT_SEARCHED,
      {
        companyId,
        query,
        results: results.length,
      },
      { message: 'Failed to dispatch CLIENT_SEARCHED webhook', category: 'client' },
    );

    return results.map((client) => withDerivedContactFields(decryptClient(client)));
  }

  /** Duplicate detection only informs, never blocks: matching primary email, or name + country. An
   *  unusable value is dropped rather than refused, so the endpoint stays a pure hint a caller cannot
   *  get a 400 stuck on. */
  async findDuplicates(companyId: string, query: FindDuplicatesQuery): Promise<ClientDuplicateMatch[]> {
    const email = boundedOrUndefined(query.email);
    const name = boundedOrUndefined(query.name);
    const country = boundedOrUndefined(query.country);
    const excludeId = boundedOrUndefined(query.excludeId);
    const hasNameCountry = !!name && !!country;
    if (!email && !hasNameCountry) return [];

    const rows = await prisma.client.findMany({
      where: {
        ...duplicateCandidateWhere(companyId, {
          primaryEmail: email ? { equals: email } : undefined,
          nameCountryPairs: hasNameCountry ? [{ name: name!, country: country! }] : [],
        }),
        ...(excludeId ? { id: { not: excludeId } } : {}),
      },
      select: DUPLICATE_CANDIDATE_SELECT,
      take: 10,
      orderBy: { name: 'asc' },
    });

    return rows.map((row) => {
      const primary = row.contacts[0] && decryptContact(row.contacts[0]);
      const primaryEmail = primary?.email ?? null;
      const matchedOn: DuplicateMatchReason[] = [];
      if (email && primaryEmail && primaryEmail.toLowerCase() === email.toLowerCase()) {
        matchedOn.push('email');
      }
      if (
        hasNameCountry &&
        duplicateIdentityKey(row.name, row.country) === duplicateIdentityKey(name!, country!)
      ) {
        matchedOn.push('name_country');
      }
      return { id: row.id, name: row.name, contactEmail: primaryEmail, country: row.country, matchedOn };
    });
  }

  private async upsertPartyIdentifiers(
    clientId: string,
    identifiers: IdentifierEntry[] | undefined,
    // VIES is addressed per member state, so the client's country is needed to ask at all.
    countryCode: string | null | undefined,
  ) {
    if (!identifiers) return;

    const existing = await prisma.partyIdentifier.findMany({
      where: { clientId },
    });

    // Validate every entry before writing any: a later failure must not leave earlier rows changed.
    await assertIdentifiersMatchPatterns(identifiers, countryCode, existing);

    await deleteDroppedIdentifierSchemes(existing, identifiers);

    for (const entry of identifiers) {
      const before = existing.find((r) => r.scheme === entry.scheme);
      const row = await prisma.partyIdentifier.upsert({
        where: { clientId_scheme: { clientId, scheme: entry.scheme } },
        create: { clientId, scheme: entry.scheme, value: entry.value },
        update: { value: entry.value },
      });

      // Validated on entry, never at issuance: a saturated VIES must not block an invoice. A changed
      // value invalidates the previous verdict.
      const valueChanged = before?.value !== entry.value;
      if (entry.scheme === 'VAT' && countryCode && (valueChanged || needsRevalidation(before))) {
        // Syntax before network: an invalid number is B2C and never worth a VIES round-trip.
        const iso = vatIsoOf(countryCode);
        const syntax = validateVat(entry.value, iso);

        if (!syntax.valid) {
          await prisma.partyIdentifier.update({
            where: { id: row.id },
            data: syntaxInvalidVerdict(new Date()),
          });
          logger.warn('VAT number failed its own syntax check — treated as unverified (B2C)', {
            category: 'client',
            details: { clientId, value: entry.value, countryCode: iso, reason: syntax.reason },
          });
          continue;
        }

        const result = await this.vatValidationClient.validate(iso, entry.value);
        await prisma.partyIdentifier.update({ where: { id: row.id }, data: vatVerdictData(result) });
        if (result.status !== 'VALID') {
          logger.warn('VAT number not verified', {
            category: 'client',
            details: { clientId, value: entry.value, countryCode: iso, status: result.status },
          });
        }
      }
    }
  }

  /** `trustAddress`: the address was copied from a stored record, so its format must not block. */
  async createClient(
    companyId: string,
    editClientsDto: EditClientsDto,
    options: { trustAddress?: boolean } = {},
  ) {
    // `contacts` is a relation, written only by `writeClientContacts` inside this transaction.
    const { id, identifiers, contacts, ...data } = editClientsDto;

    const type = (data as any).type || 'COMPANY';

    if (type === 'INDIVIDUAL') {
      data.name = ``;
    } else if (contacts === undefined) {
      // Legacy-shape COMPANY callers always had their flat first/last name discarded; keep that.
      data.contactFirstname = undefined;
      data.contactLastname = undefined;
    }

    // Shared with the CSV import. Checked before the row exists so a rejection leaves no orphan.
    try {
      await assertClientCreatable(
        companyId,
        { ...data, contacts },
        identifiers,
        data.countryCode || data.country,
        options,
      );
    } catch (error) {
      logger.error('Client rejected by pre-create checks', { category: 'client', details: { error } });
      throw error;
    }

    // `assertClientCreatable` still needs the legacy fields above; Prisma must not see them.
    const clientData = { ...data };
    for (const key of ['address', 'postalCode', 'city'] as const) {
      if (clientData[key]?.trim() === '') clientData[key] = null;
    }
    delete clientData.contactFirstname;
    delete clientData.contactLastname;
    delete clientData.contactEmail;
    delete clientData.contactPhone;

    const created = await prisma.$transaction(async (tx) => {
      const newClient = await tx.client.create({ data: { ...clientData, companyId } });
      // `data`, not `editClientsDto`: the blanking above must reach the contacts write too.
      await writeClientContacts(
        tx,
        companyId,
        newClient.id,
        data as unknown as Record<string, unknown>,
        contacts,
      );
      return newClient;
    });

    await this.upsertPartyIdentifiers(created.id, identifiers, created.countryCode ?? created.country);

    const newClient = await this.getClientById(companyId, created.id);

    logger.info('Client created', { category: 'client', details: { clientId: created.id } });

    await dispatchWebhookSafely(
      this.webhookDispatcher,
      WebhookEvent.CLIENT_CREATED,
      {
        companyId,
        client: newClient,
      },
      { message: 'Failed to dispatch CLIENT_CREATED webhook', category: 'client' },
    );

    return newClient;
  }

  async editClientsInfo(companyId: string, editClientsDto: EditClientsDto) {
    if (!editClientsDto.id) {
      logger.error('Client ID is required for editing', { category: 'client' });
      throw new BadRequestException('Client ID is required for editing');
    }

    const existingClient = await prisma.client.findFirst({
      where: { id: editClientsDto.id, companyId },
    });
    if (!existingClient) {
      logger.error('Client not found', { category: 'client', details: { id: editClientsDto.id } });
      throw new NotFoundException('Client not found');
    }

    const { identifiers, contacts, ...dataFields } = editClientsDto;
    const data = { ...dataFields } as any;
    assertClientValuesValid({ ...dataFields, contacts }, existingClient.currency);
    assertEditedAddressFormat(dataFields, existingClient);
    // Prefer explicit type in payload, otherwise fall back to existing client's type
    const type = data.type || existingClient.type || 'COMPANY';

    if (type === 'INDIVIDUAL') {
      // Same identity gate as create; `data` carries the raw keys its presence check needs.
      try {
        assertIndividualIdentity({ ...data, contacts }, data);
      } catch (error) {
        logger.error('Client rejected by edit-time identity checks', {
          category: 'client',
          details: { error },
        });
        throw error;
      }
    } else {
      if (!data.name || (data.name as string).trim() === '') {
        logger.error('Company name is required for company clients', { category: 'client' });
        throw new BadRequestException('Company name is required for company clients');
      }
    }

    // `undefined` means "not edited", so a required custom field is not re-checked.
    await assertClientCustomFieldValuesValid(companyId, dataFields.customFields);

    // Explicit allow-list, never `...dataFields`: the API has no runtime validation, so a spread
    // would let a caller rewrite `id` or `companyId`. Contacts are written by `writeClientContacts`.
    const updatedClient = await prisma.$transaction(async (tx) => {
      const updated = await tx.client.update({
        where: { id: editClientsDto.id },
        data: {
          description: dataFields.description,
          foundedAt: dataFields.foundedAt,
          name: dataFields.name,
          address: dataFields.address,
          addressLine2: dataFields.addressLine2,
          postalCode: dataFields.postalCode,
          city: dataFields.city,
          state: dataFields.state,
          country: dataFields.country,
          countryCode: dataFields.countryCode,
          language: dataFields.language,
          currency: dataFields.currency,
          type: dataFields.type,
          vatRegistered: dataFields.vatRegistered,
          kind: dataFields.kind,
          isSupplier: dataFields.isSupplier,
          isActive: true,
          // A submitted value replaces the stored snapshot; `undefined` leaves it untouched.
          customFields: dataFields.customFields,
        },
      });
      await writeClientContacts(
        tx,
        companyId,
        updated.id,
        editClientsDto as unknown as Record<string, unknown>,
        contacts,
      );
      return updated;
    });

    await this.upsertPartyIdentifiers(
      updatedClient.id,
      identifiers,
      updatedClient.countryCode ?? updatedClient.country,
    );

    const fullClient = await this.getClientById(companyId, updatedClient.id);

    logger.info('Client updated', { category: 'client', details: { clientId: updatedClient.id } });

    await dispatchWebhookSafely(
      this.webhookDispatcher,
      WebhookEvent.CLIENT_UPDATED,
      {
        companyId,
        client: fullClient,
      },
      { message: 'Failed to dispatch CLIENT_UPDATED webhook', category: 'client' },
    );

    return fullClient;
  }

  async deleteClient(companyId: string, id: string) {
    const existingClient = await this.getClientById(companyId, id);

    if (!existingClient) {
      logger.error('Client not found', { category: 'client', details: { id } });
      throw new NotFoundException('Client not found');
    }

    const deletedClient = await prisma.client.update({
      where: { id },
      data: { isActive: false },
    });
    // Editing the client reactivates it, which must not bring old invites back to life.
    await revokeAllPortalTokens(companyId, id);

    logger.info('Client deleted', { category: 'client', details: { clientId: id } });

    await dispatchWebhookSafely(
      this.webhookDispatcher,
      WebhookEvent.CLIENT_DELETED,
      {
        companyId,
        client: existingClient,
      },
      { message: 'Failed to dispatch CLIENT_DELETED webhook', category: 'client' },
    );

    return deletedClient;
  }
}
