# Aivoya Phase 0A Workspace & Runtime Implementation Plan

> 运行时更新（2026-09-08）：项目现用 Node 26，执行以根 AGENTS.md、.nvmrc 和 docs/node-runtime.md 为准。下文 Node24 为历史记录；旧 use-node24 入口已转发到26，不要按旧 PATH 强制切回24。

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build the reproducible Node/npm workspace, preserve the existing Aivoya Web behavior on port 3344, and provide the minimum shared packages, API, Worker, Prisma, and local dependency runtime that later Phase 0 plans can extend.

**Architecture:** The repository becomes one npm-workspaces monorepo with a single lockfile and explicit package boundaries. The existing Vite application moves unchanged to `apps/web`; `apps/api` is a NestJS Express process on 3355; `apps/worker` is a plain TypeScript process; browser-safe contracts/config/client code and server-only database code live in focused packages. PostgreSQL, Redis, MinIO, and Mailpit run as loopback-only local dependencies through Docker Compose.

**Tech Stack:** Node.js 24 LTS, npm 11, TypeScript 5.9, npm workspaces, Vite 7, React 19, NestJS 11 Express, Zod 4, Vitest, Prisma 7 with `@prisma/adapter-pg`, PostgreSQL 16, Redis 7, MinIO, Mailpit, Docker Compose.

## Global Constraints

- Repository runtime is Node.js `>=24 <25`; npm is `>=11 <12`; CI and reproducible builds use Node 24.
- The repository has exactly one root `package-lock.json`; workspace directories must not contain lockfiles.
- Workspace package names are exactly `@aivoya/contracts`, `@aivoya/config`, `@aivoya/observability`, `@aivoya/provider-sdk`, `@aivoya/database`, `@aivoya/api-client`, `@aivoya/web`, `@aivoya/api`, and `@aivoya/worker`.
- Workspace declaration order is contracts, config, observability, provider-sdk, database, api-client, web, api, worker.
- Root scripts include `dev`, `dev:web`, `dev:api`, `dev:worker`, `dev:all`, `build`, `lint`, `typecheck`, `test`, `test:integration`, `check`, `db:generate`, `db:migrate`, `db:deploy`, `db:validate`, `infra:up`, `infra:down`, and `infra:wait`.
- Node packages are ESM with `module` and `moduleResolution` set to `NodeNext`, target ES2023; Web uses ESNext and bundler resolution.
- Workspace imports use package names and public exports; no package imports another workspace's `src` path.
- Web remains on strict port 3344 with `base: './'`, plugin order `inspectAttr()`, `react()`, `viteSingleFile()`, HashRouter routes, styles, assets, and single-HTML build behavior unchanged.
- API uses NestJS Express on strict port 3355; global API prefix is `/api/v1`, excluding exact health routes `/health/live` and `/health/ready`.
- Worker is a plain TypeScript process and must not import NestJS application modules.
- `@aivoya/contracts` remains browser-safe and exports no Node, Prisma, database, or secret-bearing code.
- `@aivoya/database` is server-only, owns Prisma generation, and is the only package that constructs Prisma clients.
- Docker Compose binds every published port to `127.0.0.1`; local credentials are invalid examples and are never production defaults.
- Existing page Mock data may remain in Phase 0A, but new backend calls may not silently fall back to Mock success.

---

## File responsibility map

| Path | Responsibility |
|---|---|
| `.nvmrc`, `.npmrc`, `scripts/verify-runtime.mjs` | Enforce Node 24/npm 11 before dependency installation. |
| `package.json`, `package-lock.json`, `tsconfig.base.json` | Root workspace ordering, shared toolchain, orchestration, and the single dependency lock. |
| `apps/web/**` | Existing Vite/React application moved without runtime or visual behavior changes. |
| `packages/contracts/**` | Browser-safe Zod DTOs and shared service/health types. |
| `packages/config/**` | Strict server environment parsing with service-specific default ports. |
| `packages/api-client/**` | Fetch transport, Zod response validation, API errors, and idempotency header wiring. |
| `packages/database/**`, `prisma.config.ts` | Prisma 7 schema, generated client, PostgreSQL adapter, probe, and disconnect helpers. |
| `apps/api/**` | NestJS process, 3355 bootstrap, exact public health routes, and `/api/v1` prefix. |
| `apps/worker/**` | Plain TypeScript lifecycle shell with injected database and Redis probes. |
| `docker-compose.yml`, `.env.example`, `infra/minio/init.sh` | Loopback-only PostgreSQL, Redis, MinIO, Mailpit and idempotent private bucket creation. |
| `scripts/wait-for-infra.mjs` | Bounded readiness polling used by developers and CI. |

### Task 1: Enforce the Node 24 and npm 11 runtime baseline

**Files:**
- Create: `.nvmrc`
- Create: `.npmrc`
- Create: `scripts/verify-runtime.mjs`
- Create: `scripts/verify-runtime.test.mjs`
- Modify: `package.json`
- Modify: `.gitignore`

**Interfaces:**
- Consumes: `process.versions.node` and `npm_config_user_agent` supplied by npm.
- Produces: `parseMajor(version: string): number`, `assertSupportedRuntime(input: { nodeVersion: string; npmUserAgent: string }): void`, and root command `npm run verify:runtime`.

- [ ] **Step 1: Add a failing runtime-policy test**

Create `scripts/verify-runtime.test.mjs`:

```js
import assert from 'node:assert/strict'
import test from 'node:test'
import { assertSupportedRuntime, parseMajor } from './verify-runtime.mjs'

test('parseMajor reads a semantic-version major', () => {
  assert.equal(parseMajor('24.4.1'), 24)
})

test('Node 24 and npm 11 are accepted', () => {
  assert.doesNotThrow(() =>
    assertSupportedRuntime({
      nodeVersion: '24.4.1',
      npmUserAgent: 'npm/11.5.2 node/v24.4.1 darwin arm64',
    }),
  )
})

test('Node 23, Node 25, and npm 10 are rejected', () => {
  assert.throws(
    () => assertSupportedRuntime({ nodeVersion: '23.11.0', npmUserAgent: 'npm/11.5.2 node/v23.11.0' }),
    /Node.js 24/,
  )
  assert.throws(
    () => assertSupportedRuntime({ nodeVersion: '25.0.0', npmUserAgent: 'npm/11.5.2 node/v25.0.0' }),
    /Node.js 24/,
  )
  assert.throws(
    () => assertSupportedRuntime({ nodeVersion: '24.4.1', npmUserAgent: 'npm/10.9.0 node/v24.4.1' }),
    /npm 11/,
  )
})
```

- [ ] **Step 2: Run the policy test and verify the missing module failure**

Run: `node --test scripts/verify-runtime.test.mjs`

Expected: FAIL with `ERR_MODULE_NOT_FOUND` for `scripts/verify-runtime.mjs`.

- [ ] **Step 3: Implement the runtime guard and declarations**

Create `.nvmrc`:

```text
24
```

Create `.npmrc`:

```ini
engine-strict=true
fund=false
audit=false
```

Create `scripts/verify-runtime.mjs`:

```js
import { fileURLToPath } from 'node:url'

export function parseMajor(version) {
  const major = Number.parseInt(version.replace(/^v/, '').split('.')[0] ?? '', 10)
  if (!Number.isInteger(major)) throw new Error(`Invalid runtime version: ${version}`)
  return major
}

export function assertSupportedRuntime({ nodeVersion, npmUserAgent }) {
  if (parseMajor(nodeVersion) !== 24) {
    throw new Error(`Aivoya requires Node.js 24 LTS; received ${nodeVersion}`)
  }
  const npmVersion = /(?:^|\s)npm\/(\d+(?:\.\d+)*)/.exec(npmUserAgent)?.[1]
  if (!npmVersion || parseMajor(npmVersion) !== 11) {
    throw new Error(`Aivoya requires npm 11; received ${npmVersion ?? 'unknown'}`)
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  assertSupportedRuntime({
    nodeVersion: process.versions.node,
    npmUserAgent: process.env.npm_config_user_agent ?? '',
  })
  process.stdout.write('Runtime OK: Node 24 / npm 11\n')
}
```

Add these fields to the existing root `package.json` without moving frontend dependencies yet:

```json
{
  "packageManager": "npm@11.17.0",
  "engines": {
    "node": ">=24 <25",
    "npm": ">=11 <12"
  },
  "scripts": {
    "verify:runtime": "node scripts/verify-runtime.mjs",
    "preinstall": "npm run verify:runtime",
    "test:runtime": "node --test scripts/verify-runtime.test.mjs"
  }
}
```

Preserve the existing `dev`, `build`, `lint`, and `preview` scripts in this step. Append to `.gitignore`:

```gitignore
.env
.env.*
!.env.example
*.local
coverage
*.tsbuildinfo
apps/*/package-lock.json
packages/*/package-lock.json
```

- [ ] **Step 4: Verify the guard under Node 24/npm 11**

Run: `nvm use 24 && npm run test:runtime && npm run verify:runtime`

Expected: three Node tests pass and stdout ends with `Runtime OK: Node 24 / npm 11`.

- [ ] **Step 5: Commit the runtime policy**

```bash
git add .nvmrc .npmrc .gitignore package.json scripts/verify-runtime.mjs scripts/verify-runtime.test.mjs
git commit -m "build: pin Node 24 and npm 11"
```

### Task 2: Convert the repository to npm workspaces and move Web without behavior changes

