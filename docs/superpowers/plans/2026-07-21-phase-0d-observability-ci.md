# Phase 0D Observability, Health, and CI Implementation Plan

> 运行时更新（2026-09-08）：项目现用 Node 26，执行以根 AGENTS.md、.nvmrc 和 docs/node-runtime.md 为准。下文 Node24 为历史记录；旧 use-node24 入口已转发到26，不要按旧 PATH 强制切回24。

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add correlated, secret-safe telemetry, dependency-aware health checks, graceful shutdown, browser regression coverage, and CI gates that prove the complete Phase 0 foundation is releasable.

**Architecture:** `@aivoya/observability` owns framework-independent request context, Pino logging, redaction, and the `ErrorReporter` abstraction. API and Worker provide thin lifecycle adapters, while health probes expose only status and latency. GitHub Actions runs fast static gates first, then real PostgreSQL/Redis integration, web smoke, migration, and workspace build gates.

**Tech Stack:** Node.js 24 LTS, npm 11, TypeScript 5.9, Pino, AsyncLocalStorage, Sentry Node SDK, NestJS Express, Vitest, Playwright, Testcontainers, GitHub Actions.

## Global Constraints

- Node.js is `>=24 <25`; npm is `>=11 <12`; CI uses Node 24.
- The only lockfile is the repository-root `package-lock.json`.
- The Aivoya Vite/React frontend uses port 3344 with `strictPort`, `base: './'`, the existing plugin order, single-file output, and HashRouter behavior unchanged.
- The NestJS API uses port 3355; `/health/live` and `/health/ready` are outside `/api/v1`.
- Production must not register development login, test-task endpoints, or test-task processors.
- PostgreSQL 16 is the only source of truth; Redis/BullMQ and SSE wakeups are rebuildable.
- Every tenant operation uses an interactive transaction with transaction-local tenant, actor, and request settings plus forced PostgreSQL RLS.
- Logs and error reports must never contain authorization headers, cookies, passwords, keys, message bodies, upload bodies, complete request bodies, or raw idempotency keys.
- New behavior is test-driven: observe the named failing test before adding the minimal implementation.
- Each task ends with the exact verification command and an intentional commit.

---

## File Responsibility Map

| File | Responsibility |
|---|---|
| `packages/observability/src/request-context.ts` | Phase 0B-owned AsyncLocalStorage context consumed by telemetry |
| `packages/observability/src/redaction.ts` | Recursive allowlist/denylist secret redaction |
| `packages/observability/src/logger.ts` | Pino construction and context-aware child loggers |
| `packages/observability/src/error-reporter.ts` | Noop/Sentry-independent reporting contract |
| `packages/observability/src/sentry-error-reporter.ts` | Dynamic Sentry initialization and `beforeSend` sanitization |
| `apps/api/src/common/request-context.middleware.ts` | Phase 0B-owned request ID and ALS entry consumed by telemetry |
| `apps/api/src/common/http-logging.interceptor.ts` | One completion log per request and one boundary error log |
| `apps/worker/src/observability/worker-context.ts` | Request/correlation/job context around a Worker attempt |
| `apps/api/src/health/health.service.ts` | API liveness/readiness dependency checks |
| `apps/api/src/health/health.controller.ts` | Stable public probe payloads |
| `apps/worker/src/health/worker-readiness.ts` | PostgreSQL/Redis readiness for Worker runtime |
| `apps/api/src/lifecycle/graceful-shutdown.ts` | Stop HTTP, notify/close SSE, close dependencies |
| `apps/worker/src/lifecycle/graceful-shutdown.ts` | Pause and drain Worker/Dispatcher/Reconciler roles |
| `tests/e2e/web-routes.spec.ts` | Existing HashRouter route regression coverage |
| `tests/e2e/phase-zero-smoke.spec.ts` | API/session/worker/SSE foundation smoke flow |
| `.github/workflows/ci.yml` | Pull-request and main branch quality gates |
| `.github/workflows/nightly.yml` | Fault injection and prior-snapshot migration gates |
| `scripts/verify-phase-zero.mjs` | Deterministic local final acceptance runner |

---

### Task 1: Correlated request and worker logging with enforced redaction

**Files:**

- Create: `packages/observability/src/redaction.ts`
- Create: `packages/observability/src/logger.ts`
- Create: `packages/observability/src/redaction.test.ts`
- Create: `apps/api/src/common/http-logging.interceptor.ts`
- Create: `apps/api/src/common/http-logging.interceptor.test.ts`
- Create: `apps/worker/src/observability/worker-context.ts`
- Modify: `packages/observability/src/index.ts`
- Modify: `apps/api/src/app.module.ts`
- Modify: `apps/api/src/bootstrap.ts`
- Modify: `apps/api/src/main.ts`
- Modify: `packages/observability/package.json`

**Interfaces:**

- Consumes: `NodeConfig` from `@aivoya/config`, Phase 0B `RequestContext` and singleton `requestContextStore`, and authenticated actor/tenant fields populated by Phase 0B guards.
- Produces: `createLogger(options)`, `withWorkerContext(input, callback)`, and a Pino `Logger` available to API and Worker.

- [ ] **Step 1: Write the failing redaction test**

Create `packages/observability/src/redaction.test.ts`:

```ts
import { describe, expect, it } from 'vitest';
import { sanitizeForTelemetry } from './redaction.js';

describe('sanitizeForTelemetry', () => {
  it('removes secrets and body content recursively', () => {
    const result = sanitizeForTelemetry({
      requestId: 'req-1',
      headers: { authorization: 'Bearer secret', cookie: 'session=secret', accept: 'json' },
      password: 'secret',
      idempotencyKey: 'raw-key',
      body: { emailBody: 'private', safeCode: 'E_BAD_REQUEST' },
      tenantId: 'tenant-1',
    });

    expect(JSON.stringify(result)).not.toMatch(/secret|private|raw-key/);
    expect(result).toMatchObject({ requestId: 'req-1', tenantId: 'tenant-1' });
  });
});
```

- [ ] **Step 2: Run the package test and observe the missing redaction module**

Run: `npm exec --workspace @aivoya/observability vitest run src/redaction.test.ts`

Expected: FAIL because `redaction.ts` does not exist.

- [ ] **Step 3: Implement deterministic redaction**

Create `packages/observability/src/redaction.ts`:

```ts
const denied = /authorization|cookie|password|secret|token|api[-_]?key|idempotency[-_]?key|body|content|email/i;
const allowed = new Set([
  'requestId', 'traceId', 'spanId', 'correlationId', 'causationId', 'tenantId', 'actorId',
  'membershipId', 'sessionId', 'jobId', 'jobType', 'generation', 'attempt', 'method',
  'routeTemplate', 'statusCode', 'durationMs', 'service', 'environment', 'version', 'level',
  'message', 'name', 'type', 'code', 'stack', 'safeCode', 'error',
]);

export function sanitizeForTelemetry(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sanitizeForTelemetry);
  if (!value || typeof value !== 'object') return value;
  return Object.fromEntries(
    Object.entries(value as Record<string, unknown>)
      .filter(([key]) => !denied.test(key) && allowed.has(key))
      .map(([key, child]) => [key, sanitizeForTelemetry(child)]),
  );
}
```

- [ ] **Step 4: Implement context-aware Pino construction and exports**

Create `packages/observability/src/logger.ts`:

