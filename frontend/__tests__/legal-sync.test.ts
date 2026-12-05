/**
 * The app bundles a copy of web/legal/documents.json (PLAY-052). The source
 * stays the single one: this fails whenever the copy says anything else.
 */

import {readFileSync} from 'fs';
import {resolve} from 'path';

function readJson(relativePath: string): unknown {
  return JSON.parse(readFileSync(resolve(__dirname, relativePath), 'utf8'));
}

describe('legal documents copy', () => {
  it('matches web/legal/documents.json; run `npm run legal:sync` if not', () => {
    expect(readJson('../src/constants/legal-documents.json')).toEqual(
      readJson('../../web/legal/documents.json'),
    );
  });
});
