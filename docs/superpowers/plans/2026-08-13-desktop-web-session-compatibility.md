# Aivoya Desktop Web Session Compatibility Implementation Plan

> 运行时更新（2026-09-08）：项目现用 Node 26，执行以根 AGENTS.md、.nvmrc 和 docs/node-runtime.md 为准。下文 Node24 为历史记录；旧 use-node24 入口已转发到26，不要按旧 PATH 强制切回24。

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build and package Aivoya Lead Collector 0.1.1 so the existing online admin account can sign in against `aivoya.szyqai.com`, using the formal desktop-token flow when available and a secure Web-session fallback while the formal route is absent.

**Architecture:** The Electron main process owns a dual-mode authentication session. It first attempts the formal desktop endpoint and falls back only for a confirmed missing-route 404; the fallback client captures and validates the online HttpOnly session cookie, while a versioned credential store encrypts either credential type. The shared API client asks the session for exactly one authentication header, so renderer and preload code never receive secrets.

**Tech Stack:** TypeScript 5.9, Electron 43, Node 24 `fetch`, Zod 4, Vitest 4, Playwright 1.57, electron-builder 26.

## Global Constraints

- Production API is exactly `https://aivoya.szyqai.com/api/v1`; production Web origin is exactly `https://aivoya.szyqai.com`.
- Packaged builds ignore environment overrides; development builds may use explicit localhost or HTTPS origins.
- The password is never persisted, logged, emitted through IPC, or included in telemetry.
- Renderer and preload code never receive a Cookie, access token, or refresh token.
- Fallback is allowed only for a 404 response whose error identifies `POST /api/v1/auth/desktop/login` as a missing route.
- 401, 403, 409, 429, 5xx, network, TLS, timeout, and schema errors never trigger fallback.
- The fallback accepts only a `__Host-aivoya_session` cookie with Secure, HttpOnly, and Path=/, with a value no longer than 256 characters.
- The two credential modes are mutually exclusive on each business API request.
- Version 1 credential files remain readable; new credential files are mode-tagged and encrypted.
- The unsigned macOS artifact must be named `Aivoya-Lead-Collector-0.1.1-mac-arm64-UNSIGNED-DEV.dmg`.
- Use Node 24 and npm 11 for every JavaScript command.
- Preserve unrelated working-tree changes; stage only the files named by each task until the final release-readiness commit.

---

### Task 1: Add an Explicit Main-Process Cookie Header Provider

**Files:**
- Modify: `packages/api-client/src/client.ts`
- Modify: `packages/api-client/src/client.test.ts`

**Interfaces:**
- Consumes: existing `createApiClient(options: ApiClientOptions): ApiClient`.
- Produces: `ApiClientOptions.getCookieHeader?: () => string | undefined`.
- Guarantees: a request sends either the caller-provided Cookie header and any independently supplied access token; mutual exclusivity is enforced later by the session provider.

- [ ] **Step 1: Write the failing Cookie-provider tests**

Add tests that create a client with `getCookieHeader: () => '__Host-aivoya_session=web-token'`, assert the request contains `Cookie`, then mutate the provider to `undefined` and assert the next request omits it. Add a second assertion that no Cookie is synthesized when only `getAccessToken` is defined.

```ts
let cookieHeader: string | undefined = '__Host-aivoya_session=web-token'
const client = createApiClient({
  baseUrl: 'https://aivoya.szyqai.com/api/v1',
  fetchImpl,
  getCookieHeader: () => cookieHeader,
})

await client.get('/me', z.object({ id: z.string() }))
cookieHeader = undefined
await client.get('/me', z.object({ id: z.string() }))

expect(fetchImpl.mock.calls[0]?.[1]?.headers).toMatchObject({
  Cookie: '__Host-aivoya_session=web-token',
})
expect(fetchImpl.mock.calls[1]?.[1]?.headers).not.toHaveProperty('Cookie')
```

- [ ] **Step 2: Run the focused test and verify RED**

Run:

```bash
env PATH="/opt/homebrew/opt/node@24/bin:$PATH" npm run test --workspace @aivoya/api-client -- --run src/client.test.ts
```

Expected: TypeScript/Vitest failure because `getCookieHeader` is not a recognized option or the Cookie assertion fails.

- [ ] **Step 3: Implement the minimal optional provider**

