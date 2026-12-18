const path = require('path');
const { getDefaultConfig } = require('expo/metro-config');

/** @type {import('expo/metro-config').MetroConfig} */
const config = getDefaultConfig(__dirname);

// Yjs (live team docs) gets its random numbers from lib0/webcrypto, whose React Native build
// needs isomorphic-webcrypto. Ours uses expo-crypto instead.
const webcrypto = path.resolve(__dirname, 'src/lib/live/webcrypto.ts');
config.resolver.resolveRequest = (context, moduleName, platform) => {
  if (moduleName === 'lib0/webcrypto' && platform !== 'web') return { type: 'sourceFile', filePath: webcrypto };
  return context.resolveRequest(context, moduleName, platform);
};

module.exports = config;
