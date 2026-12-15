// https://docs.expo.dev/guides/using-eslint/
const { defineConfig } = require('eslint/config');
const expoConfig = require('eslint-config-expo/flat');

module.exports = defineConfig([
  expoConfig,
  {
    ignores: ['dist/*', 'supabase/**', 'pay-site/**', 'site/**', 'server/**', 'tools/**', 'desktop/**'],
  },
  {
    // React Compiler is off (app.json experiments.reactCompiler: false), so its
    // lint rules only add noise. `immutability` in particular flags every
    // Reanimated `sharedValue.value = x` write, which is the documented API.
    rules: {
      'react-hooks/immutability': 'off',
      'react-hooks/refs': 'off',
      'react-hooks/purity': 'off',
      'react-hooks/set-state-in-effect': 'off',
      'react-hooks/preserve-manual-memoization': 'off',
      // An effect written `useEffect(() => doThing(), [x])` returns whatever doThing returns, and
      // React calls that as the cleanup. Persisted store setters return a Promise on iOS (async
      // storage) and nothing on web, so this shape crashed every onboarding step on phones only.
      // The package index pulls every icon and every font weight into the bundle.
      'no-restricted-imports': [
        'error',
        {
          paths: [
            { name: 'lucide-react-native', message: "Import icons from '@/components/ui/icons' (and add new ones there), so only the icons in use ship." },
            { name: '@expo-google-fonts/geist', message: "Import one weight: '@expo-google-fonts/geist/400Regular'." },
            { name: '@expo-google-fonts/geist-mono', message: "Import one weight: '@expo-google-fonts/geist-mono/400Regular'." },
          ],
        },
      ],
      'no-restricted-syntax': [
        'error',
        {
          selector:
            "CallExpression[callee.name=/^use(Layout|Insertion|Focus)?Effect$/] > ArrowFunctionExpression:first-child[body.type!='BlockStatement'][body.type!='ArrowFunctionExpression']",
          message: 'Give the effect a { block } body: an expression body returns its value, which React runs as the cleanup. (Returning a cleanup arrow, `() => () => stop()`, is fine.)',
        },
        {
          selector: "CallExpression[callee.name=/^use(Layout|Insertion|Focus)?Effect$/] > ArrowFunctionExpression:first-child[async=true]",
          message: 'An async effect returns a Promise, which React runs as the cleanup. Call an async function inside it instead.',
        },
      ],
    },
  },
  {
    // The one place the icon type comes from the package itself (a type, so nothing is bundled).
    files: ['src/components/ui/icons.ts'],
    rules: { 'no-restricted-imports': 'off' },
  },
  {
    files: ['src/services/ai/schemas.ts'],
    // zod pattern: a schema const and its inferred type share one name.
    rules: { '@typescript-eslint/no-redeclare': 'off' },
  },
]);