**Files:**
- Create: `scripts/verify-web-contract.mjs`
- Create: `scripts/verify-web-contract.test.mjs`
- Create: `tsconfig.base.json`
- Create: `apps/web/package.json`
- Modify: `package.json`
- Modify: `package-lock.json`
- Move: `index.html` → `apps/web/index.html`
- Move: `src/**` → `apps/web/src/**`
- Move: `public/**` → `apps/web/public/**`
- Move: `vite.config.ts` → `apps/web/vite.config.ts`
- Move: `tsconfig.json` → `apps/web/tsconfig.json`
- Move: `tsconfig.app.json` → `apps/web/tsconfig.app.json`
- Move: `tsconfig.node.json` → `apps/web/tsconfig.node.json`
- Move: `postcss.config.js` → `apps/web/postcss.config.js`
- Move: `tailwind.config.js` → `apps/web/tailwind.config.js`
- Move: `components.json` → `apps/web/components.json`
- Move: `info.md` → `apps/web/info.md`

**Interfaces:**
- Consumes: the existing React source tree and current root dependency set.
- Produces: workspace `@aivoya/web`; root orchestration scripts listed in Global Constraints; Web commands `dev`, `build`, `lint`, `typecheck`, and `preview`; `verifyWebContract(root: string): Promise<string[]>`.

- [ ] **Step 1: Write the failing Web migration contract test**

Create `scripts/verify-web-contract.test.mjs`:

```js
import assert from 'node:assert/strict'
import test from 'node:test'
import { verifyWebContract } from './verify-web-contract.mjs'

test('migrated Web preserves Aivoya runtime invariants', async () => {
  const errors = await verifyWebContract(process.cwd())
  assert.deepEqual(errors, [])
})
```

Create `scripts/verify-web-contract.mjs`:

```js
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

async function text(root, relativePath) {
  return readFile(path.join(root, relativePath), 'utf8')
}

export async function verifyWebContract(root) {
  const errors = []
  const files = await Promise.all([
    text(root, 'apps/web/vite.config.ts'),
    text(root, 'apps/web/src/main.tsx'),
    text(root, 'apps/web/src/App.tsx'),
    text(root, 'apps/web/package.json'),
  ]).catch(() => null)
  if (!files) return ['apps/web is incomplete']

  const [viteConfig, main, app, manifest] = files
  if (!viteConfig.includes("base: './'")) errors.push("Vite base must remain './'")
  if (!viteConfig.includes('plugins: [inspectAttr(), react(), viteSingleFile()]')) errors.push('Vite plugin order changed')
  if (!viteConfig.includes('port: 3344')) errors.push('Web port must be 3344')
  if (!viteConfig.includes('strictPort: true')) errors.push('Web strictPort must be enabled')
  if (!main.includes('<HashRouter>')) errors.push('HashRouter is missing')
  for (const route of ['products', 'content', 'search', 'leads', 'campaigns', 'inbox', 'analytics', 'agents', 'settings']) {
    if (!app.includes(`path="${route}`)) errors.push(`Missing route ${route}`)
  }
  if (JSON.parse(manifest).name !== '@aivoya/web') errors.push('Web workspace name is incorrect')
  return errors
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const errors = await verifyWebContract(process.cwd())
  if (errors.length) throw new Error(errors.join('\n'))
  process.stdout.write('Web migration contract OK\n')
}
```

- [ ] **Step 2: Run the contract test before the move**

Run: `node --test scripts/verify-web-contract.test.mjs`

Expected: FAIL because `apps/web` is incomplete.

- [ ] **Step 3: Move the frontend with Git history and create its workspace manifest**

Run:

```bash
mkdir -p apps/web
git mv index.html src public vite.config.ts tsconfig.json tsconfig.app.json tsconfig.node.json postcss.config.js tailwind.config.js components.json info.md apps/web/
```

Create `apps/web/package.json` by moving every existing frontend dependency and dev dependency from the old root manifest, changing only the package metadata and scripts:

```json
{
  "name": "@aivoya/web",
  "private": true,
  "version": "0.0.0",
  "type": "module",
  "scripts": {
    "dev": "vite --host 127.0.0.1",
    "build": "tsc -b && vite build",
    "lint": "eslint .",
    "typecheck": "tsc -b --pretty false",
    "preview": "vite preview --host 127.0.0.1"
  },
  "dependencies": {
    "@hookform/resolvers": "^5.2.2",
    "@radix-ui/react-accordion": "^1.2.12",
    "@radix-ui/react-alert-dialog": "^1.1.15",
    "@radix-ui/react-aspect-ratio": "^1.1.8",
    "@radix-ui/react-avatar": "^1.1.11",
    "@radix-ui/react-checkbox": "^1.3.3",
    "@radix-ui/react-collapsible": "^1.1.12",
    "@radix-ui/react-context-menu": "^2.2.16",
    "@radix-ui/react-dialog": "^1.1.15",
    "@radix-ui/react-dropdown-menu": "^2.1.16",
    "@radix-ui/react-hover-card": "^1.1.15",
    "@radix-ui/react-label": "^2.1.8",
    "@radix-ui/react-menubar": "^1.1.16",
    "@radix-ui/react-navigation-menu": "^1.2.14",
    "@radix-ui/react-popover": "^1.1.15",
    "@radix-ui/react-progress": "^1.1.8",
    "@radix-ui/react-radio-group": "^1.3.8",
    "@radix-ui/react-scroll-area": "^1.2.10",
    "@radix-ui/react-select": "^2.2.6",
    "@radix-ui/react-separator": "^1.1.8",
    "@radix-ui/react-slider": "^1.3.6",
    "@radix-ui/react-slot": "^1.2.4",
    "@radix-ui/react-switch": "^1.2.6",
    "@radix-ui/react-tabs": "^1.1.13",
    "@radix-ui/react-toggle": "^1.1.10",
    "@radix-ui/react-toggle-group": "^1.1.11",
    "@radix-ui/react-tooltip": "^1.2.8",
    "class-variance-authority": "^0.7.1",
    "clsx": "^2.1.1",
    "cmdk": "^1.1.1",
    "date-fns": "^4.1.0",
    "embla-carousel-react": "^8.6.0",
    "framer-motion": "^12.42.2",
    "input-otp": "^1.4.2",
    "lenis": "^1.3.25",
    "lucide-react": "^0.562.0",
    "next-themes": "^0.4.6",
    "react": "^19.2.0",
    "react-day-picker": "^9.13.0",
    "react-dom": "^19.2.0",
    "react-hook-form": "^7.70.0",
    "react-resizable-panels": "^4.2.2",
    "react-router": "^7.6.1",
    "recharts": "^2.15.4",
    "sonner": "^2.0.7",
    "tailwind-merge": "^3.4.0",
    "vaul": "^1.1.2",
    "zod": "^4.3.5"
  },
  "devDependencies": {
    "@types/react": "^19.2.5",
    "@types/react-dom": "^19.2.3",
    "@vitejs/plugin-react": "^5.1.1",
    "autoprefixer": "^10.4.23",
    "plugin-inspect-react-code": "^1.0.3",
    "postcss": "^8.5.6",
    "tailwindcss": "^3.4.19",
    "tailwindcss-animate": "^1.0.7",
    "tw-animate-css": "^1.4.0",
    "vite": "^7.2.4",
    "vite-plugin-singlefile": "^2.3.3"
  }
}
```

In `apps/web/vite.config.ts`, change only the server block and keep `base`, plugins, alias, and comments intact:

```ts
server: {
  host: '127.0.0.1',
  port: 3344,
  strictPort: true,
},
```

Update paths in `apps/web/components.json`:

```json
{
  "tailwind": {
    "config": "tailwind.config.js",
    "css": "src/index.css"
  }
}
```

- [ ] **Step 4: Define the root workspace and shared TypeScript base**

Replace root `package.json` with:

```json
{
  "name": "aivoya",
  "private": true,
  "version": "0.0.0",
  "type": "module",
  "packageManager": "npm@11.17.0",
  "engines": { "node": ">=24 <25", "npm": ">=11 <12" },
  "workspaces": [
    "packages/contracts",
    "packages/config",
    "packages/observability",
    "packages/provider-sdk",
    "packages/database",
    "packages/api-client",
    "apps/web",
    "apps/api",
    "apps/worker"
  ],
  "scripts": {
    "verify:runtime": "node scripts/verify-runtime.mjs",
    "verify:web": "node scripts/verify-web-contract.mjs",
    "preinstall": "npm run verify:runtime",
    "test:runtime": "node --test scripts/verify-runtime.test.mjs",
    "dev": "npm run dev:web",
    "dev:web": "npm run dev --workspace @aivoya/web",
    "dev:api": "npm run dev --workspace @aivoya/api",
    "dev:worker": "npm run dev --workspace @aivoya/worker",
    "dev:all": "concurrently -k -n web,api,worker \"npm:dev:web\" \"npm:dev:api\" \"npm:dev:worker\"",
    "build": "npm run db:generate && npm run build --workspaces --if-present",
    "lint": "npm run lint --workspaces --if-present",
    "typecheck": "npm run typecheck --workspaces --if-present",
    "test": "npm run test:runtime && node --test scripts/verify-web-contract.test.mjs && npm run test --workspaces --if-present",
    "test:integration": "npm run test:integration --workspaces --if-present",
    "check": "npm run verify:runtime && npm run verify:web && npm run lint && npm run typecheck && npm run test && npm run build",
    "db:generate": "npm run db:generate --workspace @aivoya/database --if-present",
    "db:migrate": "npm run db:migrate --workspace @aivoya/database --if-present",
    "db:deploy": "npm run db:deploy --workspace @aivoya/database --if-present",
    "db:validate": "npm run db:validate --workspace @aivoya/database --if-present",
    "infra:up": "docker compose up -d --wait",
    "infra:down": "docker compose down",
    "infra:wait": "node scripts/wait-for-infra.mjs"
  },
  "devDependencies": {
    "@eslint/js": "^9.39.1",
    "@types/node": "^24.10.1",
    "concurrently": "^9.2.1",
    "dotenv": "^17.2.3",
    "eslint": "^9.39.1",
    "eslint-plugin-react-hooks": "^7.0.1",
    "eslint-plugin-react-refresh": "^0.4.24",
    "globals": "^16.5.0",
    "typescript": "~5.9.3",
    "typescript-eslint": "^8.46.4",
    "vitest": "^4.0.18"
  }
}
```

Create `tsconfig.base.json`:

```json
{
  "compilerOptions": {
    "target": "ES2023",
    "lib": ["ES2023"],
    "module": "NodeNext",
    "moduleResolution": "NodeNext",
    "strict": true,
    "noUncheckedIndexedAccess": true,
    "exactOptionalPropertyTypes": true,
    "verbatimModuleSyntax": true,
    "skipLibCheck": true,
    "declaration": true,
    "declarationMap": true,
    "sourceMap": true,
    "resolveJsonModule": true
  }
}
```

Run: `nvm use 24 && npm install`

Expected: npm 11 updates the single root `package-lock.json`; `find apps packages -name package-lock.json` prints nothing.

- [ ] **Step 5: Verify Web contract, typecheck, and single-file build**

Run:

```bash
npm run verify:web
npm run typecheck --workspace @aivoya/web
npm run build --workspace @aivoya/web
node -e "const fs=require('node:fs');const html=fs.readFileSync('apps/web/dist/index.html','utf8');if(!html.includes('<div id=\"root\"></div>')||/<script[^>]+src=[\"']\.\/assets\//.test(html)||/<link[^>]+href=[\"']\.\/assets\//.test(html))process.exit(1);console.log('single-file build OK')"
```

Expected: contract/typecheck/build succeed and stdout ends with `single-file build OK`.

- [ ] **Step 6: Start Web on its fixed port and perform a HashRouter smoke request**

Run in terminal A: `npm run dev`

Expected: Vite reports `http://127.0.0.1:3344/`; a second `npm run dev` exits because strict port 3344 is occupied.

