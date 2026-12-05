/**
 * Copies the legal documents from their single source, web/legal/documents.json,
 * into the app as src/constants/legal-documents.json.
 *
 * A copy inside frontend/, because Metro bundles only what lies under its
 * project root: reaching ../web needed `watchFolders`, which broke release
 * bundling from a `subst` drive (PLAY-052). __tests__/legal-sync.test.ts
 * fails when the copy drifts; run `npm run legal:sync` after editing the source.
 */

const fs = require('fs');
const path = require('path');

const SOURCE = path.resolve(__dirname, '../../web/legal/documents.json');
const COPY = path.resolve(__dirname, '../src/constants/legal-documents.json');

fs.copyFileSync(SOURCE, COPY);
console.log(`Copied ${SOURCE} to ${COPY}`);