```ts
import pino, { type Logger } from 'pino';
import { requestContextStore } from './request-context.js';
import { sanitizeForTelemetry } from './redaction.js';

export interface LoggerOptions {
  service: string;
  environment: string;
  version: string;
  level: string;
}

export function createLogger(options: LoggerOptions): Logger {
  return pino({
    level: options.level,
    base: { service: options.service, environment: options.environment, version: options.version },
    timestamp: pino.stdTimeFunctions.isoTime,
    redact: {
      paths: ['req.headers.authorization', 'req.headers.cookie', '*.password', '*.secret', '*.token', '*.body'],
      censor: '[REDACTED]',
    },
    mixin: () => sanitizeForTelemetry(requestContextStore.get() ?? {}) as Record<string, unknown>,
    hooks: {
      logMethod(args, method) {
        const [first, ...rest] = args;
        if (first && typeof first === 'object') {
          return method.apply(this, [sanitizeForTelemetry(first), ...rest]);
        }
        return method.apply(this, args);
      },
    },
  });
}
```

Modify `packages/observability/src/index.ts` so it exports the two new modules while retaining the Phase 0B request-context export:

```ts
export * from './logger.js';
export * from './redaction.js';
export * from './request-context.js';
```

Run from the repository root so only the root lockfile changes:

```bash
npm install --workspace @aivoya/observability pino
```

Set the package export to this exact value while preserving the package name, scripts, and dev dependencies created in Phase 0A:

```json
{
  "type": "module",
  "exports": {
    ".": {
      "types": "./dist/index.d.ts",
      "default": "./dist/index.js"
    }
  },
  "dependencies": {
    "pino": "^9.0.0"
  }
}
```

- [ ] **Step 5: Write and run the failing Nest interceptor test**

Create `apps/api/src/common/http-logging.interceptor.test.ts`:

```ts
import { describe, expect, it, vi } from 'vitest';
import { firstValueFrom, of, throwError } from 'rxjs';
import { HttpLoggingInterceptor } from './http-logging.interceptor.js';

function context(statusCode = 200) {
  return {
    switchToHttp: () => ({
      getRequest: () => ({ method: 'GET', route: { path: '/api/v1/me' } }),
      getResponse: () => ({ statusCode }),
    }),
  } as never;
}

describe('HttpLoggingInterceptor', () => {
  it('logs one completion record', async () => {
    const info = vi.fn();
    const error = vi.fn();
    const interceptor = new HttpLoggingInterceptor({ info, error } as never, () => 10);
    await firstValueFrom(interceptor.intercept(context(), { handle: () => of('ok') }));
    expect(info).toHaveBeenCalledTimes(1);
    expect(info).toHaveBeenCalledWith(
      expect.objectContaining({ method: 'GET', routeTemplate: '/api/v1/me', statusCode: 200 }),
      'http.request.completed',
    );
  });

  it('logs one boundary error and rethrows it', async () => {
    const info = vi.fn();
    const error = vi.fn();
    const interceptor = new HttpLoggingInterceptor({ info, error } as never, () => 10);
    const failure = new Error('boom');
    await expect(firstValueFrom(interceptor.intercept(
      context(500),
      { handle: () => throwError(() => failure) },
    ))).rejects.toBe(failure);
    expect(error).toHaveBeenCalledTimes(1);
    expect(info).not.toHaveBeenCalled();
  });
});
```

Run: `npm exec --workspace @aivoya/api vitest run src/common/http-logging.interceptor.test.ts`

Expected: FAIL because `HttpLoggingInterceptor` does not exist.

- [ ] **Step 6: Add the API and Worker adapters**

Create `apps/api/src/common/http-logging.interceptor.ts`:

```ts
import { Inject, Injectable, type CallHandler, type ExecutionContext, type NestInterceptor } from '@nestjs/common';
import type { Logger } from 'pino';
import { catchError, Observable, tap, throwError } from 'rxjs';

export const APP_LOGGER = Symbol('APP_LOGGER');

@Injectable()
export class HttpLoggingInterceptor implements NestInterceptor {
  constructor(
    @Inject(APP_LOGGER) private readonly logger: Pick<Logger, 'info' | 'error'>,
    private readonly now: () => number = () => performance.now(),
  ) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const startedAt = this.now();
    const http = context.switchToHttp();
    const request = http.getRequest<{ method: string; route?: { path?: string } }>();
    const response = http.getResponse<{ statusCode: number }>();
    const fields = () => ({
      method: request.method,
      routeTemplate: request.route?.path ?? 'unknown',
      statusCode: response.statusCode,
      durationMs: Math.max(0, this.now() - startedAt),
    });

    return next.handle().pipe(
      tap(() => this.logger.info(fields(), 'http.request.completed')),
      catchError((error: unknown) => {
        this.logger.error({ ...fields(), error }, 'http.request.failed');
        return throwError(() => error);
      }),
    );
  }
}
```

Keep the Phase 0B `RequestContextMiddleware` registered for all routes. Provide `APP_LOGGER` from the single logger created during bootstrap and register `HttpLoggingInterceptor` as `APP_INTERCEPTOR`.

Create `apps/worker/src/observability/worker-context.ts`:

```ts
import { requestContextStore, type RequestContext } from '@aivoya/observability';

export interface WorkerContextInput extends Pick<RequestContext,
  'requestId' | 'tenantId' | 'actorId' | 'correlationId' | 'causationId' |
  'jobId' | 'jobType' | 'generation' | 'attempt'> {
  traceId?: string;
}

export function withWorkerContext<T>(input: WorkerContextInput, callback: () => T): T {
  return requestContextStore.run({
    ...input,
    traceId: input.traceId ?? input.requestId,
    source: 'worker',
    membershipId: null,
    sessionId: null,
    permissions: [],
  }, callback);
}
```

- [ ] **Step 7: Verify logging and commit**

Run: `npm exec --workspace @aivoya/observability vitest run && npm exec --workspace @aivoya/api vitest run src/common/http-logging.interceptor.test.ts && npm run typecheck`

Expected: all named tests PASS and typecheck exits 0.

```bash
git add package.json package-lock.json packages/observability apps/api/src/common apps/api/src/app.module.ts apps/api/src/main.ts apps/worker/src/observability
git commit -m "feat(observability): add correlated secret-safe logging"
```

---

### Task 2: Noop and Sentry error reporting boundary

**Files:**

- Create: `packages/observability/src/error-reporter.ts`
- Create: `packages/observability/src/sentry-error-reporter.ts`
- Create: `packages/observability/src/error-reporter.test.ts`
- Modify: `packages/observability/src/index.ts`
- Modify: `packages/observability/package.json`
- Modify: `apps/api/src/main.ts`
- Modify: `apps/worker/src/main.ts`

**Interfaces:**

- Consumes: `sanitizeForTelemetry`, `RequestContext`, and `NodeConfig.sentry`.
- Produces: `ErrorReporter.capture(error, context)`, `ErrorReporter.flush(timeoutMs)`, `NoopErrorReporter`, and `createErrorReporter(config)`.

- [ ] **Step 1: Write the failing reporter tests**

Create `packages/observability/src/error-reporter.test.ts`:

```ts
import { describe, expect, it, vi } from 'vitest';
import { NoopErrorReporter, createErrorReporter } from './error-reporter.js';

describe('error reporting', () => {
  it('uses a zero-network noop reporter without a DSN', async () => {
    const importer = vi.fn();
    const reporter = await createErrorReporter({ dsn: undefined, environment: 'test', release: 'sha' }, importer);
    expect(reporter).toBeInstanceOf(NoopErrorReporter);
    expect(importer).not.toHaveBeenCalled();
  });

  it('noop flush resolves true', async () => {
    expect(await new NoopErrorReporter().flush(2_000)).toBe(true);
  });
});
```

- [ ] **Step 2: Run the test and observe the missing implementation**

Run: `npm exec --workspace @aivoya/observability vitest run src/error-reporter.test.ts`

Expected: FAIL because `error-reporter.ts` does not exist.

