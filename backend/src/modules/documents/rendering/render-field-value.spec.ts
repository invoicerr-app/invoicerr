import { formatAmount } from '@/utils/financial';
import { DocumentFieldDescriptor } from '../descriptors/types';
import { pdfChromeStrings } from './language/pdf-chrome-strings';
import { escapeHtml, renderFieldValue } from './render-html';

/**
 * One case per field kind for `renderFieldValue`, whose kinds now each live in a small function of
 * their own (SonarCloud S3776 on render-html.ts). The output for every kind must stay what the single
 * switch produced; render-html.spec.ts covers the full page, this covers each kind directly.
 */
const strings = pdfChromeStrings('en');

function field(kind: string, extra: Partial<DocumentFieldDescriptor> = {}): DocumentFieldDescriptor {
  return { key: 'f', kind, label: 'F', ...extra };
}

function render(descriptor: DocumentFieldDescriptor, value: unknown, data: Record<string, unknown> = {}) {
  return renderFieldValue(descriptor, value, { f: '' }, data, strings);
}

describe('renderFieldValue, one case per kind', () => {
  it('prints an em dash for a missing value, with the tail', () => {
    expect(render(field('text'), undefined)).toBe('\u2014');
    expect(renderFieldValue(field('text'), '', {}, {}, strings, '<b>t</b>')).toBe('\u2014<b>t</b>');
  });

  it('text: escapes the value, and prints a suggested value by its label', () => {
    expect(render(field('text'), '<i>x</i>')).toBe('&lt;i&gt;x&lt;/i&gt;');
    const unit = field('text', { suggestedValues: [{ value: 'DAY', label: 'Day' }] });
    expect(render(unit, 'DAY')).toBe(escapeHtml(strings.suggestedValueLabels.DAY ?? 'Day'));
  });

  it('longText: escaped inside a pre-wrap block', () => {
    expect(render(field('longText'), 'a & b')).toBe(
      '<pre style="white-space: pre-wrap; word-wrap: break-word;">a &amp; b</pre>',
    );
  });

  it('number: escaped string form', () => {
    expect(render(field('number'), 42)).toBe('42');
  });

  it('money: formatted amount and currency from the sibling field', () => {
    const money = field('money', { currencyField: 'currency' });
    expect(render(money, 12.5, { currency: 'EUR' })).toBe(`${escapeHtml(formatAmount(12.5, 'EUR'))} EUR`);
    expect(render(money, 'abc', { currency: 'EUR' })).toBe('abc');
  });

  it('date: the calendar day of a timestamp, else the stored text, always escaped', () => {
    expect(render(field('date'), '2026-12-13')).toBe('2026-12-13');
    expect(render(field('date'), new Date('2026-12-13T00:00:00.000Z'))).toBe('2026-12-13');
    expect(render(field('date'), 'Sat May 31 2026 (<script>alert(1)</script>)')).toBe(
      'Sat May 31 2026 (&lt;script&gt;alert(1)&lt;/script&gt;)',
    );
  });

  it('boolean: the yes/no words', () => {
    expect(render(field('boolean'), true)).toBe(strings.yes);
    expect(render(field('boolean'), false)).toBe(strings.no);
  });

  it('select: the option label, else the raw value', () => {
    const select = field('select', { options: [{ value: 'a', label: 'A & co' }] });
    expect(render(select, 'a')).toBe('A &amp; co');
    expect(render(select, 'z')).toBe('z');
  });

  it('reference: the resolved label, else the raw value', () => {
    expect(renderFieldValue(field('reference'), 'id-1', { f: 'Acme <SA>' }, {}, strings)).toBe(
      'Acme &lt;SA&gt;',
    );
    expect(render(field('reference'), 'id-1')).toBe('id-1');
  });

  it('array: a table without hiddenReference columns, and an em dash when empty', () => {
    const lines = field('array', {
      fields: [
        { key: 'description', kind: 'text', label: 'Description' },
        { key: 'articleId', kind: 'hiddenReference', label: 'Article' },
      ],
    });
    const html = render(lines, [{ description: 'Work', articleId: 'art-1' }]);
    expect(html).toContain('<td>Work</td>');
    expect(html).not.toContain('art-1');
    expect(renderFieldValue(lines, [], {}, {}, strings, 'T')).toBe('\u2014T');
  });

  it('rowSelection: a list of escaped ids, and an em dash when empty', () => {
    expect(render(field('rowSelection'), ['a<b'])).toBe(
      '<ul style="margin: 8px 0 8px 20px;"><li>a&lt;b</li></ul>',
    );
    expect(render(field('rowSelection'), [])).toBe('\u2014');
  });

  it('unknown kind: a visible marker', () => {
    expect(render(field('plugin:x'), 'v')).toBe(
      '[unrendered field kind &quot;plugin:x&quot; for &quot;f&quot;]',
    );
  });
});

describe('escapeHtml', () => {
  it('escapes the five characters, ampersand first', () => {
    expect(escapeHtml(`&<>"'`)).toBe('&amp;&lt;&gt;&quot;&#039;');
    expect(escapeHtml('&lt;')).toBe('&amp;lt;');
  });
});
