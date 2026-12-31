/**
 * A FatturaPA carries the whole invoice, so building one must never leave the process.
 */
import { buildInvoiceDescriptor } from '../../descriptors/invoice.descriptor';
import { DocumentFormatParty } from '../format-provider';
import { fatturapaFormatProvider } from './fatturapa-provider';

// The XSD gate runs in a worker thread, which is forbidden below; the main spec covers it.
vi.mock('../vendored/validate-xsd', () => ({ validateXsd: async () => ({ valid: true, errors: [] }) }));

const SELLER: DocumentFormatParty = {
  name: 'Rossi SRL',
  address: 'Via Roma 10',
  city: 'Milano',
  postalCode: '20100',
  country: 'Italy',
  partyIdentifiers: [
    { scheme: 'VAT', value: 'IT12345678901' },
    { scheme: 'LEGAL_ID', value: 'MI1234567' },
  ],
};

const BUYER: DocumentFormatParty = {
  name: 'Bianchi SpA',
  address: 'Corso Italia 20',
  city: 'Roma',
  postalCode: '00100',
  country: 'Italy',
  partyIdentifiers: [{ scheme: 'VAT', value: 'IT98765432109' }],
};

const DATA = {
  client: 'client-1',
  issueDate: '2026-09-15',
  dueDate: '2026-10-15',
  currency: 'EUR',
  lines: [{ description: 'Consulenza', quantity: 1, unit: 'unit', unitPrice: 1000, vatRate: '22' }],
};

// A request can also be made from a worker thread or a child process, out of reach of spies set here.
const threads = process.getBuiltinModule('node:worker_threads');
const childProcess = process.getBuiltinModule('node:child_process');
const { Socket } = process.getBuiltinModule('node:net');

describe('fatturapa-provider - builds without any network access', () => {
  const originalWorker = threads.Worker;

  afterEach(() => {
    threads.Worker = originalWorker;
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('builds the XML without requesting, connecting or starting another thread or process', async () => {
    // Attempts are recorded as well as refused, so a library that swallows the failure still fails here.
    const attempts: string[] = [];
    const refuse = (kind: string) =>
      function () {
        attempts.push(kind);
        throw new Error(`${kind} is forbidden while building a FatturaPA`);
      };
    vi.stubGlobal('fetch', vi.fn(refuse('fetch')));
    vi.spyOn(Socket.prototype, 'connect').mockImplementation(refuse('socket'));
    vi.spyOn(childProcess, 'spawn').mockImplementation(refuse('child process'));
    vi.spyOn(childProcess, 'spawnSync').mockImplementation(refuse('child process'));
    threads.Worker = refuse('worker thread') as unknown as typeof threads.Worker;

    const result = await fatturapaFormatProvider.build(
      buildInvoiceDescriptor(),
      { id: 'doc-1', data: DATA, displayNumber: 'FT-2026-0001', status: 'sending' },
      SELLER,
      BUYER,
    );

    expect(attempts).toEqual([]);
    expect(new TextDecoder().decode(result.bytes)).toContain('<Descrizione>Consulenza</Descrizione>');
  });
});