- [ ] **Step 3: Implement the framework-independent contract and lazy selection**

Create `packages/observability/src/error-reporter.ts`:

```ts
export interface ErrorReporterContext {
  requestId?: string;
  tenantId?: string | null;
  actorId?: string | null;
  jobId?: string;
  code?: string;
  [key: string]: unknown;
}

export interface ErrorReporter {
  capture(error: unknown, context?: ErrorReporterContext): void;
  flush(timeoutMs: number): Promise<boolean>;
}

export interface ErrorReporterConfig {
  dsn: string | undefined;
  environment: string;
  release: string;
  tracesSampleRate?: number;
}

export class NoopErrorReporter implements ErrorReporter {
  capture(): void {}
  async flush(): Promise<boolean> { return true; }
}

type ReporterImporter = () => Promise<{ createSentryErrorReporter(config: ErrorReporterConfig): ErrorReporter }>;

export async function createErrorReporter(
  config: ErrorReporterConfig,
  importer: ReporterImporter = () => import('./sentry-error-reporter.js'),
): Promise<ErrorReporter> {
  if (!config.dsn) return new NoopErrorReporter();
  return (await importer()).createSentryErrorReporter(config);
}
```

- [ ] **Step 4: Implement Sentry sanitization**

Run:

```bash
npm install --workspace @aivoya/observability @sentry/node
```

Create `packages/observability/src/sentry-error-reporter.ts`:

```ts
import * as Sentry from '@sentry/node';
import type { ErrorReporter, ErrorReporterConfig, ErrorReporterContext } from './error-reporter.js';
import { sanitizeForTelemetry } from './redaction.js';

class SentryErrorReporter implements ErrorReporter {
  capture(error: unknown, context: ErrorReporterContext = {}): void {
    Sentry.withScope((scope) => {
      scope.setExtras(sanitizeForTelemetry(context) as Record<string, unknown>);
      Sentry.captureException(error);
    });
  }

  flush(timeoutMs: number): Promise<boolean> {
    return Sentry.flush(Math.min(timeoutMs, 2_000));
  }
}

export function createSentryErrorReporter(config: ErrorReporterConfig): ErrorReporter {
  Sentry.init({
    dsn: config.dsn,
    environment: config.environment,
    release: config.release,
    sendDefaultPii: false,
    tracesSampleRate: config.tracesSampleRate ?? (config.environment === 'production' ? 0.05 : 0),
    beforeSend(event) {
      delete event.request;
      delete event.user;
      event.extra = sanitizeForTelemetry(event.extra) as Record<string, unknown>;
      return event;
    },
  });
  return new SentryErrorReporter();
}
```

- [ ] **Step 5: Wire process boundaries and verify**

In API and Worker bootstrap, create one reporter after validated config. Capture only unhandled API 5xx, uncaught exceptions/rejections, and Worker terminal failures. Flush for at most 2 seconds during shutdown. Do not capture expected 4xx or intermediate retry failures.

Run: `npm exec --workspace @aivoya/observability vitest run src/error-reporter.test.ts src/redaction.test.ts && npm run typecheck`

Expected: PASS with the importer call count at zero when DSN is absent.

```bash
git add package.json package-lock.json packages/observability apps/api/src/main.ts apps/worker/src/main.ts
git commit -m "feat(observability): add privacy-safe error reporting"
```

---

### Task 3: Dependency-aware liveness and readiness

**Files:**

- Create: `apps/api/src/health/health.types.ts`
- Modify: `apps/api/src/health/health.service.ts`
- Modify: `apps/api/src/health/health.controller.ts`
- Create: `apps/api/src/health/health.module.ts`
- Create: `apps/api/src/health/dependency-probes.ts`
- Create: `apps/api/src/health/dependency-probes.test.ts`
- Create: `apps/api/src/health/health.service.test.ts`
- Create: `apps/worker/src/health/worker-readiness.ts`
- Create: `apps/worker/src/health/worker-readiness.test.ts`
- Modify: `apps/api/src/app.module.ts`
- Modify: `apps/api/src/main.ts`
- Modify: `apps/api/package.json`
- Modify: `package-lock.json`

**Interfaces:**

- Consumes: Phase 0A `NodeConfig`, `getPrismaClient()`, Redis `ping()`, and HTTP `fetch()` for optional MinIO/Mailpit probes.
- Produces: `createHealthDependencies(input)`, exact public `HealthResponse`, `/health/live`, `/health/ready`, and `checkWorkerReadiness(dependencies)`.

- [ ] **Step 1: Write the failing API readiness tests**

Create `apps/api/src/health/health.service.test.ts`:

```ts
import { describe, expect, it, vi } from 'vitest';
import { HealthService } from './health.service.js';

const healthy = (name: string) => ({ name, check: vi.fn().mockResolvedValue(undefined) });
const failed = (name: string) => ({ name, check: vi.fn().mockRejectedValue(new Error('secret-host')) });

describe('HealthService', () => {
  it('keeps live independent from dependencies', () => {
    expect(new HealthService([]).live()).toEqual({ status: 'ok' });
  });

  it('fails ready when PostgreSQL fails without exposing the error', async () => {
    const result = await new HealthService([
      { ...failed('postgresql'), requiredForApi: true },
      { ...healthy('redis'), requiredForApi: false },
    ]).ready();

    expect(result.status).toBe('unavailable');
    expect(JSON.stringify(result)).not.toContain('secret-host');
  });

  it('reports optional Redis as degraded', async () => {
    const result = await new HealthService([
      { ...healthy('postgresql'), requiredForApi: true },
      { ...failed('redis'), requiredForApi: false },
    ]).ready();
    expect(result.status).toBe('degraded');
  });
});
```

- [ ] **Step 2: Run the test and observe the missing service**

Run: `npm exec --workspace @aivoya/api vitest run src/health/health.service.test.ts`

Expected: FAIL because `HealthService` does not exist.

- [ ] **Step 3: Implement bounded dependency checks**

Create `apps/api/src/health/health.types.ts`:

```ts
import type { DependencyHealth, HealthResponse } from '@aivoya/contracts';

export const HEALTH_DEPENDENCIES = Symbol('HEALTH_DEPENDENCIES');

export interface HealthDependency {
  name: string;
  requiredForApi: boolean;
  check(): Promise<void>;
}

export type DependencyStatus = DependencyHealth;
export type { HealthResponse };
```

Create `apps/api/src/health/health.service.ts`:

```ts
import { Inject, Injectable } from '@nestjs/common';
import { HEALTH_DEPENDENCIES, type DependencyStatus, type HealthDependency, type HealthResponse } from './health.types.js';

const DEPENDENCY_TIMEOUT_MS = 750;
const TOTAL_TIMEOUT_MS = 2_000;

async function boundedCheck(dependency: HealthDependency): Promise<DependencyStatus> {
  const startedAt = performance.now();
  try {
    await Promise.race([
      dependency.check(),
      new Promise<never>((_, reject) => setTimeout(() => reject(new Error('timeout')), DEPENDENCY_TIMEOUT_MS)),
    ]);
    return { name: dependency.name, status: 'ok', latencyMs: Math.round(performance.now() - startedAt) };
  } catch {
    return { name: dependency.name, status: 'unavailable', latencyMs: Math.round(performance.now() - startedAt) };
  }
}

@Injectable()
export class HealthService {
  constructor(@Inject(HEALTH_DEPENDENCIES) private readonly dependencies: HealthDependency[]) {}

  live(): HealthResponse {
    return { status: 'ok' };
  }

  async ready(): Promise<HealthResponse> {
    const checks = Promise.all(this.dependencies.map(boundedCheck));
    const dependencies = await Promise.race([
      checks,
      new Promise<DependencyStatus[]>((resolve) => setTimeout(
        () => resolve(this.dependencies.map(({ name }) => ({ name, status: 'unavailable', latencyMs: TOTAL_TIMEOUT_MS }))),
        TOTAL_TIMEOUT_MS,
      )),
    ]);
    const requiredFailure = dependencies.some((result, index) =>
      result.status === 'unavailable' && this.dependencies[index]?.requiredForApi,
    );
    const optionalFailure = dependencies.some((result) => result.status === 'unavailable');
    return { status: requiredFailure ? 'unavailable' : optionalFailure ? 'degraded' : 'ok', dependencies };
  }
}
```

