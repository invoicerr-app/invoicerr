/**
 * `nonUnionOssMemberState` through `pickCompanyInput`, the allow-list both company write paths use: a
 * Member State code of the non-Union One-Stop-Shop union is stored normalized, a blank clears it, an
 * absent key keeps the column, and anything else is refused rather than stored and silently ignored
 * by the tax engine.
 */

import { BadRequestException } from '@nestjs/common';
import { vi } from 'vitest';

vi.mock('../webhooks/webhook-dispatcher.service', () => ({
  WebhookDispatcherService: vi.fn(),
}));

import { pickCompanyInput } from './company.service';
import { NON_UNION_OSS_TAX_UNION, taxUnionOf } from '@/modules/documents/tax/classification';

const pick = (nonUnionOssMemberState: string | null | undefined) =>
  pickCompanyInput({ nonUnionOssMemberState } as never).nonUnionOssMemberState;

describe('pickCompanyInput: nonUnionOssMemberState', () => {
  it('stores a Member State code trimmed and upper-cased', () => {
    expect(taxUnionOf('IE')).toBe(NON_UNION_OSS_TAX_UNION);
    expect(pick(' ie ')).toBe('IE');
    expect(pick('IE')).toBe('IE');
  });

  it('clears the declaration on null or blank, and keeps the column when the key is absent', () => {
    expect(pick(null)).toBeNull();
    expect(pick('')).toBeNull();
    expect(pick('   ')).toBeNull();
    expect(pick(undefined)).toBeUndefined();
  });

  it('refuses a code outside the union, or anything that is not a country code', () => {
    for (const value of ['US', 'EU', 'IRL', 'I']) {
      expect(taxUnionOf(value.toUpperCase())).not.toBe(NON_UNION_OSS_TAX_UNION);
      expect(() => pick(value)).toThrow(BadRequestException);
    }
  });
});
