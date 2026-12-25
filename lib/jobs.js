import { randomBytes } from 'node:crypto'
import { parseGlossary } from './cleaning.js'

export function createJob(fileName, fileSize, options, source = { kind: 'file' }) {
  const now = new Date().toISOString()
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

// Progress-only changes use the compact summary. Invalidate details on
// segment append, same-length replacement, OCR, stage and AI transitions.
const detailVersions = new WeakMap()
let nextDetailVersion = Date.now()
export function detailVersion(job) {
  const fields = [job.status, job.stage, job.segments, job.segments?.length,
    job.cues, job.paragraphs, job.text, job.ocr?.blocks, job.ocr?.blocks?.length,
    job.warnings?.length, job.aiCorrection?.status, job.aiCorrection?.applied,
    job.diarization?.turns, job.error]
  const previous = detailVersions.get(job)
  if (previous && fields.every((field, i) => field === previous.fields[i])) return previous.version
  const version = ++nextDetailVersion
  detailVersions.set(job, { fields, version })
  return version
}

export function summarizeJob(job) {
  let primary = job.text || ''
  if (!primary && Array.isArray(job.ocr?.blocks)) {
    for (const block of job.ocr.blocks) {
      if (primary.length >= 2048) break
      primary += (primary ? ' ' : '') + String(block.text ?? '').slice(0, 2048 - primary.length)
    }
  }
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
    detailVersion: detailVersion(job),
    correctionStatus: job.aiCorrection?.status || null,
    warningsCount: Array.isArray(job.warnings) ? job.warnings.length : 0,
    excerpt: String(primary || '').slice(0, 2048).replace(/\s+/g, ' ').trim().slice(0, 140),
    createdAt: job.createdAt,
    updatedAt: job.updatedAt,
    completedAt: job.completedAt,
  }
}

export function publicJob(job) {
  const {resumeSegments,contentKey,learning,...visible}=job
  if(learning) visible.learning={review:learning.review,revision:learning.revision,edits:learning.edits.map(({i,speakerChanged})=>({i,speakerChanged}))}
  return { ...visible, detailVersion: detailVersion(job) }
}