Extend `ApiClientOptions` and read the provider immediately before each request:

```ts
export interface ApiClientOptions {
  readonly baseUrl: string
  readonly fetchImpl?: typeof fetch
  readonly getAccessToken?: () => string | undefined
  readonly getCookieHeader?: () => string | undefined
}

const cookieHeader = getCookieHeader?.()
if (cookieHeader) headers.Cookie = cookieHeader
```

Do not add a cookie jar or change Web-client defaults.

- [ ] **Step 4: Run the API-client tests and verify GREEN**

Run the command from Step 2. Expected: all `client.test.ts` tests pass.

- [ ] **Step 5: Commit the isolated API-client change**

```bash
git add packages/api-client/src/client.ts packages/api-client/src/client.test.ts
git commit -m "feat(api-client): support main-process session cookies"
```

---

### Task 2: Implement and Validate the Web Session Protocol

**Files:**
- Create: `apps/desktop/src/main/auth/web-session-auth.ts`
- Create: `apps/desktop/src/main/auth/web-session-auth.test.ts`

**Interfaces:**
- Consumes: `DesktopLoginRequest`, `MeResponse`, `MeResponseSchema`, and `ApiError`.
- Produces:

```ts
export interface WebSessionLoginResult {
  readonly sessionToken: string
  readonly principal: MeResponse
}

export interface WebSessionAuthClient {
  login(input: DesktopLoginRequest): Promise<WebSessionLoginResult>
  restore(sessionToken: string): Promise<MeResponse>
  logout(sessionToken: string): Promise<void>
}

export function createWebSessionAuthClient(input: {
  readonly baseUrl: string
  readonly fetchImpl?: typeof fetch
}): WebSessionAuthClient
```

- [ ] **Step 1: Write failing protocol tests**

Cover these exact cases with a stub `fetchImpl`:

1. `POST /dev/login` returns 204 and a valid `Set-Cookie`; the client calls `GET /me` with `Cookie: __Host-aivoya_session=...` and returns the parsed principal.
2. A 401 JSON body `{ code: 'AUTH_INVALID_CREDENTIALS' }` becomes `ApiError(401, 'AUTH_INVALID_CREDENTIALS', ...)`.
3. Missing Secure, missing HttpOnly, wrong Path, wrong cookie name, and a 257-character token are rejected.
4. `restore(token)` calls `/me` with the Cookie header.
5. `logout(token)` calls `POST /auth/logout` with the Cookie header and accepts 204.

Use a complete `MeResponse` fixture rather than `z.unknown()` so the contract is verified.

- [ ] **Step 2: Run the new test and verify RED**

Run:

```bash
env PATH="/opt/homebrew/opt/node@24/bin:$PATH" npm run test --workspace @aivoya/desktop -- --run src/main/auth/web-session-auth.test.ts
```

Expected: module-not-found failure for `web-session-auth.js`.

- [ ] **Step 3: Implement URL joining, API error parsing, and strict Cookie parsing**

The parser must scan `headers.getSetCookie()` when available, fall back to `headers.get('set-cookie')` for the single-cookie online response, and accept only:

```ts
{
  name: '__Host-aivoya_session',
  value: z.string().min(1).max(256),
  secure: true,
  httpOnly: true,
  path: '/',
}
```

The `login` request body is the existing `DesktopLoginRequest`. It must not be retained on the client object. After the 204 response, immediately call `restore(sessionToken)` and return both token and principal.

- [ ] **Step 4: Run protocol tests and verify GREEN**

Run the command from Step 2. Expected: all cases pass and no test output contains fixture secrets.

- [ ] **Step 5: Commit the isolated Web protocol client**

```bash
git add apps/desktop/src/main/auth/web-session-auth.ts apps/desktop/src/main/auth/web-session-auth.test.ts
git commit -m "feat(desktop): add secure web session auth client"
```

---

### Task 3: Upgrade the Encrypted Credential Envelope to Two Modes

**Files:**
- Modify: `apps/desktop/src/main/auth/credential-store.ts`
- Modify: `apps/desktop/src/main/auth/credential-store.test.ts`

**Interfaces:**
- Replaces `StoredRefreshCredential` with:

