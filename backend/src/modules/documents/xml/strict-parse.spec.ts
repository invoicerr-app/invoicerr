/**
 * `strict-parse.ts` in isolation: the MIME type handed through, the optional size cap, and the raw
 * `errors[]` list every caller builds its own message from.
 */
import { firstByLocalName, parseXmlStrict, textOf } from './strict-parse';

const NAMESPACED_XML = `<?xml version="1.0" encoding="UTF-8"?>
<a:Root xmlns:a="urn:example:a" xmlns:b="urn:example:b">
  <b:Child>  first  </b:Child>
  <Child>second</Child>
  <a:Blank>   </a:Blank>
</a:Root>`;

const MIMES = ['application/xml', 'text/xml'] as const;

describe('parseXmlStrict', () => {
  it.each(MIMES)('parses a well-formed document as %s with no errors', (mime) => {
    const { doc, errors } = parseXmlStrict(NAMESPACED_XML, { mime });
    expect(errors).toEqual([]);
    expect(doc?.documentElement?.localName).toBe('Root');
  });

  it('refuses a document over maxBytes before parsing, naming the cap', () => {
    const xml = '<r>éé</r>';
    const bytes = Buffer.byteLength(xml, 'utf-8');
    expect(parseXmlStrict(xml, { mime: 'application/xml', maxBytes: bytes - 1 })).toEqual({
      errors: [`document exceeds ${bytes - 1} bytes`],
    });
  });

  it.each([
    ['exactly at the cap', (bytes: number) => bytes],
    ['with no cap at all', () => undefined],
  ])('accepts a document %s', (_label, capOf) => {
    const xml = '<r>éé</r>';
    const { doc, errors } = parseXmlStrict(xml, {
      mime: 'application/xml',
      maxBytes: capOf(Buffer.byteLength(xml, 'utf-8')),
    });
    expect(errors).toEqual([]);
    expect(doc).toBeDefined();
  });

  it.each([
    ['a mismatched closing tag', '<a><b></a>'],
    ['an unclosed root', '<a><b></b>'],
    ['an undeclared entity', '<a>&nope;</a>'],
  ])('reports %s as raw errors, with no document', (_label, xml) => {
    const { doc, errors } = parseXmlStrict(xml, { mime: 'application/xml' });
    expect(doc).toBeUndefined();
    expect(errors.length).toBeGreaterThan(0);
    for (const error of errors) expect(typeof error).toBe('string');
  });

  it.each([
    ['an empty string', ''],
    ['whitespace only', '   '],
  ])('returns no document for %s, leaving the caller to name the missing root', (_label, xml) => {
    const { doc } = parseXmlStrict(xml, { mime: 'application/xml' });
    expect(doc).toBeUndefined();
  });
});

describe('firstByLocalName / textOf', () => {
  const doc = parseXmlStrict(NAMESPACED_XML, { mime: 'application/xml' }).doc;

  it('finds the first element by local name, whatever its namespace prefix', () => {
    expect(doc).toBeDefined();
    if (!doc) return;
    expect(textOf(firstByLocalName(doc, 'Child'))).toBe('first');
  });

  it.each([
    ['a blank element', 'Blank'],
    ['a missing element', 'Absent'],
  ])('textOf gives undefined for %s', (_label, localName) => {
    expect(doc).toBeDefined();
    if (!doc) return;
    expect(textOf(firstByLocalName(doc, localName))).toBeUndefined();
  });
});
