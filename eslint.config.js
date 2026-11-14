import eslint from '@eslint/js';
import tseslint from 'typescript-eslint';

export default tseslint.config(
  eslint.configs.recommended,
  ...tseslint.configs.recommended,
  {
    files: ['src/**/*.ts', 'tests/**/*.ts', 'plugin/**/*.ts', 'plugin/**/*.tsx'],
    rules: {
      '@typescript-eslint/no-unused-vars': [
        'error',
        { argsIgnorePattern: '^_', ignoreRestSiblings: true },
      ],
      '@typescript-eslint/no-explicit-any': 'error',
      '@typescript-eslint/explicit-function-return-type': 'off',
      '@typescript-eslint/no-non-null-assertion': 'off',
      'no-console': ['warn', { allow: ['warn', 'error'] }],
      eqeqeq: ['error', 'always'],
      'no-var': 'error',
      'prefer-const': 'error',
    },
  },
  {
    // The mod runs in Claude Code's hooks engine: JSX compiles to its h and Fragment.
    files: ['plugin/**/*.ts', 'plugin/**/*.tsx'],
    languageOptions: { globals: { h: 'readonly', Fragment: 'readonly' } },
  },
  {
    ignores: [
      'dist/',
      'node_modules/',
      '*.config.*',
      'bench/',
      'tests/fixtures/',
      'plugin/.claude-plugin/types/',
    ],
  },
);
