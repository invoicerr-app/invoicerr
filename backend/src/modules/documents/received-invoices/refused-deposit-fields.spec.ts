import { withoutRefusedFields } from './refused-deposit-fields';

describe('withoutRefusedFields', () => {
  it('removes the refused values only, row values included, and names each one', () => {
    const data = {
      supplier: 'Acme',
      currency: 'XYZ',
      lines: [
        { description: 'Work', quantity: 1 },
        { description: 'Deposit', quantity: 'minus one' },
      ],
    };

    const kept = withoutRefusedFields(data, [
      { key: 'currency', message: '"Currency" is not one of the offered choices.' },
      { key: 'lines[1].quantity', message: '"Quantity" must be a number.' },
    ]);

    expect(kept).toEqual({
      supplier: 'Acme',
      lines: [{ description: 'Work', quantity: 1 }, { description: 'Deposit' }],
      importWarnings: [
        {
          key: 'documents.messages.receivedInvoices.importFieldRefused',
          params: { detail: '"Currency" is not one of the offered choices.' },
        },
        {
          key: 'documents.messages.receivedInvoices.importFieldRefused',
          params: { detail: '"Quantity" must be a number.' },
        },
      ],
    });
    expect(data.currency).toBe('XYZ'); // never mutated
  });
});
