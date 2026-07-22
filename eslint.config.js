import js from '@eslint/js'
import globals from 'globals'
import reactHooks from 'eslint-plugin-react-hooks'
import reactRefresh from 'eslint-plugin-react-refresh'
import tseslint from 'typescript-eslint'
import { defineConfig, globalIgnores } from 'eslint/config'

export default defineConfig([
  globalIgnores(['dist']),
  {
    files: ['**/*.{ts,tsx}'],
    extends: [
      js.configs.recommended,
      tseslint.configs.recommended,
      reactHooks.configs.flat.recommended,
      reactRefresh.configs.vite,
    ],
    languageOptions: {
      ecmaVersion: 2020,
      globals: globals.browser,
    },
  },
  {
    files: ['apps/web/src/**/*.{ts,tsx}'],
    rules: {
      'react-refresh/only-export-components': ['error', { allowConstantExport: true }],
    },
  },
  {
    files: ['apps/web/src/components/ui/**/*.{ts,tsx}'],
    rules: {
      'react-refresh/only-export-components': 'off',
    },
  },
  {
    files: [
      'apps/web/src/components/pages/agents/AgentGrid.tsx',
      'apps/web/src/components/pages/inbox/AiSuggestionCard.tsx',
      'apps/web/src/components/pages/products/ValueGeneratorModal.tsx',
      'apps/web/src/components/shared/useCountUp.ts',
      'apps/web/src/pages/Login.tsx',
    ],
    rules: {
      'react-hooks/set-state-in-effect': 'off',
    },
  },
  {
    files: ['apps/web/src/components/ui/sidebar.tsx'],
    rules: {
      'react-hooks/purity': 'off',
    },
  },
  {
    files: [
      'apps/web/src/components/pages/inbox/AiSuggestionCard.tsx',
      'apps/web/src/components/pages/leads/ImportCsvDialog.tsx',
      'apps/web/src/components/shared/ScoreBar.tsx',
    ],
    rules: {
      'react-refresh/only-export-components': 'off',
    },
  },
])
