# React + TypeScript + Vite

This template provides a minimal setup to get React working in Vite with HMR and some ESLint rules.

Currently, two official plugins are available:

- [@vitejs/plugin-react](https://github.com/vitejs/vite-plugin-react/blob/main/packages/plugin-react) uses [Babel](https://babeljs.io/) (or [oxc](https://oxc.rs) when used in [rolldown-vite](https://vite.dev/guide/rolldown)) for Fast Refresh
- [@vitejs/plugin-react-swc](https://github.com/vitejs/vite-plugin-react/blob/main/packages/plugin-react-swc) uses [SWC](https://swc.rs/) for Fast Refresh

## React Compiler

The React Compiler is not enabled on this template because of its impact on dev & build performances. To add it, see [this documentation](https://react.dev/learn/react-compiler/installation).

## Expanding the ESLint configuration

If you are developing a production application, we recommend updating the configuration to enable type-aware lint rules:

```js
export default defineConfig([
  globalIgnores(['dist']),
  {
    files: ['**/*.{ts,tsx}'],
    extends: [
      // Other configs...

      // Remove tseslint.configs.recommended and replace with this
      tseslint.configs.recommendedTypeChecked,
      // Alternatively, use this for stricter rules
      tseslint.configs.strictTypeChecked,
      // Optionally, add this for stylistic rules
      tseslint.configs.stylisticTypeChecked,

      // Other configs...
    ],
    languageOptions: {
      parserOptions: {
        project: ['./tsconfig.node.json', './tsconfig.app.json'],
        tsconfigRootDir: import.meta.dirname,
      },
      // other options...
    },
  },
])
```

You can also install [eslint-plugin-react-x](https://github.com/Rel1cx/eslint-react/tree/main/packages/plugins/eslint-plugin-react-x) and [eslint-plugin-react-dom](https://github.com/Rel1cx/eslint-react/tree/main/packages/plugins/eslint-plugin-react-dom) for React-specific lint rules:

```js
// eslint.config.js
import reactX from 'eslint-plugin-react-x'
import reactDom from 'eslint-plugin-react-dom'

export default defineConfig([
  globalIgnores(['dist']),
  {
    files: ['**/*.{ts,tsx}'],
    extends: [
      // Other configs...
      // Enable lint rules for React
      reactX.configs['recommended-typescript'],
      // Enable lint rules for React DOM
      reactDom.configs.recommended,
    ],
    languageOptions: {
      parserOptions: {
        project: ['./tsconfig.node.json', './tsconfig.app.json'],
        tsconfigRootDir: import.meta.dirname,
      },
      // other options...
    },
  },
])
```

## Phase 1 backend verification

The backend acceptance gate requires Node 24 and npm 11 plus a running Docker daemon. Testcontainers pulls PostgreSQL 16, Redis 7, and MinIO images as needed.

```bash
export PATH=/opt/homebrew/opt/node@24/bin:$PATH
npm run verify:runtime
npm run verify:phase-one
```

`verify:phase-one` runs all backend gates serially and stops at the first failure.
`verify:phase-one:production` runs immediately after a successful `build`, so
it always consumes fresh compiled subjects; use the one-command gate instead
of invoking the production check first.

The final clean-diff gate is read-only. It rejects tracked, staged, and
untracked non-ignored changes, while leaving ignored `dist`, generated Prisma,
and TypeScript build artifacts alone. For final handoff, separately confirm a
clean worktree:

```bash
git status --short
```

For focused debugging of the slow Docker-backed boundaries, run:

```bash
npm run test:integration --workspace @aivoya/database
npm run test:integration --workspace @aivoya/api
npm run test:integration --workspace @aivoya/worker
npm run test:integration --workspace @aivoya/provider-sdk -- --run src/storage/s3-object-storage-provider.integration.test.ts
```

## LinkedIn 集成

- `LINKEDIN_PROVIDER=live` — without this the platform serves demo data
- `LINKEDIN_SIDECAR_URL=http://127.0.0.1:8100`
- `LINKEDIN_SYNC_INTERVAL_SECONDS=300` — Unibox sync interval
- `DATABASE_URL` — required for account persistence and Unibox sync

See [linkedin-sidecar/README.md](linkedin-sidecar/README.md) for sidecar setup and warnings.
