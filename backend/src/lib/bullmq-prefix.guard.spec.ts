import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';

/**
 * BULLMQ_PREFIX only reaches a queue registered through `bullmqQueueOptions()`. A registration that
 * builds its own options, or a hand-built BullMQ class, would silently fall back to `bull` and bring
 * CROSSSLOT back on a cluster-mode Redis, so production code is scanned for both.
 */
const SRC = join(__dirname, '..');

function productionSources(dir: string): string[] {
  const files: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name !== '__tests__' && entry.name !== 'node_modules') files.push(...productionSources(path));
    } else if (entry.name.endsWith('.ts') && !entry.name.endsWith('.spec.ts')) {
      files.push(path);
    }
  }
  return files;
}

/** Comments name these calls when explaining them; only code counts. */
function withoutComments(text: string): string {
  return text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');
}

const sources = productionSources(SRC).map((path) => ({
  file: relative(SRC, path),
  text: withoutComments(readFileSync(path, 'utf8')),
}));

describe('every BullMQ registration carries BULLMQ_PREFIX', () => {
  it('finds the registrations it guards', () => {
    expect(sources.filter(({ text }) => text.includes('BullModule.forRoot(')).length).toBeGreaterThan(0);
  });

  it('passes bullmqQueueOptions() to every BullModule.forRoot', () => {
    const offenders = sources.flatMap(({ file, text }) =>
      [...text.matchAll(/BullModule\.forRoot\(([^)]*\)?)/g)]
        .filter((match) => !match[1].includes('bullmqQueueOptions()'))
        .map((match) => `${file}: ${match[0]}`),
    );
    expect(offenders).toEqual([]);
  });

  it('never hands redisConnection() to a queue directly', () => {
    const offenders = sources
      .filter(({ file }) => file !== join('lib', 'redis-connection.ts'))
      .filter(({ text }) => /connection:\s*redisConnection\(\)/.test(text))
      .map(({ file }) => file);
    expect(offenders).toEqual([]);
  });

  it('never constructs a BullMQ Queue, Worker, QueueEvents or FlowProducer by hand', () => {
    const offenders = sources
      .filter(({ text }) => /new (Queue|Worker|QueueEvents|FlowProducer)\s*[<(]/.test(text))
      .map(({ file }) => file);
    expect(offenders).toEqual([]);
  });
});
