// 自定义文件夹（内容资产的「小类」归档，独立于 productId 的「大类」归档）路由测试。
// 用 in-memory MediaRepository（createMediaRuntime 的默认 repository），不连真库。
import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { afterEach, describe, expect, it } from "vitest"
import { createMediaRuntime, type MediaRuntime } from "./aivo-media-runtime"

const cleanups: Array<() => void> = []

afterEach(() => {
  while (cleanups.length) cleanups.pop()!()
})

function createTestRuntime(): MediaRuntime {
  const storageDir = mkdtempSync(path.join(tmpdir(), "aivoya-media-folders-test-"))
  cleanups.push(() => rmSync(storageDir, { recursive: true, force: true }))
  return createMediaRuntime({
    env: { AIVO_MEDIA_PROVIDER: "mock" },
    storageDir,
    now: () => "2026-09-01T00:00:00.000Z",
  })
}

function req(method: string, path: string, body?: unknown): Request {
  return new Request(`http://localhost${path}`, {
    method,
    ...(body !== undefined
      ? { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }
      : {}),
  })
}

async function listFolders(runtime: MediaRuntime) {
  const res = await runtime.handle(req("GET", "/api/v1/media/folders"))
  return { status: res.status, body: await res.json() }
}

async function createFolder(runtime: MediaRuntime, name: string) {
  const res = await runtime.handle(req("POST", "/api/v1/media/folders", { name }))
  return { status: res.status, body: await res.json() }
}

/** 走真实的文案生成任务链路（mock provider 无需 OpenAI key）造一份资产，便于验证归类。 */
async function createAsset(runtime: MediaRuntime, productId = "gear"): Promise<string> {
  const create = await runtime.handle(
    req("POST", "/api/v1/media/jobs", {
      type: "poster",
      productId,
      channel: "linkedin",
      market: "德国",
      role: "采购负责人",
    }),
  )
  const created = await create.json()
  // mock provider 是异步的：poll 到 done 才会落地资产行。
  let asset: { id: string } | undefined
  for (let i = 0; i < 5 && !asset; i += 1) {
    const poll = await (await runtime.handle(req("GET", `/api/v1/media/jobs/${created.jobId}`))).json()
    if (poll.status === "done") asset = poll.asset
  }
  if (!asset) throw new Error("test setup: asset never reached done state")
  return asset.id
}

