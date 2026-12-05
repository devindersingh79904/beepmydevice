/**
 * The static legal pages: every section of the JSON is there, tokens are
 * filled in and escaped, and the page needs no JavaScript and may be indexed.
 * Replaces the old PrivacyPage tests, whose content now lives in documents.json.
 */

import {describe, expect, it} from 'vitest';

import {LEGAL, LEGAL_DOCUMENT_IDS} from '@/legal/documents';
import type {LegalSource} from '@/legal/documents';
import {
  escapeHtml,
  LEGAL_STYLESHEET_PATH,
  renderLegalPage,
  renderLegalPages,
  slug,
  substitute,
} from '@/legal/render';

function withOperator(operator: Partial<LegalSource['operator']>): LegalSource {
  return {...LEGAL, operator: {...LEGAL.operator, ...operator}};
}

function parse(html: string): Document {
  return new DOMParser().parseFromString(html, 'text/html');
}

describe('substitute', () => {
  it('fills every token from the source', () => {
    const source = withOperator({
      name: 'Acme Ltd',
      postal_address: '1 Road, Town',
      governing_law: 'England and Wales',
      log_retention: '30 days',
    });
    const html = substitute(
      '{{operator_name}} / {{postal_address}} / {{governing_law}} / {{log_retention}} / {{minimum_age}}',
      source,
    );

    expect(html).toBe(`Acme Ltd / 1 Road, Town / England and Wales / 30 days / ${LEGAL.minimum_age}`);
  });

  it('escapes the text and every substituted value', () => {
    const source = withOperator({name: '<script>alert(1)</script> & "Co"'});
    const html = substitute('<b>{{operator_name}}</b>', source);

    expect(html).toBe(
      '&lt;b&gt;&lt;script&gt;alert(1)&lt;/script&gt; &amp; &quot;Co&quot;&lt;/b&gt;',
    );
  });

  it('links bare https URLs, leaving trailing punctuation outside the link', () => {
    const html = substitute('See https://example.com/privacy. Or (https://example.com/a).');

    expect(html).toBe(
      'See <a href="https://example.com/privacy">https://example.com/privacy</a>. ' +
        'Or (<a href="https://example.com/a">https://example.com/a</a>).',
    );
  });

  it('links the contact email once it is a real address, and not while it is a placeholder', () => {
    expect(substitute('{{contact_email}}', withOperator({contact_email: 'help@example.com'}))).toBe(
      '<a href="mailto:help@example.com">help@example.com</a>',
    );
    expect(substitute('{{contact_email}}', withOperator({contact_email: '[CONTACT EMAIL]'}))).toBe(
      '[CONTACT EMAIL]',
    );
  });

  it('leaves an unknown token visible rather than blank', () => {
    expect(substitute('{{nope}}')).toBe('{{nope}}');
  });
});

describe('renderLegalPage', () => {
  it.each(LEGAL_DOCUMENT_IDS)('%s carries the whole document', id => {
    const doc = LEGAL.documents[id];
    const page = parse(renderLegalPage(id));

    expect(page.querySelector('h1')?.textContent).toBe(doc.title);
    expect(page.title).toContain(doc.title);

    const headings = [...page.querySelectorAll('.legal-heading')].map(node =>
      node.textContent?.replace(/^\d+/, ''),
    );
    expect(headings).toEqual(doc.sections.map(section => section.heading));

    // Every paragraph and list item, tokens filled in.
    const text = page.body.textContent ?? '';
    for (const section of doc.sections) {
      for (const block of section.body) {
        for (const line of typeof block === 'string' ? [block] : block.list) {
          const plain = parse(`<p>${substitute(line)}</p>`).body.textContent ?? '';
          expect(text).toContain(plain);
        }
      }
    }
    expect(text).not.toContain('{{');
  });

  it.each(LEGAL_DOCUMENT_IDS)('%s needs no JavaScript and may be indexed', id => {
    const html = renderLegalPage(id);

    expect(html).not.toMatch(/<script/i);
    expect(html).not.toMatch(/noindex/i);
    // The CSP allows no inline style (SEC-008).
    expect(html).not.toMatch(/<style|style=/i);
    expect(html).toContain(`<link rel="stylesheet" href="${LEGAL_STYLESHEET_PATH}">`);
  });

  it.each(LEGAL_DOCUMENT_IDS)('%s states its version and date', id => {
    const page = parse(renderLegalPage(id));

    expect(page.querySelector('.legal-dates')?.textContent).toBe(
      `Version ${LEGAL.version} · Last updated ${LEGAL.last_updated}`,
    );
  });

  it.each(LEGAL_DOCUMENT_IDS)('%s links the other documents and the sign-in page', id => {
    const page = parse(renderLegalPage(id));
    const hrefs = [...page.querySelectorAll('a')].map(node => node.getAttribute('href'));

    for (const other of LEGAL_DOCUMENT_IDS.filter(item => item !== id)) {
      expect(hrefs).toContain(LEGAL.documents[other].path);
    }
    expect(hrefs).toContain('/login');
  });

  it.each(LEGAL_DOCUMENT_IDS)('%s points every contents entry at a section that exists', id => {
    const page = parse(renderLegalPage(id));
    const links = [...page.querySelectorAll('.legal-toc a')];

    expect(links).toHaveLength(LEGAL.documents[id].sections.length);
    for (const link of links) {
      const target = page.getElementById((link.getAttribute('href') ?? '').slice(1));
      expect(target?.querySelector('h2')?.textContent).toContain(link.textContent ?? '');
    }
  });
});

describe('renderLegalPages', () => {
  it('names each file after its path', () => {
    expect(renderLegalPages().map(page => [page.path, page.fileName])).toEqual([
      ['/privacy', 'privacy.html'],
      ['/terms', 'terms.html'],
      ['/delete-account', 'delete-account.html'],
    ]);
  });
});

describe('helpers', () => {
  it('slugs a heading', () => {
    expect(slug('Who can see it')).toBe('who-can-see-it');
    expect(slug('Disclaimer and liability')).toBe('disclaimer-and-liability');
  });

  it('escapes all five HTML metacharacters', () => {
    expect(escapeHtml(`<a href="x">'&'</a>`)).toBe(
      '&lt;a href=&quot;x&quot;&gt;&#39;&amp;&#39;&lt;/a&gt;',
    );
  });
});
