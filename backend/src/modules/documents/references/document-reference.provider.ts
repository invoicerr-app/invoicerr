import { NotFoundException } from '@nestjs/common';

import { ClientsService } from '@/modules/clients/clients.service';
import prisma from '@/prisma/prisma.service';
import { formatDocumentDate } from '@/utils/document-locale';

import { findOwnedDocument, listRecentDocuments } from '../persistence';
import { EntityReferenceOption, EntityReferenceProvider } from './reference-registry';

/**
 * A human label for a document instance, built only from what is already stored on it (its number,
 * its client or supplier, its issue date), never a computed total or anything fiscal, which this
 * module has no business deriving. Falls back to the bare id when none is available (an unnumbered
 * document with no party set yet), so a label always renders.
 */
async function labelFor(
  clientsService: ClientsService,
  companyId: string,
  document: { id: string; data: unknown; displayNumber?: string | null },
  typeLabel: string,
  documentLocale: string | null | undefined,
): Promise<string> {
  const data = (document.data ?? {}) as Record<string, unknown>;
  const isoDate = typeof data.issueDate === 'string' ? data.issueDate.slice(0, 10) : undefined;
  // A purchase order names its counterparty "supplier"; suppliers live in the same table as clients.
  const partyId = [data.client, data.supplier].find((id): id is string => typeof id === 'string' && !!id);
  const party = partyId ? await clientsService.getClientById(companyId, partyId) : null;

  const issueDate = isoDate && formatDocumentDate(isoDate, documentLocale);

  return (
    [document.displayNumber, party?.name, issueDate].filter(Boolean).join(' - ') ||
    `${typeLabel} ${document.id}`
  );
}

async function readDocumentLocale(companyId: string): Promise<string | null | undefined> {
  const company = await prisma.company.findUnique({
    where: { id: companyId },
    select: { documentLocale: true },
  });
  return company?.documentLocale;
}

/**
 * Points a 'reference' field at another document TYPE's own instances, rather than at a business
 * entity from an existing service — the only case client-reference.provider.ts proves. This is what
 * lets a document descriptor's own reference fields (the invoice's "origin", the credit note's
 * "invoice") reuse the exact same 'reference' kind and the exact same generic
 * /documents/references/:entity/... endpoints: the registry only cares that SOMETHING implements
 * search/resolve for a given name, and it does not matter to it that this "something" reads the very
 * same DocumentInstance table the type itself is persisted through (persistence.ts), scoped by
 * company exactly like every other read here.
 *
 * Generic over `typeId` on purpose: this file used to be quote-reference.provider.ts, hard-coded to
 * "quote" — the only thing that changed to make the invoice's "origin" field able to target ANOTHER
 * INVOICE too (see invoice.descriptor.ts, entities: ['quote', 'invoice']) was calling this factory
 * once per typeId (documents.module.ts) instead of writing a second, near-identical file. Nothing
 * about the multi-target 'reference' field kind (field-kinds.ts, types.ts) required this — it was
 * already generic; only the set of REGISTERED providers needed to grow by one call.
 *
 * `search` does not filter server-side on the stored JSON `data` (there is no per-field index on it,
 * and building one would be a schema decision well beyond a picker) — it fetches the company's most
 * recent instances of this type (`persistence.listRecentDocuments`, explicitly capped at
 * `PICKER_OPTION_LIMIT`) and filters in memory on the resolved label. This is the ONE remaining
 * deliberately-capped read of this kind, and it is legitimate BECAUSE nothing is ever computed from
 * it: a picker offers options a human then chooses from, it never produces a total, a balance or a
 * count. A document older than the cap is still perfectly reachable — `resolve` below goes through
 * an exact `findOwnedDocument`, never this list. Good enough for a picker; not a general-purpose
 * search.
 *
 * `options.statuses` narrows what `search` OFFERS, in the query itself so the cap applies to rows that
 * can be picked. `resolve` and `getFields` ignore it: a record that already points at a document
 * outside the list must keep showing its label.
 */

/** How many options the picker offers. A display cap on a chooser, never an input to arithmetic —
 *  see this file's own header. */
const PICKER_OPTION_LIMIT = 50;
export function buildDocumentReferenceProvider(
  typeId: string,
  typeLabel: string,
  clientsService: ClientsService,
  options: { statuses?: string[] } = {},
): EntityReferenceProvider {
  return {
    async search(companyId, query): Promise<EntityReferenceOption[]> {
      const documents = await listRecentDocuments(companyId, {
        typeId,
        ...(options.statuses ? { status: options.statuses } : {}),
        take: PICKER_OPTION_LIMIT,
      });
      const documentLocale = await readDocumentLocale(companyId);
      const choices = await Promise.all(
        documents.map(async (document) => ({
          id: document.id,
          label: await labelFor(clientsService, companyId, document, typeLabel, documentLocale),
        })),
      );

      if (!query) return choices;
      const needle = query.toLowerCase();
      return choices.filter((option) => option.label.toLowerCase().includes(needle));
    },

    async resolve(companyId, id): Promise<EntityReferenceOption | null> {
      try {
        const document = await findOwnedDocument(companyId, typeId, id);
        const documentLocale = await readDocumentLocale(companyId);
        const label = await labelFor(clientsService, companyId, document, typeLabel, documentLocale);
        return { id: document.id, label };
      } catch (error) {
        if (error instanceof NotFoundException) return null;
        throw error;
      }
    },

    // The credit note's own `currency` field locks to whatever `data.currency`
    // its `invoice` field resolves to (descriptors/types.ts's `lockedFromReference`,
    // credit-note.descriptor.ts). Returns the referenced document's raw `data` VERBATIM (never a
    // narrower, hand-picked subset) — the exact same "hand back whatever this entity actually
    // stores" posture `article-reference.provider.ts`'s own `getFields` already holds for
    // `prefillFrom`; a future `lockedFromReference`/`prefillFrom` naming a different `sourceKey` off
    // a quote or an invoice (e.g. a field wanting to follow `issueDate`) needs no change here at all.
    async getFields(companyId, id): Promise<Record<string, unknown> | null> {
      try {
        const document = await findOwnedDocument(companyId, typeId, id);
        const fields = (document.data ?? {}) as Record<string, unknown>;
        // A record that keeps the old line rounding keeps it wherever its lines are totalled.
        return document.linePriceRoundedFirst ? { ...fields, linePriceRoundedFirst: true } : fields;
      } catch (error) {
        if (error instanceof NotFoundException) return null;
        throw error;
      }
    },
  };
}
