import svelte from 'eslint-plugin-svelte';
import tseslint from 'typescript-eslint';

import svelteConfig from './svelte.config.js';

export default tseslint.config(
  {
    ignores: [
      '.svelte-kit/',
      'build/',
      'cypress/artifacts/',
      'src/lib/api/generated/',
    ],
  },
  ...tseslint.configs.recommended,
  ...svelte.configs.recommended,
  ...svelte.configs.prettier,
  {
    files: ['**/*.svelte', '**/*.svelte.js', '**/*.svelte.ts'],
    languageOptions: {
      parserOptions: {
        parser: tseslint.parser,
        svelteConfig,
      },
    },
  },
  {
    // A number or a date in the browser's own language stands beside others
    // that are British: src/lib/words/figures.ts writes them all.
    files: ['src/**/*.ts', 'src/**/*.svelte'],
    ignores: ['src/lib/words/figures.ts', '**/*.test.ts'],
    rules: {
      'no-restricted-syntax': [
        'error',
        {
          selector: "CallExpression[callee.property.name='toLocaleString']",
          message: "Write a number with figure() from '$lib/words/figures'.",
        },
        {
          selector:
            ':matches(NewExpression[callee.property.name=/^(DateTimeFormat|NumberFormat)$/], CallExpression[callee.property.name=/^toLocale(Date|Time)String$/]) > .arguments:first-child:not(Identifier[name="LANGUAGE"], Literal[value="en-CA"])',
          message: "Give it LANGUAGE from '$lib/words/figures' first.",
        },
      ],
    },
  },
);
