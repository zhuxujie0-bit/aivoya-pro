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

The backend acceptance gate requires Node 26 and npm 11 plus a running Docker daemon. Testcontainers pulls PostgreSQL 16, Redis 7, and MinIO images as needed.

Local Compose uses one `pgvector/pgvector:pg16` PostgreSQL service with two isolated databases: `aivoya` for canonical business data and `hindsight` for Agent Memory. Start the memory profile with `docker compose --profile memory up -d`; a fresh PostgreSQL volume creates the Hindsight role, database, and `vector` extension automatically. Initialization files run only when the PostgreSQL data directory is first created. If an existing `hindsight-postgres-data` volume contains memory data, export it with `pg_dump` and restore it into the shared `hindsight` database before removing the old volume.

```bash
nvm install  # reads .nvmrc; alternatively select Node 26 in your version manager
nvm use
scripts/use-node26 npm run verify:runtime
scripts/use-node26 npm run verify:phase-one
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

## AIVO 媒体集成

Canonical worker 的 `FACTORY_TOUR` 通过 AIVO public media API 的 `storyboard` video job 生成；legacy Web 的海报/图片 adapter 仍由 `AIVO_MEDIA_PROVIDER` 控制，两者不是同一执行路径。

- `AIVO_MEDIA_PROVIDER=mock`（默认）— 仅控制 legacy Web 海报/图片 adapter
- `AIVO_API_BASE_URL=https://aivo.szyqai.com` — AIVO 服务地址
- `AIVO_SERVICE_TOKEN=` — AIVO 服务令牌，仅服务端持有，绝不暴露给浏览器
- `S3_PUBLIC_ENDPOINT=https://media.example.com` — Aivo 可访问的对象存储 public HTTPS endpoint
- `AIVO_PUBLIC_MEDIA_INPUT_HOSTS=media.example.com` — Aivoya 对签名源图 URL 的 host allowlist；Aivo 服务端必须配置相同 host
- `AIVO_PUBLIC_MEDIA_OUTPUT_HOSTS=fal.media` — Aivoya 下载结果时采用精确 host allowlist，并在 DNS 校验后固定连接地址

`FACTORY_TOUR` 缺少 URL/token/public storage/allowlist、输入不是两张受支持图片、provider 失败或 MP4 校验失败时均 fail closed，不回退到 fixture。`DIGITAL_HUMAN` 仍只回放 accepted build-v2 fixture。
