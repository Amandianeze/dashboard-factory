import js from '@eslint/js';
import reactHooks from 'eslint-plugin-react-hooks';
import globals from 'globals';
import tseslint from 'typescript-eslint';

export default tseslint.config(
  {
    ignores: [
      'dist',
      'storybook-static',
      'node_modules',
      'playwright-report',
      'test-results',
      'dashboards/*.json',
    ],
  },
  // No `eslint-disable` comments: they are inert and warn, and `pnpm run lint` fails on warnings.
  // Fix the code; a rule that is wrong for a whole folder is turned off here, under `files`.
  { linterOptions: { noInlineConfig: true } },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    files: ['**/*.{ts,tsx}'],
    plugins: { 'react-hooks': reactHooks },
    languageOptions: { globals: { ...globals.browser, ...globals.node } },
    rules: {
      'react-hooks/rules-of-hooks': 'error',
      'react-hooks/exhaustive-deps': 'warn',
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_' }],
    },
  },
  {
    // A component that must attach d3-zoom or d3-brush to a ref is the one case for `select`: list
    // its file in `ignores` here, with the reason.
    files: ['src/**/*.{ts,tsx}'],
    ignores: [],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          paths: [
            {
              name: 'd3',
              importNames: [
                'select',
                'selectAll',
                'selection',
                'create',
                'transition',
                'axisTop',
                'axisRight',
                'axisBottom',
                'axisLeft',
              ],
              message:
                'React renders the SVG; D3 only computes. Draw the marks as JSX from d3 scales, shapes and formats (see src/components/d3/RankedBars.tsx).',
            },
          ],
          patterns: [
            {
              group: ['d3-selection', 'd3-transition', 'd3-axis'],
              message:
                'React renders the SVG; D3 only computes. Draw the marks as JSX from d3 scales, shapes and formats (see src/components/d3/RankedBars.tsx).',
            },
          ],
        },
      ],
      'no-restricted-syntax': [
        'error',
        {
          selector:
            'ImportDeclaration[source.value=/^d3(-.*)?$/] > :matches(ImportNamespaceSpecifier, ImportDefaultSpecifier)',
          message:
            "Import the d3 functions you use by name (import { scaleLinear } from 'd3'); a namespace import hides d3.select behind a property access.",
        },
      ],
    },
  },
  {
    files: ['scripts/**/*.ts'],
    rules: {
      'no-restricted-syntax': [
        'error',
        {
          selector: "CallExpression[callee.object.name='process'][callee.property.name='cwd']",
          message:
            "Scripts must not depend on the working directory: import { ROOT } from 'scripts/lib/root' and join paths onto it.",
        },
      ],
    },
  },
  {
    files: ['**/*.{js,mjs}'],
    languageOptions: { globals: globals.node },
  },
);
