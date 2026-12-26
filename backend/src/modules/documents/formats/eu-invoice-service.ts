import {
  FormatFactoryService,
  Invoice,
  InvoiceService,
  InvoiceServiceOptions,
  invoiceSchema,
  Logger,
  ValidationService,
} from '@e-invoice-eu/core';
import { Ajv2019, ValidateFunction } from 'ajv/dist/2019';

const formats = new FormatFactoryService();
const validators = new Map<string, ValidateFunction>();

/**
 * The library compiles its whole invoice schema on every `generate()`, synchronously on the event
 * loop. This is its `generate()` with the compiled validator kept per format: check it against the
 * library's on every upgrade.
 */
export class CachedSchemaInvoiceService extends InvoiceService {
  private readonly formatLogger: Logger;
  private readonly checker: ValidationService;

  constructor(logger: Logger) {
    super(logger);
    this.formatLogger = logger;
    this.checker = new ValidationService(logger);
  }

  override async generate(input: Invoice, options: InvoiceServiceOptions): Promise<string | Uint8Array> {
    const patched = structuredClone(input);
    const root = patched['ubl:Invoice'] as unknown as Record<string, unknown> | undefined;
    for (const key of ['cbc:Note', 'x-cii:SubjectCode']) {
      if (root?.[key] && typeof root[key] === 'string') root[key] = [root[key]];
    }

    const formatter = formats.createFormatService(options.format, this.formatLogger);
    options.format = formats.normalizeFormat(options.format);
    let validator = validators.get(options.format);
    if (!validator) {
      const schema = structuredClone(invoiceSchema) as Parameters<typeof formatter.patchSchema>[0];
      formatter.patchSchema(schema);
      validator = new Ajv2019({ strict: true, allErrors: true, useDefaults: true }).compile(schema);
      validators.set(options.format, validator);
    }

    const invoice = this.checker.validate('invoice data', validator, patched) as Invoice;
    formatter.patchInvoice(invoice);
    formatter.fillInvoiceDefaults(invoice);
    return await formatter.generate(invoice, options);
  }
}