- [ ] **Step 4: Add exact public controllers and migration readiness**

Create `apps/api/src/health/health.controller.ts`:

```ts
import { Controller, Get, Res } from '@nestjs/common';
import type { Response } from 'express';
import { HealthService } from './health.service.js';

@Controller('health')
export class HealthController {
  constructor(private readonly health: HealthService) {}

  @Get('live')
  live() {
    return this.health.live();
  }

  @Get('ready')
  async ready(@Res() response: Response) {
    const result = await this.health.ready();
    return response.status(result.status === 'unavailable' ? 503 : 200).json(result);
  }
}
```

Create `apps/api/src/health/dependency-probes.ts`:

```ts
import type { HealthDependency } from './health.types.js';

export interface HealthProbeInput {
  expectedMigration: string;
  redisRequired: boolean;
  s3HealthUrl?: string;
  mailpitHealthUrl?: string;
  queryDatabase(sql: string): Promise<readonly Record<string, unknown>[]>;
  pingRedis(): Promise<string>;
  fetchUrl(url: string): Promise<{ ok: boolean }>;
}

export function createHealthDependencies(input: HealthProbeInput): HealthDependency[] {
  const dependencies: HealthDependency[] = [
    { name: 'postgresql', requiredForApi: true, check: async () => {
      await input.queryDatabase('SELECT 1');
    } },
    { name: 'migration', requiredForApi: true, check: async () => {
      const rows = await input.queryDatabase(
        'SELECT migration_name FROM _prisma_migrations WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL ORDER BY finished_at DESC LIMIT 1',
      );
      if (rows[0]?.migration_name !== input.expectedMigration) throw new Error('migration mismatch');
    } },
    { name: 'redis', requiredForApi: input.redisRequired, check: async () => {
      if (await input.pingRedis() !== 'PONG') throw new Error('redis ping failed');
    } },
  ];
  for (const [name, url] of [['minio', input.s3HealthUrl], ['mailpit', input.mailpitHealthUrl]] as const) {
    if (url) dependencies.push({ name, requiredForApi: false, check: async () => {
      if (!(await input.fetchUrl(url)).ok) throw new Error(`${name} unavailable`);
    } });
  }
  return dependencies;
}
```

Create `dependency-probes.test.ts` with injected fakes and assert: expected migration passes; a different migration fails; Redis required flag is preserved; missing optional URLs omit those probes; HTTP failures reject without leaking their URL through `HealthService.ready()`.

Create `apps/api/src/health/health.module.ts`:

```ts
import { type DynamicModule, Module } from '@nestjs/common';
import { HealthController } from './health.controller.js';
import { HealthService } from './health.service.js';
import { HEALTH_DEPENDENCIES, type HealthDependency } from './health.types.js';

@Module({})
export class HealthModule {
  static register(dependencies: HealthDependency[]): DynamicModule {
    return {
      module: HealthModule,
      controllers: [HealthController],
      providers: [
        { provide: HEALTH_DEPENDENCIES, useValue: dependencies },
        HealthService,
      ],
    };
  }
}
```

Install `ioredis` in the API workspace. During `bootstrapApi`, construct one lazy Redis client and pass `createHealthDependencies()` real closures backed by `getPrismaClient().$queryRawUnsafe(sql)`, `redis.ping()`, and `fetch`. Use expected migration `20260721100000_reliable_jobs_events`; derive Redis required, MinIO health URL, and Mailpit health URL from validated config. Import `HealthModule.register(dependencies)` while constructing the dynamic AppModule. Preserve the Phase 0A global prefix exclusion rather than adding a second prefix call.

- [ ] **Step 5: Add Worker readiness tests and implementation**

Create `apps/worker/src/health/worker-readiness.test.ts`:

```ts
import { describe, expect, it, vi } from 'vitest';
import { checkWorkerReadiness } from './worker-readiness.js';

const ok = vi.fn().mockResolvedValue(undefined);
const fail = vi.fn().mockRejectedValue(new Error('down'));

describe('checkWorkerReadiness', () => {
  it.each([
    [{ postgresql: fail, redis: ok }, false],
    [{ postgresql: ok, redis: fail }, false],
    [{ postgresql: ok, redis: ok }, true],
  ] as const)('requires both PostgreSQL and Redis', async (dependencies, ready) => {
    expect(await checkWorkerReadiness(dependencies)).toEqual({ ready });
  });
});
```

Create `apps/worker/src/health/worker-readiness.ts`:

```ts
export interface WorkerReadinessDependencies {
  postgresql(): Promise<void>;
  redis(): Promise<void>;
}

export async function checkWorkerReadiness(
  dependencies: WorkerReadinessDependencies,
): Promise<{ ready: boolean }> {
  const results = await Promise.allSettled([dependencies.postgresql(), dependencies.redis()]);
  return { ready: results.every((result) => result.status === 'fulfilled') };
}
```

- [ ] **Step 6: Verify and commit**

Run: `npm exec --workspace @aivoya/api vitest run src/health/health.service.test.ts && npm exec --workspace @aivoya/worker vitest run src/health/worker-readiness.test.ts && npm run typecheck`

Expected: all tests PASS; TypeScript exits 0.

```bash
git add apps/api/src/health apps/api/src/app.module.ts apps/api/src/main.ts apps/worker/src/health
git commit -m "feat(health): add dependency-aware readiness probes"
```

---

### Task 4: Deterministic graceful shutdown

**Files:**

- Create: `apps/api/src/lifecycle/graceful-shutdown.ts`
- Create: `apps/api/src/lifecycle/graceful-shutdown.test.ts`
- Create: `apps/worker/src/lifecycle/graceful-shutdown.ts`
- Create: `apps/worker/src/lifecycle/graceful-shutdown.test.ts`
- Modify: `apps/api/src/main.ts`
- Modify: `apps/worker/src/main.ts`

**Interfaces:**

- Consumes: API HTTP server, `SseConnectionRegistry`, Prisma pool, `ErrorReporter`, Worker, Dispatcher, and Reconciler lifecycle handles.
- Produces: `installApiShutdown(options)` and `installWorkerShutdown(options)` with idempotent first signal and forced second signal semantics.

- [ ] **Step 1: Write failing ordered-shutdown tests**

Create `apps/api/src/lifecycle/graceful-shutdown.test.ts` and use `createApiShutdown(options)` so the test invokes the returned handler directly rather than sending an OS signal. Each option appends its name to `calls`. The required assertion is:

```ts
expect(calls).toEqual([
  'stopAccepting',
  'broadcastShutdown',
  'closeSse',
  'closeDatabase',
  'flushErrors',
]);
```

Create the Worker equivalent with this exact expected order:

```ts
expect(calls).toEqual([
  'pauseWorker',
  'stopDispatcher',
  'stopReconciler',
  'drainWorker:30000',
  'closeConnections',
  'flushErrors:2000',
]);
```

- [ ] **Step 2: Run tests and observe missing lifecycle modules**

