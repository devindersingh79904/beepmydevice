/**
 * The Terms of Service, Privacy Policy and account-deletion notice. Their
 * single source is `web/legal/documents.json`, which the web dashboard also
 * publishes at /terms, /privacy and /delete-account. Edit the text there,
 * never here, then run `npm run legal:sync`: `legal-documents.json` is its
 * copy inside the app, kept identical by __tests__/legal-sync.test.ts.
 */

import source from './legal-documents.json';

export type LegalDocumentId = keyof typeof source.documents;

export type LegalBlock = string | {list: string[]};

export interface LegalSection {
  heading: string;
  body: LegalBlock[];
}

export interface LegalDocument {
  title: string;
  summary: string;
  sections: LegalSection[];
}

/**
 * The version a user or guest accepts. When it changes, both apps ask again.
 * Must match TERMS_VERSION in backend/src/utils/constants.py.
 */
export const TERMS_VERSION: string = source.version;

export const LEGAL_LAST_UPDATED: string = source.last_updated;

const TOKENS: Record<string, string> = {
  operator_name: source.operator.name,
  contact_email: source.operator.contact_email,
  postal_address: source.operator.postal_address,
  governing_law: source.operator.governing_law,
  log_retention: source.operator.log_retention,
  minimum_age: String(source.minimum_age),
};

/** Replaces each `{{token}}`; an unknown token is left visible, not blanked. */
export function fillLegalTokens(text: string): string {
  return text.replace(
    /\{\{(\w+)\}\}/g,
    (match, name: string) => TOKENS[name] ?? match,
  );
}

function fillBlock(block: LegalBlock): LegalBlock {
  return typeof block === 'string'
    ? fillLegalTokens(block)
    : {list: block.list.map(fillLegalTokens)};
}

export function getLegalDocument(id: LegalDocumentId): LegalDocument {
  const document = source.documents[id];
  return {
    title: document.title,
    summary: document.summary,
    sections: document.sections.map(section => ({
      heading: section.heading,
      body: (section.body as LegalBlock[]).map(fillBlock),
    })),
  };
}
