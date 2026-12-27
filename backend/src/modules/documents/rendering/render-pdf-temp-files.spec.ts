import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { vi } from 'vitest';

import { closePdfRenderer, renderPdf } from './render-pdf';

vi.mock('@/prisma/prisma.service', () => ({
  __esModule: true,
  default: { log: { create: vi.fn().mockResolvedValue({}) } },
}));

vi.setConfig({ testTimeout: 30_000 });

const PERSONAL_DATA = 'jane.doe@temp-files.example';
const HTML = `<!doctype html><html><body><h1>Invoice</h1><p>${PERSONAL_DATA}</p></body></html>`;

/** Every file under `dir`. Chromium deletes its own scratch files while the walk runs. */
async function filesUnder(dir: string): Promise<string[]> {
  const entries = await readdir(dir, { recursive: true, withFileTypes: true }).catch(() => []);
  return entries.filter((entry) => entry.isFile()).map((entry) => join(entry.parentPath, entry.name));
}

describe('PDF rendering temporary files (real Chromium)', () => {
  const originalTmpdir = process.env.TMPDIR;
  let scratch: string;

  beforeAll(async () => {
    scratch = await mkdtemp(join(tmpdir(), 'pdf-temp-files-'));
    // Read by `os.tmpdir()` and inherited by the browser process launched by the first render.
    process.env.TMPDIR = scratch;
  });

  afterAll(async () => {
    await closePdfRenderer();
    if (originalTmpdir === undefined) delete process.env.TMPDIR;
    else process.env.TMPDIR = originalTmpdir;
    await rm(scratch, { recursive: true, force: true });
  });

  it('writes no document content to the temporary directory and leaves it empty on shutdown', async () => {
    const pdf = await renderPdf(HTML, { footerText: PERSONAL_DATA });
    expect(pdf.subarray(0, 5).toString()).toBe('%PDF-');

    // The browser's profile is in there, so the directory watched is the one actually used.
    expect(await readdir(scratch)).not.toHaveLength(0);

    for (const file of await filesUnder(scratch)) {
      const content = await readFile(file).catch(() => Buffer.alloc(0));
      expect(content.includes(PERSONAL_DATA), file).toBe(false);
      expect(content.subarray(0, 5).toString(), file).not.toBe('%PDF-');
    }

    await closePdfRenderer();

    expect(await readdir(scratch)).toEqual([]);
  });
});