Run in terminal B: `curl -fsS 'http://127.0.0.1:3344/#/products' | grep -F '<div id="root"></div>'`

Expected: the root element is printed. Stop terminal A with Ctrl-C.

- [ ] **Step 7: Commit the workspace and behavior-preserving Web move**

```bash
git add package.json package-lock.json tsconfig.base.json scripts/verify-web-contract.mjs scripts/verify-web-contract.test.mjs apps/web
git commit -m "build: move Aivoya Web into npm workspace"
```

### Task 3: Create browser-safe shared contracts

**Files:**
- Create: `packages/contracts/package.json`
- Create: `packages/contracts/tsconfig.json`
- Create: `packages/contracts/src/health.ts`
- Create: `packages/contracts/src/index.ts`
- Create: `packages/contracts/src/health.test.ts`
- Modify: `package-lock.json`

**Interfaces:**
- Consumes: Zod 4 and the root TypeScript configuration.
- Produces: `ServiceNameSchema`, `ServiceName`, `HealthStateSchema`, `HealthState`, `DependencyHealthSchema`, `DependencyHealth`, `HealthResponseSchema`, and `HealthResponse` from `@aivoya/contracts`.

- [ ] **Step 1: Create package metadata and a failing contract test**

Create `packages/contracts/package.json`:

```json
{
  "name": "@aivoya/contracts",
  "version": "0.0.0",
  "private": true,
  "type": "module",
  "exports": { ".": { "types": "./dist/index.d.ts", "default": "./dist/index.js" } },
  "scripts": {
    "build": "tsc -p tsconfig.json",
    "typecheck": "tsc -p tsconfig.json --noEmit",
    "test": "vitest run",
    "lint": "eslint src"
  },
  "dependencies": { "zod": "^4.3.5" }
}
```

Create `packages/contracts/tsconfig.json`:

```json
{
  "extends": "../../tsconfig.base.json",
  "compilerOptions": { "rootDir": "src", "outDir": "dist" },
  "include": ["src/**/*.ts"],
  "exclude": ["src/**/*.test.ts"]
}
```

Create `packages/contracts/src/health.test.ts`:

```ts
import { describe, expect, it } from 'vitest'
import { HealthResponseSchema } from './health.js'

describe('HealthResponseSchema', () => {
  it('accepts a safe health response', () => {
    expect(HealthResponseSchema.parse({
      status: 'ok',
      dependencies: [{ name: 'postgresql', status: 'ok', latencyMs: 4 }],
    }).status).toBe('ok')
  })

  it('rejects addresses, credentials, and stack fields', () => {
    expect(() => HealthResponseSchema.parse({
      status: 'ok',
      databaseUrl: 'postgresql://secret',
    })).toThrow()
  })
})
```

- [ ] **Step 2: Run the contract test and verify the missing schema failure**

Run: `npm install && npm test --workspace @aivoya/contracts`

Expected: FAIL because `src/health.ts` does not exist.

- [ ] **Step 3: Implement strict, browser-safe health contracts**

Create `packages/contracts/src/health.ts`:

```ts
import { z } from 'zod'

export const ServiceNameSchema = z.enum(['api', 'worker'])
export type ServiceName = z.infer<typeof ServiceNameSchema>

export const HealthStateSchema = z.enum(['ok', 'degraded', 'unavailable'])
export type HealthState = z.infer<typeof HealthStateSchema>

export const DependencyHealthSchema = z.object({
  name: z.string().min(1),
  status: z.enum(['ok', 'unavailable']),
  latencyMs: z.number().int().nonnegative(),
}).strict()
export type DependencyHealth = z.infer<typeof DependencyHealthSchema>

export const HealthResponseSchema = z.object({
  status: HealthStateSchema,
  dependencies: z.array(DependencyHealthSchema).optional(),
}).strict()
export type HealthResponse = z.infer<typeof HealthResponseSchema>
```

Create `packages/contracts/src/index.ts`:

```ts
export * from './health.js'
```

- [ ] **Step 4: Run tests, typecheck, and verify browser safety**

Run:

```bash
npm test --workspace @aivoya/contracts
npm run typecheck --workspace @aivoya/contracts
npm run build --workspace @aivoya/contracts
if rg -n "node:|@prisma|process\.env" packages/contracts/src; then exit 1; else echo "contracts browser-safe"; fi
```

Expected: two tests pass, typecheck/build succeed, and stdout ends with `contracts browser-safe`.

- [ ] **Step 5: Commit the contracts package**

```bash
git add packages/contracts package-lock.json
git commit -m "feat: add browser-safe shared contracts"
```

### Task 4: Create strict shared server configuration

**Files:**
- Create: `packages/config/package.json`
- Create: `packages/config/tsconfig.json`
- Create: `packages/config/src/node-config.ts`
- Create: `packages/config/src/index.ts`
- Create: `packages/config/src/node-config.test.ts`
- Modify: `package-lock.json`

**Interfaces:**
- Consumes: `ServiceName` from `@aivoya/contracts` and a caller-supplied `NodeJS.ProcessEnv`.
- Produces: `AppEnvironment`, `NodeConfig`, and `loadNodeConfig(env: NodeJS.ProcessEnv, serviceName: ServiceName): NodeConfig` from `@aivoya/config`.

- [ ] **Step 1: Create package metadata and failing configuration tests**

Create `packages/config/package.json`:

```json
{
  "name": "@aivoya/config",
  "version": "0.0.0",
  "private": true,
  "type": "module",
  "exports": { ".": { "types": "./dist/index.d.ts", "default": "./dist/index.js" } },
  "scripts": {
    "build": "tsc -p tsconfig.json",
    "typecheck": "tsc -p tsconfig.json --noEmit",
    "test": "vitest run",
    "lint": "eslint src"
  },
  "dependencies": {
    "@aivoya/contracts": "0.0.0",
    "zod": "^4.3.5"
  }
}
```

Create `packages/config/tsconfig.json`:

```json
{
  "extends": "../../tsconfig.base.json",
  "compilerOptions": { "rootDir": "src", "outDir": "dist", "types": ["node"] },
  "include": ["src/**/*.ts"],
  "exclude": ["src/**/*.test.ts"]
}
```

Create `packages/config/src/node-config.test.ts`:

```ts
import { describe, expect, it } from 'vitest'
import { loadNodeConfig } from './node-config.js'

const base = {
  NODE_ENV: 'development',
  APP_ENV: 'development',
  DATABASE_URL: 'postgresql://aivoya_app:dev-only@127.0.0.1:5432/aivoya',
  REDIS_URL: 'redis://127.0.0.1:6379',
  WEB_ORIGIN: 'http://127.0.0.1:3344',
}

describe('loadNodeConfig', () => {
  it('selects fixed service ports', () => {
    expect(loadNodeConfig(base, 'api').port).toBe(3355)
    expect(loadNodeConfig(base, 'worker').port).toBeUndefined()
  })

  it('refuses an API port other than 3355', () => {
    expect(() => loadNodeConfig({ ...base, PORT: '3344' }, 'api')).toThrow(/3355/)
  })

  it('refuses dangerous production development login', () => {
    expect(() => loadNodeConfig({ ...base, NODE_ENV: 'production', APP_ENV: 'production', DEV_LOGIN_ENABLED: 'true' }, 'api')).toThrow(/DEV_LOGIN_ENABLED/)
  })

  it('provides privacy-safe proxy and Sentry defaults', () => {
    const config = loadNodeConfig(base, 'api')
    expect(config.trustProxy).toBe(false)
    expect(config.sentry).toEqual({ dsn: undefined, environment: 'development', release: '0.0.0', tracesSampleRate: 0 })
  })
})
```

- [ ] **Step 2: Run the tests and verify the missing module failure**

Run: `npm install && npm test --workspace @aivoya/config`

