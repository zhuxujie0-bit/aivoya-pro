// ── 视频拼接(多镜成片 · 第⑥步)──────────────────────────────────────────────────
// 把 N 段火山 seedance 片段按顺序硬切拼成一条,保留每段自带音轨(含口播声)。
// 用捆绑的 ffmpeg-static，服务端跑，不依赖系统 ffmpeg。
// v1:concat 滤镜单遍 —— 每段统一缩放/补边到目标尺寸再拼,稳健应对个别段尺寸差异。

import { spawn } from "node:child_process";
import { promises as fs } from "node:fs";
import { existsSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import ffmpegPath from "ffmpeg-static";
import { fal } from "@fal-ai/client";

fal.config({ credentials: process.env.FAL_KEY });

// The installer package resolves this optional platform package dynamically.
// That works in plain Node, but its package.json lookup breaks after Next bundles
// the route. Point straight at the installed binary instead, as ffmpeg-core does.
const ffmpegInstallerPath = path.join(
  process.cwd(),
  "node_modules",
  "@ffmpeg-installer",
  `${process.platform}-${process.arch}`,
  process.platform === "win32" ? "ffmpeg.exe" : "ffmpeg",
);

// 解析一个【真正能跑起来】的 ffmpeg 路径。关键教训:线上 ffmpeg-static 的二进制虽在,
// 但常因部署架构/ELF loader 不匹配而无法 exec —— existsSync/可执行位都会"假阳性"通过,
// spawn 时才报 ENOENT。所以这里逐个候选【真的 spawn `-version`】,取第一个 exit 0 的,
// 一次解析后缓存。涵盖"缺失/错架构/坏 loader"三种坏档,优先用捆绑版,坏了再退系统 ffmpeg。
let _ffmpeg: string | null = null;
function probe(bin: string): Promise<boolean> {
  return new Promise((resolve) => {
    let p;
    try {
      p = spawn(bin, ["-version"], { stdio: "ignore" });
    } catch { resolve(false); return; }
    p.on("error", () => resolve(false));
    p.on("close", (code) => resolve(code === 0));
  });
}
export async function ffmpegBin(): Promise<string> {
  if (_ffmpeg) return _ffmpeg;
  const candidates = [
    ffmpegInstallerPath,
    ffmpegPath as unknown as string,
    path.join(process.cwd(), "node_modules", "ffmpeg-static", "ffmpeg"),
    "/usr/bin/ffmpeg",
    "/usr/local/bin/ffmpeg",
    "ffmpeg",
  ].filter((p): p is string => typeof p === "string" && p.length > 0);
  for (const c of candidates) {
    if (await probe(c)) return (_ffmpeg = c);
  }
  throw new Error("找不到可用的 ffmpeg —— 服务器需安装系统 ffmpeg(apt-get install -y ffmpeg)");
}

async function runFfmpeg(args: string[]): Promise<{ code: number | null; stderr: string }> {
  const bin = await ffmpegBin();
  return new Promise((resolve, reject) => {
    const p = spawn(bin, args, { stdio: ["ignore", "ignore", "pipe"] });
    let stderr = "";
    p.stderr.on("data", (d) => { stderr += d.toString(); });
    p.on("error", reject);
    p.on("close", (code) => resolve({ code, stderr }));
  });
}

async function downloadToTemp(url: string, i: number): Promise<string> {
  // HeyGen/fal 的签名直链是大文件单连接,偶发会中途 reset(undici 抛 "terminated"),
  // 单点失败就会拖垮整条拼接 → 整单退款。这里重试 3 次(指数退避),每次重新发起请求,
  // 并加 60s 超时避免某次卡死把整个 600s 请求耗光。
  let lastErr: unknown;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(60_000) });
      if (!res.ok) throw new Error(`下载片段失败 ${res.status}`);
      const buf = Buffer.from(await res.arrayBuffer());
      const tmp = path.join(os.tmpdir(), `sbclip-${randomUUID()}-${i}.mp4`);
      await fs.writeFile(tmp, buf);
      return tmp;
    } catch (e) {
      lastErr = e;
      if (attempt < 2) await new Promise((r) => setTimeout(r, 1000 * (attempt + 1)));
    }
  }
  throw new Error(`下载片段失败(重试 3 次):${lastErr instanceof Error ? lastErr.message : String(lastErr)}`);
}

