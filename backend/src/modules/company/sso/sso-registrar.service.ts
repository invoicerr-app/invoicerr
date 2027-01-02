import { Injectable, Inject, Logger, Optional, OnModuleInit } from '@nestjs/common';
import { genericOAuth } from 'better-auth/plugins';

import { auth } from '@/lib/auth';
import { allowPrivateOutboundForTesting, assertPublicOutboundUrl } from '@/utils/outbound-url';
import {
  companyIdFromProviderId,
  companyProviderId,
  isOidcOnly,
  mapOidcProfileToUser,
  resolveEnvOidcProvider,
} from '@/lib/sso-policy';
import { assertOidcOnlyHasProvider } from '@/lib/secret-guard';
import {
  markCompanyProviderRegistered,
  markCompanyProviderUnregistered,
  registeredCompanyProviderCount,
} from '@/lib/sso-registry';
import { SSO_REGISTRY_SYNC, SsoRegistrySync, SsoRegistrySyncMessage } from './sso-registry-sync';
import { SsoProviderResolved, SsoService } from './sso.service';

/**
 * The minimum better-auth needs of a provider entry to resolve one: `getAwaitableValue` walks
 * `ctx.socialProviders`, calls each function entry and compares the result's id. Typed locally because
 * better-auth exposes no public provider type.
 */
interface ProviderLike {
  id: string;
}

/** An entry in the live `socialProviders` array: a built provider, or a thunk returning one. */
type ProviderEntry = ProviderLike | ProviderThunk;

/** A thunk, tagged with the id it will return so it can be found and removed WITHOUT calling it. */
interface ProviderThunk {
  (): Promise<ProviderLike>;
  providerId: string;
}

/** How long after a build is requested that lookups stop waiting for it. */
export const BUILD_DEADLINE_MS = 5_000;

/** How long after an unsuccessful build before another one is started. */
export const BUILD_RETRY_DELAY_MS = 10_000;

/**
 * Pacing of build starts: at most this many at once, each holding its slot until it ends or for
 * `BUILD_SLOT_HOLD_MS`, whichever comes first.
 */
export const BUILD_SLOTS = 10;
export const BUILD_SLOT_HOLD_MS = 250;

/** One requested build. `ready` is what lookups wait for: the provider, or null. */
interface Build {
  ready: Promise<ProviderLike | null>;
}

/** The slice of better-auth's context this file touches. */
interface AuthContextLike {
  socialProviders: ProviderEntry[];
  logger: { error: (message: string, ...args: unknown[]) => void };
}

/** Finds the entry tagged with `providerId`, without calling a thunk. */
function entryIndex(entries: ProviderEntry[], providerId: string): number {
  return entries.findIndex((entry) =>
    typeof entry === 'function' ? entry.providerId === providerId : entry.id === providerId,
  );
}

/**
 * Removes the entry tagged with `providerId` in place, matching a tagged thunk without calling it (so
 * removal never triggers a discovery fetch) or an already-built provider. A standalone function so it
 * has no await of its own: callers stay synchronous between removal and their next step.
 */
function removeProviderEntry(entries: ProviderEntry[], providerId: string): void {
  const index = entryIndex(entries, providerId);
  if (index >= 0) {
    entries.splice(index, 1);
  }
}

/**
 * Re-validated here, not only at write time: the hostname can be repointed at an internal address
 * before a later sign-in lazily builds this provider. `buildFor` turns a rejection into "this provider
 * failed to build", logged with a generic message, never the reason or the URL, which would make the
 * log a scanning oracle.
 *
 * It cannot pin the connection like the webhook and transport guards: the fetches happen inside
 * `genericOAuth` and `betterFetch`, with no dispatcher or fetch hook exposed. This narrows the
 * rebinding window, it does not close it; doing so would mean patching better-auth.
 */
async function assertResolvedEndpointsArePublic(resolved: SsoProviderResolved): Promise<void> {
  const allowPrivateForTesting = allowPrivateOutboundForTesting();
  const urls = [resolved.discoveryUrl, resolved.authorizationUrl, resolved.tokenUrl, resolved.userInfoUrl];
  for (const url of urls) {
    if (!url) continue;
    try {
      await assertPublicOutboundUrl(url, { allowPrivateForTesting });
    } catch {
      throw new Error(
        `SSO provider ${resolved.providerId} has an endpoint that failed outbound-URL validation.`,
      );
    }
  }
}