Expected: FAIL because `src/node-config.ts` does not exist.

- [ ] **Step 3: Implement strict configuration parsing**

Create `packages/config/src/node-config.ts`:

```ts
import type { ServiceName } from '@aivoya/contracts'
import { z } from 'zod'

const EnvironmentSchema = z.enum(['development', 'test', 'production'])
export type AppEnvironment = z.infer<typeof EnvironmentSchema>

export interface NodeConfig {
  readonly nodeEnv: AppEnvironment
  readonly appEnv: AppEnvironment
  readonly serviceName: ServiceName
  readonly port: number | undefined
  readonly appVersion: string
  readonly databaseUrl: string
  readonly redisUrl: string
  readonly webOrigin: string
  readonly devLoginEnabled: boolean
  readonly trustProxy: boolean
  readonly logLevel: string
  readonly readinessRedisRequired: boolean
  readonly s3HealthUrl: string | undefined
  readonly mailpitHealthUrl: string | undefined
  readonly sentry: Readonly<{
    dsn: string | undefined
    environment: string
    release: string
    tracesSampleRate: number
  }>
}

const EnvironmentInputSchema = z.object({
  NODE_ENV: EnvironmentSchema.default('development'),
  APP_ENV: EnvironmentSchema.default('development'),
  PORT: z.coerce.number().int().positive().optional(),
  APP_VERSION: z.string().min(1).default('0.0.0'),
  DATABASE_URL: z.string().url(),
  REDIS_URL: z.string().url(),
  WEB_ORIGIN: z.string().url(),
  DEV_LOGIN_ENABLED: z.stringbool().default(false),
  TRUST_PROXY: z.stringbool().default(false),
  LOG_LEVEL: z.enum(['trace', 'debug', 'info', 'warn', 'error', 'fatal']).default('info'),
  SENTRY_DSN: z.string().url().optional(),
  SENTRY_ENVIRONMENT: z.string().min(1).optional(),
  SENTRY_RELEASE: z.string().min(1).optional(),
  SENTRY_TRACES_SAMPLE_RATE: z.coerce.number().min(0).max(1).optional(),
  READINESS_REDIS_REQUIRED: z.stringbool().default(false),
  S3_ENDPOINT: z.string().url().optional(),
  MAILPIT_HEALTH_URL: z.string().url().optional(),
}).passthrough()

export function loadNodeConfig(env: NodeJS.ProcessEnv, serviceName: ServiceName): NodeConfig {
  const parsed = EnvironmentInputSchema.parse(env)
  const port = serviceName === 'api' ? (parsed.PORT ?? 3355) : undefined
  if (serviceName === 'api' && port !== 3355) throw new Error('Aivoya API PORT must be 3355')
  if (parsed.APP_ENV === 'production' && parsed.DEV_LOGIN_ENABLED) {
    throw new Error('DEV_LOGIN_ENABLED must be false in production')
  }
  return {
    nodeEnv: parsed.NODE_ENV,
    appEnv: parsed.APP_ENV,
    serviceName,
    port,
    appVersion: parsed.APP_VERSION,
    databaseUrl: parsed.DATABASE_URL,
    redisUrl: parsed.REDIS_URL,
    webOrigin: parsed.WEB_ORIGIN,
    devLoginEnabled: parsed.DEV_LOGIN_ENABLED,
    trustProxy: parsed.TRUST_PROXY,
    logLevel: parsed.LOG_LEVEL,
    readinessRedisRequired: parsed.READINESS_REDIS_REQUIRED,
    s3HealthUrl: parsed.S3_ENDPOINT ? new URL('/minio/health/live', parsed.S3_ENDPOINT).toString() : undefined,
    mailpitHealthUrl: parsed.MAILPIT_HEALTH_URL,
    sentry: {
      dsn: parsed.SENTRY_DSN,
      environment: parsed.SENTRY_ENVIRONMENT ?? parsed.APP_ENV,
      release: parsed.SENTRY_RELEASE ?? parsed.APP_VERSION,
      tracesSampleRate: parsed.SENTRY_TRACES_SAMPLE_RATE ?? (parsed.APP_ENV === 'production' ? 0.05 : 0),
    },
  }
}
```

Create `packages/config/src/index.ts`:

```ts
export * from './node-config.js'
```

- [ ] **Step 4: Verify configuration behavior**

Run: `npm test --workspace @aivoya/config && npm run typecheck --workspace @aivoya/config && npm run build --workspace @aivoya/config`

Expected: three tests pass and typecheck/build succeed.

- [ ] **Step 5: Commit the configuration package**

```bash
git add packages/config package-lock.json
git commit -m "feat: add strict server configuration"
```

### Task 5: Create the typed API client foundation

**Files:**
- Create: `packages/api-client/package.json`
- Create: `packages/api-client/tsconfig.json`
- Create: `packages/api-client/src/api-error.ts`
- Create: `packages/api-client/src/client.ts`
- Create: `packages/api-client/src/index.ts`
- Create: `packages/api-client/src/client.test.ts`
- Modify: `package-lock.json`

**Interfaces:**
- Consumes: a base URL, injected `fetch`, and a Zod response schema.
- Produces: `ApiError`, `ApiClientOptions`, `RequestOptions`, `ApiClient`, and `createApiClient(options: ApiClientOptions): ApiClient` from `@aivoya/api-client`.
- Produces method signatures `get<T>(path: string, schema: ZodType<T>, options?: RequestOptions): Promise<T>` and `post<T>(path: string, schema: ZodType<T>, options?: RequestOptions): Promise<T>`.

- [ ] **Step 1: Create package metadata and failing transport tests**

Create `packages/api-client/package.json`:

```json
{
  "name": "@aivoya/api-client",
  "version": "0.0.0",
  "private": true,
  "type": "module",
  "exports": { ".": { "types": "./dist/index.d.ts", "default": "./dist/index.js" } },
  "scripts": {
    "build": "tsc -p tsconfig.json",
    "typecheck": "tsc -p tsconfig.json --noEmit",
    "test": "vitest run",
    "lint": "eslint src"
  },
  "dependencies": { "zod": "^4.3.5" }
}
```

Create `packages/api-client/tsconfig.json`:

```json
{
  "extends": "../../tsconfig.base.json",
  "compilerOptions": {
    "rootDir": "src",
    "outDir": "dist",
    "lib": ["ES2023", "DOM", "DOM.Iterable"]
  },
  "include": ["src/**/*.ts"],
  "exclude": ["src/**/*.test.ts"]
}
```

Create `packages/api-client/src/client.test.ts`:

```ts
import { describe, expect, it, vi } from 'vitest'
import { z } from 'zod'
import { ApiError } from './api-error.js'
import { createApiClient } from './client.js'

describe('createApiClient', () => {
  it('sends credentials and an optional idempotency key', async () => {
    const fetchImpl = vi.fn(async () => new Response(JSON.stringify({ id: 'one' }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    }))
    const client = createApiClient({ baseUrl: 'http://127.0.0.1:3355/api/v1', fetchImpl })
    await expect(client.post('/items', z.object({ id: z.string() }), {
      body: { name: 'A' },
      idempotencyKey: 'create-item-one',
    })).resolves.toEqual({ id: 'one' })
    expect(fetchImpl).toHaveBeenCalledWith('http://127.0.0.1:3355/api/v1/items', expect.objectContaining({
      credentials: 'include',
      headers: expect.objectContaining({ 'Idempotency-Key': 'create-item-one' }),
    }))
  })

  it('rejects an invalid successful response', async () => {
    const client = createApiClient({
      baseUrl: 'http://127.0.0.1:3355/api/v1',
      fetchImpl: async () => Response.json({ wrong: true }),
    })
    await expect(client.get('/me', z.object({ id: z.string() }))).rejects.toThrow(/response schema/)
  })

  it('maps a non-success response to ApiError', async () => {
    const client = createApiClient({
      baseUrl: 'http://127.0.0.1:3355/api/v1',
      fetchImpl: async () => Response.json({ code: 'NO_SESSION', message: 'Sign in' }, { status: 401 }),
    })
    await expect(client.get('/me', z.unknown())).rejects.toBeInstanceOf(ApiError)
  })
})
```

- [ ] **Step 2: Run tests and verify the missing client failure**

Run: `npm install && npm test --workspace @aivoya/api-client`

Expected: FAIL because `api-error.ts` and `client.ts` do not exist.

- [ ] **Step 3: Implement the minimal typed fetch client**

Create `packages/api-client/src/api-error.ts`:

```ts
export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message)
    this.name = 'ApiError'
  }
}
```

Create `packages/api-client/src/client.ts`:

```ts
import type { ZodType } from 'zod'
import { ApiError } from './api-error.js'

export interface ApiClientOptions {
  readonly baseUrl: string
  readonly fetchImpl?: typeof fetch
}

export interface RequestOptions {
  readonly body?: unknown
  readonly idempotencyKey?: string
  readonly signal?: AbortSignal
}

export interface ApiClient {
  get<T>(path: string, schema: ZodType<T>, options?: RequestOptions): Promise<T>
  post<T>(path: string, schema: ZodType<T>, options?: RequestOptions): Promise<T>
}

export function createApiClient({ baseUrl, fetchImpl = fetch }: ApiClientOptions): ApiClient {
  const root = baseUrl.replace(/\/$/, '')
  async function request<T>(method: 'GET' | 'POST', path: string, schema: ZodType<T>, options: RequestOptions = {}): Promise<T> {
    const headers: Record<string, string> = { Accept: 'application/json' }
    if (options.body !== undefined) headers['Content-Type'] = 'application/json'
    if (options.idempotencyKey) headers['Idempotency-Key'] = options.idempotencyKey
    const response = await fetchImpl(`${root}/${path.replace(/^\//, '')}`, {
      method,
      credentials: 'include',
      headers,
      ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }),
      ...(options.signal === undefined ? {} : { signal: options.signal }),
    })
    const value: unknown = response.status === 204 ? undefined : await response.json()
    if (!response.ok) {
      const error = value as { code?: string; message?: string }
      throw new ApiError(response.status, error.code ?? 'HTTP_ERROR', error.message ?? `HTTP ${response.status}`)
    }
    const parsed = schema.safeParse(value)
    if (!parsed.success) throw new Error(`API response schema mismatch: ${parsed.error.message}`)
    return parsed.data
  }
  return {
    get: (path, schema, options) => request('GET', path, schema, options),
    post: (path, schema, options) => request('POST', path, schema, options),
  }
}
```

Create `packages/api-client/src/index.ts`:

```ts
export * from './api-error.js'
export * from './client.js'
```

- [ ] **Step 4: Verify the client package**

Run: `npm test --workspace @aivoya/api-client && npm run typecheck --workspace @aivoya/api-client && npm run build --workspace @aivoya/api-client`

Expected: three tests pass and typecheck/build succeed.

- [ ] **Step 5: Commit the API client**

```bash
git add packages/api-client package-lock.json
git commit -m "feat: add typed API client foundation"
```

### Task 5A: Establish observability and provider adapter package boundaries

**Files:**

- Create: `packages/observability/package.json`
- Create: `packages/observability/tsconfig.json`
- Create: `packages/observability/src/index.ts`
- Create: `packages/observability/src/package-boundary.test.ts`
- Create: `packages/provider-sdk/package.json`
- Create: `packages/provider-sdk/tsconfig.json`
- Create: `packages/provider-sdk/src/index.ts`
- Create: `packages/provider-sdk/src/provider-adapter.ts`
- Create: `packages/provider-sdk/src/provider-adapter.test.ts`
- Modify: `package-lock.json`

**Interfaces:**

- Consumes: root TypeScript/Vitest tooling and no application package.
- Produces: buildable `@aivoya/observability` boundary for Phase 0B/0D, plus `ProviderKind`, `ProviderExecutionContext`, `ProviderHealth`, and `ProviderAdapter` from `@aivoya/provider-sdk`.

- [ ] **Step 1: Write failing package-boundary tests**

Create `packages/observability/src/package-boundary.test.ts`:

```ts
import { describe, expect, it } from 'vitest'

describe('@aivoya/observability package boundary', () => {
  it('contains no browser or framework dependency at the package root', async () => {
    expect(await import('./index.js')).toEqual({})
  })
})
```

Create `packages/provider-sdk/src/provider-adapter.test.ts`:

```ts
import { describe, expect, it } from 'vitest'
import type { ProviderAdapter, ProviderExecutionContext } from './provider-adapter.js'

describe('ProviderAdapter', () => {
  it('supports cancellation and safe health metadata without a vendor SDK', async () => {
    const context: ProviderExecutionContext = {
      tenantId: '00000000-0000-4000-8000-000000000001',
      requestId: '00000000-0000-4000-8000-000000000002',
      signal: new AbortController().signal,
    }
    const adapter: ProviderAdapter = {
      key: 'test.search',
      kind: 'search',
      health: async () => ({ ok: true, latencyMs: 1 }),
    }
    expect(await adapter.health(context)).toEqual({ ok: true, latencyMs: 1 })
  })
})
```

- [ ] **Step 2: Run tests and observe missing package metadata and interfaces**

Run:

```bash
npm test --workspace @aivoya/observability
npm test --workspace @aivoya/provider-sdk
```

Expected: FAIL because both workspace packages and `provider-adapter.ts` are absent.

- [ ] **Step 3: Create focused package metadata**

Create `packages/observability/package.json`:

```json
{
  "name": "@aivoya/observability",
  "version": "0.0.0",
  "private": true,
  "type": "module",
  "exports": { ".": { "types": "./dist/index.d.ts", "default": "./dist/index.js" } },
  "scripts": {
    "build": "tsc -p tsconfig.json",
    "typecheck": "tsc -p tsconfig.json --noEmit",
    "test": "vitest run",
    "lint": "eslint src"
  }
}
```

Create `packages/provider-sdk/package.json`:

```json
{
  "name": "@aivoya/provider-sdk",
  "version": "0.0.0",
  "private": true,
  "type": "module",
  "exports": { ".": { "types": "./dist/index.d.ts", "default": "./dist/index.js" } },
  "scripts": {
    "build": "tsc -p tsconfig.json",
    "typecheck": "tsc -p tsconfig.json --noEmit",
    "test": "vitest run",
    "lint": "eslint src"
  }
}
```

Create each `tsconfig.json`:

```json
{
  "extends": "../../tsconfig.base.json",
  "compilerOptions": { "rootDir": "src", "outDir": "dist", "types": ["node"] },
  "include": ["src/**/*.ts"],
  "exclude": ["src/**/*.test.ts"]
}
```

- [ ] **Step 4: Add the provider-neutral interface and empty observability export**

Create `packages/provider-sdk/src/provider-adapter.ts`:

```ts
export type ProviderKind = 'search' | 'email' | 'llm' | 'storage' | 'media'

export interface ProviderExecutionContext {
  readonly tenantId: string
  readonly requestId: string
  readonly signal: AbortSignal
}

export interface ProviderHealth {
  readonly ok: boolean
  readonly latencyMs: number
  readonly errorCode?: string
}

export interface ProviderAdapter {
  readonly key: string
  readonly kind: ProviderKind
  health(context: ProviderExecutionContext): Promise<ProviderHealth>
}
```

Create `packages/provider-sdk/src/index.ts`:

```ts
export * from './provider-adapter.js'
```

Create `packages/observability/src/index.ts`:

```ts
export {}
```

- [ ] **Step 5: Install, verify browser/vendor neutrality, and commit**

Run:

```bash
npm install
npm test --workspace @aivoya/observability
npm test --workspace @aivoya/provider-sdk
npm run typecheck --workspace @aivoya/observability
npm run typecheck --workspace @aivoya/provider-sdk
if rg -n '@aws-sdk|openai|apollo|outscraper|@sentry|@nestjs|react' packages/provider-sdk/src packages/observability/src; then exit 1; else echo 'shared boundaries neutral'; fi
```

Expected: two tests PASS, both typechecks exit 0, and stdout ends with `shared boundaries neutral`.

```bash
git add packages/observability packages/provider-sdk package-lock.json
git commit -m "feat: add observability and provider adapter boundaries"
```

### Task 6: Wire Prisma 7 through the server-only database package

**Files:**
- Create: `prisma.config.ts`
- Create: `packages/database/package.json`
- Create: `packages/database/tsconfig.json`
- Create: `packages/database/prisma/schema.prisma`
- Create: `packages/database/src/client.ts`
- Create: `packages/database/src/index.ts`
- Create: `packages/database/src/client.test.ts`
- Modify: `package-lock.json`

**Interfaces:**
- Consumes: PostgreSQL `DATABASE_URL`; generated `PrismaClient` from the package-local output.
- Produces: exported `PrismaClient`, `DatabaseClient`, `createDatabaseClient(databaseUrl: string): DatabaseClient`, `probeDatabase(client: DatabaseClient): Promise<void>`, and `disconnectDatabase(client: DatabaseClient): Promise<void>` from `@aivoya/database`.

- [ ] **Step 1: Create Prisma metadata, empty schema boundary, and failing helper tests**

Create `packages/database/package.json`:

```json
{
  "name": "@aivoya/database",
  "version": "0.0.0",
  "private": true,
  "type": "module",
  "exports": { ".": { "types": "./dist/index.d.ts", "default": "./dist/index.js" } },
  "scripts": {
    "db:generate": "prisma generate --config ../../prisma.config.ts",
    "db:migrate": "prisma migrate dev --config ../../prisma.config.ts",
    "db:deploy": "prisma migrate deploy --config ../../prisma.config.ts",
    "db:validate": "prisma validate --config ../../prisma.config.ts",
    "build": "npm run db:generate && tsc -p tsconfig.json",
    "typecheck": "npm run db:generate && tsc -p tsconfig.json --noEmit",
    "test": "npm run db:generate && vitest run",
    "test:integration": "vitest run --config vitest.integration.config.ts",
    "lint": "eslint src"
  },
  "dependencies": {
    "@prisma/adapter-pg": "^7.0.0",
    "@prisma/client": "^7.0.0",
    "pg": "^8.16.3"
  },
  "devDependencies": {
    "@types/pg": "^8.15.6",
    "prisma": "^7.0.0"
  }
}
```

Create `packages/database/tsconfig.json`:

```json
{
  "extends": "../../tsconfig.base.json",
  "compilerOptions": { "rootDir": "src", "outDir": "dist", "types": ["node"] },
  "include": ["src/**/*.ts"],
  "exclude": ["src/**/*.test.ts"]
}
```

Create `packages/database/prisma/schema.prisma`:

```prisma
generator client {
  provider = "prisma-client"
  output   = "../src/generated/prisma"
}

datasource db {
  provider = "postgresql"
}
```

Create `prisma.config.ts`:

```ts
import 'dotenv/config'
import { defineConfig, env } from 'prisma/config'

export default defineConfig({
  schema: 'packages/database/prisma/schema.prisma',
  migrations: { path: 'packages/database/prisma/migrations' },
  datasource: { url: env('DATABASE_URL') },
})
```

Create `packages/database/src/client.test.ts`:

```ts
import { describe, expect, it, vi } from 'vitest'
import { disconnectDatabase, probeDatabase } from './client.js'