Run: `npm exec --workspace @aivoya/api vitest run src/lifecycle/graceful-shutdown.test.ts && npm exec --workspace @aivoya/worker vitest run src/lifecycle/graceful-shutdown.test.ts`

Expected: FAIL because both shutdown modules do not exist.

- [ ] **Step 3: Implement API shutdown**

Create `apps/api/src/lifecycle/graceful-shutdown.ts`:

```ts
export interface ApiShutdownOptions {
  stopAccepting(): Promise<void>;
  broadcastShutdown(): Promise<void>;
  closeSse(): Promise<void>;
  closeDatabase(): Promise<void>;
  flushErrors(timeoutMs: number): Promise<unknown>;
  logFailure(error: unknown): void;
  forceExit(code: number): void;
}

export function createApiShutdown(options: ApiShutdownOptions): () => Promise<void> {
  let started = false;
  return async () => {
    if (started) return options.forceExit(1);
    started = true;
    const steps = [
      () => options.stopAccepting(),
      () => options.broadcastShutdown(),
      () => options.closeSse(),
      () => options.closeDatabase(),
      () => options.flushErrors(2_000),
    ];
    for (const step of steps) {
      try { await step(); } catch (error) { options.logFailure(error); }
    }
  };
}

export function installApiShutdown(options: ApiShutdownOptions): void {
  const shutdown = createApiShutdown(options);
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
}
```

- [ ] **Step 4: Implement Worker shutdown**

Create `apps/worker/src/lifecycle/graceful-shutdown.ts`:

```ts
export interface WorkerShutdownOptions {
  pauseWorker(): Promise<void>;
  stopDispatcher(): Promise<void>;
  stopReconciler(): Promise<void>;
  drainWorker(timeoutMs: number): Promise<boolean>;
  closeConnections(): Promise<void>;
  flushErrors(timeoutMs: number): Promise<unknown>;
  logFailure(error: unknown): void;
  forceExit(code: number): void;
}

export function createWorkerShutdown(options: WorkerShutdownOptions): () => Promise<void> {
  let started = false;
  return async () => {
    if (started) return options.forceExit(1);
    started = true;
    const steps = [
      () => options.pauseWorker(),
      () => options.stopDispatcher(),
      () => options.stopReconciler(),
      () => options.drainWorker(30_000),
      () => options.closeConnections(),
      () => options.flushErrors(2_000),
    ];
    for (const step of steps) {
      try { await step(); } catch (error) { options.logFailure(error); }
    }
  };
}

export function installWorkerShutdown(options: WorkerShutdownOptions): void {
  const shutdown = createWorkerShutdown(options);
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
}
```

- [ ] **Step 5: Wire bootstraps and verify**

Use the actual HTTP server close callback, `SseConnectionRegistry`, database pool, BullMQ Worker, dispatcher loop and reconciler loop. Do not call `process.exit(0)` after the first signal; allow handles to close naturally.

Run: `npm exec --workspace @aivoya/api vitest run src/lifecycle/graceful-shutdown.test.ts && npm exec --workspace @aivoya/worker vitest run src/lifecycle/graceful-shutdown.test.ts && npm run typecheck`

Expected: both ordered-shutdown suites PASS and typecheck exits 0.

```bash
git add apps/api/src/lifecycle apps/api/src/main.ts apps/worker/src/lifecycle apps/worker/src/main.ts
git commit -m "feat(runtime): add graceful API and worker shutdown"
```

---

### Task 5: Existing-web Playwright regression suite

**Files:**

- Create: `playwright.config.ts`
- Create: `tests/e2e/web-routes.spec.ts`
- Create: `tests/e2e/phase-zero-smoke.spec.ts`
- Create: `tests/e2e/helpers/session.ts`
- Modify: `package.json`
- Modify: `.gitignore`

**Interfaces:**

- Consumes: Web 3344, API 3355, development seed credentials, test echo-job route, SSE client contract.
- Produces: `npm run test:e2e:web` and `npm run test:e2e:phase-zero` release gates.

- [ ] **Step 1: Add Playwright and write the route matrix test**

Add `@playwright/test` as a root dev dependency and root scripts:

```json
{
  "test:e2e:web": "playwright test tests/e2e/web-routes.spec.ts",
  "test:e2e:phase-zero": "PHASE_ZERO_E2E=true playwright test tests/e2e/phase-zero-smoke.spec.ts"
}
```

Create `tests/e2e/web-routes.spec.ts`:

```ts
import { expect, test } from '@playwright/test';

const routes = [
  '/login', '/', '/products', '/products/demo', '/content', '/search', '/leads',
  '/campaigns', '/campaigns/demo', '/inbox', '/analytics', '/agents', '/settings',
];

for (const route of routes) {
  test(`renders hash route ${route}`, async ({ page }) => {
    const fatalErrors: string[] = [];
    page.on('pageerror', (error) => fatalErrors.push(error.message));
    await page.goto(`/#${route}`);
    await expect(page.locator('#root')).not.toBeEmpty();
    await page.reload();
    await expect(page.locator('#root')).not.toBeEmpty();
    expect(fatalErrors).toEqual([]);
  });
}
```

- [ ] **Step 2: Run against the current unmigrated setup and observe the port failure**

Run: `npm run test:e2e:web`

Expected: FAIL with connection refused because `playwright.config.ts` does not yet start the already-configured 3344 Web server.

- [ ] **Step 3: Configure exact web/API servers and verify 13 routes**

Create `playwright.config.ts`:

```ts
import { defineConfig, devices } from '@playwright/test';

export default defineConfig({
  testDir: './tests/e2e',
  timeout: 30_000,
  fullyParallel: false,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['github'], ['html', { open: 'never' }]] : 'line',
  use: {
    baseURL: 'http://127.0.0.1:3344',
    trace: 'on-first-retry',
    screenshot: 'only-on-failure',
    ...devices['Desktop Chrome'],
  },
  webServer: [
    {
      command: 'npm run dev:web -- --host 127.0.0.1',
      url: 'http://127.0.0.1:3344',
      reuseExistingServer: !process.env.CI,
      timeout: 120_000,
    },
    ...(process.env.PHASE_ZERO_E2E === 'true' ? [{
      command: 'concurrently -k -n api,worker "npm:dev:api" "npm:dev:worker"',
      url: 'http://127.0.0.1:3355/health/live',
      reuseExistingServer: !process.env.CI,
      timeout: 120_000,
      env: { ...process.env, APP_ENV: 'development', NODE_ENV: 'test', DEV_LOGIN_ENABLED: 'true' },
    }] : []),
  ],
});
```

Append exactly these generated paths to `.gitignore`:

```gitignore
test-results/
playwright-report/
.playwright/
```

Run: `npm run test:e2e:web`

Expected: `13 passed` and no fatal browser errors.

- [ ] **Step 4: Write the complete Phase 0 smoke scenario**

Create `tests/e2e/helpers/session.ts`:

```ts
import { expect, type BrowserContext } from '@playwright/test';

export async function loginDevelopmentSession(context: BrowserContext): Promise<void> {
  const response = await context.request.post('http://127.0.0.1:3355/api/v1/dev/login', {
    data: {
      email: process.env.E2E_DEV_EMAIL,
      password: process.env.E2E_DEV_PASSWORD,
      tenantSlug: process.env.E2E_TENANT_SLUG,
    },
  });
  expect(response.status()).toBe(204);
  const session = (await context.cookies()).find((cookie) => cookie.name === 'aivoya_session');
  expect(session?.httpOnly).toBe(true);
}
```

Create `tests/e2e/phase-zero-smoke.spec.ts`:

```ts
import { expect, test } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { loginDevelopmentSession } from './helpers/session.js';