/**
 * Builds a better-auth provider for one company through the plugin's own construction
 * (`genericOAuth({ config: [cfg] }).init(ctx)`), so no OAuth is re-implemented here.
 *
 * The returned provider's id is verified against the expected one because the plugin skips an invalid
 * config and contributes nothing, which would leave `[0]` as another provider and hand this company's
 * sign-ins the wrong configuration. Null instead.
 */
export async function buildCompanyProvider(
  ctx: AuthContextLike,
  resolved: SsoProviderResolved,
): Promise<ProviderLike | null> {
  await assertResolvedEndpointsArePublic(resolved);

  const plugin = genericOAuth({
    config: [
      {
        providerId: resolved.providerId,
        clientId: resolved.clientId,
        ...(resolved.clientSecret ? { clientSecret: resolved.clientSecret } : {}),
        ...(resolved.discoveryUrl ? { discoveryUrl: resolved.discoveryUrl } : {}),
        ...(resolved.authorizationUrl ? { authorizationUrl: resolved.authorizationUrl } : {}),
        ...(resolved.tokenUrl ? { tokenUrl: resolved.tokenUrl } : {}),
        ...(resolved.userInfoUrl ? { userInfoUrl: resolved.userInfoUrl } : {}),
        scopes: resolved.scopes,
        mapProfileToUser: mapOidcProfileToUser,
      },
    ],
  });

  // The plugin's `init` wants the full `AuthContext`; this file deliberately types only the slice it
  // actually touches (see `AuthContextLike`), which is also what lets a spec drive it with a synthetic
  // context. Cast through the plugin's own parameter type rather than `any`, so a signature change in
  // better-auth still surfaces here.
  type PluginInitContext = Parameters<NonNullable<ReturnType<typeof genericOAuth>['init']>>[0];
  const result = await plugin.init?.(ctx as unknown as PluginInitContext);
  const built = (result as { context?: { socialProviders?: ProviderLike[] } } | undefined)?.context
    ?.socialProviders?.[0];

  if (!built || built.id !== resolved.providerId) {
    return null;
  }
  return built;
}

/**
 * Registers every company's own OIDC provider with the live better-auth instance.
 *
 * It works because `auth.$context` is the one context every request reads, and the `socialProviders`
 * array is shared by reference across its shallow copies, so an insertion after boot is visible to the
 * next request.
 *
 * Entries are thunks, and registering starts the build without awaiting it, so booting never depends on a
 * customer's IdP being reachable and builds run side by side. The result is kept for the life of the
 * process.
 *
 * A thunk must never throw, and must not take long: it is awaited while better-auth looks for another
 * provider. Lookups wait for a build until `BUILD_DEADLINE_MS` after it was requested. Past that, or
 * after an unsuccessful build, the thunk returns an empty-id sentinel (which never matches) without
 * waiting. A late result is still kept, no other attempt starts while one is running, and an
 * unsuccessful one is retried in the background.
 *
 * Entries go to the end of the array, so a lookup for an instance-wide provider never reaches them.
 *
 * The array lives in one process's memory, so `register`/`unregister` publish the change and every
 * replica subscribes, instead of waiting for a restart. The boot loop from the stored rows still runs
 * first and stays the source of truth when a publish is missed.
 */
@Injectable()
export class SsoRegistrarService implements OnModuleInit {
  private readonly logger = new Logger(SsoRegistrarService.name);

  /** Builds running or successful, keyed by provider id. Unsuccessful ones are removed. */
  private readonly builds = new Map<string, Build>();

  /**
   * When a provider was last found not ready (deadline passed or build unsuccessful). While set, lookups
   * do not wait for it. Only a successful build clears it, not a re-registration.
   */
  private readonly failedAt = new Map<string, number>();

