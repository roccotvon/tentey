// The desktop app's own ESLint config. It sits here so ESLint stops at desktop/ instead of using
// the phone app's eslint.config.js in the repo root.
const { FlatCompat } = require('@eslint/eslintrc');
const globals = require('globals');

const compat = new FlatCompat({ baseDirectory: __dirname });

module.exports = [
  {
    ignores: [
      'node_modules/**',
      'windows/**',
      'macos/**',
      'src/env.generated.ts',
    ],
  },
  ...compat.extends('@react-native'),
  {
    files: ['scripts/**/*.js', '*.config.js', 'modules/**/*.config.js'],
    languageOptions: { globals: globals.node },
  },
];