test('login, idempotent job, SSE resume, and logout', async ({ context, page }) => {
  await loginDevelopmentSession(context);

  const me = await context.request.get('http://127.0.0.1:3355/api/v1/me');
  expect(me.status()).toBe(200);
  expect(await me.json()).toMatchObject({
    user: { id: expect.any(String) },
    tenant: { id: expect.any(String) },
    membership: { id: expect.any(String) },
    roles: expect.any(Array),
    permissions: expect.any(Array),
    entitlements: expect.any(Object),
  });

  await page.goto('/');
  const key = randomUUID();
  const payload = { text: 'phase-zero-smoke' };
  const first = await context.request.post('http://127.0.0.1:3355/api/v1/dev/test-jobs', {
    headers: { 'Idempotency-Key': key },
    data: payload,
  });
  expect(first.status()).toBe(202);
  const accepted = await first.json() as { jobId: string };

  const replay = await context.request.post('http://127.0.0.1:3355/api/v1/dev/test-jobs', {
    headers: { 'Idempotency-Key': key },
    data: payload,
  });
  expect(replay.headers()['idempotency-replayed']).toBe('true');
  expect((await replay.json()).jobId).toBe(accepted.jobId);

  await expect.poll(async () => {
    const response = await context.request.get(
      `http://127.0.0.1:3355/api/v1/dev/test-jobs/${accepted.jobId}`,
    );
    return (await response.json()).status;
  }).toBe('SUCCEEDED');

  const replayedEvents = await page.evaluate(async () => {
    const response = await fetch('http://127.0.0.1:3355/api/v1/events?cursor=0', {
      credentials: 'include',
      headers: { Accept: 'text/event-stream' },
    });
    const reader = response.body?.getReader();
    if (!reader) throw new Error('SSE response has no body');
    const decoder = new TextDecoder();
    let text = '';
    while (!text.includes('event: job.succeeded')) {
      const next = await reader.read();
      if (next.done) break;
      text += decoder.decode(next.value, { stream: true });
    }
    await reader.cancel();
    return text;
  });
  expect(replayedEvents).toContain('event: job.succeeded');
  expect(replayedEvents).toContain(accepted.jobId);

  const lastId = [...replayedEvents.matchAll(/^id: (\d+)$/gm)].at(-1)?.[1];
  expect(lastId).toBeTruthy();
  const resumed = await page.evaluate(async (cursor) => {
    const response = await fetch('http://127.0.0.1:3355/api/v1/events', {
      credentials: 'include',
      headers: { Accept: 'text/event-stream', 'Last-Event-ID': cursor },
    });
    const reader = response.body?.getReader();
    await reader?.cancel();
    return response.status;
  }, lastId!);
  expect(resumed).toBe(200);

  expect((await context.request.post('http://127.0.0.1:3355/api/v1/auth/logout')).status()).toBe(204);
  expect((await context.request.get('http://127.0.0.1:3355/api/v1/me')).status()).toBe(401);
});
```

The test environment supplies `E2E_DEV_EMAIL`, `E2E_DEV_PASSWORD`, and `E2E_TENANT_SLUG` from the development seed; no production credential is committed.

- [ ] **Step 5: Verify and commit**

Run after Compose is healthy, migrations are deployed, and the Phase 0 development seed exists: `npm run test:e2e:web && npm run test:e2e:phase-zero`

Expected: 13 route tests PASS; the Phase 0 login/job/SSE/logout flow PASS.

`test:e2e:phase-zero` owns only Web/API/Worker process startup. PostgreSQL, Redis, migrations, and seed are explicit prerequisites supplied by `verify:phase-zero` or the operator runbook; the command must fail clearly rather than create or reset infrastructure implicitly.

```bash
git add package.json package-lock.json .gitignore playwright.config.ts tests/e2e
git commit -m "test(e2e): cover web routes and phase zero smoke flow"
```

---

### Task 6: Pull-request CI and nightly fault-injection gates

**Files:**

- Create: `.github/workflows/ci.yml`
- Create: `.github/workflows/nightly.yml`
- Create: `scripts/verify-node-baseline.mjs`
- Create: `scripts/verify-production-routes.mjs`
- Create: `scripts/verify-production-routes.test.mjs`
- Create: `scripts/restore-previous-test-snapshot.mjs`
- Create: `tests/fixtures/database/previous.sql`
- Modify: `apps/worker/package.json`
- Modify: `package.json`
- Modify: `package-lock.json`

**Interfaces:**

- Consumes: all root scripts produced by Phase 0A–0D and Docker Compose health checks.
- Produces: required GitHub checks `quality`, `migration`, `integration`, `web-smoke`, and `build`; nightly `fault-injection` and `upgrade-migration`; stable Worker subpath export `@aivoya/worker/processor-registry`; root commands `test:production-guards` and `verify:production-routes`.

- [ ] **Step 1: Add and red-test the Node/lockfile baseline verifier**

Create `scripts/verify-node-baseline.mjs`:

```js
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const major = Number(process.versions.node.split('.')[0]);
if (major !== 24) throw new Error(`Expected Node 24, received ${process.version}`);

for (const parent of ['apps', 'packages']) {
  for (const child of readdirSync(parent)) {
    if (existsSync(join(parent, child, 'package-lock.json'))) {
      throw new Error(`Workspace lockfile is forbidden: ${parent}/${child}/package-lock.json`);
    }
  }
}
if (existsSync('tests/package-lock.json')) {
  throw new Error('Workspace lockfile is forbidden: tests/package-lock.json');
}
```

Run locally on any non-24 runtime: `node scripts/verify-node-baseline.mjs`

Expected: FAIL with `Expected Node 24`; in CI Node 24 it must PASS. This intentional local failure proves the version gate rather than blocking plan work.

- [ ] **Step 2: Create the pull-request workflow**

Install the formatter and add its root check script:

```bash
npm install --save-dev prettier
npm pkg set 'scripts.format:check=prettier --check .'
```

Create `.github/workflows/ci.yml`:

```yaml
name: ci
on:
  pull_request:
  push:
    branches: [main]
permissions:
  contents: read
concurrency:
  group: ci-${{ github.ref }}
  cancel-in-progress: true
env:
  APP_ENV: test
  NODE_ENV: test
  DATABASE_URL: postgresql://aivoya_app:dev-only-app@127.0.0.1:5432/aivoya
  DATABASE_DIRECT_URL: postgresql://aivoya_migrator:dev-only-migrator@127.0.0.1:5432/aivoya
  REDIS_URL: redis://127.0.0.1:6379
  WEB_ORIGIN: http://127.0.0.1:3344
  AIVOYA_MIGRATOR_PASSWORD: dev-only-migrator
  AIVOYA_APP_PASSWORD: dev-only-app
  AIVOYA_WORKER_PASSWORD: dev-only-worker
jobs:
  quality:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with: { node-version: 24, cache: npm }
      - run: npm ci
      - run: node scripts/verify-node-baseline.mjs
      - run: npm run format:check
      - run: npm run lint
      - run: npm run typecheck
      - run: npm test
  migration:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with: { node-version: 24, cache: npm }
      - run: npm ci
      - run: docker compose up -d --wait postgres
      - run: npm run db:generate
      - run: npm run db:deploy
      - run: npm run test:integration --workspace @aivoya/database -- src/tenant-rls.integration.test.ts
      - if: always()
        run: docker compose down -v
  integration:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with: { node-version: 24, cache: npm }
      - run: npm ci
      - run: npm run test:integration
  web-smoke:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with: { node-version: 24, cache: npm }
      - run: npm ci
      - run: npx playwright install --with-deps chromium
      - run: npm run build --workspace @aivoya/web
      - run: npm run test:e2e:web
  build:
    runs-on: ubuntu-latest
    needs: [quality, migration, integration, web-smoke]
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with: { node-version: 24, cache: npm }
      - run: npm ci
      - run: cp .env.example .env
      - run: docker compose up -d --wait
      - run: npm run db:deploy
      - run: npm run build
      - run: npm run test:production-guards
      - run: npm run verify:production-routes
      - if: always()
        run: docker compose down -v