```ts
export type StoredAuthCredential =
  | Readonly<{
      mode: 'desktop_token'
      refreshToken: string
      expiresAt: string
    }>
  | Readonly<{
      mode: 'web_session'
      sessionToken: string
      expiresAt: string
    }>
```

- `save(credential: StoredAuthCredential, persist?: boolean): Promise<void>`.
- `load(): Promise<StoredAuthCredential | null>`.
- A version-1 envelope `{ version: 1, ciphertext, refreshExpiresAt }` loads as `desktop_token`.
- A version-2 envelope stores `{ version: 2, mode, ciphertext, expiresAt }`; ciphertext encrypts only the mode-specific secret.

- [ ] **Step 1: Write failing migration and security tests**

Add cases for:

- save/load desktop token as a version-2 encrypted envelope;
- save/load Web session as a version-2 encrypted envelope;
- neither raw secret appears in the file;
- a manually written version-1 envelope loads as `desktop_token`;
- `persist: false` keeps either mode in memory and removes a previous file;
- malformed mode/expiry/ciphertext deletes the file and returns null.

- [ ] **Step 2: Run focused credential tests and verify RED**

```bash
env PATH="/opt/homebrew/opt/node@24/bin:$PATH" npm run test --workspace @aivoya/desktop -- --run src/main/auth/credential-store.test.ts
```

Expected: type and assertion failures because only refresh credentials and version 1 are supported.

- [ ] **Step 3: Implement the discriminated credential type and envelope migration**

Use Zod discriminated unions for version and mode. Keep the atomic temporary-file write, directory mode 0700, file mode 0600, memory-only behavior, and cleanup behavior unchanged.

- [ ] **Step 4: Run credential tests and verify GREEN**

Run the command from Step 2. Expected: all credential tests pass.

- [ ] **Step 5: Commit the credential-envelope upgrade**

```bash
git add apps/desktop/src/main/auth/credential-store.ts apps/desktop/src/main/auth/credential-store.test.ts
git commit -m "feat(desktop): encrypt dual-mode auth credentials"
```

---

### Task 4: Add Dual-Mode Session Selection and Conditional Fallback

**Files:**
- Modify: `apps/desktop/src/main/auth/desktop-session.ts`
- Modify: `apps/desktop/src/main/auth/desktop-session.test.ts`

**Interfaces:**
- Consumes: `DesktopAuthClient`, `WebSessionAuthClient`, and `RefreshCredentialRepository` updated to use `StoredAuthCredential`.
- Produces:

```ts
currentAccessToken(): string | undefined
currentCookieHeader(): string | undefined
ensureAuthenticated(): Promise<void>
handleUnauthorized(): Promise<boolean>
```

- `handleUnauthorized()` refreshes and returns `true` only in `desktop_token` mode; in `web_session` mode it clears state and returns `false`.
- `login()` first calls formal desktop auth, then calls Web auth only when `isMissingDesktopLoginRoute(error)` returns true.

- [ ] **Step 1: Rewrite/add failing session behavior tests**

Keep the existing concurrent refresh and secret-redaction tests, then add:

1. formal login success does not call Web login;
2. exact missing-route 404 calls Web login and stores `web_session` according to `remember`;
3. 401, 403, 409, 429, 500, generic 404, and thrown network errors never call Web login;
4. Web state exposes the principal and `principal.sessionExpiresAt` as the existing `accessExpiresAt` UI field, but does not serialize the session token;
5. `currentCookieHeader()` returns the fixed cookie pair only in Web mode;
6. restore dispatches by credential mode;
7. desktop unauthorized refreshes once; Web unauthorized clears and does not retry;
8. logout calls the matching endpoint and clears locally in `finally`.

Represent the live missing route as:

```ts
new ApiError(
  404,
  'HTTP_ERROR',
  'Cannot POST /api/v1/auth/desktop/login',
)
```

- [ ] **Step 2: Run the focused session test and verify RED**

```bash
env PATH="/opt/homebrew/opt/node@24/bin:$PATH" npm run test --workspace @aivoya/desktop -- --run src/main/auth/desktop-session.test.ts
```

Expected: constructor/interface/type failures for the new Web client and credential modes.

- [ ] **Step 3: Implement the minimal state machine**

Maintain one in-memory mode at a time. `isMissingDesktopLoginRoute` must require all of:

```ts
error instanceof ApiError
error.status === 404
error.code === 'HTTP_ERROR'
/Cannot POST \/api\/v1\/auth\/desktop\/login/u.test(error.message)
```

Do not catch and replace Web-login `ApiError`; it must reach the existing IPC error mapper.

- [ ] **Step 4: Run session tests and verify GREEN**

Run the command from Step 2. Expected: all dual-mode and existing session tests pass.

- [ ] **Step 5: Commit the dual-mode state machine**

```bash
git add apps/desktop/src/main/auth/desktop-session.ts apps/desktop/src/main/auth/desktop-session.test.ts
git commit -m "feat(desktop): fall back to online web sessions"
```

---

### Task 5: Wire Exactly One Credential into Business API Requests

**Files:**
- Modify: `apps/desktop/src/main/auth/desktop-api.ts`
- Create: `apps/desktop/src/main/auth/desktop-api.test.ts`

**Interfaces:**
- Consumes: `createWebSessionAuthClient`, dual-mode `DesktopSession`, `createApiClient.getCookieHeader`.
- Produces: unchanged public `DesktopApiRuntime`, with its `authenticated` implementation now using `ensureAuthenticated()` and `handleUnauthorized()`.

- [ ] **Step 1: Write failing runtime tests**

Inject fetch and safe-storage test doubles through optional factory inputs. Assert:

- desktop mode business requests contain Authorization and no Cookie;
- Web mode business requests contain Cookie and no Authorization;
- desktop 401 performs one refresh and one retry;
- Web 401 clears and surfaces the original 401 without retry;
- no response returned by `session.state()` contains either secret.

- [ ] **Step 2: Run the runtime test and verify RED**

```bash
env PATH="/opt/homebrew/opt/node@24/bin:$PATH" npm run test --workspace @aivoya/desktop -- --run src/main/auth/desktop-api.test.ts
```

Expected: module API lacks the fetch seam or calls obsolete `ensureAccessToken()`.

- [ ] **Step 3: Wire both auth clients and header providers**

Create one shared API client with:

```ts
getAccessToken: () => session.currentAccessToken(),
getCookieHeader: () => session.currentCookieHeader(),
```

Create the Web auth client from the same API base URL. In `authenticated`, call `ensureAuthenticated`; on a 401, call `handleUnauthorized`; retry exactly once only when it returns `true`.

- [ ] **Step 4: Run runtime and API-client tests and verify GREEN**

```bash
env PATH="/opt/homebrew/opt/node@24/bin:$PATH" npm run test --workspace @aivoya/api-client -- --run src/client.test.ts
env PATH="/opt/homebrew/opt/node@24/bin:$PATH" npm run test --workspace @aivoya/desktop -- --run src/main/auth/desktop-api.test.ts src/main/auth/desktop-session.test.ts
```

Expected: both commands pass.

- [ ] **Step 5: Commit runtime wiring**

```bash
git add apps/desktop/src/main/auth/desktop-api.ts apps/desktop/src/main/auth/desktop-api.test.ts
git commit -m "feat(desktop): authenticate API calls with one session mode"
```

---

### Task 6: Fix Production Origins and Improve Login Failure Copy

**Files:**
- Create: `apps/desktop/src/main/runtime-config.ts`
- Create: `apps/desktop/src/main/runtime-config.test.ts`
- Create: `apps/desktop/src/main/auth/login-failure.ts`
- Create: `apps/desktop/src/main/auth/login-failure.test.ts`
- Modify: `apps/desktop/src/main/app.ts`
- Modify: `apps/desktop/src/main/ipc.ts`

**Interfaces:**
- Produces:

```ts
export function resolveDesktopRuntimeConfig(input: {
  readonly isPackaged: boolean
  readonly env: NodeJS.ProcessEnv
}): Readonly<{ apiBaseUrl: string; webOrigin: string }>

export function loginFailure(error: unknown): {
  ok: false
  code: string
  message: string
}
```

- [ ] **Step 1: Write failing config and error-copy tests**

Assert packaged output exactly equals the two production origins and ignores malicious environment overrides. Assert development defaults remain localhost API plus the safe Web origin and explicit development values pass through. For error mapping, assert existing credential/tenant messages plus stable messages for 429, confirmed version incompatibility, and network unavailability; do not include raw server messages.

- [ ] **Step 2: Run focused tests and verify RED**