describe('database lifecycle helpers', () => {
  it('probes with a parameter-free SELECT 1', async () => {
    const client = { $queryRaw: vi.fn().mockResolvedValue([{ value: 1 }]) }
    await probeDatabase(client as never)
    expect(client.$queryRaw).toHaveBeenCalledOnce()
  })

  it('disconnects the supplied client', async () => {
    const client = { $disconnect: vi.fn().mockResolvedValue(undefined) }
    await disconnectDatabase(client as never)
    expect(client.$disconnect).toHaveBeenCalledOnce()
  })
})
```

- [ ] **Step 2: Generate the client and verify tests fail because lifecycle helpers are missing**

Run: `npm install && DATABASE_URL='postgresql://aivoya_app:dev-only@127.0.0.1:5432/aivoya' npm test --workspace @aivoya/database`

Expected: Prisma generation succeeds; Vitest FAILS because `src/client.ts` does not exist.

- [ ] **Step 3: Implement the PostgreSQL adapter and lifecycle helpers**

Create `packages/database/src/client.ts`:

```ts
import { PrismaPg } from '@prisma/adapter-pg'
import { PrismaClient } from './generated/prisma/client.js'

export type DatabaseClient = PrismaClient

export function createDatabaseClient(databaseUrl: string): DatabaseClient {
  const adapter = new PrismaPg({ connectionString: databaseUrl })
  return new PrismaClient({ adapter })
}

export async function probeDatabase(client: DatabaseClient): Promise<void> {
  await client.$queryRaw`SELECT 1 AS value`
}

export async function disconnectDatabase(client: DatabaseClient): Promise<void> {
  await client.$disconnect()
}
```

Create `packages/database/src/index.ts`:

```ts
export { PrismaClient } from './generated/prisma/client.js'
export * from './client.js'
```

- [ ] **Step 4: Verify Prisma generation, schema validation, tests, and build**

Run:

```bash
export DATABASE_URL='postgresql://aivoya_app:dev-only@127.0.0.1:5432/aivoya'
npm run db:generate
npm run db:validate
npm test --workspace @aivoya/database
npm run typecheck --workspace @aivoya/database
npm run build --workspace @aivoya/database
```

Expected: Prisma reports the schema valid, two lifecycle tests pass, and the package builds. No database connection is attempted by these unit tests.

- [ ] **Step 5: Commit the database package**

```bash
git add prisma.config.ts packages/database package-lock.json
git commit -m "feat: add Prisma 7 database package"
```

### Task 7: Create the NestJS API skeleton on port 3355

**Files:**
- Create: `apps/api/package.json`
- Create: `apps/api/tsconfig.json`
- Create: `apps/api/src/app.module.ts`
- Create: `apps/api/src/bootstrap.ts`
- Create: `apps/api/src/main.ts`
- Create: `apps/api/src/health/health.controller.ts`
- Create: `apps/api/src/health/health.service.ts`
- Create: `apps/api/src/health/health.controller.test.ts`
- Modify: `package-lock.json`

**Interfaces:**
- Consumes: `loadNodeConfig(env, 'api')` and shared `HealthResponse`; database readiness wiring is added by the health/observability plan after tenant-safe database providers exist.
- Produces: `bootstrapApi(options?: { env?: NodeJS.ProcessEnv; listen?: boolean }): Promise<INestApplication>`; exact routes `GET /health/live` and `GET /health/ready`; all later controllers inherit global prefix `/api/v1`.

- [ ] **Step 1: Create API metadata and failing public-route tests**

Create `apps/api/package.json`:

```json
{
  "name": "@aivoya/api",
  "version": "0.0.0",
  "private": true,
  "type": "module",
  "scripts": {
    "dev": "tsx watch src/main.ts",
    "build": "tsc -p tsconfig.json",
    "start": "node dist/main.js",
    "typecheck": "tsc -p tsconfig.json --noEmit",
    "test": "vitest run",
    "test:integration": "vitest run --config vitest.integration.config.ts",
    "lint": "eslint src"
  },
  "dependencies": {
    "@aivoya/config": "0.0.0",
    "@aivoya/contracts": "0.0.0",
    "@aivoya/database": "0.0.0",
    "@nestjs/common": "^11.1.0",
    "@nestjs/core": "^11.1.0",
    "@nestjs/platform-express": "^11.1.0",
    "reflect-metadata": "^0.2.2",
    "rxjs": "^7.8.2"
  },
  "devDependencies": {
    "@nestjs/testing": "^11.1.0",
    "@types/supertest": "^6.0.3",
    "supertest": "^7.1.4",
    "tsx": "^4.20.0"
  }
}
```

Create `apps/api/tsconfig.json`:

```json
{
  "extends": "../../tsconfig.base.json",
  "compilerOptions": {
    "rootDir": "src",
    "outDir": "dist",
    "types": ["node"],
    "experimentalDecorators": true,
    "emitDecoratorMetadata": true
  },
  "include": ["src/**/*.ts"],
  "exclude": ["src/**/*.test.ts"]
}
```

Create `apps/api/src/health/health.controller.test.ts`:

```ts
import type { INestApplication } from '@nestjs/common'
import request from 'supertest'
import { afterEach, describe, expect, it } from 'vitest'
import { bootstrapApi } from '../bootstrap.js'

const env = {
  NODE_ENV: 'test',
  APP_ENV: 'test',
  DATABASE_URL: 'postgresql://unused:unused@127.0.0.1:5432/unused',
  REDIS_URL: 'redis://127.0.0.1:6379',
  WEB_ORIGIN: 'http://127.0.0.1:3344',
}

describe('public health routes', () => {
  let app: INestApplication | undefined
  afterEach(async () => app?.close())

  it('serves liveness outside the API prefix', async () => {
    app = await bootstrapApi({ env, listen: false })
    await request(app.getHttpServer()).get('/health/live').expect(200).expect(({ body }) => {
      expect(body).toEqual({ status: 'ok' })
    })
    await request(app.getHttpServer()).get('/api/v1/health/live').expect(404)
  })

  it('keeps readiness outside the API prefix', async () => {
    app = await bootstrapApi({ env, listen: false })
    await request(app.getHttpServer()).get('/health/ready').expect(200)
    await request(app.getHttpServer()).get('/api/v1/health/ready').expect(404)
  })
})
```

- [ ] **Step 2: Run the API tests and verify the missing bootstrap failure**

Run: `npm install && npm test --workspace @aivoya/api`

Expected: FAIL because `src/bootstrap.ts` does not exist.

- [ ] **Step 3: Implement health controller and service**

Create `apps/api/src/health/health.service.ts`:

```ts
import { Injectable } from '@nestjs/common'
import type { HealthResponse } from '@aivoya/contracts'

@Injectable()
export class HealthService {
  live(): HealthResponse {
    return { status: 'ok' }
  }

  ready(): HealthResponse {
    return { status: 'ok', dependencies: [] }
  }
}
```

Create `apps/api/src/health/health.controller.ts`:

```ts
import { Controller, Get } from '@nestjs/common'
import { HealthService } from './health.service.js'

@Controller('health')
export class HealthController {
  constructor(private readonly health: HealthService) {}

  @Get('live')
  live() { return this.health.live() }

  @Get('ready')
  ready() { return this.health.ready() }
}
```

Create `apps/api/src/app.module.ts`:

```ts
import { Module } from '@nestjs/common'
import { HealthController } from './health/health.controller.js'
import { HealthService } from './health/health.service.js'

@Module({ controllers: [HealthController], providers: [HealthService] })
export class AppModule {}
```

- [ ] **Step 4: Implement a testable 3355 bootstrap**

Create `apps/api/src/bootstrap.ts`:

```ts
import { type INestApplication, RequestMethod } from '@nestjs/common'
import { NestFactory } from '@nestjs/core'
import { loadNodeConfig } from '@aivoya/config'
import { AppModule } from './app.module.js'

export interface BootstrapApiOptions {
  readonly env?: NodeJS.ProcessEnv
  readonly listen?: boolean
}

export async function bootstrapApi(options: BootstrapApiOptions = {}): Promise<INestApplication> {
  const config = loadNodeConfig(options.env ?? process.env, 'api')
  const app = await NestFactory.create(AppModule, { logger: false })
  app.enableCors({ origin: config.webOrigin, credentials: true })
  app.setGlobalPrefix('api/v1', {
    exclude: [
      { path: 'health/live', method: RequestMethod.GET },
      { path: 'health/ready', method: RequestMethod.GET },
    ],
  })
  await app.init()
  if (options.listen !== false) await app.listen(config.port ?? 3355, '127.0.0.1')
  return app
}
```

Create `apps/api/src/main.ts`:

```ts
import 'reflect-metadata'
import { bootstrapApi } from './bootstrap.js'

await bootstrapApi()
```

The fixed `/api/v1` global prefix is the only version mechanism; do not enable Nest URI versioning because it would duplicate the version segment.

- [ ] **Step 5: Verify the route contract and 3355 bind**

Run: `npm test --workspace @aivoya/api && npm run typecheck --workspace @aivoya/api && npm run build --workspace @aivoya/api`

Expected: two route tests pass and build succeeds.

Run in terminal A with the Task 4 environment: `npm run dev:api`

Run in terminal B: `curl -fsS http://127.0.0.1:3355/health/live`

Expected: JSON equals `{"status":"ok"}`. Stop terminal A.

- [ ] **Step 6: Commit the API skeleton**

```bash
git add apps/api package-lock.json
git commit -m "feat: add NestJS API skeleton on 3355"
```

### Task 8: Create the plain TypeScript Worker lifecycle skeleton

**Files:**
- Create: `apps/worker/package.json`
- Create: `apps/worker/tsconfig.json`
- Create: `apps/worker/src/runtime.ts`
- Create: `apps/worker/src/main.ts`
- Create: `apps/worker/src/runtime.test.ts`
- Modify: `package-lock.json`

