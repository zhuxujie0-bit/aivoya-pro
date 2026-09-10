/**
 * 生图端口。
 *
 * 分工是刻意的：**提示词怎么来，和图怎么生成，是两件事。**
 *
 * 提示词的生成（参考图理解 → 提示词、用户文字 → 专业提示词、分层框架拼装）留在
 * 引擎里，那是效果所在，必须由我们自己掌握。而"把一段提示词变成像素"这一步是可替换的
 * 商品化能力，谁便宜用谁。
 *
 * 当前有两个实现：
 *  · `createOpenAiImageGenerator` —— 生产图片路径，直连 OpenAI-compatible images API。
 *  · `createCodexCliImageGenerator` —— 仅供测试期显式选择的本机 Codex CLI 内置生图工具。
 *
 * 端口只有一个方法，这样将来换成任何生图后端都不牵动上游。
 */
import { spawn } from 'node:child_process'
import { existsSync, statSync } from 'node:fs'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { basename, dirname, extname } from 'node:path'

/**
 * 跑一个命令并收集 stdout/stderr。
 *
 * 用 spawn 而不是 execFile，只为了一件事：**把 stdin 关掉**。
 * `codex exec` 检测到 stdin 不是终端时，会打印 "Reading additional input from stdin..."
 * 然后一直等着读——而 execFile 给的是一个既不写入也不关闭的管道，于是它等到超时为止。
 * 手动在终端里跑不会有这个问题，因为那时 stdin 是 TTY。这是"手动能跑、脚本跑不通"的真因。
 */
function runCommand(
  executable: string,
  args: readonly string[],
  timeoutMs: number,
  cwd: string,
): Promise<{ code: number | null, stdout: string, stderr: string, timedOut: boolean }> {
  return new Promise((resolve, reject) => {
    const child = spawn(executable, [...args], { cwd, stdio: ['ignore', 'pipe', 'pipe'] })
    let stdout = ''
    let stderr = ''
    let timedOut = false
    const timer = setTimeout(() => {
      timedOut = true
      child.kill('SIGTERM')
    }, timeoutMs)
    child.stdout.on('data', (chunk: Buffer) => { stdout += chunk.toString() })
    child.stderr.on('data', (chunk: Buffer) => { stderr += chunk.toString() })
    child.on('error', (error) => { clearTimeout(timer); reject(error) })
    child.on('close', (code) => { clearTimeout(timer); resolve({ code, stdout, stderr, timedOut }) })
  })
}

export interface ImageGenerationRequest {
  /** 已经由分层框架拼装好的完整提示词。生成器不得改写它。 */
  readonly prompt: string
  /** 生成结果要写到的绝对路径。 */
  readonly outputPath: string
  /** 参考图绝对路径。有则走图生图，无则文生图。 */
  readonly referenceImagePaths?: readonly string[]
  /**
   * 画面朝向。视频首帧必须是横版——竖图送进图生视频会被裁掉两边，
   * 而实测 Codex 不指定时会给出竖版或方图。
   */
  readonly orientation?: 'landscape' | 'portrait' | 'square'
}

export interface ImageGenerationResult {
  readonly outputPath: string
  readonly bytes: number
  readonly generator: string
}

export interface ImageGenerator {
  generate(request: ImageGenerationRequest): Promise<ImageGenerationResult>
}

export interface OpenAiImageGeneratorOptions {
  /** 单次图片请求的超时时间。 */
  readonly timeoutMs?: number
  /** Optional runtime environment override for embedders that do not use process.env directly. */
  readonly env?: Readonly<{
    OPENAI_IMAGE_API_KEY?: string
    OPENAI_API_KEY?: string
    OPENAI_IMAGE_BASE_URL?: string
    OPENAI_BASE_URL?: string
    OPENAI_IMAGE_MODEL?: string
  }>
  /**
   * 出网用的 fetch。默认是全局 fetch —— 而 Node 内建的 fetch 不读 HTTP(S)_PROXY，
   * 在需要代理的部署里会直接 `TypeError: fetch failed`。仓库里另一条生图路径
   * （worker 的内容资产）早就自己挂了 undici ProxyAgent，这里补上同一个注入口，
   * 由调用方把已经解析好环境的那个 fetch 传进来。
   * 这个包因此不需要依赖 undici，零配置时行为与过去完全一致。
   */
  readonly fetchImpl?: typeof fetch
}

