/**
 * Strict, namespace-agnostic XML parsing, shared by every module that reads third-party-shaped XML
 * (`formats/structural-check.ts`, `received-invoices/extraction.ts`, `transports/sdi/xml-helpers.ts`,
 * `reporting/providers/pt-at-client.ts`). Neutral on purpose: none of those depends on another's module
 * just to parse a document.
 *
 * `@xmldom/xmldom`'s `DOMParser` reports a malformed document in two distinct ways: a non-fatal finding
 * through its `onError(level, message)` callback, and a FATAL parse error (e.g. a mismatched tag)
 * THROWN as a `ParseError` from `parseFromString` itself, unlike the DOM-standard `DOMParser`, which
 * never throws. `parseXmlStrict` collects both into one raw `errors[]` list and never throws: each
 * caller keeps its own message, prefix and size cap, and decides what a document without a root
 * element means for it.
 */
import { DOMParser, type Document as XmlDocument, type Element as XmlElement } from '@xmldom/xmldom';

export interface ParseXmlStrictOptions {
  /** The MIME type handed to `parseFromString` (`'application/xml'` or `'text/xml'`). */
  mime: 'application/xml' | 'text/xml';
  /** When set, a document larger than this many UTF-8 bytes is refused before a DOM is built. */
  maxBytes?: number;
}

export interface ParseXmlStrictResult {
  /** Set only when the document parsed without any error AND has a root element. */
  doc?: XmlDocument;
  /** Raw parser messages (or the size-cap refusal). Empty when `doc` is set. It can also be empty
   *  with no `doc` (a document without a root element the parser did not itself report): the caller
   *  names that case itself. */
  errors: string[];
}

export function parseXmlStrict(xml: string, options: ParseXmlStrictOptions): ParseXmlStrictResult {
  if (options.maxBytes !== undefined && Buffer.byteLength(xml, 'utf-8') > options.maxBytes) {
    return { errors: [`document exceeds ${options.maxBytes} bytes`] };
  }
  const errors: string[] = [];
  const parser = new DOMParser({
    onError: (level: string, message: string) => {
      if (level === 'error' || level === 'fatalError') errors.push(message);
    },
  });
  let doc: XmlDocument | undefined;
  try {
    doc = parser.parseFromString(xml, options.mime);
  } catch (error) {
    errors.push(error instanceof Error ? error.message : String(error));
  }
  if (errors.length > 0 || !doc?.documentElement) return { errors };
  return { doc, errors };
}

/** The first element, anywhere under `scope`, whose LOCAL name is `localName`, whatever namespace
 *  prefix the producer bound it to. */
export function firstByLocalName(scope: XmlDocument | XmlElement, localName: string): XmlElement | null {
  return scope.getElementsByTagNameNS('*', localName).item(0);
}

/** The trimmed text content of `el`, or `undefined` when it is absent or blank. */
export function textOf(el: XmlElement | null): string | undefined {
  const text = el?.textContent?.trim();
  return text ? text : undefined;
}

export type { XmlDocument, XmlElement };
