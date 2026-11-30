import { DOMParser, Document as XmlDocument } from '@xmldom/xmldom';

export interface ParsedXmlDocument {
  doc: XmlDocument | undefined;
  errors: string[];
}

/** Collects both a thrown fatal `ParseError` and the parser's `onError` callbacks into one list,
 *  since `@xmldom/xmldom` reports a malformed document either way. Never throws itself: the caller
 *  decides what "malformed" means for its own message. */
export function parseXmlDocument(xml: string): ParsedXmlDocument {
  const errors: string[] = [];
  const parser = new DOMParser({
    onError: (level: string, message: string) => {
      if (level === 'error' || level === 'fatalError') errors.push(message);
    },
  });

  let doc: XmlDocument | undefined;
  try {
    doc = parser.parseFromString(xml, 'text/xml');
  } catch (err) {
    errors.push(err instanceof Error ? err.message : String(err));
  }
  if (errors.length > 0 || !doc?.documentElement) {
    return { doc, errors: errors.length > 0 ? errors : ['no root element'] };
  }
  return { doc, errors: [] };
}
