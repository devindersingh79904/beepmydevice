/**
 * The release gate for the legal pages (R-003): fails while
 * `legal/documents.json` still holds a bracketed upper-case placeholder such
 * as `[CONTACT EMAIL]` or `[NUMBER]`, so no deploy can publish them.
 *
 *   npm run legal:check      # exit 0 when clean, 1 listing every placeholder
 *
 * Run by `npm run build:release` and by the Docker image's build; not by
 * `npm run build`, so development keeps working until the owner fills them.
 *
 * Executed by Node directly (type stripping, Node 22.18+), so it imports
 * nothing but Node built-ins: no `@/` alias, no other module of the app.
 */

import {readFileSync} from 'node:fs';
import {fileURLToPath, pathToFileURL} from 'node:url';

/** `[UPPER CASE WORDS]`: what the drafts mark for the owner to replace. */
const PLACEHOLDER = /\[[A-Z][A-Z0-9 ,.'/&-]*\]/g;

/** Keys beginning with this are source-only notes, never rendered. */
const SOURCE_ONLY_PREFIX = '_';

export interface PlaceholderHit {
  /** Where in the JSON, e.g. `operator.contact_email` or `documents.privacy.sections[0].body[1]`. */
  path: string;
  placeholder: string;
}

function hitsInString(text: string, path: string): PlaceholderHit[] {
  return [...text.matchAll(PLACEHOLDER)].map(match => ({path, placeholder: match[0]}));
}

function childPath(parent: string, key: string): string {
  return parent === '' ? key : `${parent}.${key}`;
}

/** Every placeholder in a parsed JSON value, in document order. */
export function findPlaceholders(value: unknown, path = ''): PlaceholderHit[] {
  if (typeof value === 'string') {
    return hitsInString(value, path);
  }
  if (Array.isArray(value)) {
    return value.flatMap((item, index) => findPlaceholders(item, `${path}[${index}]`));
  }
  if (typeof value === 'object' && value !== null) {
    return Object.entries(value)
      .filter(([key]) => !key.startsWith(SOURCE_ONLY_PREFIX))
      .flatMap(([key, item]) => findPlaceholders(item, childPath(path, key)));
  }
  return [];
}

/** The report printed for a failed check. */
export function formatReport(hits: readonly PlaceholderHit[], file: string): string {
  const lines = hits.map(hit => `  ${hit.path}: ${hit.placeholder}`);
  return [
    `${file} still has ${hits.length} placeholder(s); a release must not publish them (R-003):`,
    ...lines,
    'Fill them after legal review, then run `npm run legal:sync` from frontend/.',
    '',
  ].join('\n');
}

function main(): void {
  const file = fileURLToPath(new URL('../../legal/documents.json', import.meta.url));
  const hits = findPlaceholders(JSON.parse(readFileSync(file, 'utf8')) as unknown);
  if (hits.length > 0) {
    process.stderr.write(formatReport(hits, file));
    process.exitCode = 1;
    return;
  }
  process.stdout.write(`${file}: no placeholders.\n`);
}

const entry = process.argv[1];
if (entry !== undefined && import.meta.url === pathToFileURL(entry).href) {
  main();
}
