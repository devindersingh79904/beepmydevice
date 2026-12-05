/**
 * Renders the legal documents to standalone HTML: no script, no client
 * routing, readable with JavaScript off, and indexable (store reviewers and
 * search engines must be able to read them). Pure string work, so it runs
 * under Node in `vite.config.ts` and is unit-tested directly.
 */

import {LEGAL, LEGAL_DOCUMENT_IDS} from './documents';
import type {LegalBlock, LegalDocumentId, LegalSource} from './documents';

/*
 * This page's chrome copy lives here rather than in `constants/strings.ts`:
 * this module runs under Node at build time, outside Vite's `@/` alias and
 * `import.meta.env`, both of which `strings.ts` depends on.
 */
const COPY = {
  BRAND: 'BeepMyDevice',
  KICKER: 'Legal',
  SIGN_IN: 'Sign in',
  CONTENTS: 'Contents',
  OTHER_DOCUMENTS: 'Legal documents',
  VERSION: 'Version',
  LAST_UPDATED: 'Last updated',
} as const;

/** The sign-in page; the dashboard's `ROUTES.LOGIN`. */
const SIGN_IN_PATH = '/login';

/**
 * The pages' one stylesheet, served beside them. Linked, not inlined: the
 * Content-Security-Policy allows styles from this origin only (SEC-008).
 */
export const LEGAL_STYLESHEET_PATH = '/legal.css';

const HTML_ESCAPES: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
};

export function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, char => HTML_ESCAPES[char] ?? char);
}

/** A bare https URL, without trailing sentence punctuation. Runs on escaped text. */
const URL_PATTERN = /https:\/\/[^\s<]*[^\s<.,;:)]/g;

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function link(href: string, text: string): string {
  return `<a href="${href}">${text}</a>`;
}

/**
 * The one place `{{token}}`s are filled in. Escapes the text and every value,
 * turns bare https URLs into links, and links the contact email when it is
 * one (it is a placeholder until the operator fills it in).
 */
export function substitute(text: string, source: LegalSource = LEGAL): string {
  const {operator} = source;
  const email = escapeHtml(operator.contact_email);
  const values: Record<string, string> = {
    operator_name: escapeHtml(operator.name),
    contact_email: EMAIL_PATTERN.test(operator.contact_email)
      ? link(`mailto:${email}`, email)
      : email,
    postal_address: escapeHtml(operator.postal_address),
    governing_law: escapeHtml(operator.governing_law),
    log_retention: escapeHtml(operator.log_retention),
    minimum_age: String(source.minimum_age),
  };

  // URLs first, so a substituted value is never mistaken for one.
  return escapeHtml(text)
    .replace(URL_PATTERN, url => link(url, url))
    .replace(/\{\{(\w+)\}\}/g, (token, name: string) => values[name] ?? token);
}

/** "What we collect" → "what-we-collect". */
export function slug(heading: string): string {
  return heading
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
}

function renderBlock(block: LegalBlock, source: LegalSource): string {
  if (typeof block === 'string') {
    return `<p>${substitute(block, source)}</p>`;
  }
  const items = block.list.map(item => `<li>${substitute(item, source)}</li>`).join('');
  return `<ul class="legal-list">${items}</ul>`;
}

function renderNav(current: LegalDocumentId, source: LegalSource): string {
  const items = LEGAL_DOCUMENT_IDS.map(id => {
    const {title, path} = source.documents[id];
    return id === current
      ? `<li><span aria-current="page">${escapeHtml(title)}</span></li>`
      : `<li><a href="${escapeHtml(path)}">${escapeHtml(title)}</a></li>`;
  }).join('');
  return `<nav class="legal-docs" aria-label="${COPY.OTHER_DOCUMENTS}"><ul>${items}</ul></nav>`;
}

function renderArticle(id: LegalDocumentId, source: LegalSource): string {
  const doc = source.documents[id];
  const toc = doc.sections
    .map(section => `<li><a href="#${slug(section.heading)}">${escapeHtml(section.heading)}</a></li>`)
    .join('');
  const sections = doc.sections
    .map(
      (section, index) =>
        `<section class="legal-section" id="${slug(section.heading)}">` +
        `<h2 class="legal-heading"><span class="legal-number">${index + 1}</span>${escapeHtml(section.heading)}</h2>` +
        section.body.map(block => renderBlock(block, source)).join('') +
        `</section>`,
    )
    .join('');

  return (
    `<article class="legal">` +
    `<header><p class="legal-kicker">${COPY.KICKER}</p><h1>${escapeHtml(doc.title)}</h1>` +
    `<p class="legal-lead">${substitute(doc.summary, source)}</p>` +
    `<p class="legal-dates">${COPY.VERSION} <time datetime="${escapeHtml(source.version)}">${escapeHtml(source.version)}</time>` +
    ` · ${COPY.LAST_UPDATED} <time datetime="${escapeHtml(source.last_updated)}">${escapeHtml(source.last_updated)}</time></p>` +
    `</header>` +
    `<nav class="legal-toc" aria-label="${COPY.CONTENTS}"><ol>${toc}</ol></nav>` +
    sections +
    `</article>`
  );
}

/** A complete, script-free HTML page for one document, styled by {@link LEGAL_STYLESHEET_PATH}. */
export function renderLegalPage(id: LegalDocumentId, source: LegalSource = LEGAL): string {
  const doc = source.documents[id];
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light">
<meta name="description" content="${escapeHtml(doc.summary)}">
<title>${escapeHtml(doc.title)} · ${COPY.BRAND}</title>
<link rel="stylesheet" href="${LEGAL_STYLESHEET_PATH}">
</head>
<body>
<header class="legal-bar"><a class="legal-brand" href="${SIGN_IN_PATH}">${COPY.BRAND}</a><a class="legal-signin" href="${SIGN_IN_PATH}">${COPY.SIGN_IN}</a></header>
<main class="legal-body">
${renderNav(id, source)}
${renderArticle(id, source)}
</main>
</body>
</html>
`;
}

/** Every page, keyed by the file it is served from (`/privacy` → `privacy.html`). */
export function renderLegalPages(
  source: LegalSource = LEGAL,
): {fileName: string; path: string; html: string}[] {
  return LEGAL_DOCUMENT_IDS.map(id => {
    const {path} = source.documents[id];
    return {fileName: `${path.replace(/^\//, '')}.html`, path, html: renderLegalPage(id, source)};
  });
}
