import { vi, type Mock } from 'vitest';

import 'reflect-metadata';

// `@thallesp/nestjs-better-auth`'s own package ships an ESM-only transitive dependency jest's
// ts-jest transform doesn't parse — mocked here the same way `legal.controller.spec.ts`/
// `public-documents.controller.spec.ts` already do (see those files' own headers for the full
// account), rather than widening jest's transformIgnorePatterns for one decorator.
vi.mock('@thallesp/nestjs-better-auth', () => ({
  Public: () => () => undefined,
}));

import { InvitationsController } from './invitations.controller';
import { InvitationsService } from './invitations.service';

function buildController() {
  const service = {
    canRegister: vi.fn(),
    isFirstUser: vi.fn(),
    createInvitation: vi.fn(),
    listInvitations: vi.fn(),
    deleteInvitation: vi.fn(),
  } as unknown as InvitationsService;
  return { controller: new InvitationsController(service), service };
}

describe('InvitationsController.validateInvitation', () => {
  it('checks the code and answers without creating anything', async () => {
    const { controller, service } = buildController();
    (service.canRegister as Mock).mockResolvedValue({ allowed: true, requiresCode: false });

    const result = await controller.validateInvitation({ code: 'CODE123', email: 'ada@acme.test' });

    expect(service.canRegister).toHaveBeenCalledWith('CODE123');
    expect(result).toEqual({ valid: true, message: 'Invitation code validated' });
  });
});

describe('InvitationsController.isFirstUser — throttled like sso-lookup', () => {
  it('carries the same @Throttle budget as the SSO lookup route (10/minute)', () => {
    const method = InvitationsController.prototype.isFirstUser;
    expect(Reflect.getMetadata('THROTTLER:LIMITdefault', method)).toBe(10);
    expect(Reflect.getMetadata('THROTTLER:TTLdefault', method)).toBe(60_000);
  });
});