**Interfaces:**
- Consumes: `loadNodeConfig(env, 'worker')` and injected `DependencyProbe` objects; later reliable-task work can supply PostgreSQL/Redis/BullMQ implementations.
- Produces: `DependencyProbe { start(): Promise<void>; stop(): Promise<void> }`, `WorkerRuntime { start(): Promise<void>; stop(): Promise<void> }`, and `createWorkerRuntime(probes: readonly DependencyProbe[]): WorkerRuntime`.

- [ ] **Step 1: Create Worker metadata and failing lifecycle tests**

Create `apps/worker/package.json`:

```json
{
  "name": "@aivoya/worker",
  "version": "0.0.0",
  "private": true,
  "type": "module",
  "scripts": {
    "dev": "tsx watch src/main.ts",
    "build": "tsc -p tsconfig.json",
    "start": "node dist/main.js",
    "typecheck": "tsc -p tsconfig.json --noEmit",
    "test": "vitest run",
    "test:integration": "vitest run --config vitest.integration.config.ts",
    "lint": "eslint src"
  },
  "dependencies": {
    "@aivoya/config": "0.0.0",
    "@aivoya/contracts": "0.0.0",
    "@aivoya/database": "0.0.0",
    "bullmq": "^5.66.0",
    "ioredis": "^5.8.2"
  },
  "devDependencies": { "tsx": "^4.20.0" }
}
```

Create `apps/worker/tsconfig.json`:

```json
{
  "extends": "../../tsconfig.base.json",
  "compilerOptions": { "rootDir": "src", "outDir": "dist", "types": ["node"] },
  "include": ["src/**/*.ts"],
  "exclude": ["src/**/*.test.ts"]
}
```

Create `apps/worker/src/runtime.test.ts`:

```ts
import { describe, expect, it, vi } from 'vitest'
import { createWorkerRuntime } from './runtime.js'

describe('WorkerRuntime', () => {
  it('starts in declaration order and stops in reverse order', async () => {
    const calls: string[] = []
    const first = { start: vi.fn(async () => { calls.push('start:first') }), stop: vi.fn(async () => { calls.push('stop:first') }) }
    const second = { start: vi.fn(async () => { calls.push('start:second') }), stop: vi.fn(async () => { calls.push('stop:second') }) }
    const runtime = createWorkerRuntime([first, second])
    await runtime.start()
    await runtime.stop()
    expect(calls).toEqual(['start:first', 'start:second', 'stop:second', 'stop:first'])
  })

  it('rolls back already-started probes if startup fails', async () => {
    const stop = vi.fn(async () => undefined)
    const runtime = createWorkerRuntime([
      { start: vi.fn(async () => undefined), stop },
      { start: vi.fn(async () => { throw new Error('redis unavailable') }), stop: vi.fn() },
    ])
    await expect(runtime.start()).rejects.toThrow('redis unavailable')
    expect(stop).toHaveBeenCalledOnce()
  })
})
```

- [ ] **Step 2: Run tests and verify the missing runtime failure**

Run: `npm install && npm test --workspace @aivoya/worker`

Expected: FAIL because `src/runtime.ts` does not exist.

- [ ] **Step 3: Implement the framework-free lifecycle**

Create `apps/worker/src/runtime.ts`:

```ts
export interface DependencyProbe {
  start(): Promise<void>
  stop(): Promise<void>
}

export interface WorkerRuntime {
  start(): Promise<void>
  stop(): Promise<void>
}

export function createWorkerRuntime(probes: readonly DependencyProbe[]): WorkerRuntime {
  const started: DependencyProbe[] = []
  async function stopStarted() {
    for (const probe of started.splice(0).reverse()) await probe.stop()
  }
  return {
    async start() {
      try {
        for (const probe of probes) {
          await probe.start()
          started.push(probe)
        }
      } catch (error) {
        await stopStarted()
        throw error
      }
    },
    async stop() {
      await stopStarted()
    },
  }
}
```

Create `apps/worker/src/main.ts`:

```ts
import { loadNodeConfig } from '@aivoya/config'
import { createWorkerRuntime } from './runtime.js'

loadNodeConfig(process.env, 'worker')
const runtime = createWorkerRuntime([])
await runtime.start()
process.stdout.write('Aivoya worker runtime started\n')

let closing = false
async function shutdown() {
  if (closing) process.exit(1)
  closing = true
  await runtime.stop()
  process.exit(0)
}

process.once('SIGINT', shutdown)
process.once('SIGTERM', shutdown)
```

This task deliberately creates no test-task processor or HTTP server. The reliable jobs/outbox plan owns processors, queues, and the test-task route.

- [ ] **Step 4: Verify Worker isolation and lifecycle**

Run:

```bash
npm test --workspace @aivoya/worker
npm run typecheck --workspace @aivoya/worker
npm run build --workspace @aivoya/worker
if rg -n "@nestjs|apps/api|@aivoya/api" apps/worker/src apps/worker/package.json; then exit 1; else echo "worker framework boundary OK"; fi
```

Expected: two tests pass, build succeeds, and stdout ends with `worker framework boundary OK`.

- [ ] **Step 5: Commit the Worker skeleton**

```bash
git add apps/worker package-lock.json
git commit -m "feat: add plain TypeScript worker runtime"
```

### Task 9: Start PostgreSQL, Redis, MinIO, and Mailpit with Docker Compose

**Files:**
- Create: `.env.example`
- Create: `docker-compose.yml`
- Create: `infra/minio/init.sh`
- Create: `scripts/verify-compose.mjs`
- Create: `scripts/verify-compose.test.mjs`

**Interfaces:**
- Consumes: Docker Compose and development-only environment values.
- Produces: services `postgres`, `redis`, `minio`, `minio-init`, and `mailpit`; private bucket `aivoya-dev`; `verifyCompose(compose: unknown): string[]`.

- [ ] **Step 1: Write a failing static Compose policy test**

Create `scripts/verify-compose.test.mjs`:

```js
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { verifyCompose } from './verify-compose.mjs'

test('Compose declares the four loopback-only dependencies', async () => {
  const compose = JSON.parse(await readFile(new URL('../.tmp-compose.json', import.meta.url), 'utf8'))
  assert.deepEqual(verifyCompose(compose), [])
})
```

Create `scripts/verify-compose.mjs`:

```js
export function verifyCompose(compose) {
  const errors = []
  const services = compose.services ?? {}
  for (const name of ['postgres', 'redis', 'minio', 'mailpit']) {
    const service = services[name]
    if (!service) { errors.push(`missing ${name}`); continue }
    if (!service.healthcheck) errors.push(`${name} has no healthcheck`)
    for (const port of service.ports ?? []) {
      if (!String(port).startsWith('127.0.0.1:')) errors.push(`${name} port is not loopback-only`)
    }
  }
  if (!services.redis?.command?.join(' ').includes('noeviction')) errors.push('redis noeviction is missing')
  if (!services['minio-init']) errors.push('missing minio-init')
  return errors
}
```

- [ ] **Step 2: Run the policy test and verify the missing rendered Compose file failure**

Run: `node --test scripts/verify-compose.test.mjs`

Expected: FAIL with `ENOENT` for `.tmp-compose.json`.

- [ ] **Step 3: Define invalid-example development environment values**

Create `.env.example`:

```dotenv
NODE_ENV=development
APP_ENV=development
APP_VERSION=0.0.0-dev
WEB_ORIGIN=http://127.0.0.1:3344
DATABASE_URL=postgresql://aivoya_app:dev-only-app@127.0.0.1:5432/aivoya
DATABASE_DIRECT_URL=postgresql://aivoya_migrator:dev-only-migrator@127.0.0.1:5432/aivoya
REDIS_URL=redis://127.0.0.1:6379
BULLMQ_PREFIX=aivoya:development
MINIO_ROOT_USER=aivoya_dev
MINIO_ROOT_PASSWORD=dev-only-minio-password
S3_ENDPOINT=http://127.0.0.1:9000
S3_REGION=us-east-1
S3_BUCKET=aivoya-dev
S3_ACCESS_KEY_ID=aivoya_dev
S3_SECRET_KEY=dev-only-minio-password
S3_FORCE_PATH_STYLE=true
SMTP_HOST=127.0.0.1
SMTP_PORT=1025
SMTP_SECURE=false
MAILPIT_HEALTH_URL=http://127.0.0.1:8025/livez
DEV_LOGIN_ENABLED=false
```

- [ ] **Step 4: Implement the four-service Compose environment**

Create `docker-compose.yml`:

