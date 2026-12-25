import { DocumentTypeDescriptor } from '../descriptors/types';
import { renderDocumentHtml } from './render-html';

describe('renderDocumentHtml, a field printed elsewhere', () => {
  it('prints neither its row nor its line column', () => {
    const descriptor: DocumentTypeDescriptor = {
      id: 'test',
      label: 'Test',
      fields: [
        { key: 'flag', kind: 'boolean', label: 'Hidden flag', notPrinted: true },
        {
          key: 'lines',
          kind: 'array',
          label: 'Lines',
          fields: [
            { key: 'description', kind: 'text', label: 'Description' },
            { key: 'basis', kind: 'text', label: 'Hidden column', notPrinted: true },
          ],
        },
      ],
      actions: [],
    };

    const html = renderDocumentHtml({
      descriptor,
      instance: {
        id: 'doc-1',
        status: 'draft',
        data: { flag: true, lines: [{ description: 'Kept', basis: 'Dropped' }] },
        createdAt: new Date('2027-01-15'),
      },
      company: { name: 'Acme', address: 'a', city: 'c', postalCode: 'p', country: 'Poland' },
      referenceLabels: {},
    });

    expect(html).toContain('Kept');
    expect(html).not.toMatch(/Hidden flag|Hidden column|Dropped/);
  });
});
