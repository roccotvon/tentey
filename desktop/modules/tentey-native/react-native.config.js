// macOS links this package through its podspec (TenteyNative.podspec). On Windows the code in
// windows/ is compiled straight into the app project (windows/Tentey/Tentey.vcxproj), so
// autolinking has nothing to do there.
module.exports = {
  dependency: {
    platforms: {
      windows: null,
      android: null,
      ios: null,
    },
  },
};