// 探测片段是否带音轨(ffmpeg -i 无输出会非零退出,但 stderr 里有流信息)。
async function hasAudio(p: string): Promise<boolean> {
  const { stderr } = await runFfmpeg(["-i", p]);
  return /Stream #\d+:\d+.*: Audio:/.test(stderr);
}

async function probeDurationSec(p: string): Promise<number | null> {
  const { stderr } = await runFfmpeg(["-i", p]);
  const match = stderr.match(/Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)/);
  if (!match) return null;
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  const seconds = Number(match[3]);
  if (![hours, minutes, seconds].every(Number.isFinite)) return null;
  return hours * 3600 + minutes * 60 + seconds;
}

/**
 * 顺序拼接多段视频,返回成片的 fal.media URL。
 * 策略:逐段【归一化】到统一规格(缩放补边到 wxh、sar=1、fps;有音轨保留其口播声,无音轨补静音)
 *       → concat demuxer `-c copy` 快速拼接(参数一致才安全;copy 失败再退化重编码)。
 *       这样既保留每段的口播声,又不会被个别静音段搞崩。
 */
export async function stitchVideos(
  urls: string[],
  opts?: {
    width?: number;
    height?: number;
    fps?: number;
    bgm?: string;
    minDurationSec?: number;
    remixChunkSec?: number;
    /** 迁移新增：给了就把成片写到这个路径并返回它，不给则维持 Aivo 原行为（传 fal）。 */
    outputPath?: string;
  },
): Promise<string> {
  const clean = urls.filter((u) => typeof u === "string" && u.startsWith("http"));
  if (clean.length === 0) throw new Error("没有可拼接的有效片段");
  const W = opts?.width ?? 1080;
  const H = opts?.height ?? 1920;
  const fps = opts?.fps ?? 30;
  const bgm = typeof opts?.bgm === "string" ? opts.bgm.trim() : "";
  const remixChunkSec = Math.max(0, Number(opts?.remixChunkSec ?? 0) || 0);
  const vf = `scale=${W}:${H}:force_original_aspect_ratio=decrease,pad=${W}:${H}:(ow-iw)/2:(oh-ih)/2,setsar=1,fps=${fps}`;

  const temps: string[] = [];
  const normed: string[] = [];
  const remixPieces: string[] = [];
  const listFile = path.join(os.tmpdir(), `sblist-${randomUUID()}.txt`);
  const out = path.join(os.tmpdir(), `sbfilm-${randomUUID()}.mp4`);
  const out2 = path.join(os.tmpdir(), `sbbgm-${randomUUID()}.mp4`);
  const black = path.join(os.tmpdir(), `sbblack-${randomUUID()}.mp4`);
  const padded = path.join(os.tmpdir(), `sbpad-${randomUUID()}.mp4`);
  const padListFile = path.join(os.tmpdir(), `sbpadlist-${randomUUID()}.txt`);
  try {
    // ① 下载
    for (let i = 0; i < clean.length; i++) temps.push(await downloadToTemp(clean[i], i));

    // ② 逐段归一化(保留口播声;无音轨补静音)
    for (let i = 0; i < temps.length; i++) {
      const np = path.join(os.tmpdir(), `sbnorm-${randomUUID()}-${i}.mp4`);
      const audio = await hasAudio(temps[i]);
      const args = audio
        ? ["-y", "-loglevel", "error", "-i", temps[i], "-vf", vf, "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", "-ar", "44100", "-ac", "2", "-b:a", "192k", np]
        : ["-y", "-loglevel", "error", "-i", temps[i], "-f", "lavfi", "-i", "anullsrc=r=44100:cl=stereo", "-vf", vf, "-map", "0:v", "-map", "1:a", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "192k", "-shortest", np];
      const r = await runFfmpeg(args);
      if (existsSync(np)) normed.push(np);
      else console.warn(`[video-stitch] 归一化第${i + 1}段失败:`, r.stderr.slice(-300));
    }
    if (normed.length === 0) throw new Error("所有片段归一化失败");

    let playlist = normed;

    // ③ 如果是多素材混剪模式,先把每个素材切成 2-4 秒的小段,再轮播式交替拼接。
    // 这样生成的“源视频”本身就带混剪节奏,而不是简单顺序拼长片。
    if (remixChunkSec > 0 && normed.length > 1) {
      const minDurationSec = Math.max(0, Number(opts?.minDurationSec ?? 0) || 0);
      const sourceDurations = await Promise.all(normed.map((p) => probeDurationSec(p)));
      const maxRounds = minDurationSec > 0
        ? Math.max(2, Math.ceil(minDurationSec / remixChunkSec) + 2)
        : normed.length * 2;

      let builtDuration = 0;
      for (let round = 0; round < maxRounds; round += 1) {
        let addedThisRound = false;
        for (let index = 0; index < normed.length; index += 1) {
          const duration = sourceDurations[index] ?? 0;
          if (duration <= 0) continue;

          const safeChunk = Math.min(remixChunkSec, Math.max(1, duration));
          const latestStart = Math.max(0, duration - safeChunk);
          const start = latestStart <= 0
            ? 0
            : Math.min(latestStart, round * safeChunk);
          const piece = path.join(os.tmpdir(), `sbremix-${randomUUID()}-${index}-${round}.mp4`);
          const clipArgs = [
            "-y", "-loglevel", "error",
            "-ss", String(start),
            "-i", normed[index],
            "-t", String(safeChunk),
            "-map", "0:v:0",
          ];
          const audio = await hasAudio(normed[index]);
          if (audio) {
            clipArgs.push(
              "-map", "0:a:0",
              "-c:v", "libx264",
              "-pix_fmt", "yuv420p",
              "-c:a", "aac",
              "-ar", "44100",
              "-ac", "2",
            );
          } else {
            clipArgs.push(
              "-c:v", "libx264",
              "-pix_fmt", "yuv420p",
              "-an",
            );
          }
          clipArgs.push("-movflags", "+faststart", piece);
          const clipResult = await runFfmpeg(clipArgs);
          if (clipResult.code === 0 && existsSync(piece)) {
            remixPieces.push(piece);
            builtDuration += safeChunk;
            addedThisRound = true;
          }
          if (minDurationSec > 0 && builtDuration >= minDurationSec) break;
        }
        if (!addedThisRound || (minDurationSec > 0 && builtDuration >= minDurationSec)) break;
      }

      if (remixPieces.length > 1) {
        playlist = remixPieces;
      }
    }

    // ④ 拼接:单段直接用,多段 concat demuxer copy(参数一致),失败退化重编码
    let result = playlist[0];
    if (playlist.length > 1) {
      await fs.writeFile(listFile, playlist.map((p) => `file '${p.replace(/'/g, "'\\''")}'`).join("\n"));
      let r = await runFfmpeg(["-y", "-loglevel", "error", "-f", "concat", "-safe", "0", "-i", listFile, "-c", "copy", "-movflags", "+faststart", out]);
      if (r.code !== 0 || !existsSync(out)) {
        r = await runFfmpeg(["-y", "-loglevel", "error", "-f", "concat", "-safe", "0", "-i", listFile, "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "192k", "-movflags", "+faststart", out]);
        if (r.code !== 0 && !existsSync(out)) throw new Error(`ffmpeg 拼接失败: ${r.stderr.slice(-400)}`);
      }
      result = out;
    }

    // ⑤ 背景音乐(可选):循环垫乐并压低音量,叠在成片自带音轨(口播声)之下。
    //    传入的 bgm 必须是本地文件路径(由调用方 allowlist,不接受网络地址)。无 bgm 则跳过。
    if (bgm && existsSync(bgm)) {
      const r = await runFfmpeg([
        "-y", "-loglevel", "error",
        "-i", result, "-stream_loop", "-1", "-i", bgm,
        "-filter_complex", "[1:a]volume=0.18[bg];[0:a][bg]amix=inputs=2:duration=first:dropout_transition=0[a]",
        "-map", "0:v", "-map", "[a]",
        "-c:v", "copy", "-c:a", "aac", "-movflags", "+faststart", out2,
      ]);
      if (r.code === 0 && existsSync(out2)) result = out2;
      else console.warn(`[video-stitch] 背景音乐合成失败,改用无垫乐成片:`, r.stderr.slice(-300));
    }

    const minDurationSec = Math.max(0, Number(opts?.minDurationSec ?? 0) || 0);
    if (minDurationSec > 0) {
      const durationSec = await probeDurationSec(result);
      if (durationSec !== null && durationSec < minDurationSec) {
        const padSec = Math.max(0.1, minDurationSec - durationSec + 0.25);
        const blackResult = await runFfmpeg([
          "-y", "-loglevel", "error",
          "-f", "lavfi", "-i", `color=c=black:s=${W}x${H}:r=${fps}:d=${padSec}`,
          "-f", "lavfi", "-i", `anullsrc=r=44100:cl=stereo:d=${padSec}`,
          "-c:v", "libx264", "-pix_fmt", "yuv420p",
          "-c:a", "aac", "-b:a", "192k",
          "-shortest", "-movflags", "+faststart",
          black,
        ]);

        if (blackResult.code === 0 && existsSync(black)) {
          await fs.writeFile(
            padListFile,
            [result, black].map((p) => `file '${p.replace(/'/g, "'\\''")}'`).join("\n"),
          );
          let padResult = await runFfmpeg([
            "-y", "-loglevel", "error",
            "-f", "concat", "-safe", "0", "-i", padListFile,
            "-c", "copy", "-movflags", "+faststart",
            padded,
          ]);
          if (padResult.code !== 0 || !existsSync(padded)) {
            padResult = await runFfmpeg([
              "-y", "-loglevel", "error",
              "-f", "concat", "-safe", "0", "-i", padListFile,
              "-c:v", "libx264", "-pix_fmt", "yuv420p",
              "-c:a", "aac", "-b:a", "192k", "-movflags", "+faststart",
              padded,
            ]);
          }
          if (padResult.code === 0 && existsSync(padded)) result = padded;
          else console.warn(`[video-stitch] 补足 30 秒失败,改用原拼接成片:`, padResult.stderr.slice(-300));
        } else {
          console.warn(`[video-stitch] 黑场生成失败,改用原拼接成片:`, blackResult.stderr.slice(-300));
        }
      }
    }

    // 迁移改动：Aivo 原文只有 fal 上传这一条出口。Aivoya 没有 fal 凭据，也不该为了
    // 拿一个本地文件先把它传到第三方。给一个可选的本地落盘出口，不传就还是原行为。
    if (opts?.outputPath) {
      await fs.copyFile(result, opts.outputPath);
      return opts.outputPath;
    }
    const bytes = await fs.readFile(result);
    const blob = new Blob([new Uint8Array(bytes)], { type: "video/mp4" });
    return await fal.storage.upload(blob);
  } finally {
    for (const tp of [...temps, ...normed, ...remixPieces, listFile, out, out2, black, padded, padListFile]) { try { await fs.unlink(tp); } catch { /* ignore */ } }
  }
}