```yaml
name: aivoya

services:
  postgres:
    image: postgres:16-alpine
    restart: unless-stopped
    environment:
      POSTGRES_DB: aivoya
      POSTGRES_USER: aivoya_migrator
      POSTGRES_PASSWORD: dev-only-migrator
    ports: ["127.0.0.1:5432:5432"]
    volumes: ["postgres-data:/var/lib/postgresql/data"]
    networks: [backend]
    healthcheck:
      test: ["CMD-SHELL", "pg_isready -U aivoya_migrator -d aivoya"]
      interval: 2s
      timeout: 2s
      retries: 30

  redis:
    image: redis:7-alpine
    restart: unless-stopped
    command: ["redis-server", "--appendonly", "yes", "--appendfsync", "everysec", "--maxmemory-policy", "noeviction"]
    ports: ["127.0.0.1:6379:6379"]
    volumes: ["redis-data:/data"]
    networks: [backend]
    healthcheck:
      test: ["CMD", "redis-cli", "ping"]
      interval: 2s
      timeout: 2s
      retries: 30

  minio:
    image: minio/minio:RELEASE.2025-07-23T15-54-02Z
    restart: unless-stopped
    command: ["server", "/data", "--console-address", ":9001"]
    environment:
      MINIO_ROOT_USER: ${MINIO_ROOT_USER:-aivoya_dev}
      MINIO_ROOT_PASSWORD: ${MINIO_ROOT_PASSWORD:-dev-only-minio-password}
    ports: ["127.0.0.1:9000:9000", "127.0.0.1:9001:9001"]
    volumes: ["minio-data:/data"]
    networks: [backend]
    healthcheck:
      test: ["CMD", "mc", "ready", "local"]
      interval: 2s
      timeout: 2s
      retries: 30

  minio-init:
    image: minio/mc:RELEASE.2025-07-21T05-28-08Z
    restart: "no"
    depends_on:
      minio: { condition: service_healthy }
    environment:
      MINIO_ROOT_USER: ${MINIO_ROOT_USER:-aivoya_dev}
      MINIO_ROOT_PASSWORD: ${MINIO_ROOT_PASSWORD:-dev-only-minio-password}
    volumes: ["./infra/minio/init.sh:/init.sh:ro"]
    entrypoint: ["/bin/sh", "/init.sh"]
    networks: [backend]

  mailpit:
    image: axllent/mailpit:v1.27
    restart: unless-stopped
    ports: ["127.0.0.1:1025:1025", "127.0.0.1:8025:8025"]
    networks: [backend]
    healthcheck:
      test: ["CMD", "/mailpit", "readyz"]
      interval: 2s
      timeout: 2s
      retries: 30

networks:
  backend: { internal: false }

volumes:
  postgres-data:
  redis-data:
  minio-data:
```

Create `infra/minio/init.sh`:

```sh
#!/bin/sh
set -eu
mc alias set local http://minio:9000 "$MINIO_ROOT_USER" "$MINIO_ROOT_PASSWORD"
mc mb --ignore-existing local/aivoya-dev
mc anonymous set none local/aivoya-dev
```

- [ ] **Step 5: Render and verify the static Compose policy**

Run:

```bash
docker compose config --format json > .tmp-compose.json
node --test scripts/verify-compose.test.mjs
rm .tmp-compose.json
```

Expected: one policy test passes. `.tmp-compose.json` is removed and is not staged.

- [ ] **Step 6: Start dependencies and verify their health**

Run: `npm run infra:up`

Expected: Compose reports `postgres`, `redis`, `minio`, and `mailpit` healthy and `minio-init` exits with code 0.

Run:

```bash
docker compose exec -T postgres pg_isready -U aivoya_migrator -d aivoya
docker compose exec -T redis redis-cli ping
curl -fsS http://127.0.0.1:9000/minio/health/ready
curl -fsS http://127.0.0.1:8025/readyz
docker compose run --rm minio-init
```

Expected: PostgreSQL accepts connections, Redis prints `PONG`, both HTTP probes return success, and the second MinIO init run exits 0 without making the bucket public.

- [ ] **Step 7: Verify named-volume persistence and stop without deleting data**

Run:

```bash
docker compose exec -T redis redis-cli SET aivoya:development:compose-probe present
npm run infra:down
npm run infra:up
docker compose exec -T redis redis-cli GET aivoya:development:compose-probe
```

Expected: the final command prints `present`. Do not use `docker compose down -v`.

- [ ] **Step 8: Commit the local dependency runtime**

```bash
git add .env.example docker-compose.yml infra/minio/init.sh scripts/verify-compose.mjs scripts/verify-compose.test.mjs
git commit -m "build: add local service dependencies"
```

### Task 10: Add bounded infrastructure waiting and verify root orchestration

**Files:**
- Create: `scripts/wait-for-infra.mjs`
- Create: `scripts/wait-for-infra.test.mjs`
- Modify: `package.json`
- Modify: `package-lock.json`

**Interfaces:**
- Consumes: dependency endpoints from `.env`/process environment and `fetch`/TCP connection injection.
- Produces: `waitUntilHealthy(checks: readonly HealthCheck[], options?: { timeoutMs?: number; intervalMs?: number }): Promise<void>`, root `npm run infra:wait`, and verified root orchestration commands.

- [ ] **Step 1: Write failing bounded-wait tests**

Create `scripts/wait-for-infra.test.mjs`:

```js
import assert from 'node:assert/strict'
import test from 'node:test'
import { waitUntilHealthy } from './wait-for-infra.mjs'

test('retries until every check succeeds', async () => {
  let attempts = 0
  await waitUntilHealthy([
    { name: 'flaky', run: async () => { attempts += 1; if (attempts < 3) throw new Error('not ready') } },
  ], { timeoutMs: 100, intervalMs: 1 })
  assert.equal(attempts, 3)
})

test('reports failed dependency names at the deadline', async () => {
  await assert.rejects(
    waitUntilHealthy([{ name: 'postgres', run: async () => { throw new Error('refused') } }], { timeoutMs: 5, intervalMs: 1 }),
    /postgres/,
  )
})
```

- [ ] **Step 2: Run tests and verify the missing module failure**

Run: `node --test scripts/wait-for-infra.test.mjs`

Expected: FAIL because `scripts/wait-for-infra.mjs` does not exist.

- [ ] **Step 3: Implement bounded TCP/HTTP readiness checks**

Create `scripts/wait-for-infra.mjs`:

```js
import { connect } from 'node:net'
import { fileURLToPath } from 'node:url'

function delay(ms) { return new Promise((resolve) => setTimeout(resolve, ms)) }

export async function waitUntilHealthy(checks, { timeoutMs = 30_000, intervalMs = 250 } = {}) {
  const deadline = Date.now() + timeoutMs
  let failures = []
  while (Date.now() < deadline) {
    failures = []
    for (const check of checks) {
      try { await check.run() } catch { failures.push(check.name) }
    }
    if (failures.length === 0) return
    await delay(intervalMs)
  }
  throw new Error(`Infrastructure not ready: ${failures.join(', ')}`)
}

function tcp(host, port) {
  return new Promise((resolve, reject) => {
    const socket = connect({ host, port })
    socket.setTimeout(750)
    socket.once('connect', () => { socket.destroy(); resolve() })
    socket.once('timeout', () => { socket.destroy(); reject(new Error('timeout')) })
    socket.once('error', reject)
  })
}

async function http(url) {
  const response = await fetch(url, { signal: AbortSignal.timeout(750) })
  if (!response.ok) throw new Error(`HTTP ${response.status}`)
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  await waitUntilHealthy([
    { name: 'postgres', run: () => tcp('127.0.0.1', 5432) },
    { name: 'redis', run: () => tcp('127.0.0.1', 6379) },
    { name: 'minio', run: () => http('http://127.0.0.1:9000/minio/health/ready') },
    { name: 'mailpit', run: () => http('http://127.0.0.1:8025/readyz') },
  ])
  process.stdout.write('Infrastructure ready\n')
}
```

Ensure root `package.json` retains every script listed in Global Constraints and add:

```json
{
  "scripts": {
    "test:scripts": "node --test scripts/*.test.mjs"
  }
}
```

- [ ] **Step 4: Verify waiting, workspace inventory, root commands, and lockfile uniqueness**

Run:

```bash
node --test scripts/wait-for-infra.test.mjs
npm run infra:wait
npm query .workspace | node -e "let s='';process.stdin.on('data',d=>s+=d).on('end',()=>{const names=JSON.parse(s).map(x=>x.name);for(const n of ['@aivoya/contracts','@aivoya/config','@aivoya/database','@aivoya/api-client','@aivoya/web','@aivoya/api','@aivoya/worker'])if(!names.includes(n))throw new Error('missing '+n);console.log(names.join('\n'))})"
test "$(find . -path './node_modules' -prune -o -name package-lock.json -print | wc -l | tr -d ' ')" = 1
npm run lint
npm run typecheck
npm test
npm run build
```

Expected: wait tests pass, infrastructure reports ready, all nine workspace names print, the lockfile assertion succeeds, and all root quality commands exit 0.

- [ ] **Step 5: Verify all three local processes use distinct responsibilities**

Run in terminal A: `npm run dev:web`

Run in terminal B with valid development environment: `npm run dev:api`

Run in terminal C with the same environment: `npm run dev:worker`

Run in terminal D:

```bash
curl -fsS http://127.0.0.1:3344/ | grep -F '<div id="root"></div>'
curl -fsS http://127.0.0.1:3355/health/live
if lsof -nP -iTCP:3344 -sTCP:LISTEN | grep -v node; then exit 1; fi
```

Expected: Web responds only on 3344, API health responds on 3355, and Worker logs `Aivoya worker runtime started` without opening an HTTP port. Stop all three processes.

- [ ] **Step 6: Commit bounded infrastructure orchestration**

```bash
git add package.json package-lock.json scripts/wait-for-infra.mjs scripts/wait-for-infra.test.mjs
git commit -m "build: verify workspace runtime orchestration"
```

## Phase 0A completion gate

- [ ] `node --test scripts/*.test.mjs` passes under Node 24/npm 11.
- [ ] `npm run check` succeeds from a clean checkout with one root lockfile.
- [ ] `npm run dev` serves the unchanged HashRouter Web application on strict port 3344.
- [ ] `npm run dev:api` serves only public health routes outside the `/api/v1` prefix and binds 3355.
- [ ] `npm run dev:worker` starts a plain TypeScript process and opens no HTTP port.
- [ ] `npm run infra:up && npm run infra:wait` starts PostgreSQL 16, Redis 7, MinIO, and Mailpit on loopback-only ports.
- [ ] `npm run db:generate && npm run db:validate` succeeds with Prisma 7.
- [ ] No workspace lockfile, `.env`, generated database volume, local sync material, or temporary Compose render is tracked.
- [ ] `git log --oneline` shows one focused commit for each of the ten tasks.
