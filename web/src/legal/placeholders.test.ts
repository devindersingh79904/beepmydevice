/** The R-003 release gate: finds every bracketed placeholder, and nothing else. */

import {describe, expect, it} from 'vitest';

import source from '../../legal/documents.json';

import {findPlaceholders, formatReport} from './placeholders';

describe('findPlaceholders', () => {
  it('finds every placeholder with its path, in document order', () => {
    const hits = findPlaceholders({
      operator: {name: '[OPERATOR LEGAL NAME]', email: 'real@example.com'},
      sections: [{body: ['Kept for [NUMBER] days, governed by [COUNTRY OR STATE WHOSE LAW GOVERNS].']}],
    });

    expect(hits).toEqual([
      {path: 'operator.name', placeholder: '[OPERATOR LEGAL NAME]'},
      {path: 'sections[0].body[0]', placeholder: '[NUMBER]'},
      {path: 'sections[0].body[0]', placeholder: '[COUNTRY OR STATE WHOSE LAW GOVERNS]'},
    ]);
  });

  it('ignores source-only keys, which are never rendered', () => {
    expect(findPlaceholders({_review_notice: 'each is a clearly marked [PLACEHOLDER]'})).toEqual([]);
  });

  it('does not mistake ordinary brackets for placeholders', () => {
    expect(
      findPlaceholders(['see [1]', '[optional] text', 'a {{template}}', 42, null, true]),
    ).toEqual([]);
  });

  it('passes a filled document', () => {
    expect(
      findPlaceholders({
        operator: {name: 'Example Ltd', contact_email: 'privacy@example.com', log_retention: '30 days'},
      }),
    ).toEqual([]);
  });

  it('finds placeholders in the shipped file only where the owner fills them', () => {
    // Empty once the owner has filled `operator`; a placeholder anywhere else is a drafting slip.
    const outside = findPlaceholders(source).filter(hit => !hit.path.startsWith('operator.'));

    expect(outside).toEqual([]);
  });
});

describe('formatReport', () => {
  it('names the file, the count and each location', () => {
    const report = formatReport([{path: 'operator.name', placeholder: '[NAME]'}], 'documents.json');

    expect(report).toContain('documents.json still has 1 placeholder(s)');
    expect(report).toContain('  operator.name: [NAME]');
  });
});
