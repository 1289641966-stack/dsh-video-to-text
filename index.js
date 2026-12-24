/**
 * Video to text · DSH Host half.
 *
 * Owns the owner-only local HTTP API, durable job history, model preparation,
 * and the pipeline that turns an uploaded video into an editable transcript:
 *   probe -> decode audio -> local SenseVoice ASR -> optional speaker
 *   diarization/dialogue grouping -> sampled-frame OCR -> exports
 *
 * Audio speech recognition uses the `sherpa-onnx-node` runtime already shipped
 * with DSH. OCR runs in a Python helper (PyAV + RapidOCR) with packages installed
 * into the plugin's pydeps directory.
 */
import { randomBytes } from 'node:crypto'
import { createWriteStream, existsSync, promises as fs } from 'node:fs'
import { spawn } from 'node:child_process'
import { createRequire } from 'node:module'
import path from 'node:path'
import os from 'node:os'
import readline from 'node:readline'
import { Transform } from 'node:stream'
import { pipeline as streamPipeline } from 'node:stream/promises'
import { fileURLToPath } from 'node:url'
import {
  buildCues, buildParagraphs, joinParagraphs, buildExports, exportFilename,
} from './lib/transcript.js'
import { parseGlossary, cleanTranscriptSegments, GLOSSARY_LIMITS } from './lib/cleaning.js'
import { normalizeSpeakerTurns, assignSpeakersToCues, buildDialogueParagraphs } from './lib/diarization.js'
import {
  parseProofreadResponse, runProofreadChunks, splitProofreadCues,
  PROOFREAD_IDLE_TIMEOUT_MS, proofreadTimeoutBudgetMs,
} from './lib/ai_proofread.js'
import { trackNativeUninstall, removeOwnedPath } from './lib/uninstall.js'
import {
  ActiveRunRegistry, listActiveJobIds, countActiveTranscriptions, withAbortableLock,
} from './lib/concurrency.js'

export const inject = ['webServer']

const PLUGIN_DIR = path.dirname(fileURLToPath(import.meta.url))
const PYTHON_WORKER = path.join(PLUGIN_DIR, 'python', 'media_worker.py')
const URL_WORKER = path.join(PLUGIN_DIR, 'python', 'url_worker.py')
const PYDEPS_DIR = path.join(PLUGIN_DIR, 'pydeps')
const PYTHON_RUNTIME_PACKAGE_DIRS = ['av', 'numpy', 'PIL', 'cv2', 'onnxruntime', 'rapidocr_onnxruntime', 'yt_dlp', 'opencc']
const PYTHON_RUNTIME_REQUIREMENTS = [
  { file: 'requirements-ocr.txt', stage: 'ocr' },
  { file: 'requirements-url.txt', stage: 'url' },
]
const ASR_WORKER = path.join(PLUGIN_DIR, 'workers', 'asr_worker.mjs')
const DIARIZE_WORKER = path.join(PLUGIN_DIR, 'workers', 'diarize_worker.mjs')
const API_PREFIX = '/api/video-to-text'
const ALLOWED_EXTENSIONS = new Set([
  'mp4', 'm4v', 'mov', 'mkv', 'webm', 'avi', 'wmv', 'flv', 'mpg', 'mpeg', 'ts', 'mts', 'm2ts', '3gp',
  'mp3', 'wav', 'm4a', 'aac', 'flac', 'ogg', 'opus', 'wma',
])
const SUPPORTED_LANGUAGES = new Set(['auto', 'zh', 'en', 'yue', 'ja', 'ko'])
const URL_PLATFORMS = new Set(['douyin', 'bilibili', 'youtube'])
const EXPORT_FORMATS = new Map([
  ['md', { extension: 'md', type: 'text/markdown; charset=utf-8' }],
  ['markdown', { extension: 'md', type: 'text/markdown; charset=utf-8' }],
  ['txt', { extension: 'txt', type: 'text/plain; charset=utf-8' }],
  ['srt', { extension: 'srt', type: 'application/x-subrip; charset=utf-8' }],
  ['json', { extension: 'json', type: 'application/json; charset=utf-8' }],
])

const HF_REPOSITORY = 'csukuangfj/sherpa-onnx-sense-voice-zh-en-ja-ko-yue-2024-07-17'
const HF_REVISION = '2365baeacb507f821a0c8120fcee3d484dba7a07'
const VAD_REPOSITORY = 'csukuangfj/vad'
const VAD_REVISION = 'fba88cd2e921609e7675c3aaf51e0b9b295da4bc'
const DIARIZATION_SEGMENTATION_REVISION = '9403a6902bb58e3d5ae8c7e77c3422de279db2e0'

function hostedUrls(assetPath) {
  return [
    `https://huggingface.co/${HF_REPOSITORY}/resolve/${HF_REVISION}/${assetPath}`,
    `https://hf-mirror.com/${HF_REPOSITORY}/resolve/${HF_REVISION}/${assetPath}`,
  ]
}

const MODEL_ASSETS = [
  {
    name: 'model.int8.onnx', bytes: 239233841,
    sha256: 'c71f0ce00bec95b07744e116345e33d8cbbe08cef896382cf907bf4b51a2cd51',
    urls: hostedUrls('model.int8.onnx'),
  },
  {
    name: 'tokens.txt', bytes: 315894,
    sha256: 'f449eb28dc567533d7fa59be34e2abca8784f771850c78a47fb731a31429a1dc',
    urls: hostedUrls('tokens.txt'),
  },
  {
    name: 'silero_vad.onnx', bytes: 1807522,
    sha256: 'a35ebf52fd3ce5f1469b2a36158dba761bc47b973ea3382b3186ca15b1f5af28',
    urls: [
      `https://huggingface.co/${VAD_REPOSITORY}/resolve/${VAD_REVISION}/silero_vad.onnx`,
      `https://hf-mirror.com/${VAD_REPOSITORY}/resolve/${VAD_REVISION}/silero_vad.onnx`,
    ],
  },
]

// Speaker diarization models are separate from the SenseVoice assets and are
// only downloaded when the user enables speaker separation. The segmentation
// model is converted from pyannote/segmentation-3.0; the CAM++ embedding model
// is trained on Mandarin + English voices by the 3D-Speaker project.
const DIARIZATION_ASSETS = [
  {
    name: 'segmentation.onnx', bytes: 5992913,
    sha256: '220ad67ca923bef2fa91f2390c786097bf305bceb5e261d4af67b38e938e1079',
    urls: [
      `https://huggingface.co/csukuangfj/sherpa-onnx-pyannote-segmentation-3-0/resolve/${DIARIZATION_SEGMENTATION_REVISION}/model.onnx`,
      `https://hf-mirror.com/csukuangfj/sherpa-onnx-pyannote-segmentation-3-0/resolve/${DIARIZATION_SEGMENTATION_REVISION}/model.onnx`,
    ],
  },
  {
    name: 'embedding.onnx', bytes: 28281165,
    sha256: '53cab20ba8f2eb2f6e2d89ecc18e88ef3222169b61b4419cbc13666744a4574b',
    urls: [
      'https://github.com/k2-fsa/sherpa-onnx/releases/download/speaker-recongition-models/3dspeaker_speech_campplus_sv_zh_en_16k-common_advanced.onnx',
    ],
  },
]

class PluginError extends Error {
  constructor(code, message, status = 400) {
    super(message)
    this.name = 'PluginError'
    this.code = code
    this.status = status
  }
}

function boundedNumber(value, fallback, min, max, { integer = false } = {}) {
  const number = Number(value)
  if (!Number.isFinite(number)) return fallback
  const bounded = Math.min(max, Math.max(min, number))
  return integer ? Math.floor(bounded) : bounded
}

export function resolveSettings(config) {
  const input = config && typeof config === 'object' ? config : {}
  const dshHome = process.env.DSH_HOME && process.env.DSH_HOME.trim()
    ? process.env.DSH_HOME.trim()
    : path.join(os.homedir(), '.dsh')
  const configuredStateDir = typeof input.stateDir === 'string' ? input.stateDir.trim() : ''
  const stateDir = configuredStateDir ? path.resolve(PLUGIN_DIR, configuredStateDir) : path.join(dshHome, 'video-to-text')
  return {
    stateDir,
    jobsDir: path.join(stateDir, 'jobs'),
    modelDir: path.join(stateDir, 'models', 'sensevoice'),
    diarizationModelDir: path.join(stateDir, 'models', 'diarization'),
    pythonPath: typeof input.pythonPath === 'string' && input.pythonPath.trim() ? input.pythonPath.trim() : 'python',
    defaultOcrIntervalSeconds: boundedNumber(input.ocrIntervalSeconds, 8, 0.01, 86400),
    maxUploadBytes: boundedNumber(input.maxUploadBytes, 4 * 1024 ** 3, 1024, 16 * 1024 ** 3, { integer: true }),
    // 0 = unlimited: keep sampling at the chosen interval for the full video.
    maxOcrFrames: boundedNumber(input.maxOcrFrames, 0, 0, 10_000_000, { integer: true }),
    historyLimit: boundedNumber(input.historyLimit, 20, 1, 200, { integer: true }),
    maxConcurrentJobs: boundedNumber(input.maxConcurrentJobs, 2, 1, 8, { integer: true }),
    threads: boundedNumber(input.threads, 4, 1, 32, { integer: true }),
    segmentSeconds: boundedNumber(input.segmentSeconds, 30, 5, 120),
    urlProxy: typeof input.urlProxy === 'string' ? input.urlProxy.trim() : '',
  }
}

function nowIso() {
  return new Date().toISOString()
}

function clampPercent(value) {
  const number = Number(value)
  if (!Number.isFinite(number)) return 0
  return Math.min(100, Math.max(0, number))
}

function overallPercent(stage, stagePercent) {
  const p = clampPercent(stagePercent)
  let value
  switch (stage) {
    case 'uploading': value = p * 0.04; break
    case 'probe': value = 4 + p * 0.02; break
    case 'url_resolve': value = 4 + p * 0.02; break
    case 'subtitles': value = 6 + p * 0.10; break
    case 'download_media': value = 6 + p * 0.10; break
    case 'extract_audio': value = 6 + p * 0.10; break
    case 'model': value = 16 + p * 0.12; break
    case 'speech': value = 28 + p * 0.45; break
    case 'diarize': value = 28 + p * 0.45; break
    case 'ocr': value = 73 + p * 0.24; break
    case 'finalize': value = 97 + p * 0.03; break
    default: value = 100
  }
  return Math.round(Math.min(100, Math.max(0, value)) * 10) / 10
}

function publicError(error) {
  if (error instanceof PluginError) return { code: error.code, message: error.message }
  return { code: 'INTERNAL', message: '插件内部错误，请重试。' }
}

function logWarning(...parts) {
  try { console.warn('[video-to-text]', ...parts) } catch { /* logging must not break a request */ }
}

function sendJson(response, status, payload, extraHeaders = {}) {
  if (response.writableEnded || response.destroyed) return
  const body = Buffer.from(JSON.stringify(payload), 'utf8')
  response.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': String(body.length),
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
    ...extraHeaders,
  })
  response.end(body)
}

function sendBytes(response, status, body, contentType, filename) {
  if (response.writableEnded || response.destroyed) return
  const buffer = Buffer.isBuffer(body) ? body : Buffer.from(String(body), 'utf8')
  const disposition = downloadDisposition(filename)
  response.writeHead(status, {
    'content-type': contentType,
    'content-length': String(buffer.length),
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
    'content-disposition': disposition,
  })
  response.end(buffer)
}

function downloadDisposition(filename) {
  const extension = path.extname(filename || '') || '.txt'
  const ascii = `transcript${extension}`.replace(/["\\\r\n]/g, '_')
  // RFC 5987 attr-char excludes apostrophe, parentheses and asterisk.
  const encoded = encodeURIComponent(filename || ascii).replace(/['()*]/g, char => `%${char.charCodeAt(0).toString(16).toUpperCase()}`)
  return `attachment; filename="${ascii}"; filename*=UTF-8''${encoded}`
}

function requestPathname(request) {
  try {
    return new URL(request.url || '/', 'http://localhost').pathname
  } catch {
    throw new PluginError('INVALID_REQUEST', '请求地址无效。', 400)
  }
}

function methodNotAllowed(method, allowed) {
  return new PluginError('METHOD_NOT_ALLOWED', `该接口不支持 ${method} 请求。`, 405)
}

function sanitizeFileName(input) {
  let name = String(input || '').replace(/\\/g, '/')
  name = name.slice(name.lastIndexOf('/') + 1)
  name = name.replace(/[\u0000-\u001f\u007f]/g, '').trim()
  if (name.length > 160) {
    const ext = path.extname(name).slice(0, 12)
    name = name.slice(0, 160 - ext.length) + ext
  }
  return name || 'video'
}

function decodeHeaderName(raw) {
  let value = Array.isArray(raw) ? raw[0] : raw
  if (typeof value !== 'string' || !value.trim()) throw new PluginError('INVALID_REQUEST', '缺少视频文件名。', 400)
  try { value = decodeURIComponent(value) } catch { /* keep literal header if not URI-encoded */ }
  return sanitizeFileName(value)
}

function extensionOf(fileName) {
  const ext = path.extname(fileName).slice(1).toLowerCase()
  return /^[a-z0-9]{1,8}$/.test(ext) ? ext : ''
}

function parseVideoLink(rawInput) {
  const text = String(rawInput ?? '').trim()
  if (!text) throw new PluginError('URL_REQUIRED', '请输入视频链接。', 400)
  const urlMatch = text.match(/https?:\/\/[A-Za-z0-9\-._~:/?#\[\]@!$&()*+,;=%]+/i)
  if (!urlMatch) {
    const bv = text.match(/\bBV[0-9A-Za-z]{10}\b/)
    if (bv) return { platform: 'bilibili', url: `https://www.bilibili.com/video/${bv[0]}`, inputUrl: text }
    const douyinId = text.match(/(?<!\d)\d{16,}(?!\d)/)
    if (douyinId) return { platform: 'douyin', url: `https://www.douyin.com/video/${douyinId[0]}`, inputUrl: text }
  }
  let token = urlMatch ? urlMatch[0].replace(/[)\].,;:!?]+$/u, '') : text.split(/\s+/)[0].replace(/[)\].,;:!?]+$/u, '')
  if (!token) throw new PluginError('URL_INVALID', '没有找到有效的视频链接。请粘贴完整的抖音、B站或 YouTube 链接。', 400)
  if (/^BV[0-9A-Za-z]{10}$/.test(token)) {
    return { platform: 'bilibili', url: `https://www.bilibili.com/video/${token}`, inputUrl: text }
  }
  if (/^\d{10,}$/.test(token)) return { platform: 'douyin', url: `https://www.douyin.com/video/${token}`, inputUrl: text }
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(token)) token = `https://${token}`
  let parsed
  try {
    parsed = new URL(token)
  } catch {
    throw new PluginError('URL_INVALID', '视频链接格式无效，请检查后重试。', 400)
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new PluginError('URL_INVALID', '视频链接必须使用 http 或 https。', 400)
  }
  const host = parsed.hostname.toLowerCase()
  let platform
  if (host === 'youtu.be' || host === 'youtube.com' || host.endsWith('.youtube.com')) platform = 'youtube'
  else if (host === 'bilibili.com' || host.endsWith('.bilibili.com') || host === 'b23.tv' || host === 'bili2233.cn') platform = 'bilibili'
  else if (host === 'douyin.com' || host.endsWith('.douyin.com') || host === 'iesdouyin.com' || host.endsWith('.iesdouyin.com')) platform = 'douyin'
  else throw new PluginError('UNSUPPORTED_PLATFORM', '目前仅支持抖音、B站和 YouTube 的视频链接。', 422)
  return { platform, url: parsed.href, inputUrl: text }
}

async function readJsonBody(request, limit = 64 * 1024) {
  const chunks = []
  let size = 0
  for await (const chunk of request) {
    size += chunk.length
    if (size > limit) {
      request.resume()
      throw new PluginError('REQUEST_TOO_LARGE', '请求内容过大。', 413)
    }
    chunks.push(chunk)
  }
  if (size === 0) throw new PluginError('INVALID_REQUEST', '请求内容为空。', 400)
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'))
  } catch {
    throw new PluginError('INVALID_REQUEST', '请求内容不是有效的 JSON。', 400)
  }
}

