/**
 * The legal documents, typed. `legal/documents.json` is the single source of
 * their text: the static pages are rendered from it at build time
 * (`render.ts`, via the plugin in `vite.config.ts`) and the dashboard links to
 * those pages rather than keeping a copy.
 *
 * Imported by `vite.config.ts` under Node, so it must use relative imports and
 * nothing that reads `import.meta.env`.
 */

import source from '../../legal/documents.json';

/** A paragraph, or a bulleted list. */
export type LegalBlock = string | {list: string[]};

export interface LegalSection {
  heading: string;
  body: LegalBlock[];
}

export interface LegalDocument {
  title: string;
  path: string;
  summary: string;
  sections: LegalSection[];
}

export type LegalDocumentId = 'privacy' | 'terms' | 'delete-account';

export interface LegalSource {
  version: string;
  last_updated: string;
  minimum_age: number;
  operator: {
    name: string;
    contact_email: string;
    postal_address: string;
    governing_law: string;
    log_retention: string;
  };
  documents: Record<LegalDocumentId, LegalDocument>;
}

/** Assigned, not cast, so a change to the JSON's shape fails the typecheck. */
export const LEGAL: LegalSource = source;

/** Display order, and the order the documents link to each other in. */
export const LEGAL_DOCUMENT_IDS: readonly LegalDocumentId[] = ['privacy', 'terms', 'delete-account'];

/**
 * The Terms version a user must have accepted. Shared with the backend's
 * `TERMS_VERSION`; bumping it in the JSON re-prompts everyone.
 */
export const TERMS_VERSION: string = LEGAL.version;

/** Where each document is served. Plain links, not client routes: the pages are static. */
export const LEGAL_PATHS = {
  PRIVACY: LEGAL.documents.privacy.path,
  TERMS: LEGAL.documents.terms.path,
  DELETE_ACCOUNT: LEGAL.documents['delete-account'].path,
} as const;
