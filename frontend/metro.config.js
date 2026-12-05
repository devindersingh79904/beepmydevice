const fs = require('fs');

/**
 * Metro configuration
 * https://facebook.github.io/metro/docs/configuration
 *
 * Everything is on the real path. Run from a `subst` drive, Node hands Metro
 * real paths (C:\...) for some modules and drive-letter paths for others, and
 * Metro cannot mix drives: it looked files up as "X:\C:\..." and release
 * bundling failed (PLAY-052). Nothing outside frontend/ is bundled: the legal
 * documents are copied in (`npm run legal:sync`), not watched in ../web.
 *
 * @type {import('metro-config').MetroConfig}
 */
const projectRoot = fs.realpathSync.native(__dirname);
// Loaded from the real path too, so the polyfill paths it hands Metro are real.
const {getDefaultConfig, mergeConfig} = require(
  require.resolve('@react-native/metro-config', {paths: [projectRoot]}),
);

module.exports = mergeConfig(getDefaultConfig(projectRoot), {projectRoot});
