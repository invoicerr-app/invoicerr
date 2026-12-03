import { BadRequestException } from '@nestjs/common';

import { ImportableTypeId, isImportableTypeId } from './document-import.types';

/** The route-param gate every import endpoint (single-document and CSV bulk) runs before anything
 *  else: refuses with a 400 a type the import does not cover, and narrows `typeId` for the rest of
 *  the handler otherwise. Kept out of `document-import.types.ts`, which stays a Nest-free types
 *  file. */
export function assertImportableTypeId(typeId: string): asserts typeId is ImportableTypeId {
  if (!isImportableTypeId(typeId)) {
    throw new BadRequestException(
      `"${typeId}" cannot be imported - issue #340's v1 covers "invoice" and "credit-note" only.`,
    );
  }
}