function normalizeLanguageCode(value) {
  const code = String(value || '').trim().toLowerCase().replace(/_/g, '-')
  if (!code || code === 'auto') return null
  if (code === 'yue' || code.startsWith('yue-') || code === 'zh-yue') return 'yue'
  if (code.startsWith('zh')) return 'zh'
  if (code.startsWith('en')) return 'en'
  if (code.startsWith('ja')) return 'ja'
  if (code.startsWith('ko')) return 'ko'
  return code.split('-')[0] || null
}

function normalizeGlossary(raw) {
  if (raw === undefined || raw === null) return ''
  if (typeof raw !== 'string') throw new PluginError('INVALID_REQUEST', '术语表必须是文本。', 400)
  const text = raw.trim()
  if (text.length > GLOSSARY_LIMITS.maxChars) {
    throw new PluginError('GLOSSARY_TOO_LONG', `术语表最多 ${GLOSSARY_LIMITS.maxChars} 个字符。`, 400)
  }
  if (parseGlossary(text).count > GLOSSARY_LIMITS.maxItems) {
    throw new PluginError('GLOSSARY_TOO_LARGE', `术语表最多 ${GLOSSARY_LIMITS.maxItems} 个词条或规则。`, 400)
  }
  return text
}

function normalizeAiInstructions(raw) {
  if (raw === undefined || raw === null) return ''
  if (typeof raw !== 'string') throw new PluginError('INVALID_REQUEST', '给校对模型的补充要求必须是文本。', 400)
  const text = raw.trim()
  if (text.length > 1200) throw new PluginError('INVALID_REQUEST', '给校对模型的补充要求最多 1200 个字符。', 400)
  return text
}

function permissionsForOptions(options, settings) {
  return {
    language: SUPPORTED_LANGUAGES.has(options.language) ? options.language : 'auto',
    ocr: options.ocr !== false,
    ocrIntervalSeconds: boundedNumber(options.ocrIntervalSeconds, settings.defaultOcrIntervalSeconds, 0.01, 86400),
    glossary: normalizeGlossary(options.glossary),
    diarize: options.diarize === true,
    diarizeSpeakers: boundedNumber(options.diarizeSpeakers, 0, 0, 8, { integer: true }),
    aiProofread: options.aiProofread === true,
    aiInstructions: normalizeAiInstructions(options.aiInstructions),
    aiProvider: typeof options.aiProvider === 'string' ? options.aiProvider.trim().slice(0, 200) : '',
    aiModel: typeof options.aiModel === 'string' ? options.aiModel.trim().slice(0, 200) : '',
  }
}

function createJob(fileName, fileSize, options, source = { kind: 'file' }) {
  const now = nowIso()
  const jobSource = {
    kind: source.kind === 'url' ? 'url' : 'file',
    ...source,
    transcriptKind: source.transcriptKind || (source.kind === 'url' ? null : 'local-file'),
  }
  return {
    version: 1,
    id: randomBytes(8).toString('hex'),
    fileName,
    fileSize,
    status: 'processing',
    stage: 'uploading',
    progress: { stage: 'uploading', stagePercent: 0, percent: 0 },
    options: { ...options },
    source: jobSource,
    cleaning: null,
    diarization: null,
    aiCorrection: null,
    aiOriginal: null,
    media: null,
    language: null,
    segments: [],
    cues: [],
    paragraphs: [],
    text: '',
    ocr: {
      enabled: options.ocr === true,
      intervalSeconds: options.ocrIntervalSeconds,
      blocks: [],
      framesProcessed: 0,
      framesKept: 0,
      framesSkipped: 0,
      error: null,
    },
    stats: null,
    warnings: [],
    error: null,
    createdAt: now,
    updatedAt: now,
    startedAt: now,
    completedAt: null,
  }
}

function summarizeJob(job) {
  const primary = job.text || (job.ocr && Array.isArray(job.ocr.blocks) ? job.ocr.blocks.map(block => block.text).join(' ') : '')
  const { glossary, ...safeOptions } = job.options && typeof job.options === 'object' ? job.options : {}
  const glossaryCount = parseGlossary(glossary || '').count
  return {
    id: job.id,
    fileName: job.fileName,
    fileSize: job.fileSize,
    status: job.status,
    stage: job.stage,
    progress: job.progress,
    options: { ...safeOptions, glossaryCount },
    source: job.source || { kind: 'file', transcriptKind: 'local-file' },
    diarization: job.diarization ? {
      enabled: Boolean(job.diarization.enabled),
      applied: Boolean(job.diarization.applied),
      speakerCount: Number(job.diarization.speakerCount) || 0,
    } : null,
    media: job.media,
    language: job.language,
    stats: job.stats,
    error: job.error,
    warningsCount: Array.isArray(job.warnings) ? job.warnings.length : 0,
    excerpt: String(primary || '').replace(/\s+/g, ' ').trim().slice(0, 140),
    createdAt: job.createdAt,
    updatedAt: job.updatedAt,
    completedAt: job.completedAt,
  }
}

function publicJob(job) {
  return JSON.parse(JSON.stringify(job))
}

function cancellationError() {
  return new PluginError('CANCELLED', '任务已取消。', 499)
}

function throwIfAborted(signal) {
  if (signal?.aborted) throw cancellationError()
}

/**
 * Spawn a worker that emits NDJSON. All worker errors are translated into
 * PluginError with a machine-readable code; cancellation kills and joins the
 * child before the promise rejects.
 */
function runJsonLinesProcess(command, args, { signal, onEvent, env, cwd, missingCode, missingMessage } = {}) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(cancellationError())
      return
    }
    let child
    try {
      child = spawn(command, args, {
        cwd: cwd || PLUGIN_DIR,
        env: env || process.env,
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe'],
      })
    } catch (error) {
      reject(new PluginError(missingCode || 'WORKER_START_FAILED', error?.message || 'Worker could not start', 500))
      return
    }
    let settled = false
    let errorEvent = null
    let doneEvent = null
    let stderrTail = ''
    const stdout = readline.createInterface({ input: child.stdout, crlfDelay: Infinity })

    const settle = (error, value) => {
      if (settled) return
      settled = true
      cleanup()
      if (error) reject(error)
      else resolve(value)
    }
    const killChild = () => {
      if (settled) return
      try { child.kill() } catch { /* already gone */ }
    }
    const cleanup = () => {
      signal?.removeEventListener('abort', killChild)
      stdout.close()
      child.stdout?.destroy()
      child.stderr?.destroy()
    }
    signal?.addEventListener('abort', killChild, { once: true })

    stdout.on('line', line => {
      if (!line.trim()) return
      let event
      try { event = JSON.parse(line) } catch { return }
      if (event.type === 'error') errorEvent = event
      if (event.type === 'done') doneEvent = event
      try { onEvent?.(event) } catch (error) { logWarning('Worker event listener failed:', error?.message || error) }
    })
    child.stderr?.on('data', chunk => {
      stderrTail = (stderrTail + chunk.toString('utf8')).slice(-6000)
    })
    child.once('error', error => {
      if (error?.code === 'ENOENT') settle(new PluginError(missingCode || 'WORKER_MISSING', missingMessage || '找不到本机运行环境。', 503))
      else settle(new PluginError('WORKER_START_FAILED', error?.message || 'Worker could not start', 500))
    })
    child.once('close', code => {
      if (settled) return
      if (signal?.aborted) {
        settle(cancellationError())
        return
      }
      if (code === 0 && !errorEvent) {
        settle(null, doneEvent || {})
        return
      }
      const message = errorEvent?.message || stderrTail.trim().split('\n').slice(-4).join('\n') || `Worker exited with code ${code}`
      const workerCode = errorEvent?.code || 'WORKER_FAILED'
      settle(new PluginError(workerCode, message, 502))
    })
  })
}

function staticModelManifest(settings) {
  return { directory: settings.modelDir, assets: MODEL_ASSETS }
}

function safeJoin(root, ...parts) {
  const target = path.resolve(root, ...parts)
  const normalizedRoot = path.resolve(root)
  if (target !== normalizedRoot && !target.startsWith(normalizedRoot + path.sep)) throw new PluginError('INVALID_REQUEST', '路径无效。', 400)
  return target
}

function jobDirectory(settings, jobId) {
  if (!/^[a-f0-9]{16}$/.test(String(jobId))) throw new PluginError('NOT_FOUND', '找不到这条转写记录。', 404)
  return safeJoin(settings.jobsDir, jobId)
}

