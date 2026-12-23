import js from '@eslint/js';
import tseslint from 'typescript-eslint';

export default tseslint.config(
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    files: ['public/**/*.js'],
    languageOptions: {
      globals: {
        AbortController: 'readonly',
        clearInterval: 'readonly',
        document: 'readonly',
        fetch: 'readonly',
        location: 'readonly',
        Promise: 'readonly',
        sessionStorage: 'readonly',
        setInterval: 'readonly',
        TextDecoder: 'readonly',
        URLSearchParams: 'readonly',
      },
    },
  },
  {
    files: ['load/**/*.mjs'],
    languageOptions: {
      globals: {
        console: 'readonly',
        fetch: 'readonly',
        process: 'readonly',
        setTimeout: 'readonly',
      },
    },
  },
  {
    ignores: [
      'node_modules/**',
      'dist/**',
      'coverage/**',
      'dev-set/**',
      'eval.mjs',
    ],
  }
);
