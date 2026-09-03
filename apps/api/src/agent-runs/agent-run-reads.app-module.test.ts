import { type ExecutionContext, ForbiddenException } from '@nestjs/common'
import { HEADERS_METADATA, PATH_METADATA } from '@nestjs/common/constants'
import { Reflector } from '@nestjs/core'
import { Test } from '@nestjs/testing'
import { loadNodeConfig } from '@aivoya/config'
import { describe, expect, it } from 'vitest'

import { AppModule } from '../app.module.js'
import { PermissionGuard } from '../auth/permission.guard.js'
import { AgentRunReadsController } from './agent-run-reads.controller.js'
import { AgentRunReadsService } from './agent-run-reads.service.js'

describe('Agent run read routes in the non-storage AppModule graph', () => {
  it('mounts the read controller without storage and enforces job.read metadata', async () => {
    const config = loadNodeConfig({
      NODE_ENV: 'test', APP_ENV: 'test',
      DATABASE_URL: 'postgresql://test:test@127.0.0.1:5432/test',
      REDIS_URL: 'redis://127.0.0.1:6379',
      WEB_ORIGIN: 'http://127.0.0.1:3344', LOG_LEVEL: 'error',
    }, 'api')
    const module = await Test.createTestingModule({ imports: [AppModule.register(config)] })
      .overrideProvider(AgentRunReadsService).useValue({
        summary: async () => ({}),
        list: async () => ({ items: [] }),
      })
      .compile()
    const controller = module.get(AgentRunReadsController)
    const guard = new PermissionGuard(module.get(Reflector))

    expect(controller).toBeInstanceOf(AgentRunReadsController)
    expect(Reflect.getMetadata(PATH_METADATA, AgentRunReadsController)).toBe('agent-runs')
    expect(Reflect.getMetadata(PATH_METADATA, controller.summary)).toBe('summary')
    expect(Reflect.getMetadata(PATH_METADATA, controller.list)).toBe('/')
    expect(Reflect.getMetadata(HEADERS_METADATA, controller.summary)).toContainEqual({
      name: 'Cache-Control', value: 'no-store',
    })
    expect(Reflect.getMetadata(HEADERS_METADATA, controller.list)).toContainEqual({
      name: 'Cache-Control', value: 'no-store',
    })
    expect(() => guard.canActivate(context(controller.summary as Handler, []))).toThrow(ForbiddenException)
    expect(guard.canActivate(context(controller.summary as Handler, ['job.read']))).toBe(true)
    expect(guard.canActivate(context(controller.list as Handler, ['job.read']))).toBe(true)
    await module.close()
  })
})

type Handler = (...args: never[]) => unknown

function context(handler: Handler, permissions: string[]): ExecutionContext {
  return {
    getHandler: () => handler,
    getClass: () => AgentRunReadsController,
    switchToHttp: () => ({
      getRequest: () => ({ auth: { permissions } }),
      getResponse: () => undefined,
      getNext: () => undefined,
    }),
  } as unknown as ExecutionContext
}