export function apply(ctx, config = {}) {
  const settings = resolveSettings(config)
  const cleanupOnUninstall = trackNativeUninstall(ctx, '@local/dsh-video-to-text')
  const jobs = new Map()
  const uploadSessions = new Map()
  const saveTimers = new Map()
  const saveChains = new Map()
  const modelPreparationLocks = new Map()
  const activeRuns = new ActiveRunRegistry()
  let disposed = false
  let loaded = false
  let loadPromise = null
  let sherpaModuleCache
  let aiModelCatalogCache = null
  let aiModelCatalogExpiresAt = 0
  let pythonRuntimeState = pythonRuntimePackagesPresent()
    ? { status: 'ready', stage: null, detail: '', error: null, startedAt: null, readyAt: nowIso(), failedAt: null }
    : { status: 'missing', stage: null, detail: '', error: null, startedAt: null, readyAt: null, failedAt: null }
  let pythonRuntimeSetupPromise = null
  let pythonRuntimeAutoAttempted = false
  let pythonRuntimeInstallController = null

  function currentActiveJobIds() {
    return listActiveJobIds(jobs.values(), activeRuns)
  }

  function ensureTranscriptionCapacity(request = null) {
    const active = countActiveTranscriptions(jobs.values())
    if (active < settings.maxConcurrentJobs) return
    try { request?.resume() } catch { /* request may already be consumed */ }
    throw new PluginError(
      'BUSY',
      `已达到同时转写上限（${settings.maxConcurrentJobs} 条）。请等待其中一个任务完成，或先取消一个正在进行的任务。`,
      409,
    )
  }

  function jobJsonPath(jobId) {
    return path.join(jobDirectory(settings, jobId), 'job.json')
  }

  async function ensureDirectories() {
    await fs.mkdir(settings.jobsDir, { recursive: true })
    await fs.mkdir(settings.modelDir, { recursive: true })
    await fs.mkdir(settings.diarizationModelDir, { recursive: true })
  }

  function persistJob(job) {
    const id = job.id
    const snapshot = `${JSON.stringify(job, null, 2)}\n`
    const previous = saveChains.get(id) || Promise.resolve()
    const next = previous.catch(() => {}).then(async () => {
      const directory = jobDirectory(settings, id)
      await fs.mkdir(directory, { recursive: true })
      const temporary = path.join(directory, `.job.${process.pid}.${randomBytes(4).toString('hex')}.tmp`)
      await fs.writeFile(temporary, snapshot, 'utf8')
      await fs.rename(temporary, jobJsonPath(id))
    })
    saveChains.set(id, next)
    next.catch(() => { /* surfaced by callers awaiting the returned promise */ })
    return next
  }

  function markDirty(job) {
    job.updatedAt = nowIso()
    if (saveTimers.has(job.id)) return
    const timer = setTimeout(() => {
      saveTimers.delete(job.id)
      persistJob(job).catch(error => logWarning('Could not persist job:', error?.message || error))
    }, 280)
    saveTimers.set(job.id, timer)
  }

  async function saveNow(job) {
    job.updatedAt = nowIso()
    const timer = saveTimers.get(job.id)
    if (timer) {
      clearTimeout(timer)
      saveTimers.delete(job.id)
    }
    try {
      await persistJob(job)
    } catch (error) {
      logWarning('Could not save job:', error?.message || error)
      throw error
    }
  }

  async function removeJobDirectory(jobId) {
    const timer = saveTimers.get(jobId)
    if (timer) {
      clearTimeout(timer)
      saveTimers.delete(jobId)
    }
    await fs.rm(jobDirectory(settings, jobId), { recursive: true, force: true }).catch(error => {
      logWarning('Could not remove job directory:', error?.message || error)
    })
    saveChains.delete(jobId)
  }

  async function removeWorkArtifacts(jobId) {
    const directory = jobDirectory(settings, jobId)
    let entries = []
    try { entries = await fs.readdir(directory, { withFileTypes: true }) } catch { return }
    for (const entry of entries) {
      if (entry.name === 'work' || entry.name.startsWith('source.') || entry.name.endsWith('.part')) {
        await fs.rm(path.join(directory, entry.name), { recursive: true, force: true }).catch(() => {})
      }
    }
  }

  async function loadStoredJobs() {
    await ensureDirectories()
    let entries = []
    try { entries = await fs.readdir(settings.jobsDir, { withFileTypes: true }) } catch { entries = [] }
    for (const entry of entries) {
      if (!entry.isDirectory() || !/^[a-f0-9]{16}$/.test(entry.name)) continue
      const filePath = path.join(settings.jobsDir, entry.name, 'job.json')
      let job
      try {
        job = JSON.parse(await fs.readFile(filePath, 'utf8'))
        if (!job || typeof job !== 'object' || job.id !== entry.name || typeof job.fileName !== 'string') throw new Error('invalid job shape')
      } catch (error) {
        logWarning('Skipping unreadable job:', error?.message || error)
        continue
      }
      if (!job.source || typeof job.source !== 'object') job.source = { kind: 'file', transcriptKind: 'local-file' }
      if (typeof job.source.transcriptKind === 'undefined') job.source.transcriptKind = job.source.kind === 'url' ? null : 'local-file'
      if (job.status === 'processing' || job.status === 'queued') {
        job.status = 'failed'
        job.stage = 'failed'
        job.error = { code: 'INTERRUPTED', message: 'DSH 在任务完成前退出，请重新上传这个视频。' }
        job.progress = { ...(job.progress || {}), stage: 'failed', percent: 0 }
        job.completedAt = job.completedAt || nowIso()
        markDirty(job)
      }
      if (job.aiCorrection && job.aiCorrection.status === 'processing') {
        job.aiCorrection = {
          ...job.aiCorrection,
          status: 'failed',
          error: { code: 'INTERRUPTED', message: 'DSH 在 AI 校对完成前退出，可以重新校对。' },
        }
        markDirty(job)
      }
      jobs.set(job.id, job)
      await removeWorkArtifacts(job.id).catch(() => {})
    }
    activeRuns.clear()
    loaded = true
  }

  function ensureLoaded() {
    if (!loaded) {
      if (!loadPromise) {
        loadPromise = loadStoredJobs().catch(error => {
          loadPromise = null
          logWarning('Could not load stored jobs:', error?.message || error)
          throw error
        })
      }
      return loadPromise
    }
    return Promise.resolve()
  }

  async function pruneHistory(exceptId) {
    const finished = [...jobs.values()]
      .filter(job => job.id !== exceptId && job.status !== 'processing' && !activeRuns.has(job.id))
      .sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)))
    let total = jobs.size
    while (total >= settings.historyLimit && finished.length > 0) {
      const victim = finished.shift()
      jobs.delete(victim.id)
      await removeJobDirectory(victim.id)
      total -= 1
    }
    // Also clear ancient orphan directories left by a crash before job.json existed.
    let entries = []
    try { entries = await fs.readdir(settings.jobsDir, { withFileTypes: true }) } catch { entries = [] }
    for (const entry of entries) {
      if (entry.isDirectory() && !/^[a-f0-9]{16}$/.test(entry.name)) {
        await fs.rm(path.join(settings.jobsDir, entry.name), { recursive: true, force: true }).catch(() => {})
      }
    }
  }

  async function modelsReady() {
    for (const asset of MODEL_ASSETS) {
      try {
        const stats = await fs.stat(path.join(settings.modelDir, asset.name))
        if (stats.size !== asset.bytes) return false
      } catch {
        return false
      }
    }
    return true
  }

  async function diarizationModelsReady() {
    for (const asset of DIARIZATION_ASSETS) {
      try {
        const stats = await fs.stat(path.join(settings.diarizationModelDir, asset.name))
        if (stats.size !== asset.bytes) return false
      } catch {
        return false
      }
    }
    return true
  }

  async function getAiModelCatalog() {
    if (aiModelCatalogCache && Date.now() < aiModelCatalogExpiresAt) return aiModelCatalogCache
    let llm
    let selector
    try {
      llm = typeof ctx.get === 'function' ? ctx.get('llm') : undefined
      selector = typeof ctx.get === 'function' ? ctx.get('agentDefaultModel') : undefined
    } catch {
      llm = undefined
      selector = undefined
    }
    let defaultChoice = null
    try {
      const selection = selector?.currentSelection?.()
      if (selection?.provider && selection?.model) {
        defaultChoice = { provider: String(selection.provider), model: String(selection.model) }
      }
    } catch { defaultChoice = null }
    const unavailable = (error = '无法读取 DSH 可调用模型列表。') => {
      const catalog = { available: false, default: defaultChoice, models: [], error }
      aiModelCatalogCache = catalog
      aiModelCatalogExpiresAt = Date.now() + 15000
      return catalog
    }
    if (!llm || typeof llm.listProviders !== 'function' || typeof llm.listModels !== 'function') return unavailable()
    try {
      const providers = await llm.listProviders()
      const models = []
      const seen = new Set()
      for (const providerInfo of Array.isArray(providers) ? providers : []) {
        const provider = String(providerInfo?.id || '')
        if (!provider) continue
        let listed = []
        try { listed = await llm.listModels(provider) } catch { listed = [] }
        for (const item of Array.isArray(listed) ? listed : []) {
          const model = String(item?.id || '')
          if (!model) continue
          if (Array.isArray(item?.inputModalities) && !item.inputModalities.includes('text')) continue
          const key = `${provider}\u0000${model}`
          if (seen.has(key)) continue
          seen.add(key)
          models.push({
            provider,
            providerName: String(providerInfo?.name || provider),
            model,
            name: String(item?.name || model),
            description: typeof item?.description === 'string' ? item.description.slice(0, 240) : '',
          })
        }
      }
      if (defaultChoice) {
        const key = `${defaultChoice.provider}\u0000${defaultChoice.model}`
        if (!seen.has(key)) {
          models.unshift({
            provider: defaultChoice.provider, providerName: defaultChoice.provider,
            model: defaultChoice.model, name: defaultChoice.model, description: '',
          })
        }
      }
      const catalog = { available: true, default: defaultChoice, models, error: null }
      aiModelCatalogCache = catalog
      aiModelCatalogExpiresAt = Date.now() + 60000
      return catalog
    } catch (error) {
      logWarning('Could not read DSH model catalog:', error?.message || error)
      return unavailable('无法读取 DSH 可调用模型列表。')
    }
  }

  function pythonRuntimePackagesPresent() {
    return PYTHON_RUNTIME_PACKAGE_DIRS.every(name => existsSync(path.join(PYDEPS_DIR, name)))
  }

  function pythonRuntimeSnapshot() {
    return {
      status: pythonRuntimeState.status,
      stage: pythonRuntimeState.stage || null,
      detail: pythonRuntimeState.detail || '',
      error: pythonRuntimeState.error || null,
      startedAt: pythonRuntimeState.startedAt || null,
      readyAt: pythonRuntimeState.readyAt || null,
      failedAt: pythonRuntimeState.failedAt || null,
    }
  }

  function runPythonRuntimePip(requirementsFile, signal) {
    return new Promise((resolve, reject) => {
      if (signal.aborted) {
        reject(new PluginError('CANCELLED', '运行时安装已取消。', 499))
        return
      }
      let child
      try {
        child = spawn(settings.pythonPath, [
          '-m', 'pip', 'install',
          '--target', PYDEPS_DIR,
          '--upgrade', '--prefer-binary',
          '--disable-pip-version-check', '--no-input', '--progress-bar', 'off',
          '-r', requirementsFile,
        ], {
          cwd: PLUGIN_DIR,
          env: { ...process.env, PYTHONIOENCODING: 'utf-8', PYTHONUTF8: '1' },
          windowsHide: true,
          stdio: ['ignore', 'pipe', 'pipe'],
        })
      } catch (error) {
        reject(error)
        return
      }
      let settled = false
      let tail = ''
      const finish = error => {
        if (settled) return
        settled = true
        signal.removeEventListener('abort', abort)
        if (error) reject(error)
        else resolve()
      }
      const abort = () => { try { child.kill() } catch { /* already gone */ } }
      signal.addEventListener('abort', abort, { once: true })
      const record = chunk => {
        tail = (tail + chunk.toString('utf8')).slice(-6000)
        const clean = tail.replace(/\x1b\[[0-9;]*m/g, '')
        const lines = clean.split(/\r?\n/).map(line => line.trim()).filter(Boolean)
        if (lines.length) {
          pythonRuntimeState = { ...pythonRuntimeState, detail: lines[lines.length - 1].slice(0, 260) }
        }
      }
      child.stdout?.on('data', record)
      child.stderr?.on('data', record)
      child.once('error', error => {
        if (error?.code === 'ENOENT') {
          finish(new PluginError('PYTHON_MISSING', '找不到 Python。请安装 Python 3.10+（需带 pip）并确保 python 在 PATH 中，或在插件配置 pythonPath 里指定解释器。', 503))
        } else {
          finish(error)
        }
      })
      child.once('close', code => {
        if (signal.aborted) {
          finish(new PluginError('CANCELLED', '运行时安装已取消。', 499))
          return
        }
        if (code === 0) {
          finish()
          return
        }
        const clean = tail.replace(/\x1b\[[0-9;]*m/g, '').trim()
        const last = clean.split(/\r?\n/).map(line => line.trim()).filter(Boolean).slice(-3).join(' ')
        finish(new PluginError(
          'PYTHON_RUNTIME_INSTALL_FAILED',
          last ? `Python 运行时安装失败：${last.slice(0, 600)}` : `Python 运行时安装失败（退出码 ${code}）。`,
          500,
        ))
      })
    })
  }

  function startPythonRuntimeInstall() {
    if (pythonRuntimeState.status === 'ready') return Promise.resolve()
    if (pythonRuntimeSetupPromise) return pythonRuntimeSetupPromise
    const controller = new AbortController()
    pythonRuntimeInstallController = controller
    pythonRuntimeState = {
      ...pythonRuntimeState,
      status: 'installing', stage: PYTHON_RUNTIME_REQUIREMENTS[0].stage, detail: '',
      error: null, startedAt: nowIso(), failedAt: null, readyAt: null,
    }
    pythonRuntimeSetupPromise = (async () => {
      try {
        for (const requirement of PYTHON_RUNTIME_REQUIREMENTS) {
          if (controller.signal.aborted) throw new PluginError('CANCELLED', '运行时安装已取消。', 499)
          pythonRuntimeState = { ...pythonRuntimeState, stage: requirement.stage, detail: '' }
          await runPythonRuntimePip(path.join(PLUGIN_DIR, requirement.file), controller.signal)
        }
        if (!pythonRuntimePackagesPresent()) {
          throw new PluginError('PYTHON_RUNTIME_INSTALL_FAILED', 'Python 运行时安装完成后仍缺少依赖。', 500)
        }
        pythonRuntimeState = { ...pythonRuntimeState, status: 'ready', stage: null, detail: '', error: null, readyAt: nowIso() }
      } catch (error) {
        if (!controller.signal.aborted) {
          logWarning('Could not install the Python runtime automatically:', error?.message || error)
        }
        pythonRuntimeState = {
          ...pythonRuntimeState,
          status: 'failed', stage: null, failedAt: nowIso(),
          error: {
            code: error?.code || 'PYTHON_RUNTIME_INSTALL_FAILED',
            message: String(error?.message || '自动安装 Python 运行时失败。').slice(0, 800),
          },
        }
      }
    })().finally(() => {
      if (pythonRuntimeInstallController === controller) pythonRuntimeInstallController = null
      pythonRuntimeSetupPromise = null
    })
    return pythonRuntimeSetupPromise
  }

  function maybeAutoStartPythonRuntime() {
    if (pythonRuntimeState.status === 'ready' || pythonRuntimeState.status === 'installing' || pythonRuntimeAutoAttempted) return
    pythonRuntimeAutoAttempted = true
    void startPythonRuntimeInstall()
  }

  function requirePythonRuntimeReady() {
    if (pythonRuntimeState.status === 'ready') return
    maybeAutoStartPythonRuntime()
    if (pythonRuntimeState.status === 'installing') {
      throw new PluginError('PYTHON_RUNTIME_INSTALLING', '首次运行所需的 Python 运行时依赖正在自动安装，请稍候再开始转写。', 409)
    }
    throw new PluginError('PYTHON_RUNTIME_INSTALL_FAILED', 'Python 运行时依赖尚未安装成功，请点击页面上的「重试安装」。', 409)
  }

  async function getStatePayload() {
    await ensureLoaded()
    maybeAutoStartPythonRuntime()
    const summaries = [...jobs.values()]
      .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))
      .map(summarizeJob)
    const activeJobIds = currentActiveJobIds()
    const activeTranscriptions = countActiveTranscriptions(jobs.values())
    return {
      ok: true,
      jobs: summaries,
      // Keep the legacy first-active ID for older clients, and expose every
      // active run so the current UI can poll and browse jobs independently.
      activeJobId: activeJobIds[0] || null,
      activeJobIds,
      defaults: {
        language: 'auto',
        ocr: true,
        urlOcr: false,
        localDiarize: false,
        urlDiarize: false,
        ocrIntervalSeconds: settings.defaultOcrIntervalSeconds,
      },
      limits: {
        maxUploadBytes: settings.maxUploadBytes,
        historyLimit: settings.historyLimit,
        maxConcurrentJobs: settings.maxConcurrentJobs,
        allowedExtensions: [...ALLOWED_EXTENSIONS],
        glossaryMaxChars: GLOSSARY_LIMITS.maxChars,
        glossaryMaxItems: GLOSSARY_LIMITS.maxItems,
        urlPlatforms: [...URL_PLATFORMS],
        ocrIntervalMin: 0.01,
        ocrIntervalMax: 86400,
        maxOcrFrames: settings.maxOcrFrames,
      },
      runtime: {
        modelReady: await modelsReady(),
        diarizationModelReady: await diarizationModelsReady(),
        engine: 'SenseVoiceSmall INT8 + Silero VAD + Speaker Diarization + RapidOCR + yt-dlp/OpenCC',
        processing: activeJobIds.length > 0,
        activeTranscriptions,
        pythonReady: pythonRuntimeState.status === 'ready',
        pythonRuntime: pythonRuntimeSnapshot(),
      },
      aiModels: await getAiModelCatalog(),
    }
  }

  function resolveSherpaModule() {
    if (sherpaModuleCache) return sherpaModuleCache
    const anchors = new Set()
    const addAsarAnchor = value => {
      if (typeof value !== 'string' || !value) return
      const lower = value.toLowerCase()
      const marker = lower.indexOf('app.asar')
      if (marker < 0) return
      const asarPath = value.slice(0, marker + 'app.asar'.length)
      anchors.add(path.join(asarPath, 'dsh', 'node_modules', '@deepseek-ai', 'dsh'))
    }
    if (typeof process.env.DSH_INSTALL_DIR === 'string' && process.env.DSH_INSTALL_DIR.trim()) {
      anchors.add(path.resolve(process.env.DSH_INSTALL_DIR.trim()))
    }
    // The Desktop Host process does not export DSH_INSTALL_DIR to plugins.
    // Electron still exposes its resources directory and executable path.
    if (typeof process.resourcesPath === 'string') addAsarAnchor(path.join(process.resourcesPath, 'app.asar'))
    addAsarAnchor(process.execPath)
    for (const argument of process.argv.slice(0, 12)) addAsarAnchor(argument)

    // npm/source layouts put the CLI under a node_modules tree. Walking up
    // from the running script covers those without a hard-coded install path.
    for (const argument of process.argv.slice(0, 4)) {
      if (typeof argument !== 'string' || argument.startsWith('-')) continue
      let directory = path.dirname(path.resolve(argument))
      for (let depth = 0; depth < 8; depth += 1) {
        const candidate = path.join(directory, 'node_modules', '@deepseek-ai', 'dsh')
        if (existsSync(path.join(candidate, 'package.json'))) anchors.add(candidate)
        const parent = path.dirname(directory)
        if (parent === directory) break
        directory = parent
      }
    }

    const attempted = []
    for (const anchor of anchors) {
      attempted.push(anchor)
      try {
        const anchoredRequire = createRequire(path.join(anchor, 'package.json'))
        const resolved = anchoredRequire.resolve('sherpa-onnx-node')
        sherpaModuleCache = resolved
        return resolved
      } catch { /* try the next known installation anchor */ }
    }
    throw new PluginError(
      'ASR_RUNTIME_MISSING',
      `无法从 DSH 安装包加载 sherpa-onnx-node。已尝试：${attempted.join('；') || '（未发现安装目录）'}`,
      503,
    )
  }

  function beginStage(job, stage, stagePercent = 0, extra = {}) {
    const previousOverall = job.id ? (Number(job.progress?.percent) || 0) : 0
    const computedOverall = overallPercent(stage, stagePercent)
    job.stage = stage
    job.progress = {
      stage,
      stagePercent: Math.round(clampPercent(stagePercent) * 10) / 10,
      percent: Math.max(previousOverall, computedOverall),
      ...extra,
    }
    markDirty(job)
  }

  async function runModelPreparation(job, workDir, signal) {
    const manifestPath = path.join(workDir, 'model-manifest.json')
    await fs.writeFile(manifestPath, JSON.stringify(staticModelManifest(settings), null, 2), 'utf8')
    beginStage(job, 'model', 0, { waiting: true })
    // Model files live in one shared directory. Only one job may download or
    // verify them at a time; other jobs wait without blocking their own cancel.
    await withAbortableLock(modelPreparationLocks, 'speech-models', signal, async () => {
      beginStage(job, 'model', 0)
      const env = {
        ...process.env,
        PYTHONIOENCODING: 'utf-8',
        PYTHONUTF8: '1',
      }
      const done = await runJsonLinesProcess(settings.pythonPath, modelDownloadArguments(manifestPath), {
        signal, env, cwd: PLUGIN_DIR,
        missingCode: 'PYTHON_MISSING',
        missingMessage: '找不到 Python 运行环境，无法下载语音模型。',
        onEvent(event) {
          if (event.type === 'asset-progress' || event.type === 'asset-start' || event.type === 'asset-done') {
            beginStage(job, 'model', Number(event.percent) || job.progress.stagePercent || 0, {
              asset: event.name,
              assetGot: Number(event.type === 'asset-start' ? 0 : event.got) || 0,
              assetBytes: Number(event.bytes) || 0,
            })
          } else if (event.type === 'asset-verified') {
            beginStage(job, 'model', Math.max(Number(job.progress.stagePercent) || 0, 0))
          }
        },
      })
      throwIfAborted(signal)
      if (!done || done.type !== 'done') throw new PluginError('MODEL_DOWNLOAD_FAILED', '语音模型准备没有完成。', 502)
      beginStage(job, 'model', 100)
    })
  }

  async function runSpeechRecognition(job, audioPath, workDir, signal) {
    const sherpaModule = resolveSherpaModule()
    const configPath = path.join(workDir, 'asr-config.json')
    const outputPath = path.join(workDir, 'asr-result.json')
    const configValue = {
      sherpaModule,
      modelPath: path.join(settings.modelDir, 'model.int8.onnx'),
      tokensPath: path.join(settings.modelDir, 'tokens.txt'),
      vadPath: path.join(settings.modelDir, 'silero_vad.onnx'),
      pcmPath: audioPath,
      outputPath,
      language: job.options.language || 'auto',
      threads: settings.threads,
      segmentSeconds: settings.segmentSeconds,
      minSilenceSeconds: 0.5,
      minSpeechSeconds: 0.25,
      vadThreshold: 0.5,
    }
    await fs.writeFile(configPath, JSON.stringify(configValue), 'utf8')
    beginStage(job, 'speech', 0, { segments: 0 })
    const env = { ...process.env, ELECTRON_RUN_AS_NODE: '1' }
    const done = await runJsonLinesProcess(process.execPath, [ASR_WORKER, configPath], {
      signal, env, cwd: PLUGIN_DIR,
      missingCode: 'ASR_RUNTIME_MISSING',
      missingMessage: '找不到 Node 运行环境，无法启动语音识别。',
      onEvent(event) {
        if (event.type === 'progress') {
          beginStage(job, 'speech', Number(event.percent) || 0, {
            processedSamples: Number(event.processedSamples) || 0,
            totalSamples: Number(event.totalSamples) || 0,
            segments: Number(event.segments) || 0,
          })
        } else if (event.type === 'segment' && event.segment) {
          const segment = event.segment
          if (!job.segments.some(existing => existing.index === segment.index)) {
            job.segments.push(segment)
            job.segments.sort((a, b) => a.start - b.start)
            job.updatedAt = nowIso()
          }
        }
      },
    })
    throwIfAborted(signal)
    if (!done || done.type !== 'done') throw new PluginError('ASR_FAILED', '语音识别没有返回结果。', 502)
    let result
    try {
      result = JSON.parse(await fs.readFile(outputPath, 'utf8'))
    } catch {
      result = done
    }
    const segments = Array.isArray(result.segments) ? result.segments : []
    beginStage(job, 'speech', 100, {
      processedSamples: Number(done.totalSamples) || 0,
      totalSamples: Number(done.totalSamples) || 0,
      segments: segments.length,
    })
    return {
      segments,
      language: result.language || null,
      speechSeconds: Number(result.speechSeconds) || 0,
      inferenceSeconds: Number(result.inferenceSeconds) || 0,
    }
  }

  function pythonWorkerEnv() {
    return { ...process.env, PYTHONIOENCODING: 'utf-8', PYTHONUTF8: '1' }
  }

  function addUrlProxyArgument(args) {
    if (settings.urlProxy) args.push('--proxy', settings.urlProxy)
    return args
  }

  function modelDownloadArguments(manifestPath) {
    const args = [PYTHON_WORKER, 'download', manifestPath]
    if (settings.urlProxy) args.push('--proxy', settings.urlProxy)
    return args
  }

  async function probeMediaFile(filePath, signal) {
    const done = await runJsonLinesProcess(settings.pythonPath, [PYTHON_WORKER, 'probe', filePath], {
      signal, env: pythonWorkerEnv(), cwd: PLUGIN_DIR,
      missingCode: 'PYTHON_MISSING',
      missingMessage: '找不到 Python 运行环境，请安装 Python 3.10 或更新版本并确认它在 PATH 中。',
    })
    throwIfAborted(signal)
    if (!done || !done.media) throw new PluginError('INVALID_MEDIA', '无法读取这个视频。', 422)
    return done.media
  }

  function mergeProbeIntoJobMedia(job, probe) {
    const current = job.media && typeof job.media === 'object' ? job.media : {}
    job.media = {
      ...current,
      duration: Number(probe?.duration) || Number(current.duration) || 0,
      width: Number(probe?.width) || Number(current.width) || 0,
      height: Number(probe?.height) || Number(current.height) || 0,
      fps: Number(probe?.fps) || Number(current.fps) || 0,
      videoCodec: probe?.videoCodec || current.videoCodec || null,
      audioCodec: probe?.audioCodec || current.audioCodec || null,
    }
  }

  async function runUrlResolve(job, workDir, signal) {
    const outputPath = path.join(workDir, 'url-meta.json')
    beginStage(job, 'url_resolve', 0)
    const args = addUrlProxyArgument([
      URL_WORKER, 'resolve', '--url', job.source.url,
      '--platform', job.source.platform, '--output', outputPath,
    ])
    const done = await runJsonLinesProcess(settings.pythonPath, args, {
      signal, env: pythonWorkerEnv(), cwd: PLUGIN_DIR,
      missingCode: 'PYTHON_MISSING',
      missingMessage: '找不到 Python 运行环境，无法解析视频链接。',
      onEvent(event) {
        if (event.type === 'progress') beginStage(job, 'url_resolve', Number(event.percent) || 0)
      },
    })
    throwIfAborted(signal)
    let meta
    try {
      meta = JSON.parse(await fs.readFile(outputPath, 'utf8'))
    } catch {
      meta = null
    }
    if (!meta || !meta.source) throw new PluginError('URL_RESOLVE_FAILED', '没有获取到这个链接的视频元数据。', 502)
    const previous = job.source || {}
    job.source = {
      ...previous,
      ...meta.source,
      inputUrl: previous.inputUrl || previous.url || meta.source.inputUrl || job.source.url,
      transcriptKind: null,
    }
    job.source.platform = URL_PLATFORMS.has(job.source.platform) ? job.source.platform : previous.platform
    job.source.title = String(job.source.title || previous.title || job.source.url || '视频链接')
    job.source.url = String(job.source.url || previous.url)
    job.fileName = sanitizeFileName(job.source.title || `${job.source.platform || 'video'}_${job.source.videoId || 'video'}`)
    job.media = {
      ...(meta.media && typeof meta.media === 'object' ? meta.media : {}),
      hasVideo: meta.media?.hasVideo !== false,
      hasAudio: meta.media?.hasAudio !== false,
      format: 'url',
    }
    job.language = normalizeLanguageCode(job.source.originalLanguage)
    beginStage(job, 'url_resolve', 100)
    return { meta, outputPath }
  }

  async function runUrlSubtitles(job, workDir, signal) {
    const outputPath = path.join(workDir, 'subtitles-result.json')
    beginStage(job, 'subtitles', 0)
    const args = addUrlProxyArgument([
      URL_WORKER, 'subtitles', '--url', job.source.url, '--platform', job.source.platform,
      '--language', job.options.language || 'auto', '--workdir', workDir, '--output', outputPath,
    ])
    try {
      const done = await runJsonLinesProcess(settings.pythonPath, args, {
        signal, env: pythonWorkerEnv(), cwd: PLUGIN_DIR,
        missingCode: 'PYTHON_MISSING',
        missingMessage: '找不到 Python 运行环境，无法提取平台字幕。',
        onEvent(event) {
          if (event.type === 'progress') beginStage(job, 'subtitles', Number(event.percent) || 0)
        },
      })
      throwIfAborted(signal)
      let result = null
      try { result = JSON.parse(await fs.readFile(outputPath, 'utf8')) } catch { result = null }
      if (!result || !result.available || !Array.isArray(result.segments) || result.segments.length === 0) {
        return {
          available: false,
          reason: result?.reason || (done && done.reason) || 'no-subtitles',
          message: result?.message || done?.message || '',
        }
      }
      beginStage(job, 'subtitles', 100)
      return { available: true, ...result }
    } catch (error) {
      if (signal.aborted || error?.code === 'CANCELLED') throw error
      logWarning('Subtitle extraction failed, will try local ASR fallback:', error?.message || error)
      return { available: false, reason: 'subtitle-worker-failed', message: error?.message || String(error) }
    }
  }

  async function runUrlDownload(job, workDir, kind, metaPath, signal) {
    beginStage(job, 'download_media', 0, { kind })
    const args = addUrlProxyArgument([
      URL_WORKER, 'download', '--url', job.source.url, '--platform', job.source.platform,
      '--kind', kind, '--workdir', workDir,
    ])
    if (kind === 'douyin') {
      if (!metaPath) throw new PluginError('URL_DOWNLOAD_FAILED', '缺少抖音视频元数据，无法下载。', 502)
      args.push('--meta', metaPath)
    }
    const done = await runJsonLinesProcess(settings.pythonPath, args, {
      signal, env: pythonWorkerEnv(), cwd: PLUGIN_DIR,
      missingCode: 'PYTHON_MISSING',
      missingMessage: '找不到 Python 运行环境，无法下载视频素材。',
      onEvent(event) {
        if (event.type === 'progress') {
          beginStage(job, 'download_media', Number(event.percent) || 0, {
            kind,
            downloadedBytes: Number(event.downloadedBytes) || 0,
            totalBytes: Number(event.totalBytes) || 0,
          })
        }
      },
    })
    throwIfAborted(signal)
    if (!done || !done.file) throw new PluginError('URL_DOWNLOAD_FAILED', '没有得到可用的音视频文件。', 502)
    const root = path.resolve(workDir)
    const candidate = path.resolve(workDir, done.file)
    if (!candidate.startsWith(root + path.sep)) throw new PluginError('URL_DOWNLOAD_FAILED', '下载结果路径无效。', 502)
    try { await fs.stat(candidate) } catch { throw new PluginError('URL_DOWNLOAD_FAILED', '下载的音视频文件不存在。', 502) }
    beginStage(job, 'download_media', 100, { kind, downloadedBytes: Number(done.bytes) || 0, totalBytes: Number(done.bytes) || 0 })
    return candidate
  }

  async function extractAudioToPcm(job, inputPath, outputPath, signal) {
    beginStage(job, 'extract_audio', 0)
    await runJsonLinesProcess(settings.pythonPath, [PYTHON_WORKER, 'extract-audio', inputPath, outputPath], {
      signal, env: pythonWorkerEnv(), cwd: PLUGIN_DIR,
      missingCode: 'PYTHON_MISSING',
      missingMessage: '找不到 Python 运行环境，无法提取音频。',
      onEvent(event) {
        if (event.type === 'progress') {
          beginStage(job, 'extract_audio', Number(event.percent) || 0, {
            currentSeconds: Number(event.currentSeconds) || 0,
            durationSeconds: Number(event.duration) || job.media?.duration || 0,
          })
        }
      },
    })
    throwIfAborted(signal)
    beginStage(job, 'extract_audio', 100)
  }

  function applyTranscriptCleaning(job, rawSegments, options = {}) {
    const cleaned = cleanTranscriptSegments(rawSegments, {
      glossary: job.options.glossary || '',
      rolling: Boolean(options.rolling),
      dropTiny: Boolean(options.dropTiny),
      coalesce: Boolean(options.coalesce),
    })
    job.segments = cleaned.segments
    job.cleaning = {
      enabled: true,
      ...cleaned.stats,
      traditionalToSimplified: Boolean(options.traditionalToSimplified),
    }
    return cleaned
  }

  async function runDiarization(job, workDir, pcmPath, signal) {
    const manifestPath = path.join(workDir, 'diarization-manifest.json')
    await fs.writeFile(manifestPath, JSON.stringify({
      directory: settings.diarizationModelDir,
      assets: DIARIZATION_ASSETS,
    }, null, 2), 'utf8')
    beginStage(job, 'diarize', 0, { phase: 'model', waiting: true })
    await withAbortableLock(modelPreparationLocks, 'diarization-models', signal, async () => {
      beginStage(job, 'diarize', 0, { phase: 'model' })
      let modelPercent = 0
      await runJsonLinesProcess(settings.pythonPath, modelDownloadArguments(manifestPath), {
        signal, env: pythonWorkerEnv(), cwd: PLUGIN_DIR,
        missingCode: 'PYTHON_MISSING',
        missingMessage: '找不到 Python 运行环境，无法准备说话人模型。',
        onEvent(event) {
          if (event.type === 'asset-progress' || event.type === 'asset-start' || event.type === 'asset-done') {
            modelPercent = Math.max(modelPercent, Number(event.percent) || 0)
            beginStage(job, 'diarize', Math.min(38, modelPercent * 0.38), {
              phase: 'model',
              asset: event.name,
              assetGot: Number(event.type === 'asset-start' ? 0 : event.got) || 0,
              assetBytes: Number(event.bytes) || 0,
            })
          } else if (event.type === 'asset-verified') {
            beginStage(job, 'diarize', Math.max(Number(job.progress.stagePercent) || 0, Math.min(38, modelPercent * 0.38)), {
              phase: 'model',
              asset: event.name,
              assetGot: Number(event.bytes) || 0,
              assetBytes: Number(event.bytes) || 0,
            })
          }
        },
      })
      throwIfAborted(signal)
    })
    beginStage(job, 'diarize', 40, { phase: 'process' })
    const configPath = path.join(workDir, 'diarize-config.json')
    const outputPath = path.join(workDir, 'diarize-result.json')
    const configValue = {
      sherpaModule: resolveSherpaModule(),
      pcmPath,
      outputPath,
      segmentationModel: path.join(settings.diarizationModelDir, 'segmentation.onnx'),
      embeddingModel: path.join(settings.diarizationModelDir, 'embedding.onnx'),
      threads: settings.threads,
      numClusters: Number(job.options.diarizeSpeakers) > 0 ? Number(job.options.diarizeSpeakers) : -1,
      // A stricter merge threshold avoids the frequent over-splitting of the
      // auto mode (observed on short clips and interview-style audio). When
      // the expected count is known, numClusters above takes precedence.
      threshold: 0.9,
      minDurationOn: 0.2,
      minDurationOff: 0.5,
    }
    await fs.writeFile(configPath, JSON.stringify(configValue), 'utf8')
    const done = await runJsonLinesProcess(process.execPath, [DIARIZE_WORKER, configPath], {
      signal, env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' }, cwd: PLUGIN_DIR,
      missingCode: 'DIARIZATION_RUNTIME_MISSING',
      missingMessage: '找不到 Node 运行环境，无法区分说话人。',
      onEvent(event) {
        if (event.type === 'progress') {
          beginStage(job, 'diarize', 40 + (Number(event.percent) || 0) * 0.58, { phase: 'process' })
        }
      },
    })
    throwIfAborted(signal)
    let result = null
    try { result = JSON.parse(await fs.readFile(outputPath, 'utf8')) } catch { result = done }
    if (!result || !Array.isArray(result.segments)) {
      throw new PluginError('DIARIZATION_FAILED', '说话人区分没有返回结果。', 502)
    }
    const turns = normalizeSpeakerTurns(result.segments)
    beginStage(job, 'diarize', 100, { phase: 'done' })
    return {
      turns,
      speakerCount: new Set(turns.map(turn => turn.speaker)).size,
      inferenceSeconds: Number(result.inferenceSeconds) || 0,
      engine: 'sherpa-onnx OfflineSpeakerDiarization',
    }
  }

  async function runOcrStage(job, videoPath, workDir, signal, hasVideo, ocrSetupError = null) {
    if (!job.options.ocr) {
      job.ocr = {
        enabled: false, intervalSeconds: job.options.ocrIntervalSeconds, blocks: [],
        framesProcessed: 0, framesKept: 0, framesSkipped: 0, error: null,
        hasVideo: Boolean(hasVideo),
      }
      return
    }
    if (ocrSetupError) {
      job.ocr = {
        enabled: true, intervalSeconds: job.options.ocrIntervalSeconds, blocks: [],
        framesProcessed: 0, framesKept: 0, framesSkipped: 0,
        error: publicError(ocrSetupError), hasVideo: Boolean(hasVideo),
      }
      job.warnings.push({ code: 'OCR_FAILED', message: '画面文字识别未完成。' })
      return
    }
    if (!hasVideo) {
      job.ocr = {
        enabled: true, intervalSeconds: job.options.ocrIntervalSeconds, blocks: [],
        framesProcessed: 0, framesKept: 0, framesSkipped: 0, error: null, hasVideo: false,
      }
      return
    }
    if (!videoPath) {
      job.ocr = {
        enabled: true, intervalSeconds: job.options.ocrIntervalSeconds, blocks: [],
        framesProcessed: 0, framesKept: 0, framesSkipped: 0,
        error: { code: 'OCR_VIDEO_UNAVAILABLE', message: '没有可用于画面文字识别的视频文件。' },
        hasVideo: true,
      }
      job.warnings.push({ code: 'OCR_FAILED', message: '画面文字识别未完成。' })
      return
    }
    try {
      const ocrResult = await runOcr(job, videoPath, workDir, signal)
      throwIfAborted(signal)
      job.ocr = {
        enabled: true,
        intervalSeconds: job.options.ocrIntervalSeconds,
        ...ocrResult,
        hasVideo: true,
      }
      if (ocrResult.adjusted) {
        job.warnings.push({
          code: 'OCR_INTERVAL_ADJUSTED',
          message: `视频较长，画面抽帧间隔已自动调整为 ${Math.round(ocrResult.effectiveIntervalSeconds * 10) / 10} 秒。`,
        })
      }
    } catch (error) {
      if (signal.aborted || error?.code === 'CANCELLED') throw error
      logWarning('OCR failed; keeping the speech transcript:', error?.message || error)
      job.ocr = {
        enabled: true, intervalSeconds: job.options.ocrIntervalSeconds, blocks: [],
        framesProcessed: 0, framesKept: 0, framesSkipped: 0,
        error: publicError(error), hasVideo: true,
      }
      job.warnings.push({ code: 'OCR_FAILED', message: '画面文字识别未完成。' })
    }
  }

  async function runOcr(job, inputPath, workDir, signal) {
    const outputPath = path.join(workDir, 'ocr-result.json')
    beginStage(job, 'ocr', 0, { current: 0, total: 0 })
    const env = { ...process.env, PYTHONIOENCODING: 'utf-8', PYTHONUTF8: '1' }
    const done = await runJsonLinesProcess(settings.pythonPath, [
      PYTHON_WORKER, 'ocr', inputPath, outputPath,
      '--interval', String(job.options.ocrIntervalSeconds),
      '--max-frames', String(settings.maxOcrFrames),
    ], {
      signal, env, cwd: PLUGIN_DIR,
      missingCode: 'PYTHON_MISSING',
      missingMessage: '找不到 Python 运行环境，无法识别画面文字。',
      onEvent(event) {
        if (event.type === 'plan') {
          job.ocr.total = Number(event.total) || 0
          job.ocr.effectiveIntervalSeconds = Number(event.intervalSeconds) || job.options.ocrIntervalSeconds
          job.ocr.adjusted = Boolean(event.adjusted)
          beginStage(job, 'ocr', 0, { current: 0, total: job.ocr.total, adjusted: Boolean(event.adjusted), intervalSeconds: job.ocr.effectiveIntervalSeconds })
        } else if (event.type === 'progress') {
          beginStage(job, 'ocr', Number(event.percent) || 0, {
            current: Number(event.current) || 0,
            total: Number(event.total) || job.ocr.total || 0,
            blocks: Number(event.blocks) || 0,
            adjusted: Boolean(job.ocr.adjusted),
            intervalSeconds: job.ocr.effectiveIntervalSeconds,
          })
        } else if (event.type === 'engine-ready') {
          job.ocr.engineReady = true
        }
      },
    })
    throwIfAborted(signal)
    let result
    try {
      result = JSON.parse(await fs.readFile(outputPath, 'utf8'))
    } catch {
      result = done
    }
    return {
      blocks: Array.isArray(result.blocks) ? result.blocks : [],
      framesProcessed: Number(result.framesProcessed) || 0,
      framesKept: Number(result.framesKept) || 0,
      framesSkipped: Number(result.framesSkipped) || 0,
      effectiveIntervalSeconds: Number(result.effectiveIntervalSeconds) || job.options.ocrIntervalSeconds,
      adjusted: Boolean(result.adjusted),
      hasVideo: result.hasVideo !== false,
      engine: result.engine || 'RapidOCR',
      error: null,
    }
  }

  function updateOverallStats(job) {
    const speechChars = job.text.length
    const ocrChars = (job.ocr?.blocks || []).reduce((sum, block) => sum + String(block.text || '').length, 0)
    job.stats = {
      durationSeconds: job.media?.duration || 0,
      speechSegments: Array.isArray(job.segments) ? job.segments.length : 0,
      speechCues: Array.isArray(job.cues) ? job.cues.length : 0,
      speechParagraphs: Array.isArray(job.paragraphs) ? job.paragraphs.length : 0,
      speechChars,
      ocrBlocks: Array.isArray(job.ocr?.blocks) ? job.ocr.blocks.length : 0,
      ocrChars,
      ocrFrames: Number(job.ocr?.framesProcessed) || 0,
      ocrFramesKept: Number(job.ocr?.framesKept) || 0,
      totalChars: speechChars + ocrChars,
      cleanedReplacements: Number(job.cleaning?.replacements) || 0,
      cleanedDeduped: Number(job.cleaning?.deduped) || 0,
      speakerCount: Number(job.diarization?.speakerCount) || 0,
    }
  }

  function resolveAiModel(choice = null) {
    const llm = typeof ctx.get === 'function' ? ctx.get('llm') : undefined
    if (!llm || typeof llm.stream !== 'function') {
      throw new PluginError('AI_UNAVAILABLE', '当前没有可用的 DSH 模型服务，无法进行 AI 校对。', 503)
    }
    let provider = typeof choice?.provider === 'string' ? choice.provider.trim() : ''
    let model = typeof choice?.model === 'string' ? choice.model.trim() : ''
    if (!provider || !model) {
      const selector = typeof ctx.get === 'function' ? ctx.get('agentDefaultModel') : undefined
      let selection = null
      try { selection = selector?.currentSelection?.() } catch { selection = null }
      provider = String(selection?.provider || '')
      model = String(selection?.model || '')
    }
    if (!provider || !model) throw new PluginError('AI_UNAVAILABLE', '没有配置默认模型，无法进行 AI 校对。', 503)
    return { llm, provider, model }
  }

  function aiErrorInfo(error) {
    if (error instanceof PluginError) return { code: error.code, message: error.message }
    if (error && typeof error.code === 'string' && error.code.startsWith('AI_')) {
      return { code: error.code, message: String(error.message || 'AI 校对失败。') }
    }
    return { code: 'AI_PROOFREAD_FAILED', message: String(error?.message || 'AI 校对失败。') }
  }

  async function callAiProofreadOnce(prompt, { llm, provider, model, reasoningEffort, signal, onActivity }) {
    if (signal?.aborted) throw cancellationError()
    onActivity?.()
    const options = {
      provider, model,
      system: prompt.system,
      messages: [{ role: 'user', content: [{ type: 'text', text: prompt.user }] }],
      temperature: 0.1,
      maxTokens: 8192,
      signal,
      ...(reasoningEffort ? { reasoningEffort } : {}),
    }
    let text = ''
    let usage = null
    let finish = null
    try {
      for await (const chunk of llm.stream(options)) {
        onActivity?.()
        if (!chunk) continue
        if (chunk.type === 'text-delta') text += String(chunk.text || '')
        else if (chunk.type === 'block-end' && chunk.block?.type === 'text' && !text) text += String(chunk.block.text || '')
        else if (chunk.type === 'usage') usage = chunk.usage || null
        else if (chunk.type === 'finish') finish = chunk.reason || null
      }
    } catch (error) {
      if (signal?.aborted || error?.code === 'CANCELLED') throw cancellationError()
      throw new PluginError('AI_PROOFREAD_FAILED', String(error?.message || error), 502)
    }
    if (signal?.aborted) throw cancellationError()
    if (finish && (finish.kind === 'error' || finish.kind === 'aborted')) {
      throw new PluginError('AI_PROOFREAD_FAILED', String(finish.failure?.message || '模型调用失败。'), 502)
    }
    if (finish?.kind === 'max-tokens') {
      const error = new PluginError('AI_OUTPUT_TRUNCATED', '模型输出达到长度上限，校对结果不完整。', 502)
      error.usage = usage
      throw error
    }
    const parsed = parseProofreadResponse(text, {
      cueCount: prompt.cueCount, hasSpeakers: prompt.hasSpeakers, speakerCount: prompt.speakerCount,
      maxSpeaker: prompt.maxSpeaker, originalChars: prompt.originalChars, originalTexts: prompt.originalTexts,
    })
    return { parsed, usage }
  }

  async function callAiProofread(job, instructions, signal, provider, model, onActivity) {
    if (signal?.aborted) throw cancellationError()
    const { llm } = resolveAiModel()
    let reasoningEffort
    try {
      const info = await llm.resolveModelInfo?.(provider, model, signal)
      const first = Array.isArray(info?.reasoning?.efforts) ? info.reasoning.efforts[0] : null
      if (first?.id) reasoningEffort = first.id
    } catch {
      // Capability lookup is optional; the actual stream call will surface
      // an actionable error if this route cannot accept the request.
    }
    const request = prompt => callAiProofreadOnce(prompt, {
      llm, provider, model, reasoningEffort, signal, onActivity,
    })
    return runProofreadChunks(job, instructions, request)
  }

  function applyProofreadToJob(job, parsed) {
    const hadSpeakers = job.cues.some(cue => cue.speaker !== undefined && cue.speaker !== null)
    let changedCues = 0
    let changedSpeakers = 0
    const nextCues = job.cues.map((cue, index) => {
      const candidate = parsed.cues[index]
      if (candidate.text !== cue.text) changedCues += 1
      const next = { ...cue, text: candidate.text }
      if (hadSpeakers && candidate.speaker !== null && candidate.speaker !== undefined) {
        if (candidate.speaker !== cue.speaker) changedSpeakers += 1
        next.speaker = candidate.speaker
      }
      return next
    })
    job.cues = nextCues
    job.segments = nextCues.map(cue => ({
      start: cue.start, end: cue.end, text: cue.text,
      ...(cue.speaker !== undefined && cue.speaker !== null ? { speaker: cue.speaker } : {}),
    }))
    if (hadSpeakers && job.diarization) {
      const activeSpeakers = new Set(nextCues.map(cue => Number(cue.speaker)).filter(Number.isFinite))
      if (activeSpeakers.size > 0) {
        job.diarization = { ...job.diarization, speakerCount: activeSpeakers.size }
      }
    }
    if (job.diarization?.applied && nextCues.some(cue => cue.speaker !== undefined && cue.speaker !== null)) {
      job.paragraphs = buildDialogueParagraphs(nextCues)
    } else {
      job.paragraphs = buildParagraphs(nextCues)
    }
    job.text = joinParagraphs(job.paragraphs)
    updateOverallStats(job)
    return { changedCues, changedSpeakers }
  }

  async function runAiCorrection(job, run, { provider, model, instructions }) {
    const signal = run.controller.signal
    const startedAt = job.aiCorrection?.startedAt || nowIso()
    try {
      const proof = await callAiProofread(job, instructions, signal, provider, model, run.touch)
      if (signal.aborted) throw cancellationError()
      if (!job.aiOriginal) {
        job.aiOriginal = JSON.parse(JSON.stringify({
          cues: job.cues, segments: job.segments, paragraphs: job.paragraphs, text: job.text,
          diarization: job.diarization || null,
        }))
      }
      const changes = applyProofreadToJob(job, proof.parsed)
      job.aiCorrection = {
        status: 'completed', applied: true, provider, model, instructions, startedAt,
        correctedAt: nowIso(), changedCues: changes.changedCues, changedSpeakers: changes.changedSpeakers,
        notes: proof.parsed.notes, usage: proof.usage || null, error: null,
      }
      job.updatedAt = nowIso()
      markDirty(job)
    } catch (error) {
      const timedOut = run.timedOut === true
      const cancelled = !timedOut && (signal.aborted || error?.code === 'CANCELLED')
      const info = timedOut
        ? { code: 'AI_PROOFREAD_TIMEOUT', message: 'AI 校对等待超时，已停止，原文没有被修改。' }
        : cancelled
          ? { code: 'AI_PROOFREAD_CANCELLED', message: 'AI 校对已取消。' }
          : aiErrorInfo(error)
      if (!cancelled && !timedOut) logWarning('AI proofreading failed:', error?.message || error)
      job.aiCorrection = {
        status: cancelled ? 'cancelled' : 'failed', applied: false, provider, model, instructions, startedAt,
        ...(cancelled ? { cancelledAt: nowIso() } : { failedAt: nowIso() }), error: info,
      }
      job.updatedAt = nowIso()
      markDirty(job)
    }
  }

  function beginAiCorrection(job, instructions, choice = null) {
    const { provider, model } = resolveAiModel(choice)
    const run = { jobId: job.id, controller: new AbortController(), done: null }
    activeRuns.set(job.id, run)
    job.aiCorrection = {
      status: 'processing', applied: false, provider, model, instructions,
      startedAt: nowIso(), error: null,
    }
    job.updatedAt = nowIso()
    markDirty(job)
    // Long reasoning responses are normal for some models. Track streamed
    // activity so a run is stopped only after five silent minutes or when the
    // generous total ceiling is reached.
    const batchCount = Math.max(1, splitProofreadCues(job.cues).length)
    const totalTimeoutMs = proofreadTimeoutBudgetMs(batchCount)
    const runStartedAt = Date.now()
    run.lastActivityAt = runStartedAt
    run.touch = () => { run.lastActivityAt = Date.now() }
    const timer = setInterval(() => {
      if (run.controller.signal.aborted) return
      const now = Date.now()
      const idleFor = now - run.lastActivityAt
      if (idleFor < PROOFREAD_IDLE_TIMEOUT_MS && now - runStartedAt < totalTimeoutMs) return
      clearInterval(timer)
      run.timedOut = true
      try { run.controller.abort() } catch { /* ignore */ }
    }, 15 * 1000)
    timer.unref?.()
    run.done = runAiCorrection(job, run, { provider, model, instructions })
      .catch(error => logWarning('Unexpected AI proofreading rejection:', error?.message || error))
      .finally(async () => {
        clearInterval(timer)
        activeRuns.release(job.id, run)
        await saveNow(job).catch(error => logWarning('Could not save AI correction result:', error?.message || error))
      })
    return run
  }

  async function handleAiCorrect(request, response, job) {
    if (disposed) throw new PluginError('PLUGIN_DISPOSED', '插件已停用，请重新打开视频转写页面。', 503)
    if (job.status !== 'completed') throw new PluginError('AI_NOT_READY', '转写尚未完成，暂时不能 AI 校对。', 409)
    if (job.aiCorrection?.status === 'processing') throw new PluginError('AI_BUSY', '这篇文稿的 AI 校对正在进行，请稍候。', 409)
    if (job.aiCorrection?.applied) throw new PluginError('AI_ALREADY_APPLIED', '这篇文稿已应用过 AI 校对，请先还原原文再试。', 409)
    if (activeRuns.has(job.id)) {
      request.resume()
      throw new PluginError('AI_BUSY', '这篇文稿仍在处理中，请稍候。', 409)
    }
    const body = await readJsonBody(request, 16 * 1024)
    if (job.aiCorrection?.status === 'processing' || activeRuns.has(job.id)) {
      throw new PluginError('AI_BUSY', '这篇文稿的 AI 校对正在进行，请稍候。', 409)
    }
    if (job.status !== 'completed') throw new PluginError('AI_NOT_READY', '转写尚未完成，暂时不能 AI 校对。', 409)
    if (job.aiCorrection?.applied) throw new PluginError('AI_ALREADY_APPLIED', '这篇文稿已应用过 AI 校对，请先还原原文再试。', 409)
    const instructions = normalizeAiInstructions(body && typeof body.instructions === 'string' ? body.instructions : '')
    let choice = null
    if (body && typeof body === 'object' && ('provider' in body || 'model' in body)) {
      const provider = typeof body.provider === 'string' ? body.provider.trim() : ''
      const model = typeof body.model === 'string' ? body.model.trim() : ''
      if (provider && model) choice = { provider, model }
    } else if (job.options.aiProvider && job.options.aiModel) {
      choice = { provider: String(job.options.aiProvider), model: String(job.options.aiModel) }
    }
    beginAiCorrection(job, instructions, choice)
    await saveNow(job).catch(error => logWarning('Could not save AI correction start:', error?.message || error))
    sendJson(response, 202, { ok: true, job: publicJob(job) })
  }

  async function handleAiRevert(request, response, job) {
    if (disposed) throw new PluginError('PLUGIN_DISPOSED', '插件已停用，请重新打开视频转写页面。', 503)
    request.resume()
    if (activeRuns.has(job.id)) throw new PluginError('AI_BUSY', '这篇文稿仍在处理中，请等待完成或先取消后再还原。', 409)
    if (!job.aiOriginal || !job.aiCorrection?.applied) {
      throw new PluginError('AI_NOT_APPLIED', '这篇文稿没有可还原的 AI 校对结果。', 409)
    }
    const snapshot = job.aiOriginal
    job.cues = snapshot.cues
    job.segments = snapshot.segments
    job.paragraphs = snapshot.paragraphs
    job.text = snapshot.text
    if (Object.prototype.hasOwnProperty.call(snapshot, 'diarization')) {
      job.diarization = snapshot.diarization
    } else if (job.diarization) {
      // Backward compatibility for snapshots saved before speaker labels could
      // be changed by AI: rebuild the count from the restored cues.
      const restoredSpeakers = new Set((Array.isArray(snapshot.cues) ? snapshot.cues : [])
        .map(cue => Number(cue?.speaker)).filter(Number.isFinite))
      if (restoredSpeakers.size > 0) job.diarization = { ...job.diarization, speakerCount: restoredSpeakers.size }
    }
    job.aiCorrection = null
    job.aiOriginal = null
    job.aiRevertedAt = nowIso()
    job.updatedAt = nowIso()
    updateOverallStats(job)
    markDirty(job)
    await saveNow(job).catch(error => logWarning('Could not save AI revert:', error?.message || error))
    sendJson(response, 200, { ok: true, job: publicJob(job) })
  }

  async function runPipeline(job, sourcePath, run) {
    const signal = run.controller.signal
    const jobDir = jobDirectory(settings, job.id)
    const workDir = path.join(jobDir, 'work')
    const audioPath = path.join(workDir, 'audio.pcm')
    let asrResult = null
    let videoForOcr = null
    let ocrSetupError = null
    try {
      throwIfAborted(signal)
      await fs.mkdir(workDir, { recursive: true })
      let hasVideo = false

      if (job.source?.kind === 'url') {
        const { outputPath: metaPath } = await runUrlResolve(job, workDir, signal)
        hasVideo = job.media?.hasVideo !== false
        let subtitleReady = false
        if (job.source.platform !== 'douyin') {
          const subtitles = await runUrlSubtitles(job, workDir, signal)
          if (subtitles.available) {
            const cleaned = applyTranscriptCleaning(job, subtitles.segments, {
              rolling: Boolean(subtitles.rolling),
              dropTiny: Boolean(subtitles.dropTiny),
              coalesce: true,
              traditionalToSimplified: Boolean(subtitles.t2sApplied),
            })
            if (cleaned.segments.length > 0) {
              subtitleReady = true
              job.source.transcriptKind = subtitles.kind === 'manual' ? 'manual-subtitles' : 'auto-subtitles'
              job.source.subtitleLanguage = subtitles.language || null
              job.source.subtitleFormat = subtitles.format || null
              job.language = normalizeLanguageCode(subtitles.language) || job.language
            }
          }
        }
        if (!subtitleReady) {
          job.source.transcriptKind = 'asr-fallback'
          let audioInput = null
          if (job.source.platform === 'douyin') {
            videoForOcr = await runUrlDownload(job, workDir, 'douyin', metaPath, signal)
            const probed = await probeMediaFile(videoForOcr, signal)
            mergeProbeIntoJobMedia(job, probed)
            hasVideo = probed.hasVideo !== false
            audioInput = videoForOcr
          } else {
            audioInput = await runUrlDownload(job, workDir, 'audio', null, signal)
          }
          await extractAudioToPcm(job, audioInput, audioPath, signal)
          await runModelPreparation(job, workDir, signal)
          throwIfAborted(signal)
          asrResult = await runSpeechRecognition(job, audioPath, workDir, signal)
          throwIfAborted(signal)
          job.language = asrResult.language || (job.options.language !== 'auto' ? job.options.language : null)
          const cleaned = applyTranscriptCleaning(job, asrResult.segments, {})
          if (cleaned.segments.length === 0) {
            job.warnings.push({ code: 'NO_SPEECH', message: '未在音轨中检测到清晰语音。' })
          }
          job.warnings.push({ code: 'SUBTITLES_FALLBACK', message: '没有可用的平台字幕，已使用本地 ASR 兜底。' })
        }
        if (job.options.ocr && hasVideo && !videoForOcr) {
          try {
            const downloadedVideo = await runUrlDownload(job, workDir, 'video', null, signal)
            const probed = await probeMediaFile(downloadedVideo, signal)
            mergeProbeIntoJobMedia(job, probed)
            videoForOcr = downloadedVideo
          } catch (error) {
            if (signal.aborted || error?.code === 'CANCELLED') throw error
            logWarning('Could not download video for OCR:', error?.message || error)
            ocrSetupError = error
          }
        }
      } else {
        beginStage(job, 'probe', 0)
        const probe = await probeMediaFile(sourcePath, signal)
        job.media = probe
        hasVideo = Boolean(probe.hasVideo)
        beginStage(job, 'probe', 100)
        const hasAudio = Boolean(probe.hasAudio)
        if (!hasAudio && !(job.options.ocr && hasVideo)) {
          throw new PluginError('NO_TRANSCRIBABLE_CONTENT', '没有检测到可转写的语音，而且画面文字识别未启用。', 422)
        }
        if (hasAudio) {
          await extractAudioToPcm(job, sourcePath, audioPath, signal)
          await runModelPreparation(job, workDir, signal)
          throwIfAborted(signal)
          asrResult = await runSpeechRecognition(job, audioPath, workDir, signal)
          throwIfAborted(signal)
          job.language = asrResult.language || (job.options.language !== 'auto' ? job.options.language : null)
          const cleaned = applyTranscriptCleaning(job, asrResult.segments, {})
          if (cleaned.segments.length === 0) {
            job.warnings.push({ code: 'NO_SPEECH', message: '未在音轨中检测到清晰语音。' })
          }
        } else {
          job.warnings.push({ code: 'NO_AUDIO', message: '这个文件没有音轨，仅识别画面文字。' })
        }
        if (!hasVideo) {
          job.warnings.push({ code: 'NO_VIDEO', message: '这个文件没有画面，本次只转写了语音。' })
        }
        if (hasVideo) videoForOcr = sourcePath
      }

      if (job.options.diarize) {
        try {
          if (job.media?.hasAudio === false) {
            throw new PluginError('DIARIZATION_NO_AUDIO', '没有可用的音轨，无法区分说话人。', 422)
          }
          // Speech paths already extracted PCM. Subtitle-only paths need audio
          // just for diarization; reuse the downloaded video when OCR also needs it.
          if (!asrResult) {
            if (job.source?.kind === 'url') {
              if (videoForOcr) {
                await extractAudioToPcm(job, videoForOcr, audioPath, signal)
              } else {
                const audioInput = await runUrlDownload(job, workDir, 'audio', null, signal)
                await extractAudioToPcm(job, audioInput, audioPath, signal)
              }
            } else {
              await extractAudioToPcm(job, sourcePath, audioPath, signal)
            }
          }
          const diarized = await runDiarization(job, workDir, audioPath, signal)
          job.diarization = {
            enabled: true,
            applied: diarized.turns.length > 0,
            speakerCount: diarized.speakerCount,
            turns: diarized.turns,
            engine: diarized.engine,
            inferenceSeconds: diarized.inferenceSeconds,
            error: null,
          }
          if (diarized.turns.length === 0) {
            job.warnings.push({ code: 'DIARIZATION_FAILED', message: '未识别到可区分的说话人，已保留普通文稿。' })
          }
        } catch (error) {
          if (signal.aborted || error?.code === 'CANCELLED') throw error
          logWarning('Speaker diarization failed; keeping the regular transcript:', error?.message || error)
          job.diarization = {
            enabled: true, applied: false, speakerCount: 0, turns: [],
            engine: 'sherpa-onnx OfflineSpeakerDiarization', inferenceSeconds: 0, error: publicError(error),
          }
          job.warnings.push({ code: 'DIARIZATION_FAILED', message: '说话人区分未完成，已保留普通文稿。' })
        }
      }

      await runOcrStage(job, videoForOcr, workDir, signal, hasVideo, ocrSetupError)
      throwIfAborted(signal)
      beginStage(job, 'finalize', 30)
      job.cues = buildCues(job.segments, { maxChars: 56 })
      if (job.diarization?.applied && Array.isArray(job.diarization.turns) && job.diarization.turns.length > 0) {
        job.cues = assignSpeakersToCues(job.cues, job.diarization.turns)
        job.segments = assignSpeakersToCues(job.segments, job.diarization.turns)
        job.paragraphs = buildDialogueParagraphs(job.cues)
      } else {
        job.paragraphs = buildParagraphs(job.cues)
      }
      job.text = joinParagraphs(job.paragraphs)
      updateOverallStats(job)
      const computedSpeechSeconds = Array.isArray(job.segments)
        ? job.segments.reduce((total, segment) => total + Math.max(0, (Number(segment.end) || 0) - (Number(segment.start) || 0)), 0)
        : 0
      job.media.speechSeconds = Math.round((asrResult?.speechSeconds || computedSpeechSeconds) * 10) / 10
      job.status = 'completed'
      job.stage = 'done'
      job.completedAt = nowIso()
      job.error = null
      job.progress = { stage: 'done', stagePercent: 100, percent: 100 }
      job.updatedAt = nowIso()
    } catch (error) {
      const wasCancelled = signal.aborted || error?.code === 'CANCELLED'
      if (wasCancelled) {
        job.status = 'cancelled'
        job.stage = 'cancelled'
        job.error = null
        job.progress = { stage: 'cancelled', stagePercent: 0, percent: 0 }
        job.cancelledAt = nowIso()
        job.warnings = Array.isArray(job.warnings) ? job.warnings : []
      } else {
        if (!(error instanceof PluginError) || error.code === 'WORKER_FAILED' || error.code === 'MEDIA_WORKER_FAILED') {
          logWarning('Pipeline failed:', error?.stack || error?.message || error)
        }
        const info = error instanceof PluginError
          ? { code: error.code, message: error.message }
          : { code: 'PIPELINE_FAILED', message: '转写没有完成，请重试。' }
        job.status = 'failed'
        job.stage = 'failed'
        job.error = info
        job.progress = { ...(job.progress || {}), stage: 'failed', percent: 0 }
        job.failedAt = nowIso()
      }
      job.completedAt = job.completedAt || nowIso()
      job.updatedAt = nowIso()
    } finally {
      await removeWorkArtifacts(job.id)
      let handedOffToAi = false
      if (job.status === 'completed' && job.options.aiProofread === true && !job.aiCorrection?.applied) {
        try {
          const autoChoice = job.options.aiProvider && job.options.aiModel
            ? { provider: String(job.options.aiProvider), model: String(job.options.aiModel) }
            : null
          beginAiCorrection(job, String(job.options.aiInstructions || ''), autoChoice)
          handedOffToAi = true
        } catch (error) {
          job.aiCorrection = {
            status: 'failed', applied: false, provider: null, model: null,
            instructions: String(job.options.aiInstructions || ''), startedAt: nowIso(), failedAt: nowIso(),
            error: aiErrorInfo(error),
          }
          job.updatedAt = nowIso()
          markDirty(job)
          logWarning('Could not start automatic AI proofreading:', error?.message || error)
        }
      }
      if (!handedOffToAi) activeRuns.release(job.id, run)
      await saveNow(job).catch(() => {})
    }
  }

  function startProcessing(job, sourcePath) {
    if (disposed) throw new PluginError('PLUGIN_DISPOSED', '插件已停用，请重新打开视频转写页面。', 503)
    const run = {
      jobId: job.id,
      controller: new AbortController(),
      done: null,
    }
    activeRuns.set(job.id, run)
    run.done = runPipeline(job, sourcePath, run)
    run.done.catch(error => logWarning('Unexpected pipeline rejection:', error?.message || error))
  }

  async function handleUpload(request, response, url) {
    if (disposed) throw new PluginError('PLUGIN_DISPOSED', '插件已停用，请重新打开视频转写页面。', 503)
    requirePythonRuntimeReady()
    ensureTranscriptionCapacity(request)
    const fileName = decodeHeaderName(request.headers['x-file-name'])
    const extension = extensionOf(fileName)
    if (!extension || !ALLOWED_EXTENSIONS.has(extension)) {
      request.resume()
      throw new PluginError('UNSUPPORTED_MEDIA', '这个文件类型暂不支持。请选择常见的视频或音频文件。', 415)
    }
    const rawLength = request.headers['content-length']
    const declared = rawLength === undefined ? null : Number(rawLength)
    if (rawLength !== undefined && (!Number.isFinite(declared) || declared < 0)) {
      request.resume()
      throw new PluginError('INVALID_REQUEST', '上传文件长度无效。', 400)
    }
    if (declared === 0) {
      request.resume()
      throw new PluginError('INVALID_REQUEST', '上传内容为空。', 400)
    }
    if (declared !== null && declared > settings.maxUploadBytes) {
      request.resume()
      throw new PluginError('UPLOAD_TOO_LARGE', '文件超过本机允许的最大上传大小。', 413)
    }
    const options = permissionsForOptions({
      language: url.searchParams.get('language'),
      ocr: url.searchParams.get('ocr') !== '0' && url.searchParams.get('ocr') !== 'false',
      ocrIntervalSeconds: url.searchParams.get('interval'),
      diarize: url.searchParams.get('diarize') === '1',
      diarizeSpeakers: url.searchParams.get('diarizeSpeakers'),
      aiProofread: url.searchParams.get('aiProofread') === '1',
      aiInstructions: url.searchParams.get('aiInstructions'),
      aiProvider: url.searchParams.get('aiProvider'),
      aiModel: url.searchParams.get('aiModel'),
    }, settings)
    const job = createJob(fileName, declared || 0, options)
    const directory = jobDirectory(settings, job.id)
    const sourcePath = path.join(directory, `source.${extension}`)
    jobs.set(job.id, job)
    let received = 0
    let lastProgressAt = 0

    try {
      await pruneHistory(job.id)
      await fs.mkdir(directory, { recursive: true })
      const meter = new Transform({
        transform(chunk, _encoding, callback) {
          received += chunk.length
          if (received > settings.maxUploadBytes) {
            callback(new PluginError('UPLOAD_TOO_LARGE', '文件超过本机允许的最大上传大小。', 413))
            return
          }
          const now = Date.now()
          if (now - lastProgressAt >= 350) {
            lastProgressAt = now
            job.fileSize = received
            job.stage = 'uploading'
            const uploadPercent = declared ? Math.min(100, received / declared * 100) : 0
            job.progress = {
              stage: 'uploading', stagePercent: uploadPercent,
              percent: overallPercent('uploading', uploadPercent),
            }
            markDirty(job)
          }
          callback(null, chunk)
        },
      })
      await streamPipeline(request, meter, createWriteStream(sourcePath, { flags: 'wx' }))
      if (received <= 0) throw new PluginError('INVALID_REQUEST', '上传内容为空。', 400)
      if (declared !== null && received !== declared) throw new PluginError('UPLOAD_FAILED', '上传不完整，请重试。', 400)
    } catch (error) {
      request.resume()
      jobs.delete(job.id)
      await removeJobDirectory(job.id)
      if (error instanceof PluginError) throw error
      if (response.destroyed || request.destroyed || request.aborted) throw new PluginError('UPLOAD_ABORTED', '上传已取消。', 499)
      throw new PluginError('UPLOAD_FAILED', '上传没有完成，请重试。', 400)
    }

    job.fileSize = received
    job.stage = 'probe'
    job.progress = { stage: 'probe', stagePercent: 0, percent: overallPercent('probe', 0) }
    job.updatedAt = nowIso()
    try { await saveNow(job) } catch (error) { logWarning('Initial job save failed:', error?.message || error) }
    startProcessing(job, sourcePath)
    sendJson(response, 201, { ok: true, job: publicJob(job) })
  }

  async function cleanupUploadSession(session) {
    if (!session) return
    if (session.timer) {
      clearTimeout(session.timer)
      session.timer = null
    }
    if (uploadSessions.get(session.id) === session) uploadSessions.delete(session.id)
    const job = jobs.get(session.id)
    if (job && job.status === 'processing' && job.stage === 'uploading') {
      jobs.delete(session.id)
      await removeJobDirectory(session.id)
    }
  }

  async function handleCreateUploadSession(request, response) {
    if (disposed) throw new PluginError('PLUGIN_DISPOSED', '插件已停用，请重新打开视频转写页面。', 503)
    requirePythonRuntimeReady()
    ensureTranscriptionCapacity(request)
    const body = await readJsonBody(request)
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw new PluginError('INVALID_REQUEST', '请求内容无效。', 400)
    ensureTranscriptionCapacity(request)
    if (typeof body.fileName !== 'string' || !body.fileName.trim()) throw new PluginError('INVALID_REQUEST', '缺少视频文件名。', 400)
    const fileName = sanitizeFileName(body.fileName)
    const extension = extensionOf(fileName)
    if (!extension || !ALLOWED_EXTENSIONS.has(extension)) {
      throw new PluginError('UNSUPPORTED_MEDIA', '这个文件类型暂不支持。请选择常见的视频或音频文件。', 415)
    }
    const declared = Number(body.fileSize)
    if (!Number.isFinite(declared) || declared <= 0) throw new PluginError('EMPTY_FILE', '文件是空的，请选择其他文件。', 400)
    if (declared > settings.maxUploadBytes) throw new PluginError('UPLOAD_TOO_LARGE', '文件超过本机允许的最大上传大小。', 413)
    const rawOptions = body.options && typeof body.options === 'object' ? body.options : {}
    const options = permissionsForOptions({
      language: rawOptions.language,
      ocr: rawOptions.ocr !== false,
      ocrIntervalSeconds: rawOptions.ocrIntervalSeconds ?? rawOptions.interval,
      glossary: rawOptions.glossary,
      diarize: rawOptions.diarize === true,
      diarizeSpeakers: rawOptions.diarizeSpeakers,
      aiProofread: rawOptions.aiProofread === true,
      aiInstructions: rawOptions.aiInstructions,
      aiProvider: rawOptions.aiProvider,
      aiModel: rawOptions.aiModel,
    }, settings)
    const job = createJob(fileName, declared, options)
    const directory = jobDirectory(settings, job.id)
    const sourcePath = path.join(directory, `source.${extension}`)
    jobs.set(job.id, job)
    try {
      await pruneHistory(job.id)
      await fs.mkdir(directory, { recursive: true })
      const session = { id: job.id, jobId: job.id, sourcePath, timer: null, uploading: false }
      session.timer = setTimeout(() => {
        if (!session.uploading) void cleanupUploadSession(session).catch(() => {})
      }, 10 * 60 * 1000)
      session.timer.unref?.()
      uploadSessions.set(job.id, session)
      try { await saveNow(job) } catch (error) { logWarning('Initial upload session save failed:', error?.message || error) }
      sendJson(response, 201, {
        ok: true, job: publicJob(job),
        uploadUrl: `${API_PREFIX}/upload-sessions/${job.id}/file`,
      })
    } catch (error) {
      jobs.delete(job.id)
      await removeJobDirectory(job.id)
      throw error
    }
  }

  async function handleUploadSessionFile(request, response, sessionId) {
    if (disposed) throw new PluginError('PLUGIN_DISPOSED', '插件已停用，请重新打开视频转写页面。', 503)
    const session = uploadSessions.get(sessionId)
    if (!session) throw new PluginError('UPLOAD_SESSION_NOT_FOUND', '上传会话不存在或已过期，请重新选择文件。', 404)
    if (session.uploading) throw new PluginError('BUSY', '这个文件正在上传，请稍候。', 409)
    const job = jobs.get(session.jobId)
    if (!job || job.status !== 'processing' || job.stage !== 'uploading') {
      await cleanupUploadSession(session)
      throw new PluginError('UPLOAD_SESSION_NOT_FOUND', '上传会话已失效，请重新选择文件。', 410)
    }
    const rawLength = request.headers['content-length']
    const declared = rawLength === undefined ? null : Number(rawLength)
    if (declared !== null && (!Number.isFinite(declared) || declared < 0)) {
      request.resume()
      throw new PluginError('INVALID_REQUEST', '上传文件长度无效。', 400)
    }
    if (declared !== null && declared > settings.maxUploadBytes) {
      request.resume()
      throw new PluginError('UPLOAD_TOO_LARGE', '文件超过本机允许的最大上传大小。', 413)
    }
    session.uploading = true
    let received = 0
    let lastProgressAt = 0
    try {
      const meter = new Transform({
        transform(chunk, _encoding, callback) {
          received += chunk.length
          if (received > settings.maxUploadBytes) {
            callback(new PluginError('UPLOAD_TOO_LARGE', '文件超过本机允许的最大上传大小。', 413))
            return
          }
          const now = Date.now()
          if (now - lastProgressAt >= 350) {
            lastProgressAt = now
            const ratio = job.fileSize > 0 ? Math.min(100, received / job.fileSize * 100) : 0
            job.stage = 'uploading'
            job.progress = { stage: 'uploading', stagePercent: ratio, percent: overallPercent('uploading', ratio) }
            markDirty(job)
          }
          callback(null, chunk)
        },
      })
      await streamPipeline(request, meter, createWriteStream(session.sourcePath, { flags: 'wx' }))
      if (received <= 0) throw new PluginError('EMPTY_FILE', '文件是空的，请选择其他文件。', 400)
      if (received !== job.fileSize) throw new PluginError('UPLOAD_FAILED', '上传不完整，请重试。', 400)
    } catch (error) {
      session.uploading = false
      request.resume()
      await cleanupUploadSession(session)
      if (error instanceof PluginError) throw error
      if (response.destroyed || request.destroyed || request.aborted) throw new PluginError('UPLOAD_ABORTED', '上传已取消。', 499)
      throw new PluginError('UPLOAD_FAILED', '上传没有完成，请重试。', 400)
    }

    if (session.timer) clearTimeout(session.timer)
    uploadSessions.delete(session.id)
    job.fileSize = received
    job.stage = 'probe'
    job.progress = { stage: 'probe', stagePercent: 0, percent: overallPercent('probe', 0) }
    job.updatedAt = nowIso()
    try { await saveNow(job) } catch (error) { logWarning('Initial job save failed:', error?.message || error) }
    startProcessing(job, session.sourcePath)
    sendJson(response, 201, { ok: true, job: publicJob(job) })
  }

  async function handleCancelUploadSession(request, response, sessionId) {
    request.resume()
    const session = uploadSessions.get(sessionId)
    if (session) {
      if (session.uploading) throw new PluginError('BUSY', '文件正在上传，请稍候。', 409)
      await cleanupUploadSession(session)
    }
    sendJson(response, 200, { ok: true })
  }

  async function handleUrlJob(request, response) {
    if (disposed) throw new PluginError('PLUGIN_DISPOSED', '插件已停用，请重新打开视频转写页面。', 503)
    requirePythonRuntimeReady()
    ensureTranscriptionCapacity(request)
    const body = await readJsonBody(request)
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      throw new PluginError('INVALID_REQUEST', '请求内容无效。', 400)
    }
    ensureTranscriptionCapacity(request)
    const link = parseVideoLink(body.url)
    const rawOptions = body.options && typeof body.options === 'object' ? body.options : {}
    const options = permissionsForOptions({
      language: rawOptions.language,
      ocr: rawOptions.ocr === true,
      ocrIntervalSeconds: rawOptions.ocrIntervalSeconds ?? rawOptions.interval,
      glossary: rawOptions.glossary,
      diarize: rawOptions.diarize === true,
      diarizeSpeakers: rawOptions.diarizeSpeakers,
      aiProofread: rawOptions.aiProofread === true,
      aiInstructions: rawOptions.aiInstructions,
      aiProvider: rawOptions.aiProvider,
      aiModel: rawOptions.aiModel,
    }, settings)
    const job = createJob(sanitizeFileName(link.url), 0, options, {
      kind: 'url',
      platform: link.platform,
      url: link.url,
      inputUrl: link.inputUrl,
    })
    const directory = jobDirectory(settings, job.id)
    jobs.set(job.id, job)
    try {
      await pruneHistory(job.id)
      await fs.mkdir(directory, { recursive: true })
      beginStage(job, 'url_resolve', 0)
      try { await saveNow(job) } catch (error) { logWarning('Initial URL job save failed:', error?.message || error) }
    } catch (error) {
      jobs.delete(job.id)
      await removeJobDirectory(job.id)
      throw error
    }
    startProcessing(job, null)
    sendJson(response, 201, { ok: true, job: publicJob(job) })
  }

  async function cancelJob(job) {
    const run = activeRuns.get(job.id)
    if (run && job.aiCorrection?.status === 'processing') {
      run.controller.abort()
      await run.done.catch(() => {})
      return job
    }
    if (job.status !== 'processing') return job
    if (run) {
      run.controller.abort()
      await run.done
      return job
    }
    throw new PluginError('CANCEL_UNAVAILABLE', '当前阶段无法取消，请稍后再试。', 409)
  }

  async function handleExport(request, response, job, url) {
    if (request.method !== 'GET' && request.method !== 'HEAD') throw methodNotAllowed(request.method, 'GET')
    if (job.status !== 'completed') throw new PluginError('NOT_READY', '转写尚未完成，暂时无法导出。', 409)
    const format = String(url.searchParams.get('format') || 'markdown').toLowerCase()
    const info = EXPORT_FORMATS.get(format)
    if (!info) throw new PluginError('INVALID_FORMAT', '不支持这种导出格式。', 400)
    const exportLang = url.searchParams.get('lang') === 'en' ? 'en' : 'zh'
    const artifacts = buildExports(job, { lang: exportLang })
    const body = format === 'md' || format === 'markdown'
      ? artifacts.markdown
      : format === 'txt'
        ? artifacts.text
        : format === 'srt'
          ? artifacts.srt
          : artifacts.json
    const filename = exportFilename(job, info.extension, exportLang)
    if (request.method === 'HEAD') {
      response.writeHead(200, {
        'content-type': info.type,
        'content-length': String(Buffer.byteLength(body, 'utf8')),
        'content-disposition': downloadDisposition(filename),
        'cache-control': 'no-store',
      })
      response.end()
      return
    }
    sendBytes(response, 200, body, info.type, filename)
  }

  async function handle(request, response) {
    const url = new URL(request.url || '/', 'http://localhost')
    const pathname = requestPathname(request)
    if (disposed) {
      request.resume()
      throw new PluginError('PLUGIN_DISPOSED', '插件已停用，请重新打开视频转写页面。', 503)
    }
    await ensureLoaded()

    if (pathname === `${API_PREFIX}/runtime/install`) {
      if (request.method !== 'POST') throw methodNotAllowed(request.method, 'POST')
      request.resume()
      if (pythonRuntimeState.status !== 'ready') void startPythonRuntimeInstall()
      sendJson(response, pythonRuntimeState.status === 'ready' ? 200 : 202, {
        ok: true, pythonRuntime: pythonRuntimeSnapshot(),
      })
      return
    }
    if (pathname === `${API_PREFIX}/state`) {
      if (request.method !== 'GET') throw methodNotAllowed(request.method, 'GET')
      sendJson(response, 200, await getStatePayload())
      return
    }
    if (pathname === `${API_PREFIX}/upload-sessions`) {
      if (request.method !== 'POST') throw methodNotAllowed(request.method, 'POST')
      await handleCreateUploadSession(request, response)
      return
    }
    const uploadFileMatch = pathname.match(new RegExp(`^${API_PREFIX}/upload-sessions/([a-f0-9]{16})/file$`))
    if (uploadFileMatch) {
      if (request.method !== 'POST' && request.method !== 'PUT') throw methodNotAllowed(request.method, 'POST')
      await handleUploadSessionFile(request, response, uploadFileMatch[1])
      return
    }
    const uploadCancelMatch = pathname.match(new RegExp(`^${API_PREFIX}/upload-sessions/([a-f0-9]{16})$`))
    if (uploadCancelMatch) {
      if (request.method !== 'DELETE') throw methodNotAllowed(request.method, 'DELETE')
      await handleCancelUploadSession(request, response, uploadCancelMatch[1])
      return
    }
    if (pathname === `${API_PREFIX}/jobs`) {
      if (request.method !== 'POST') throw methodNotAllowed(request.method, 'POST')
      await handleUpload(request, response, url)
      return
    }
    if (pathname === `${API_PREFIX}/url-jobs`) {
      if (request.method !== 'POST') throw methodNotAllowed(request.method, 'POST')
      await handleUrlJob(request, response)
      return
    }

    const exportMatch = pathname.match(new RegExp(`^${API_PREFIX}/jobs/([a-f0-9]{16})/export$`))
    if (exportMatch) {
      const job = jobs.get(exportMatch[1])
      if (!job) throw new PluginError('NOT_FOUND', '找不到这条转写记录，可能已被删除。', 404)
      await handleExport(request, response, job, url)
      return
    }

    const cancelMatch = pathname.match(new RegExp(`^${API_PREFIX}/jobs/([a-f0-9]{16})/cancel$`))
    if (cancelMatch) {
      if (request.method !== 'POST') throw methodNotAllowed(request.method, 'POST')
      request.resume()
      const job = jobs.get(cancelMatch[1])
      if (!job) throw new PluginError('NOT_FOUND', '找不到这条转写记录，可能已被删除。', 404)
      await cancelJob(job)
      sendJson(response, 200, { ok: true, job: publicJob(job) })
      return
    }

    const aiCorrectMatch = pathname.match(new RegExp(`^${API_PREFIX}/jobs/([a-f0-9]{16})/ai-correct$`))
    if (aiCorrectMatch) {
      if (request.method !== 'POST') throw methodNotAllowed(request.method, 'POST')
      const job = jobs.get(aiCorrectMatch[1])
      if (!job) throw new PluginError('NOT_FOUND', '找不到这条转写记录，可能已被删除。', 404)
      await handleAiCorrect(request, response, job)
      return
    }

    const aiRevertMatch = pathname.match(new RegExp(`^${API_PREFIX}/jobs/([a-f0-9]{16})/ai-revert$`))
    if (aiRevertMatch) {
      if (request.method !== 'POST') throw methodNotAllowed(request.method, 'POST')
      const job = jobs.get(aiRevertMatch[1])
      if (!job) throw new PluginError('NOT_FOUND', '找不到这条转写记录，可能已被删除。', 404)
      await handleAiRevert(request, response, job)
      return
    }

    const jobMatch = pathname.match(new RegExp(`^${API_PREFIX}/jobs/([a-f0-9]{16})$`))
    if (jobMatch) {
      const job = jobs.get(jobMatch[1])
      if (!job) throw new PluginError('NOT_FOUND', '找不到这条转写记录，可能已被删除。', 404)
      if (request.method === 'GET') {
        sendJson(response, 200, { ok: true, job: publicJob(job) })
        return
      }
      if (request.method === 'DELETE') {
        request.resume()
        if (job.status === 'processing' || activeRuns.has(job.id)) {
          throw new PluginError('BUSY', '任务正在处理，请先取消后再删除。', 409)
        }
        jobs.delete(job.id)
        await removeJobDirectory(job.id)
        sendJson(response, 200, { ok: true })
        return
      }
      throw methodNotAllowed(request.method, 'GET, DELETE')
    }

    request.resume()
    throw new PluginError('NOT_FOUND', '找不到请求的接口。', 404)
  }

  async function route(request, response) {
    try {
      await handle(request, response)
    } catch (error) {
      if (!(error instanceof PluginError)) logWarning('Unhandled request error:', error?.stack || error?.message || error)
      const info = publicError(error)
      const status = error instanceof PluginError ? error.status : 500
      if (!response.headersSent && !response.destroyed) {
        if (status === 405) response.setHeader('allow', error.allow || 'GET, POST')
        sendJson(response, status, { ok: false, error: info })
      } else if (!response.writableEnded && !response.destroyed) {
        response.end()
      }
    }
  }

  ctx.effect(() => ctx.webServer.register({
    kind: 'prefix',
    path: API_PREFIX,
    auth: 'required',
    handler: (request, response) => route(request, response),
  }), 'video-to-text: owner-only local API')

  // Load history during activation so the state endpoint and prune logic are
  // ready before the first request. A failed scan must not keep the plugin off.
  ensureLoaded().catch(error => logWarning('Could not load stored jobs:', error?.message || error))

  ctx.effect(() => async () => {
    disposed = true
    const uninstalling = cleanupOnUninstall()
    for (const timer of saveTimers.values()) clearTimeout(timer)
    saveTimers.clear()
    try { pythonRuntimeInstallController?.abort() } catch { /* already aborted */ }
    const runsToStop = activeRuns.values()
    for (const run of runsToStop) {
      try { run.controller.abort() } catch { /* already aborted */ }
    }
    for (const session of [...uploadSessions.values()]) {
      try { await cleanupUploadSession(session) } catch { /* best effort on unload */ }
    }
    const runtimeSetup = pythonRuntimeSetupPromise
    const activeDone = () => Promise.allSettled(runsToStop.map(run => run.done).filter(Boolean))
    if (uninstalling) {
      // Native uninstall must not race a worker or pip process that is still
      // writing inside the state directory. Abort, join, flush, then delete.
      await activeDone()
      if (runtimeSetup) await runtimeSetup.catch(() => {})
      if (loadPromise) await loadPromise.catch(() => {})
      await Promise.allSettled([...saveChains.values()])
      await removeOwnedPath(settings.stateDir)
      return
    }
    // Disable, reload and update keep history and model caches, but still stop work.
    if (runsToStop.length > 0) {
      await Promise.race([activeDone(), new Promise(resolve => setTimeout(resolve, 4000))])
    }
    if (runtimeSetup) await Promise.race([runtimeSetup.catch(() => {}), new Promise(resolve => setTimeout(resolve, 2000))])
  }, 'video-to-text: cancel work on unload and remove plugin data on native uninstall')
}