  /** Build starts waiting for a slot, and the number of slots taken. */
  private readonly queued: (() => Promise<unknown>)[] = [];
  private slotsTaken = 0;

  /**
   * `sync` is injected by token, typed as the bare interface. `@Optional()` because unit tests build
   * this class with plain `new`, bypassing Nest's container; production always provides the token.
   */
  constructor(
    private readonly sso: SsoService,
    @Optional() @Inject(SSO_REGISTRY_SYNC) private readonly sync?: SsoRegistrySync,
  ) {}

  /**
   * Registers every stored provider at boot, then refuses to boot an instance nobody could log into.
   *
   * The OIDC_ONLY assertion lives here because answering it means reading the provider rows, which this
   * already does. It counts configured providers, not reachable ones: a customer's IdP being down is a
   * different question from the operator leaving no way to authenticate at all.
   */
  async onModuleInit(): Promise<void> {
    try {
      const rows = await this.sso.listActiveRegistrations();
      for (const row of rows) {
        await this.registerProviderId(row.providerId);
      }
      if (rows.length > 0) {
        this.logger.log(`Registered ${rows.length} per-company SSO provider(s).`);
      }
    } catch (error) {
      // A database that is not reachable yet must not take the whole API down over SSO: the providers
      // simply are not registered, and `OIDC_ONLY` below is evaluated on what IS known.
      this.logger.error(`Could not register per-company SSO providers: ${(error as Error).message}`);
    }

    assertOidcOnlyHasProvider({
      oidcOnly: isOidcOnly(),
      envProviderRegistered: resolveEnvOidcProvider().registered,
      companyProviderCount: registeredCompanyProviderCount(),
    });

    // Subscribed after the boot loop: this process is already correct from the stored rows before it
    // starts listening, so an incoming message cannot race the boot registration.
    if (this.sync) {
      await this.sync.onMessage((message) => {
        void this.applyRemoteChange(message);
      });
    }
  }

  /** Register (or re-register) one company's provider, after an upsert. */
  async register(companyId: string): Promise<void> {
    const providerId = companyProviderId(companyId);
    await this.registerProviderId(providerId);
    await this.publishSyncChange(companyId, 'register');
  }

  /** Remove one company's provider, after a delete or a deactivation. */
  async unregister(companyId: string): Promise<void> {
    await this.unregisterProviderId(companyProviderId(companyId));
    await this.publishSyncChange(companyId, 'unregister');
  }