```bash
env PATH="/opt/homebrew/opt/node@24/bin:$PATH" npm run test --workspace @aivoya/desktop -- --run src/main/runtime-config.test.ts src/main/auth/login-failure.test.ts
```

Expected: module-not-found failures.

- [ ] **Step 3: Implement pure helpers and wire them into app/IPC**

`app.ts` must call `resolveDesktopRuntimeConfig({ isPackaged: app.isPackaged, env: process.env })`; remove both obsolete `api.aivoya.com` and `app.aivoya.com` literals. Move the current private IPC mapper into `login-failure.ts` and import it.

- [ ] **Step 4: Run focused tests, lint, and typecheck**

```bash
env PATH="/opt/homebrew/opt/node@24/bin:$PATH" npm run test --workspace @aivoya/desktop -- --run src/main/runtime-config.test.ts src/main/auth/login-failure.test.ts
env PATH="/opt/homebrew/opt/node@24/bin:$PATH" npm run lint --workspace @aivoya/desktop
env PATH="/opt/homebrew/opt/node@24/bin:$PATH" npm run typecheck --workspace @aivoya/desktop
```

Expected: all commands pass.

- [ ] **Step 5: Commit production routing and error behavior**

Because `app.ts` and `ipc.ts` contain earlier release-readiness edits, inspect the staged diff and include their required supporting files only if the build would otherwise be broken. Do not stage database migrations or collection behavior in this task.

```bash
git add apps/desktop/src/main/runtime-config.ts \
  apps/desktop/src/main/runtime-config.test.ts \
  apps/desktop/src/main/auth/login-failure.ts \
  apps/desktop/src/main/auth/login-failure.test.ts \
  apps/desktop/src/main/app.ts \
  apps/desktop/src/main/ipc.ts
git diff --cached --check
git commit -m "fix(desktop): target the deployed Aivoya origin"
```

---

### Task 7: Update 0.1.1 Release Metadata and Regression Coverage

**Files:**
- Modify: `apps/desktop/package.json`
- Modify: `package-lock.json`
- Modify: `docs/product/desktop-lead-collector/release-runbook.md`
- Create: `apps/desktop/tests/e2e/web-session-fallback.spec.ts`
- Create: `apps/desktop/tests/fixtures/fake-aivoya-api.ts`

**Interfaces:**
- Consumes: completed dual-mode runtime.
- Produces: package version `0.1.1`, correct release documentation, and E2E coverage for the visible login flow.

- [ ] **Step 1: Write/update the failing E2E fixture scenario**

`fake-aivoya-api.ts` must start a localhost HTTP server that returns a missing-route 404 for formal desktop login, issues a syntactically valid `__Host-aivoya_session` Cookie for `/dev/login`, returns a complete principal for `/me`, and records whether `/me` received that Cookie. The new Playwright test launches `dist/main/app.js` directly with a temporary `--user-data-dir`, `AIVOYA_API_BASE_URL` set to `${fakeOrigin}/api/v1`, and no renderer preview mode. It signs in through the existing visible form, asserts the guided workspace appears, and asserts the fixture observed the Cookie on `/me`. No real email, password, or online request is used.

- [ ] **Step 2: Run the focused E2E scenario and verify RED**

```bash
env PATH="/opt/homebrew/opt/node@24/bin:$PATH" npm run test:e2e --workspace @aivoya/desktop -- --grep "web session fallback"
```

Expected: failure until the fixture and runtime agree on the fallback flow.

- [ ] **Step 3: Bump version and update release documentation**

Set both the desktop workspace entry and corresponding root lockfile workspace entry to `0.1.1`. Replace obsolete production origins in the runbook and document that 0.1.1 temporarily falls back only when the formal route is missing.

- [ ] **Step 4: Run E2E, typecheck E2E, and source scans**

```bash
env PATH="/opt/homebrew/opt/node@24/bin:$PATH" npm run typecheck:e2e --workspace @aivoya/desktop
env PATH="/opt/homebrew/opt/node@24/bin:$PATH" npm run test:e2e --workspace @aivoya/desktop -- --grep "web session fallback"
rg -n "api\.aivoya\.com|app\.aivoya\.com" apps/desktop docs/product/desktop-lead-collector/release-runbook.md
```

