import { BadRequestException } from '@nestjs/common';
import { vi } from 'vitest';

import { DocumentFormatProvider } from '../formats/format-provider';
import { buildValidatedArtifact } from './build-validated-artifact';

vi.mock('../formats/party-snapshot', () => ({
  companyToFormatParty: vi.fn(() => 'company-party'),
  clientToFormatParty: vi.fn((client: unknown) => ({ party: client })),
}));
vi.mock('../buyer-identifiers/frozen-buyer-identifiers', () => ({
  withIssuedBuyerIdentifiers: vi.fn((client: unknown) => ({ issued: client })),
}));

function providerReturning(result: unknown): DocumentFormatProvider {
  return { id: 'p', syntax: 'CII', mime: 'application/xml', build: vi.fn().mockResolvedValue(result) };
}

const buildInput = {
  descriptor: { id: 'invoice' } as never,
  document: { id: 'doc-1', data: {} } as never,
  options: { mode: 'credit' } as never,
};
const ctx = { companyId: 'company-1', label: 'Invoice', document: { id: 'doc-1' } } as never;

describe('buildValidatedArtifact', () => {
  it('returns a valid artifact, built from the format source with the issued buyer identifiers', async () => {
    const result = { bytes: new Uint8Array([1]), validation: { valid: true, errors: [] } };
    const provider = providerReturning(result);

    const built = await buildValidatedArtifact(provider, buildInput, {} as never, 'row' as never, ctx, 'no');

    expect(built).toBe(result);
    expect(provider.build).toHaveBeenCalledWith(
      buildInput.descriptor,
      buildInput.document,
      'company-party',
      { party: { issued: 'row' } },
      'company-1',
      buildInput.options,
    );
  });

  it('refuses an invalid artifact with the caller-named message and the validation errors', async () => {
    const errors = ['[BR-01] missing'];
    const provider = providerReturning({ bytes: new Uint8Array(), validation: { valid: false, errors } });

    const message = 'Cannot X: invalid.';
    const attempt = buildValidatedArtifact(provider, buildInput, {} as never, {} as never, ctx, message);

    await expect(attempt).rejects.toBeInstanceOf(BadRequestException);
    await expect(attempt).rejects.toMatchObject({ response: { message, errors } });
  });
});