  /**
   * Publishes a change after applying it locally, so this replica is correct whether or not the
   * announcement arrives. Guarded even though the real implementation never rejects: the interface
   * promises nothing, and a customer's save must not fail because notifying other replicas hiccuped.
   */
  private async publishSyncChange(companyId: string, action: 'register' | 'unregister'): Promise<void> {
    if (!this.sync) return;
    try {
      await this.sync.publish({ companyId, action });
    } catch (error) {
      this.logger.warn(
        `Could not publish an SSO registry sync for company ${companyId} — other replicas will only ` +
          `pick this up at their own next boot: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  // ---------------------------------------------------------------------------
  // Internals
  // ---------------------------------------------------------------------------

  /**
   * Applies a change another replica already made, without re-publishing (which would echo forever).
   * Reuses the same internals as a local register/unregister, so a remote edit replaces the old entry
   * rather than stacking beside it.
   */
  private async applyRemoteChange(message: SsoRegistrySyncMessage): Promise<void> {
    const providerId = companyProviderId(message.companyId);
    if (message.action === 'register') {
      await this.registerProviderId(providerId);
    } else {
      await this.unregisterProviderId(providerId);
    }
  }

  /**
   * Awaited, not fire-and-forget: a caller that immediately unregisters must not splice the array
   * before this insertion lands.
   *
   * An existing entry is replaced where it stands, and synchronously: a lookup walking the array must not
   * see it move. With sync wired in, a publish echoes back to its own subscriber, so a local register and
   * the self-echoed remote apply can overlap; replacing also keeps them from stacking two entries.
   */
  private async registerProviderId(providerId: string): Promise<void> {
    const thunk = this.makeThunk(providerId);
    const ctx = await this.context();
    const index = entryIndex(ctx.socialProviders, providerId);
    if (index >= 0) {
      ctx.socialProviders[index] = thunk;
    } else {
      // `push`: lookups walk the array in order, so instance-wide providers stay ahead of company ones.
      // The `c_` prefix keeps the two sets of ids apart.
      ctx.socialProviders.push(thunk);
    }
    markCompanyProviderRegistered(providerId);
    // A previous build belongs to the previous configuration.
    this.startBuild(providerId);
  }

  private async unregisterProviderId(providerId: string): Promise<void> {
    const ctx = await this.context();
    removeProviderEntry(ctx.socialProviders, providerId);
    this.builds.delete(providerId);
    markCompanyProviderUnregistered(providerId);
  }

  private makeThunk(providerId: string): ProviderThunk {
    const thunk = (async (): Promise<ProviderLike> => {
      // Never throw, and return an id of "" when there is no provider: it cannot match any real
      // lookup, so better-auth's walk continues unharmed.
      const failedAt = this.failedAt.get(providerId);
      if (failedAt !== undefined) {
        if (!this.builds.has(providerId) && Date.now() - failedAt >= BUILD_RETRY_DELAY_MS) {
          this.startBuild(providerId);
        }
        return { id: '' };
      }
      const provider = await (this.builds.get(providerId) ?? this.startBuild(providerId)).ready;
      return provider ?? { id: '' };
    }) as ProviderThunk;

    thunk.providerId = providerId;
    return thunk;
  }

  /** Requests one build. Its deadline counts from now, whether or not a slot is free yet. */
  private startBuild(providerId: string): Build {
    let finish: (provider: ProviderLike | null) => void = () => {};
    const build: Build = {
      ready: new Promise((resolve) => {
        finish = resolve;
      }),
    };
    this.builds.set(providerId, build);
    // False once the provider was registered again or removed: this build's outcome is then ignored.
    const isCurrent = () => this.builds.get(providerId) === build;

    const timer = setTimeout(() => {
      if (isCurrent()) {
        this.failedAt.set(providerId, Date.now());
        this.logger.warn(`SSO provider ${providerId} was not ready within ${BUILD_DEADLINE_MS} ms.`);
      }
      finish(null);
    }, BUILD_DEADLINE_MS);

    this.queued.push(async () => {
      const provider = isCurrent() ? await this.buildFor(providerId) : null;
      clearTimeout(timer);
      finish(provider);
      if (!isCurrent()) return;
      if (provider) {
        this.failedAt.delete(providerId);
        // `ready` may already have resolved to null at the deadline.
        build.ready = Promise.resolve(provider);
      } else {
        this.builds.delete(providerId);
        this.failedAt.set(providerId, Date.now());
      }
    });
    this.startQueued();
    return build;
  }

  private startQueued(): void {
    while (this.slotsTaken < BUILD_SLOTS) {
      const start = this.queued.shift();
      if (!start) return;
      this.slotsTaken++;
      let held = true;
      const release = () => {
        if (!held) return;
        held = false;
        clearTimeout(hold);
        this.slotsTaken--;
        this.startQueued();
      };
      const hold = setTimeout(release, BUILD_SLOT_HOLD_MS);
      void start().finally(release);
    }
  }

  private async buildFor(providerId: string): Promise<ProviderLike | null> {
    const companyId = companyIdFromProviderId(providerId);
    if (!companyId) return null;

    try {
      const resolved = await this.sso.resolveForRegistration(companyId);
      if (!resolved) {
        this.logger.warn(`SSO provider ${providerId} has no usable stored configuration.`);
        return null;
      }
      const ctx = await this.context();
      const built = await buildCompanyProvider(ctx, resolved);
      if (!built) {
        this.logger.error(
          `SSO provider ${providerId} could not be built — check the discovery URL and endpoints.`,
        );
      }
      return built;
    } catch (error) {
      this.logger.error(`SSO provider ${providerId} failed to build: ${(error as Error).message}`);
      return null;
    }
  }

  private async context(): Promise<AuthContextLike> {
    return (await auth.$context) as unknown as AuthContextLike;
  }
}
