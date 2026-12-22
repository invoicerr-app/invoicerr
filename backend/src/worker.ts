import './observability/register-tracing';
import * as http from 'node:http';

import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';

import { logPersistenceHealth } from './logger/log-persistence-health';
import { WorkerModule } from './worker.module';
import { RedactingConsoleLogger } from './logger/redacting-console-logger';
import { redactLogValue } from './logger/redaction';
import { renderMetrics, startDefaultMetrics } from './observability/metrics';
import { resolveMetricsConfig } from './observability/observability-config';
import { SERVICE_NAME } from './observability/service-name';
import { initFieldEncryption } from './lib/field-encryption/boot';
import { countStoredCiphertext, listStoredCiphertextKeyIds } from './lib/field-encryption/ciphertext-probe';
import { backfillClientContacts } from './modules/clients/contacts/client-contact-backfill';
import { backfillCompanyBankDetails } from './modules/company/company-bank-backfill';

/**
 * Bootstrap for the dedicated document-action queue worker process (ROLE=worker).
 * Rebuilt on the model of the pre-refonte compliance engine's own worker.ts (git tag
 * `avant-refonte-documents`), adapted to the documents module.
 *
 * No HTTP/Nest server, no migrations (those are API-only — see main.ts's `syncDatabaseSchema()`, run
 * only under `NODE_ENV=production` and only in the `api` role) — just a Nest application CONTEXT (so
 * DI wires up and the `@Processor()` in `DocumentsQueueWorkerModule` starts consuming) plus a minimal
 * health-check HTTP server on port 3001 for container healthchecks (docker-compose.scale.yml's own
 * `worker` service healthcheck targets exactly this port). Its body carries this process's own
 * `logPersistence` counters: with `WORKER_INLINE=false` the background log writes land here, not in
 * an API replica. `status` mirrors that nested signal, still with a 200, so the HTTP code stays the
 * process's liveness for the probes.
 *
 * `NestFactory.createApplicationContext` runs every `OnModuleInit` hook in the graph, INCLUDING
 * `DocumentQueueRedisRequiredGuard` (queue/redis-required.guard.ts) — so an unreachable Redis fails
 * this bootstrap loudly, by name, the exact same way it fails the API process's own boot. The
 * `.catch()` below is what turns that rejection into a clean, logged `process.exit(1)` instead of an
 * unhandled promise rejection.
 */
async function bootstrap() {
  // No error tracking here: a queue job has no consenting user behind it (error-tracking.ts).
  await initFieldEncryption({
    countCiphertext: countStoredCiphertext,
    listStoredKeyIds: listStoredCiphertextKeyIds,
    log: new Logger('FieldEncryption'),
  });
  const app = await NestFactory.createApplicationContext(WorkerModule);
  // Same redaction as the API process: the worker prints the same kind of provider/document payloads.
  app.useLogger(new RedactingConsoleLogger());
  app.enableShutdownHooks();
  await app.init();

  const metricsConfig = resolveMetricsConfig();
  if (metricsConfig.refusal) console.warn(`[worker] ${metricsConfig.refusal}`);
  if (metricsConfig.warning) console.warn(`[worker] ${metricsConfig.warning}`);
  if (metricsConfig.enabled) startDefaultMetrics(SERVICE_NAME.worker);

  const port = 3001;
  http
    .createServer((req, res) => {
      if (req.url === '/metrics' || req.url?.startsWith('/metrics?')) {
        void renderMetrics(req.headers.authorization, metricsConfig).then((result) => {
          res.writeHead(result.status, { 'Content-Type': result.contentType });
          res.end(result.body);
        });
        return;
      }
      const logPersistence = logPersistenceHealth.snapshot();
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ status: logPersistence.status, logPersistence }));
    })
    .listen(port);

  // Same backfill as the API process: idempotent, each row is written only if unchanged since it was read.
  const encryptionLog = new Logger('FieldEncryption');
  void backfillCompanyBankDetails(encryptionLog)
    .then(() => backfillClientContacts(encryptionLog))
    .catch((err) => encryptionLog.error(`Field encryption backfill failed: ${(err as Error).message}`));

  console.log(`[worker] ready — health check listening on :${port}`);
}

bootstrap().catch((err) => {
  console.error('Error during worker bootstrap:', redactLogValue(err));
  process.exit(1);
});
