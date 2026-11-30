import { BadRequestException } from '@nestjs/common';
import { describe, expect, it } from 'vitest';

import { assertImportableTypeId } from './import-type-guard';

describe('assertImportableTypeId', () => {
  it.each(['invoice', 'credit-note'])('accepts "%s"', (typeId) => {
    expect(() => assertImportableTypeId(typeId)).not.toThrow();
  });

  it.each(['quote', 'purchase-order', 'Invoice', ''])('refuses "%s" with a 400', (typeId) => {
    const call = () => assertImportableTypeId(typeId);
    expect(call).toThrow(BadRequestException);
    expect(call).toThrow(
      `"${typeId}" cannot be imported - issue #340's v1 covers "invoice" and "credit-note" only.`,
    );
  });
});