/** Product-reference limit shared with the factory-tour frame provider. */
export const OPENAI_IMAGE_MAX_REFERENCE_IMAGES = 4

/**
 * Generates an image through the OpenAI-compatible Images API.
 *
 * This deliberately fails closed without a key. The factory-tour production path must not
 * silently switch to a local generator or manufacture a placeholder when billing credentials are
 * missing. The environment names mirror the content-asset image provider.
 */
export function createOpenAiImageGenerator(
  options: OpenAiImageGeneratorOptions = {},
): ImageGenerator {
  const timeoutMs = options.timeoutMs ?? 90_000
  const env = options.env ?? process.env
  const fetchImpl = options.fetchImpl ?? ((input, init) => globalThis.fetch(input, init))

  return {
    async generate(request) {
      const apiKey = env.OPENAI_IMAGE_API_KEY || env.OPENAI_API_KEY
      if (!apiKey) {
        throw new Error('OPENAI_IMAGE_API_KEY_NOT_CONFIGURED: set OPENAI_IMAGE_API_KEY or OPENAI_API_KEY')
      }

      const baseUrl = (env.OPENAI_IMAGE_BASE_URL
        || env.OPENAI_BASE_URL
        || 'https://api.openai.com').replace(/\/+$/u, '')
      const model = env.OPENAI_IMAGE_MODEL || 'gpt-image-1'
      const references = request.referenceImagePaths ?? []
      if (references.length > OPENAI_IMAGE_MAX_REFERENCE_IMAGES) {
        throw new Error(`OPENAI_IMAGE_REFERENCE_LIMIT_EXCEEDED:${OPENAI_IMAGE_MAX_REFERENCE_IMAGES}`)
      }

      const signal = AbortSignal.timeout(timeoutMs)
      const endpoint = references.length > 0
        ? `${baseUrl}/v1/images/edits`
        : `${baseUrl}/v1/images/generations`
      const headers = references.length > 0
        ? { Authorization: `Bearer ${apiKey}` }
        : { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` }
      let body: string | FormData
      if (references.length > 0) {
        const form = new FormData()
        form.append('model', model)
        form.append('prompt', request.prompt)
        form.append('n', '1')
        form.append('size', imageSize(request.orientation))
        for (const path of references) {
          if (!existsSync(path)) throw new Error(`OPENAI_IMAGE_REFERENCE_MISSING:${path}`)
          const bytes = await readFile(path)
          form.append(
            'image[]',
            new Blob([new Uint8Array(bytes)], { type: referenceImageMimeType(path) }),
            basename(path),
          )
        }
        body = form
      } else {
        body = JSON.stringify({
          model,
          prompt: request.prompt,
          n: 1,
          size: imageSize(request.orientation),
        })
      }

      try {
        const response = await fetchImpl(endpoint, {
          method: 'POST',
          headers,
          body,
          signal,
        })
        if (!response.ok) {
          throw new Error(`OPENAI_IMAGE_GENERATION_FAILED:HTTP_${response.status}`)
        }

        // The same signal remains attached while undici consumes the response body. Do not clear a
        // fetch-only timer here: a server can send headers and then leave response.json() hanging.
        const payload = await response.json() as {
          data?: readonly { b64_json?: string; url?: string }[]
        }
        const item = payload.data?.[0]
        let bytes: Uint8Array | undefined
        if (item?.b64_json) {
          bytes = Uint8Array.from(Buffer.from(item.b64_json, 'base64'))
        } else if (item?.url) {
          const imageResponse = await fetchImpl(item.url, { signal })
          if (imageResponse.ok) bytes = new Uint8Array(await imageResponse.arrayBuffer())
        }
        if (!bytes || bytes.byteLength === 0) {
          throw new Error('OPENAI_IMAGE_RESPONSE_INVALID: response did not contain image bytes')
        }

        await mkdir(dirname(request.outputPath), { recursive: true })
        await writeFile(request.outputPath, bytes)
        return {
          outputPath: request.outputPath,
          bytes: bytes.byteLength,
          generator: 'openai-images',
        }
      } catch (error) {
        if (signal.aborted || (error instanceof Error && /^(?:AbortError|TimeoutError)$/u.test(error.name))) {
          throw new Error(`OPENAI_IMAGE_GENERATION_TIMEOUT:${timeoutMs}ms`)
        }
        if (error instanceof Error && error.message.startsWith('OPENAI_IMAGE_')) throw error
        throw new Error(`OPENAI_IMAGE_GENERATION_REQUEST_FAILED:${error instanceof Error ? error.message : String(error)}`)
      }
    },
  }
}

function imageSize(orientation: ImageGenerationRequest['orientation']): '1536x1024' | '1024x1536' | '1024x1024' {
  if (orientation === 'portrait') return '1024x1536'
  if (orientation === 'landscape') return '1536x1024'
  return '1024x1024'
}

function referenceImageMimeType(path: string): 'image/jpeg' | 'image/png' | 'image/webp' {
  const extension = extname(path).toLowerCase()
  if (extension === '.jpg' || extension === '.jpeg') return 'image/jpeg'
  if (extension === '.webp') return 'image/webp'
  return 'image/png'
}

/**
 * 并发生成多张图。
 *
 * 成本上并发与串行等价 —— 计费看的是生成了几张图，不是分几次请求。
 * 所以这里省下的墙钟时间是净收益：单张 90–150 秒，六镜串行要 10–15 分钟，
 * 并发后接近单张耗时。
 *
 * 仍然限并发数：每一路 codex exec 都是一个独立的 agent 会话，占内存也占本机资源，
 * 无节制铺开会把机器拖垮，反而更慢。默认 3 路是本机实测的稳妥值。
 *
 * 单张失败不拖垮整批：失败的那张返回错误对象，调用方决定是重试还是放弃该镜。
 */
export type BatchImageOutcome =
  | { readonly ok: true, readonly index: number, readonly result: ImageGenerationResult }
  | { readonly ok: false, readonly index: number, readonly error: string }

export async function generateImagesConcurrently(
  generator: ImageGenerator,
  requests: readonly ImageGenerationRequest[],
  options: { readonly concurrency?: number, readonly onSettled?: (outcome: BatchImageOutcome) => void } = {},
): Promise<BatchImageOutcome[]> {
  const concurrency = Math.max(1, Math.min(options.concurrency ?? 3, requests.length || 1))
  const outcomes: BatchImageOutcome[] = new Array(requests.length)
  let next = 0

  async function worker(): Promise<void> {
    for (;;) {
      const index = next
      next += 1
      const request = requests[index]
      if (!request) return
      let outcome: BatchImageOutcome
      try {
        outcome = { ok: true, index, result: await generator.generate(request) }
      } catch (error) {
        outcome = { ok: false, index, error: error instanceof Error ? error.message : String(error) }
      }
      outcomes[index] = outcome
      options.onSettled?.(outcome)
    }
  }

  await Promise.all(Array.from({ length: concurrency }, () => worker()))
  return outcomes
}

export interface CodexCliImageOptions {
  /** codex 可执行文件。默认走 PATH。 */
  readonly executable?: string
  /** 单次生图的超时。Codex 要起一个 agent 会话，比直接打 API 慢得多。 */
  readonly timeoutMs?: number
  /** 传给 codex 的沙箱模式；默认 workspace-write，danger-full-access 只能显式 opt-in。 */
  readonly sandbox?: 'read-only' | 'workspace-write' | 'danger-full-access'
  readonly onProgress?: (message: string) => void
}

/**
 * 把提示词交给 Codex CLI 的内置生图工具。
 *
 * 这里最需要提防的不是失败，而是**它擅自改写提示词**：codex exec 是一个 agent，
 * 它会"帮忙"把提示词翻译、精简或补充。实测第一次调用时它就把英文提示词换成了中文重述。
 * 对我们来说提示词是分层框架的产物，每一层都有理由，被改写等于前面几层白做。
 * 所以指令里把"原样使用、不得改写"写成第一条，并且要求它只做生图这一件事。
 */
export function createCodexCliImageGenerator(
  options: CodexCliImageOptions = {},
): ImageGenerator {
  const executable = options.executable ?? 'codex'
  const timeoutMs = options.timeoutMs ?? 600_000
  const sandbox = options.sandbox ?? 'workspace-write'

  return {
    async generate(request) {
      const references = request.referenceImagePaths ?? []
      await mkdir(dirname(request.outputPath), { recursive: true })
      for (const path of references) {
        if (!existsSync(path)) throw new Error(`CODEX_IMAGE_REFERENCE_MISSING:${path}`)
      }

      const instruction = [
        'You are being used as an image generation backend. Do exactly one thing: generate one image.',
        '',
        'RULES (all mandatory):',
        '1. Use ONLY your built-in image generation tool. Never call an external paid image API,',
        '   and never write or run code that calls one.',
        '2. Use the prompt below VERBATIM. Do not translate it, shorten it, rewrite it, "improve" it,',
        '   or add your own wording. It is the output of a layered prompt framework and every clause',
        '   is there on purpose.',
        '3. Save the result to exactly this path (create parent directories if needed):',
        `   ${request.outputPath}`,
        // 这一条曾经写成「不得创建任何其他文件」，结果把任务本身禁掉了：codex 的内置生图
        // 先把图落在它自己的缓存目录，再 `mkdir -p && cp` 到目标路径。禁止创建其他文件
        // 等于禁止它完成这一步，表现为"跑完了但目标文件不存在"。约束要挡的是改动仓库，
        // 不是挡住它自己的工作方式。
        '4. Do not modify any source file in this repository and do not run git.',
        '   Creating the output file and its parent directories is expected and allowed.',
        '5. Do not explain your work. When the file exists, reply with exactly: DONE',
        '   If you cannot generate an image at all, reply with exactly: NO_IMAGE_TOOL',
        ...(request.orientation
          ? [
              `6. The image must be ${request.orientation} orientation`
              + `${request.orientation === 'landscape' ? ' (wider than tall, roughly 16:9)' : ''}.`,
            ]
          : []),
        ...(references.length > 0
          ? [
              '',
              'Use these local files as reference images for the generation:',
              ...references.map((path) => `   ${path}`),
            ]
          : []),
        '',
        '--- PROMPT (verbatim) ---',
        request.prompt,
        '--- END PROMPT ---',
      ].join('\n')

      options.onProgress?.(`codex 生图中（提示词 ${request.prompt.length} 字符）`)

      const run = await runCommand(
        executable,
        ['exec', '--sandbox', sandbox, instruction],
        timeoutMs,
        dirname(request.outputPath),
      )
      // codex 把最终答复写 stdout（就一行），工具调用与进度全写 stderr。两者都要留。
      const transcript = `${run.stdout}\n${run.stderr}`
      const timedOut = run.timedOut

      // 只在 stdout（最终答复）里判，且要求整行就是这个词。
      // 不能扫整个 transcript：指令原文里就写着 NO_IMAGE_TOOL，而 codex 会把指令回显到
      // stderr，扫全文等于每次都命中自己写的那句话，把成功也判成"没有生图工具"。
      const finalReply = run.stdout.trim()
      if (finalReply.split('\n').some((line) => line.trim() === 'NO_IMAGE_TOOL')) {
        throw new Error('CODEX_IMAGE_NO_TOOL: 这台机器上的 Codex 没有可用的内置生图工具')
      }
      if (!existsSync(request.outputPath)) {
        throw new Error(
          `CODEX_IMAGE_NO_OUTPUT: ${timedOut ? `codex 超时(${timeoutMs}ms)` : 'codex 跑完了'}`
          + `但目标文件不存在 —— ${request.outputPath}\n`
          + `codex 输出尾部（含 stderr）：${transcript.slice(-1200)}`,
        )
      }
      const bytes = statSync(request.outputPath).size
      if (bytes < 1024) {
        throw new Error(`CODEX_IMAGE_TOO_SMALL: ${bytes} bytes，不像是一张真图`)
      }
      options.onProgress?.(`codex 生图完成（${(bytes / 1e6).toFixed(2)} MB）`)
      return { outputPath: request.outputPath, bytes, generator: 'codex-cli-builtin' }
    },
  }
}