Expected: typecheck and E2E pass; `rg` returns no obsolete production-origin match.

- [ ] **Step 5: Commit version, E2E, and runbook**

```bash
git add apps/desktop/package.json package-lock.json \
  docs/product/desktop-lead-collector/release-runbook.md \
  apps/desktop/tests
git diff --cached --check
git commit -m "test(desktop): cover 0.1.1 online login compatibility"
```

---

### Task 8: Full Verification and macOS 0.1.1 Packaging

**Files:**
- Verify: all files changed in Tasks 1-7
- Include only when required by the already-started release work: `.github/**`, `apps/desktop/build/**`, `apps/desktop/electron-builder.yml`, `apps/desktop/entitlements.mac.plist`, `apps/desktop/scripts/**`, `apps/desktop/tsconfig.preload.json`, `apps/desktop/vite.preload.config.ts`, settings/telemetry files and their direct wiring.
- Output: `apps/desktop/release/Aivoya-Lead-Collector-0.1.1-mac-arm64-UNSIGNED-DEV.dmg`

**Interfaces:**
- Consumes: versioned, verified desktop source.
- Produces: a locally installable unsigned arm64 DMG and its checksum.

- [ ] **Step 1: Inspect all working-tree and staged changes before final verification**

```bash
git status --short --branch
git diff --check
git diff --stat
```

Confirm no secrets, temporary cookie fixtures, real emails beyond documented demo addresses, generated user data, or unrelated repository changes will be committed.

- [ ] **Step 2: Run the complete verification suite**

```bash
env PATH="/opt/homebrew/opt/node@24/bin:$PATH" npm run lint --workspace @aivoya/api-client
env PATH="/opt/homebrew/opt/node@24/bin:$PATH" npm run test --workspace @aivoya/api-client
env PATH="/opt/homebrew/opt/node@24/bin:$PATH" npm run lint --workspace @aivoya/desktop
env PATH="/opt/homebrew/opt/node@24/bin:$PATH" npm run typecheck --workspace @aivoya/desktop
env PATH="/opt/homebrew/opt/node@24/bin:$PATH" npm run typecheck:e2e --workspace @aivoya/desktop
env PATH="/opt/homebrew/opt/node@24/bin:$PATH" npm run test --workspace @aivoya/desktop
env PATH="/opt/homebrew/opt/node@24/bin:$PATH" npm run test:e2e --workspace @aivoya/desktop
```

Expected: every command exits 0.

- [ ] **Step 3: Finish and commit the existing release-readiness work if verification proves it is required**

Stage only the previously uncommitted packaging/settings/telemetry files that are required for a reproducible working package. Review `git diff --cached` before committing; leave database-migration and unrelated collection edits unstaged unless a passing build demonstrably depends on them.

```bash
git diff --cached --check
git commit -m "chore(desktop): prepare 0.1.1 release package"
```

- [ ] **Step 4: Build the unsigned arm64 DMG**

```bash
env PATH="/opt/homebrew/opt/node@24/bin:$PATH" AIVOYA_RELEASE_LABEL=UNSIGNED-DEV \
  npm run dist:mac --workspace @aivoya/desktop -- --arm64
```

Expected: electron-builder emits the required DMG and ZIP under `apps/desktop/release/`.

- [ ] **Step 5: Verify artifact identity and checksum**

```bash
test -f apps/desktop/release/Aivoya-Lead-Collector-0.1.1-mac-arm64-UNSIGNED-DEV.dmg
shasum -a 256 apps/desktop/release/Aivoya-Lead-Collector-0.1.1-mac-arm64-UNSIGNED-DEV.dmg
hdiutil verify apps/desktop/release/Aivoya-Lead-Collector-0.1.1-mac-arm64-UNSIGNED-DEV.dmg
```

Expected: file exists, SHA-256 is printed, and `hdiutil verify` reports success.

- [ ] **Step 6: Run a packaged startup smoke test without credentials**

Mount the DMG, launch the app with startup diagnostics, confirm the login view renders, then quit. Do not automate or record a real admin password. The user performs final online credential acceptance interactively.

- [ ] **Step 7: Final handoff**

Report the absolute DMG path, SHA-256, unsigned status, verification commands passed, and the one remaining manual step: the user enters the existing online admin password and confirms the workspace opens. Do not claim online login success until that manual check is completed.