```

Secrets used by later provider integrations remain GitHub encrypted secrets and are never embedded in workflow YAML.

- [ ] **Step 3: Red-test the complete production-only surface contract**

Expose the existing Phase 0C registry factory as an explicit, stable Worker package subpath by merging this `exports` object into `apps/worker/package.json`; retain the existing package name, scripts, dependencies, and all other fields:

```json
{
  "exports": {
    "./processor-registry": {
      "types": "./dist/processors/processor-registry.d.ts",
      "default": "./dist/processors/processor-registry.js"
    }
  }
}
```

This export exposes only the side-effect-free `createProcessorRegistry(appEnv)` factory from Phase 0C. Do not export the Worker bootstrap or inspect source text, because either approach would make the production verification depend on process startup or formatting.

Create `scripts/verify-production-routes.test.mjs`:

```js
import assert from 'node:assert/strict';
import test from 'node:test';
import {
  PRODUCTION_ROUTE_PROBES,
  assertProductionWorkerRegistry,
} from './verify-production-routes.mjs';

test('production probes cover every development-only HTTP route', () => {
  assert.deepEqual(PRODUCTION_ROUTE_PROBES, [
    { method: 'POST', path: '/api/v1/dev/login' },
    { method: 'POST', path: '/api/v1/dev/test-jobs' },
    { method: 'GET', path: '/api/v1/dev/test-jobs/00000000-0000-4000-8000-000000000001' },
  ]);
});

test('production Worker registry omits the echo processor', () => {
  assert.doesNotThrow(() => assertProductionWorkerRegistry());
});
```

Run after Phase 0C and the workspace build exist:

`npm run build && node --test scripts/verify-production-routes.test.mjs`

Expected: FAIL because `verify-production-routes.mjs` does not export the complete three-route probe list or `assertProductionWorkerRegistry`.

- [ ] **Step 4: Implement executable production HTTP and Worker-registry verification**

Create `scripts/verify-production-routes.mjs`:

```js
import 'dotenv/config';
import { spawn } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import { createProcessorRegistry } from '@aivoya/worker/processor-registry';

const API_ORIGIN = 'http://127.0.0.1:3355';
const ECHO_JOB_TYPE = 'system.test.echo.v1';

export const PRODUCTION_ROUTE_PROBES = Object.freeze([
  Object.freeze({ method: 'POST', path: '/api/v1/dev/login' }),
  Object.freeze({ method: 'POST', path: '/api/v1/dev/test-jobs' }),
  Object.freeze({ method: 'GET', path: '/api/v1/dev/test-jobs/00000000-0000-4000-8000-000000000001' }),
]);

export function assertProductionWorkerRegistry() {
  const registry = createProcessorRegistry('production');
  if (registry.has(ECHO_JOB_TYPE)) {
    throw new Error(`Production Worker registry contains forbidden processor ${ECHO_JOB_TYPE}`);
  }
}

async function waitForApi() {
  for (let attempt = 0; attempt < 40; attempt += 1) {
    try {
      if ((await fetch(`${API_ORIGIN}/health/live`, { signal: AbortSignal.timeout(750) })).ok) return;
    } catch {}
    await delay(250);
  }
  throw new Error('Production API did not become live on port 3355 within 10 seconds');
}

