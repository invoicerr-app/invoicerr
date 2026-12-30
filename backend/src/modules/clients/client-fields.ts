import { EditClientsDto } from '@/modules/clients/dto/clients.dto';

/** The `Client` columns a request may set, on create and on edit. */
export function pickClientFields(input: Omit<EditClientsDto, 'id'>) {
  return {
    description: input.description,
    foundedAt: input.foundedAt,
    name: input.name,
    address: input.address,
    addressLine2: input.addressLine2,
    postalCode: input.postalCode,
    city: input.city,
    state: input.state,
    country: input.country,
    countryCode: input.countryCode,
    language: input.language,
    currency: input.currency,
    type: input.type,
    vatRegistered: input.vatRegistered,
    kind: input.kind,
    isSupplier: input.isSupplier,
    customFields: input.customFields,
  };
}
