/**
 * SdI's own XML parsing, used by `sdicoop-client.ts` (outbound: `RiceviFile`'s own response) and
 * `sdi-notifiche.ts` (inbound: the six `TrasmissioneFatture` push notifiche). Both read elements by
 * LOCAL NAME only (`xml/strict-parse.ts#firstByLocalName`), since the read spec fixes the element
 * names, never which prefix a given SdI deployment happens to bind them to (the same defensive stance
 * `formats/structural-check.ts`'s own root-element check takes for the identical reason). The parsing
 * itself is delegated to `xml/strict-parse.ts`; this file keeps SdI's own size cap, MIME type and
 * "no root element" message.
 */
import { parseXmlStrict, type XmlDocument } from '../../xml/strict-parse';

/** Ceiling on any SdI XML this module parses: the 5 MB SDICoop attachment limit, also the cap
 *  `sdi-notifiche.controller.ts` puts on a pushed notifica body. A notifica is a few KB, so anything
 *  larger is refused before a DOM is ever built for it. */
export const SDI_XML_MAX_BYTES = 5 * 1024 * 1024;

export interface ParsedXml {
  doc: XmlDocument;
  errors: string[];
}

/** Parses `xml`, collecting BOTH a thrown fatal `ParseError` and a non-fatal `onError` callback into
 *  one `errors[]` list (see `xml/strict-parse.ts`'s own header). Never throws itself: the caller
 *  decides what "malformed" means for its own message. */
export function parseXml(xml: string): ParsedXml {
  const { doc, errors } = parseXmlStrict(xml, { mime: 'text/xml', maxBytes: SDI_XML_MAX_BYTES });
  if (!doc) {
    return {
      doc: undefined as unknown as XmlDocument,
      errors: errors.length > 0 ? errors : ['no root element'],
    };
  }
  return { doc, errors: [] };
}
