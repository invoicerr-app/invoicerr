import { randomBytes } from 'node:crypto';
import { vi, type Mock } from 'vitest';

import JSZip = require('jszip');

import { BillingExportService, ExportZipTimedOutError, ExportZipTooLargeError } from './export-zip.service';
import { listAllDocuments } from '../documents/persistence';
import { readInboundFile } from '../documents/received-invoices/storage';

vi.mock('../documents/persistence');
vi.mock('../documents/received-invoices/storage');

const listAllDocumentsMock = listAllDocuments as Mock;

function fakeDocumentsService(
  overrides: Partial<{ renderInstancePdf: Mock; downloadImportOriginal: Mock }> = {},
) {
  return {
    renderInstancePdf: overrides.renderInstancePdf ?? vi.fn().mockResolvedValue(Buffer.from('pdf-bytes')),
    downloadImportOriginal:
      overrides.downloadImportOriginal ??
      vi.fn().mockResolvedValue({
        bytes: Buffer.from('original-bytes'),
        mime: 'application/pdf',
        filename: 'original.pdf',
      }),
  } as unknown as import('../documents/documents.service').DocumentsService;
}

describe('BillingExportService.buildCompanyZip', () => {
  afterEach(() => vi.resetAllMocks());

  it('reads every document of every type — no cap of any size, not even a very large one', async () => {
    listAllDocumentsMock.mockResolvedValue([]);
    const service = new BillingExportService(fakeDocumentsService());

    await service.buildCompanyZip('company-1');

    // `listAllDocuments` pages until the set is exhausted; there is no `take` to get wrong. The
    // previous shape passed a 1 000 000 row cap to stand in for "no cap", which is still a cap —
    // one nothing would ever report hitting on a company that crossed it.
    expect(listAllDocumentsMock).toHaveBeenCalledWith('company-1');
  });

  it('ships the original file of a received invoice, under its own folder (#1382)', async () => {
    const data = { fileRef: 'a'.repeat(64), fileName: '../../supplier.xml', fileMime: 'application/xml' };
    listAllDocumentsMock.mockResolvedValue([
      { id: 'ri-1', typeId: 'received-invoice', number: null, status: 'received', data },
    ]);
    (readInboundFile as Mock).mockResolvedValue(Buffer.from('<Invoice/>'));
    const render = vi.fn();
    const service = new BillingExportService(fakeDocumentsService({ renderInstancePdf: render }));

    const zip = await JSZip.loadAsync(await service.buildCompanyZip('company-1'));
    const filenames = Object.keys(zip.files).filter((name) => !name.endsWith('/'));

    expect(filenames.sort()).toEqual(['received-invoice/ri-1.json', 'received-invoice/ri-1/supplier.xml']);
    expect(await zip.files['received-invoice/ri-1/supplier.xml'].async('string')).toBe('<Invoice/>');
    expect(readInboundFile).toHaveBeenCalledWith('company-1', data.fileRef, 'application/xml');
    expect(render).not.toHaveBeenCalled();
  });

  it('renders and lists the originals past the byte budget instead of failing the export', async () => {
    const received = (id: string) => ({
      id,
      typeId: 'received-invoice',
      number: null,
      status: 'received',
      data: { fileRef: id, fileName: `${id}.pdf`, fileMime: 'application/pdf' },
    });
    listAllDocumentsMock.mockResolvedValue([received('ri-1'), received('ri-2'), received('ri-3')]);
    (readInboundFile as Mock).mockResolvedValue(Buffer.from('x'.repeat(100)));
    const service = new BillingExportService(fakeDocumentsService());

    const zip = await JSZip.loadAsync(await service.buildCompanyZip('company-1', { maxOriginalBytes: 150 }));
    const filenames = Object.keys(zip.files).filter((name) => !name.endsWith('/'));

    expect(filenames.sort()).toEqual([
      'omitted-originals.txt',
      'received-invoice/ri-1.json',
      'received-invoice/ri-1/ri-1.pdf',
      'received-invoice/ri-2.json',
      'received-invoice/ri-2.pdf',
      'received-invoice/ri-3.json',
      'received-invoice/ri-3.pdf',
    ]);
    const listing = await zip.files['omitted-originals.txt'].async('string');
    expect(listing).toContain('ri-2\tri-2.pdf');
    expect(listing).toContain('ri-3\tri-3.pdf');
    // The third file is never read: the budget is already spent.
    expect(readInboundFile).toHaveBeenCalledTimes(2);
  });

  it('rebuilds without any original when they push the archive over its cap', async () => {
    const received = (id: string) => ({
      id,
      typeId: 'received-invoice',
      number: null,
      status: 'received',
      data: { fileRef: id, fileName: `${id}.pdf`, fileMime: 'application/pdf' },
    });
    listAllDocumentsMock.mockResolvedValue([received('ri-1'), received('ri-2')]);
    // Random bytes do not compress: each original alone outweighs the archive cap below.
    (readInboundFile as Mock).mockResolvedValue(randomBytes(5_000));
    const service = new BillingExportService(fakeDocumentsService());

    const zip = await JSZip.loadAsync(await service.buildCompanyZip('company-1', { maxBytes: 4_000 }));
    const filenames = Object.keys(zip.files).filter((name) => !name.endsWith('/'));

    expect(filenames.sort()).toEqual([
      'omitted-originals.txt',
      'received-invoice/ri-1.json',
      'received-invoice/ri-1.pdf',
      'received-invoice/ri-2.json',
      'received-invoice/ri-2.pdf',
    ]);
    const listing = await zip.files['omitted-originals.txt'].async('string');
    expect(listing).toContain('ri-1\tri-1.pdf');
    expect(listing).toContain('ri-2\tri-2.pdf');
    // The second build reads no original.
    expect(readInboundFile).toHaveBeenCalledTimes(2);
    // Still too large without them: the error surfaces.
    await expect(service.buildCompanyZip('company-1', { maxBytes: 1 })).rejects.toBeInstanceOf(
      ExportZipTooLargeError,
    );
  });

  it.each(['.', '..'])('gives an original named "%s" a fixed entry name', async (fileName) => {
    listAllDocumentsMock.mockResolvedValue([
      { id: 'ri-1', typeId: 'received-invoice', number: null, data: { fileRef: 'ref', fileName } },
    ]);
    (readInboundFile as Mock).mockResolvedValue(Buffer.from('bytes'));
    const service = new BillingExportService(fakeDocumentsService());

    const zip = await JSZip.loadAsync(await service.buildCompanyZip('company-1'));

    expect(Object.keys(zip.files)).toContain('received-invoice/ri-1/original');
  });

  it('writes one JSON + one PDF per renderable document', async () => {
    listAllDocumentsMock.mockResolvedValue([
      { id: 'doc-1', typeId: 'invoice', number: 42, data: { foo: 'bar' } },
    ]);
    const render = vi.fn().mockResolvedValue(Buffer.from('%PDF-1.4'));
    const service = new BillingExportService(fakeDocumentsService({ renderInstancePdf: render }));

    const buffer = await service.buildCompanyZip('company-1');
    const zip = await JSZip.loadAsync(buffer);
    const filenames = Object.keys(zip.files).filter((name) => !name.endsWith('/'));

    expect(filenames.sort()).toEqual(['invoice/42.json', 'invoice/42.pdf']);
    expect(render).toHaveBeenCalledWith('company-1', 'invoice', 'doc-1');
  });

  it('still includes the JSON when PDF rendering fails for one document, without throwing', async () => {
    listAllDocumentsMock.mockResolvedValue([{ id: 'doc-1', typeId: 'quote', number: null, data: {} }]);
    const render = vi.fn().mockRejectedValue(new Error('cannot render draft'));
    const service = new BillingExportService(fakeDocumentsService({ renderInstancePdf: render }));

    const buffer = await service.buildCompanyZip('company-1');
    const zip = await JSZip.loadAsync(buffer);
    const filenames = Object.keys(zip.files).filter((name) => !name.endsWith('/'));

    expect(filenames).toEqual(['quote/doc-1.json']);
  });

  it('reaches for the archived original instead of rendering a PDF for an imported document - issue #549, whatever format the original was issued in', async () => {
    listAllDocumentsMock.mockResolvedValue([
      { id: 'doc-1', typeId: 'invoice', number: null, status: 'imported', data: {} },
    ]);
    const render = vi.fn();
    const downloadImportOriginal = vi.fn().mockResolvedValue({
      bytes: Buffer.from('<Invoice>fake KSeF FA(3) xml</Invoice>'),
      mime: 'application/xml',
      filename: 'FV-2024-01-original.xml',
    });
    const service = new BillingExportService(
      fakeDocumentsService({ renderInstancePdf: render, downloadImportOriginal }),
    );

    const buffer = await service.buildCompanyZip('company-1');
    const zip = await JSZip.loadAsync(buffer);
    const filenames = Object.keys(zip.files).filter((name) => !name.endsWith('/'));

    expect(filenames.sort()).toEqual(['invoice/FV-2024-01-original.xml', 'invoice/doc-1.json']);
    expect(downloadImportOriginal).toHaveBeenCalledWith('company-1', 'invoice', 'doc-1');
    expect(render).not.toHaveBeenCalled();
  });

  it('falls back to the document id in the filename when it has no number yet', async () => {
    listAllDocumentsMock.mockResolvedValue([{ id: 'doc-9', typeId: 'expense', number: undefined, data: {} }]);
    const service = new BillingExportService(fakeDocumentsService());

    const buffer = await service.buildCompanyZip('company-1');
    const zip = await JSZip.loadAsync(buffer);
    const filenames = Object.keys(zip.files).filter((name) => !name.endsWith('/'));

    expect(filenames).toContain('expense/doc-9.json');
  });

  it('aborts with a named ExportZipTooLargeError once the archive crosses the byte cap, instead of finishing an unbounded build', async () => {
    listAllDocumentsMock.mockResolvedValue([
      { id: 'doc-1', typeId: 'invoice', number: 1, data: { text: 'x'.repeat(10_000) } },
    ]);
    const service = new BillingExportService(fakeDocumentsService());

    await expect(service.buildCompanyZip('company-1', { maxBytes: 1 })).rejects.toMatchObject({
      name: 'ExportZipTooLargeError',
      companyId: 'company-1',
      maxBytes: 1,
    });
    await expect(service.buildCompanyZip('company-1', { maxBytes: 1 })).rejects.toBeInstanceOf(
      ExportZipTooLargeError,
    );
  });

  it('aborts with a named ExportZipTimedOutError once the build exceeds the time cap', async () => {
    listAllDocumentsMock.mockResolvedValue([{ id: 'doc-1', typeId: 'invoice', number: 1, data: {} }]);
    const service = new BillingExportService(fakeDocumentsService());
    // A constant clock (elapsed always 0) combined with a negative cap makes the very first chunk
    // trip the timeout deterministically — no reliance on real wall-clock timing in this spec.
    const constantClock = () => 0;

    await expect(
      service.buildCompanyZip('company-1', { maxDurationMs: -1, now: constantClock }),
    ).rejects.toBeInstanceOf(ExportZipTimedOutError);
  });

  it('still builds normally once bytes and duration stay within the (generous, default) bounds', async () => {
    listAllDocumentsMock.mockResolvedValue([{ id: 'doc-1', typeId: 'invoice', number: 1, data: {} }]);
    const service = new BillingExportService(fakeDocumentsService());

    const buffer = await service.buildCompanyZip('company-1');

    expect(buffer.length).toBeGreaterThan(0);
  });

  it('renders in parallel within the render bound, and keeps the archive in document order', async () => {
    const ids = Array.from({ length: 10 }, (_, i) => `doc-${i}`);
    listAllDocumentsMock.mockResolvedValue(
      ids.map((id) => ({ id, typeId: 'invoice', number: null, status: 'sent', data: {} })),
    );
    let running = 0;
    let peak = 0;
    // The later a document comes, the sooner its render ends.
    const render = vi.fn(async (_company: string, _type: string, id: string) => {
      peak = Math.max(peak, ++running);
      await new Promise((resolve) => setTimeout(resolve, 20 - ids.indexOf(id) * 2));
      running--;
      return Buffer.from(id);
    });
    const service = new BillingExportService(fakeDocumentsService({ renderInstancePdf: render }));

    const zip = await JSZip.loadAsync(await service.buildCompanyZip('company-1'));

    expect(peak).toBe(4);
    expect(Object.keys(zip.files).filter((name) => !name.endsWith('/'))).toEqual(
      ids.flatMap((id) => [`invoice/${id}.json`, `invoice/${id}.pdf`]),
    );
    expect(await zip.files['invoice/doc-7.pdf'].async('string')).toBe('doc-7');
  });
});