describe("media folders api", () => {
  it("列表初始为空", async () => {
    const runtime = createTestRuntime()
    const { status, body } = await listFolders(runtime)
    expect(status).toBe(200)
    expect(body).toEqual({ ok: true, folders: [] })
  })

  it("新建文件夹后出现在列表里", async () => {
    const runtime = createTestRuntime()
    const created = await createFolder(runtime, "Q1 德国活动素材")
    expect(created.status).toBe(200)
    expect(created.body.ok).toBe(true)
    expect(created.body.folder.name).toBe("Q1 德国活动素材")
    expect(typeof created.body.folder.id).toBe("string")

    const { body } = await listFolders(runtime)
    expect(body.folders).toHaveLength(1)
    expect(body.folders[0].name).toBe("Q1 德国活动素材")
  })

  it("重名返回明确的 409 错误，不是 500", async () => {
    const runtime = createTestRuntime()
    await createFolder(runtime, "展会物料")
    const dup = await createFolder(runtime, "展会物料")
    expect(dup.status).toBe(409)
    expect(dup.body.ok).toBe(false)
    expect(dup.body.error.message).toContain("展会物料")
    expect(dup.body.error.message).toContain("已存在")

    // 冲突不应产生第二条记录。
    const { body } = await listFolders(runtime)
    expect(body.folders).toHaveLength(1)
  })

  it("空名称 / 超长名称返回 400", async () => {
    const runtime = createTestRuntime()
    const empty = await createFolder(runtime, "   ")
    expect(empty.status).toBe(400)

    const tooLong = await createFolder(runtime, "x".repeat(61))
    expect(tooLong.status).toBe(400)
  })

  it("重命名成功；重命名成已存在的另一个名字返回 409；重命名不存在的文件夹返回 404", async () => {
    const runtime = createTestRuntime()
    const a = (await createFolder(runtime, "文件夹 A")).body.folder
    await createFolder(runtime, "文件夹 B")

    const renamed = await runtime.handle(req("PATCH", `/api/v1/media/folders/${a.id}`, { name: "改名后的 A" }))
    expect(renamed.status).toBe(200)
    const renamedBody = await renamed.json()
    expect(renamedBody.ok).toBe(true)
    expect(renamedBody.folder.name).toBe("改名后的 A")

    const conflictRename = await runtime.handle(req("PATCH", `/api/v1/media/folders/${a.id}`, { name: "文件夹 B" }))
    expect(conflictRename.status).toBe(409)

    const notFound = await runtime.handle(req("PATCH", "/api/v1/media/folders/does-not-exist", { name: "随便" }))
    expect(notFound.status).toBe(404)
  })

  it("删除文件夹后其下资产变为未归类（folderId=null），资产本身不被删除", async () => {
    const runtime = createTestRuntime()
    const folder = (await createFolder(runtime, "待删除的文件夹")).body.folder
    const assetId = await createAsset(runtime)

    // 把资产移入文件夹（走资产 PATCH 路由，folderId 复用 productId 的归类模式）。
    const moved = await runtime.handle(req("PATCH", `/api/v1/media/assets/${assetId}`, { folderId: folder.id }))
    expect(moved.status).toBe(200)
    const movedBody = await moved.json()
    expect(movedBody.asset.folderId).toBe(folder.id)

    const del = await runtime.handle(req("DELETE", `/api/v1/media/folders/${folder.id}`))
    expect(del.status).toBe(200)
    const delBody = await del.json()
    expect(delBody.ok).toBe(true)

    // 文件夹从列表中消失。
    const { body: foldersAfter } = await listFolders(runtime)
    expect(foldersAfter.folders).toHaveLength(0)

    // 资产还在，但 folderId 已清空——没有被级联删除。
    const assets = await (await runtime.handle(req("GET", "/api/v1/media/assets"))).json()
    const kept = assets.assets.find((a: { id: string }) => a.id === assetId)
    expect(kept).toBeDefined()
    expect(kept.folderId).toBeNull()
  })

  it("删除不存在的文件夹返回 404", async () => {
    const runtime = createTestRuntime()
    const del = await runtime.handle(req("DELETE", "/api/v1/media/folders/does-not-exist"))
    expect(del.status).toBe(404)
  })

  it("资产 PATCH 路由：productId 与 folderId 相互独立，缺省的 key 不被清空", async () => {
    const runtime = createTestRuntime()
    const folder = (await createFolder(runtime, "独立性验证")).body.folder
    const assetId = await createAsset(runtime, "gear")

    // 只传 folderId：productId 应保持不变。
    const onlyFolder = await runtime.handle(req("PATCH", `/api/v1/media/assets/${assetId}`, { folderId: folder.id }))
    const onlyFolderBody = await onlyFolder.json()
    expect(onlyFolderBody.asset.productId).toBe("gear")
    expect(onlyFolderBody.asset.folderId).toBe(folder.id)

    // 只传 productId：folderId 应保持不变（仍然是刚才设置的那个文件夹）。
    const onlyProduct = await runtime.handle(req("PATCH", `/api/v1/media/assets/${assetId}`, { productId: "busbar" }))
    const onlyProductBody = await onlyProduct.json()
    expect(onlyProductBody.asset.productId).toBe("busbar")
    expect(onlyProductBody.asset.folderId).toBe(folder.id)

    // 空 body：没有可更新字段，400。
    const emptyPatch = await runtime.handle(req("PATCH", `/api/v1/media/assets/${assetId}`, {}))
    expect(emptyPatch.status).toBe(400)
  })

  it("移动到不存在的资产返回 404", async () => {
    const runtime = createTestRuntime()
    const folder = (await createFolder(runtime, "任意文件夹")).body.folder
    const res = await runtime.handle(req("PATCH", "/api/v1/media/assets/does-not-exist", { folderId: folder.id }))
    expect(res.status).toBe(404)
  })

  // ContentAsset.folderId 是单列外键（不含 tenantId），数据库只保证 id 全局存在。
  // 校验必须在这一层做，否则调用方能把自己的资产挂到别的租户的文件夹上；
  // 顺带保证"文件夹不存在"是明确的 404，而不是外键异常兜底成的通用服务错误。
  it("移动到当前租户不存在的文件夹返回 404，且资产原有归类不被改动", async () => {
    const runtime = createTestRuntime()
    const assetId = await createAsset(runtime, "gear")

    const res = await runtime.handle(
      req("PATCH", `/api/v1/media/assets/${assetId}`, { folderId: "folder-from-another-tenant" }),
    )
    expect(res.status).toBe(404)
    expect((await res.json()).error.message).toBe("文件夹不存在。")

    const assets = await (await runtime.handle(req("GET", "/api/v1/media/assets"))).json()
    const asset = assets.assets.find((item: { id: string }) => item.id === assetId)
    expect(asset.folderId).toBeNull()
    expect(asset.productId).toBe("gear")
  })

  it("folderId=null 不触发文件夹校验（移出归类始终可用）", async () => {
    const runtime = createTestRuntime()
    const assetId = await createAsset(runtime, "gear")
    const folder = (await createFolder(runtime, "德国客户")).body.folder

    await runtime.handle(req("PATCH", `/api/v1/media/assets/${assetId}`, { folderId: folder.id }))
    const res = await runtime.handle(req("PATCH", `/api/v1/media/assets/${assetId}`, { folderId: null }))

    expect(res.status).toBe(200)
    expect((await res.json()).asset.folderId).toBeNull()
  })
})
