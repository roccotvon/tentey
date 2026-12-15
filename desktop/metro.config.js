const { getDefaultConfig, mergeConfig } = require('@react-native/metro-config');

const fs = require('fs');
const path = require('node:path');

const rnwPath = fs.realpathSync(
  path.resolve(require.resolve('react-native-windows/package.json'), '..'),
);

// A path as a regular expression that matches either separator, so it works on Windows and macOS.
const SEP = '[/\\\\]';
const escape = p =>
  p
    .split(/[/\\]/)
    .map(part => part.replace(/[.*+?^${}()|[\]]/g, '\\$&'))
    .join(SEP);

/**
 * Metro configuration
 * https://facebook.github.io/metro/docs/configuration
 *
 * `react-native` resolves to react-native-windows or react-native-macos per platform through
 * their react-native.config.js files, which `react-native start` reads.
 *
 * @type {import('metro-config').MetroConfig}
 */
const config = {
  resolver: {
    // The desktop app has its own node_modules. Never fall back to the phone app's (in the repo
    // root), which has a different React Native.
    nodeModulesPaths: [path.resolve(__dirname, 'node_modules')],
    disableHierarchicalLookup: true,
    blockList: [
      // This stops "npx @react-native-community/cli run-windows" from causing the metro server to crash if its already running
      new RegExp(`${escape(path.resolve(__dirname, 'windows'))}${SEP}.*`),
      // Same for the macOS build folders.
      new RegExp(
        `${escape(path.resolve(__dirname, 'macos'))}${SEP}(Pods|build)${SEP}.*`,
      ),
      // This prevents "npx @react-native-community/cli run-windows" from hitting: EBUSY: resource busy or locked, open msbuild.ProjectImports.zip or other files produced by msbuild
      new RegExp(`${escape(rnwPath)}${SEP}build${SEP}.*`),
      new RegExp(`${escape(rnwPath)}${SEP}target${SEP}.*`),
      /.*\.ProjectImports\.zip/,
    ],
  },
  transformer: {
    getTransformOptions: async () => ({
      transform: {
        experimentalImportSupport: false,
        inlineRequires: true,
      },
    }),
  },
};

module.exports = mergeConfig(getDefaultConfig(__dirname), config);
