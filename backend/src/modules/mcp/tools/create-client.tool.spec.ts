import { vi, type Mock } from 'vitest';

import { createClientTool } from './create-client.tool';
import { ToolContext } from './types';

// Adapted from the removed compliance engine's own `create_client.tool.spec.ts`
// (git tag `avant-refonte-documents`) — only the ToolContext.services shape changed.
describe('createClientTool', () => {
  function buildContext(createClient: Mock): ToolContext {
    return {
      companyId: 'company1',
      scopes: ['clients:write'],
      baseUrl: 'http://localhost:4000',
      services: {
        clientsService: { createClient } as any,
        documentsService: {} as any,
        shareLinksService: {} as any,
        articlesService: {} as any,
      },
    };
  }

  it('creates the client as active regardless of input, scoped to the active company', async () => {
    const createClient = vi.fn().mockResolvedValue({ id: 'c1', name: 'Acme' });
    const ctx = buildContext(createClient);

    await createClientTool.handler(ctx, {
      name: 'Acme',
      address: '1 rue Test',
      postalCode: '75001',
      city: 'Paris',
      country: 'France',
      currency: 'EUR' as any,
    });

    expect(createClient).toHaveBeenCalledWith(
      'company1',
      expect.objectContaining({
        name: 'Acme',
        isActive: true,
      }),
    );
  });

  it('returns the created client id and name as structured content', async () => {
    const createClient = vi.fn().mockResolvedValue({ id: 'c1', name: 'Acme' });
    const ctx = buildContext(createClient);

    const result = await createClientTool.handler(ctx, {
      name: 'Acme',
      address: '1 rue Test',
      postalCode: '75001',
      city: 'Paris',
      country: 'France',
      currency: 'EUR' as any,
    });

    expect(result.structuredContent).toEqual({ id: 'c1', name: 'Acme' });
  });
  it('only takes a currency in force', () => {
    expect(createClientTool.inputSchema.currency.safeParse('EUR').success).toBe(true);
    expect(createClientTool.inputSchema.currency.safeParse('HRK').success).toBe(false);
  });
});
