const fs = require('fs');
const path = require('path');

// Absolute and real, like metro.config.js's projectRoot: relative aliases were
// resolved against a `subst` drive's cwd while Metro hands Babel real paths,
// which produced imports such as "./Q:/frontend/src/..." (PLAY-052).
const src = path.join(fs.realpathSync.native(__dirname), 'src');

module.exports = {
  presets: ['@react-native/babel-preset'],
  plugins: [
    // Mirrors the path aliases in tsconfig.json. Both must be kept in sync:
    // TypeScript resolves them at type-check time, Babel at bundle time.
    //
    // There is deliberately no '@types' alias: TypeScript reserves that
    // specifier for DefinitelyTyped packages and rejects any import through it
    // with TS6137. Domain types are imported as '@/types/...' instead.
    [
      'module-resolver',
      {
        root: [src],
        // Without these the plugin only tries '.js' and warns "Could not
        // resolve" for every aliased TypeScript import. Platform files come
        // first, as Metro resolves them.
        extensions: [
          '.ios.ts',
          '.android.ts',
          '.ts',
          '.tsx',
          '.ios.js',
          '.android.js',
          '.js',
          '.jsx',
          '.json',
        ],
        alias: {
          '@': src,
          '@components': path.join(src, 'components'),
          '@screens': path.join(src, 'screens'),
          '@services': path.join(src, 'services'),
          '@hooks': path.join(src, 'hooks'),
          '@context': path.join(src, 'context'),
          '@utils': path.join(src, 'utils'),
          '@styles': path.join(src, 'styles'),
        },
      },
    ],
  ],
};