export async function verifyProductionGuards() {
  assertProductionWorkerRegistry();
  const api = spawn(process.execPath, ['apps/api/dist/main.js'], {
    env: {
      ...process.env,
      APP_ENV: 'production',
      NODE_ENV: 'production',
      PORT: '3355',
      DEV_LOGIN_ENABLED: 'false',
    },
    stdio: ['ignore', 'inherit', 'inherit'],
  });

  try {
    await waitForApi();
    for (const probe of PRODUCTION_ROUTE_PROBES) {
      const response = await fetch(`${API_ORIGIN}${probe.path}`, {
        method: probe.method,
        signal: AbortSignal.timeout(2_000),
      });
      if (response.status !== 404) {
        throw new Error(`${probe.method} ${probe.path} returned ${response.status}, expected 404`);
      }
    }
  } finally {
    api.kill('SIGTERM');
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await verifyProductionGuards();
  process.stdout.write('Production development surfaces are absent\n');
}
```

Add these exact root scripts while preserving every existing root command:

```json
{
  "scripts": {
    "test:production-guards": "node --test scripts/verify-production-routes.test.mjs",
    "verify:production-routes": "node scripts/verify-production-routes.mjs"
  }
}
```

Run:

```bash
npm run build
npm run test:production-guards
npm run verify:production-routes
```

Expected: the Node suite reports `2 passed`; the executable verifier confirms all three development-only HTTP routes return `404`; the production Worker registry does not contain `system.test.echo.v1`; stdout ends with `Production development surfaces are absent`.

- [ ] **Step 5: Create nightly fault injection**

Create `.github/workflows/nightly.yml`:

```yaml
name: nightly
on:
  schedule:
    - cron: '17 18 * * *'
  workflow_dispatch:
permissions:
  contents: read
env:
  NODE_ENV: test
  APP_ENV: test
  DATABASE_URL: postgresql://aivoya_app:dev-only-app@127.0.0.1:5432/aivoya
  DATABASE_DIRECT_URL: postgresql://aivoya_migrator:dev-only-migrator@127.0.0.1:5432/aivoya
  REDIS_URL: redis://127.0.0.1:6379
  WEB_ORIGIN: http://127.0.0.1:3344
  AIVOYA_MIGRATOR_PASSWORD: dev-only-migrator
  AIVOYA_APP_PASSWORD: dev-only-app
  AIVOYA_WORKER_PASSWORD: dev-only-worker
jobs:
  fault-injection:
    runs-on: ubuntu-latest
    timeout-minutes: 30
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with: { node-version: 24, cache: npm }
      - run: npm ci
      - run: docker compose up -d --wait
      - run: npm run db:deploy
      - run: APP_ENV=test DEV_SEED_PASSWORD=aivoya-ci-only-password npm run db:seed --workspace @aivoya/database
      - run: npm run build
      - run: npm run test:fault --workspace @aivoya/tests
      - if: always()
        run: docker compose down -v
  upgrade-migration:
    runs-on: ubuntu-latest
    timeout-minutes: 20
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with: { node-version: 24, cache: npm }
      - run: npm ci
      - run: docker compose up -d --wait postgres
      - run: npm run db:restore:previous-test-snapshot
      - run: npm run db:deploy
      - run: npm run db:generate
      - run: npm run test:integration --workspace @aivoya/database -- src/tenant-rls.integration.test.ts
      - if: always()
        run: docker compose down -v
```

The Phase 0C `test:fault` suite must drive all four real kill/stop/flush cases and assert one persisted result rather than relying on process exit alone.

Create `tests/fixtures/database/previous.sql` for the initial pre-Phase-0 state:

```sql
BEGIN;
-- The repository had no production database schema before Phase 0.
COMMIT;
```

Create `scripts/restore-previous-test-snapshot.mjs`:

```js
import { spawnSync } from 'node:child_process';

const databaseUrl = process.env.DATABASE_DIRECT_URL;
if (!databaseUrl) throw new Error('DATABASE_DIRECT_URL is required');
const result = spawnSync(
  'psql',
  [databaseUrl, '-v', 'ON_ERROR_STOP=1', '-f', 'tests/fixtures/database/previous.sql'],
  { stdio: 'inherit' },
);
if (result.status !== 0) process.exit(result.status ?? 1);
```

Add `"db:restore:previous-test-snapshot": "node scripts/restore-previous-test-snapshot.mjs"` to root scripts. Every later schema release replaces `previous.sql` with the immediately preceding released snapshot before changing migrations.

- [ ] **Step 6: Validate workflow syntax and commit**

Run: `npm exec prettier --check .github/workflows/ci.yml .github/workflows/nightly.yml package.json && npm run typecheck`

Expected: formatting and typecheck exit 0. GitHub-hosted fault injection is verified by the first nightly/manual run and then becomes a required branch-health signal.

```bash
git add .github/workflows scripts/verify-node-baseline.mjs scripts/verify-production-routes.mjs scripts/verify-production-routes.test.mjs scripts/restore-previous-test-snapshot.mjs tests/fixtures/database/previous.sql apps/worker/package.json package.json package-lock.json
git commit -m "ci: enforce phase zero quality and recovery gates"
```

---

### Task 7: One-command Phase 0 acceptance and operator runbook

**Files:**

- Create: `scripts/verify-phase-zero.mjs`
- Create: `docs/backend/phase-zero-runbook.md`
- Create: `tests/integration/phase-zero-acceptance.test.ts`
- Modify: `package.json`

**Interfaces:**

- Consumes: all prior root scripts, Compose services, API/Worker health, seeded two-tenant fixtures, echo task and SSE endpoint.
- Produces: `npm run verify:phase-zero` as the final local and CI acceptance command.

- [ ] **Step 1: Write the failing acceptance orchestrator test**

Create `tests/integration/phase-zero-acceptance.test.ts` that imports `PHASE_ZERO_STEPS` and asserts this exact order:

```ts
expect(PHASE_ZERO_STEPS.map((step) => step.name)).toEqual([
  'baseline', 'install', 'compose', 'migration', 'migration-validation', 'seed', 'quality', 'integration',
  'build', 'web-smoke', 'production-routes', 'phase-zero-smoke',
]);
```

Run: `npm exec vitest run tests/integration/phase-zero-acceptance.test.ts`

Expected: FAIL because `verify-phase-zero.mjs` does not exist.

- [ ] **Step 2: Implement the deterministic runner**

Create `scripts/verify-phase-zero.mjs`:

```js
import { spawn } from 'node:child_process';
import { pathToFileURL } from 'node:url';

const PHASE_ZERO_ENV = {
  NODE_ENV: 'test',
  APP_ENV: 'test',
  DATABASE_URL: 'postgresql://aivoya_app:dev-only-app@127.0.0.1:5432/aivoya',
  DATABASE_DIRECT_URL: 'postgresql://aivoya_migrator:dev-only-migrator@127.0.0.1:5432/aivoya',
  REDIS_URL: 'redis://127.0.0.1:6379',
  WEB_ORIGIN: 'http://127.0.0.1:3344',
  AIVOYA_MIGRATOR_PASSWORD: 'dev-only-migrator',
  AIVOYA_APP_PASSWORD: 'dev-only-app',
  AIVOYA_WORKER_PASSWORD: 'dev-only-worker',
};

export const PHASE_ZERO_STEPS = [
  { name: 'baseline', command: 'node', args: ['scripts/verify-node-baseline.mjs'] },
  { name: 'install', command: 'npm', args: ['ci'] },
  { name: 'compose', command: 'npm', args: ['run', 'infra:up'] },
  { name: 'migration', command: 'npm', args: ['run', 'db:deploy'] },
  { name: 'migration-validation', command: 'npm', args: ['run', 'db:validate'] },
  {
    name: 'seed', command: 'npm', args: ['run', 'db:seed', '--workspace', '@aivoya/database'],
    env: { APP_ENV: 'test', DEV_SEED_PASSWORD: 'aivoya-ci-only-password' },
  },
  { name: 'quality', command: 'npm', args: ['run', 'check'] },
  { name: 'integration', command: 'npm', args: ['run', 'test:integration'] },
  { name: 'build', command: 'npm', args: ['run', 'build'] },
  { name: 'web-smoke', command: 'npm', args: ['run', 'test:e2e:web'] },
  { name: 'production-routes', command: 'npm', args: ['run', 'verify:production-routes'] },
  {
    name: 'phase-zero-smoke', command: 'npm', args: ['run', 'test:e2e:phase-zero'],
    env: {
      E2E_DEV_EMAIL: 'admin@aivoya.local',
      E2E_DEV_PASSWORD: 'aivoya-ci-only-password',
      E2E_TENANT_SLUG: 'aivoya-demo',
    },
  },
];

function run(command, args, env = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { stdio: 'inherit', env: { ...process.env, ...PHASE_ZERO_ENV, ...env } });
    child.once('error', reject);
    child.once('exit', (code, signal) => {
      if (code === 0) resolve();
      else reject(new Error(`${command} ${args.join(' ')} failed: code=${code} signal=${signal}`));
    });
  });
}

export async function verifyPhaseZero() {
  try {
    for (const step of PHASE_ZERO_STEPS) await run(step.command, step.args, step.env);
  } finally {
    await run('npm', ['run', 'infra:down']).catch(() => undefined);
  }
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  await verifyPhaseZero();
}
```

Add the exact root script: `"verify:phase-zero": "node scripts/verify-phase-zero.mjs"`.

- [ ] **Step 3: Write the operator runbook**

Create `docs/backend/phase-zero-runbook.md` with these literal sections and commands: `Prerequisites` (Node 24/npm 11), `First start` (`cp .env.example .env`, `npm ci`, `npm run infra:up`, `npm run db:deploy`, `APP_ENV=development DEV_SEED_PASSWORD='<local password>' npm run db:seed --workspace @aivoya/database`, `npm run dev:all`), `Endpoints` (3344, 3355, 9001, 8025), `Health semantics`, `Worker roles`, `Development login safety`, `Trace a request`, `Dead-letter recovery`, `Safe shutdown`, and `Test-only cleanup`. The cleanup section must say that `docker compose down -v` permanently deletes local database/queue/object data and must never appear in normal recovery instructions.

- [ ] **Step 4: Run complete acceptance**

Run under Node 24: `npm run verify:phase-zero`

Expected: all twelve named steps exit 0; 13 web routes pass; Phase 0 smoke passes; cleanup stops Compose without deleting persistent local volumes unless the caller selected the test-clean option.

- [ ] **Step 5: Commit the acceptance gate**

```bash
git add scripts/verify-phase-zero.mjs docs/backend/phase-zero-runbook.md tests/integration/phase-zero-acceptance.test.ts package.json package-lock.json
git commit -m "test: add phase zero acceptance gate"
```

---

## Phase 0D Completion Evidence

Before marking this sub-plan complete, capture fresh output for:

```bash
npm exec --workspace @aivoya/observability vitest run
npm exec --workspace @aivoya/api vitest run src/health src/lifecycle src/common
npm exec --workspace @aivoya/worker vitest run src/health src/lifecycle
npm run test:e2e:web
npm run test:e2e:phase-zero
npm run test:production-guards
npm run verify:production-routes
npm run verify:phase-zero
git status --short
```

Required result: every command exits 0, the web suite reports 13 passed, production returns 404 for `POST /api/v1/dev/login`, `POST /api/v1/dev/test-jobs`, and `GET /api/v1/dev/test-jobs/:id`, the production Worker registry omits `system.test.echo.v1`, Phase 0 smoke proves login → idempotent job → SSE resume → logout, and the final `git status --short` is empty.
