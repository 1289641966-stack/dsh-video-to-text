/**
 * Pure transcript formatting helpers shared by the Host exporter and tests.
 * No I/O and no runtime dependencies live here.
 */

const SENTENCE_END = new Set(['。', '！', '？', '!', '?', '；', ';'])
const CLAUSE_BREAK = new Set(['，', '、', ',', '：', ':', ' ', '\t'])

function clampNumber(value, fallback = 0) {
  const number = Number(value)
  return Number.isFinite(number) ? number : fallback
}

export function roundTime(value) {
  return Math.round(Math.max(0, clampNumber(value)) * 1000) / 1000
}

/** Human-friendly clock: 00:07, 03:42, 01:03:42. */
export function formatClock(value) {
  const seconds = Math.max(0, Math.floor(clampNumber(value)))
  const h = Math.floor(seconds / 3600)
  const m = Math.floor((seconds % 3600) / 60)
  const s = seconds % 60
  const mm = String(m).padStart(2, '0')
  const ss = String(s).padStart(2, '0')
  return h > 0 ? `${String(h).padStart(2, '0')}:${mm}:${ss}` : `${mm}:${ss}`
}

/** SubRip timestamp: 00:00:07,500. */
export function formatSrtTime(value) {
  const totalMs = Math.max(0, Math.round(clampNumber(value) * 1000))
  const h = Math.floor(totalMs / 3_600_000)
  const m = Math.floor((totalMs % 3_600_000) / 60_000)
  const s = Math.floor((totalMs % 60_000) / 1000)
  const ms = totalMs % 1000
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')},${String(ms).padStart(3, '0')}`
}

function textWeight(text) {
  return Math.max(1, Array.from(String(text).replace(/\s+/g, '')).length)
}

function pushBalancedChunk(out, current) {
  const trimmed = current.trim()
  if (!trimmed) return
  if (trimmed.length === 0) return
  out.push(trimmed)
}

/**
 * Split a long clause without cutting a word where a sensible break exists.
 * Chinese text has no spaces, so a punctuation or a hard code-point boundary is used.
 */
function splitLongClause(clause, maxChars) {
  const parts = []
  let rest = clause.trim()
  while (rest.length > maxChars) {
    let cut = -1
    for (let i = Math.min(rest.length, maxChars); i >= Math.max(4, Math.floor(maxChars * 0.45)); i -= 1) {
      if (CLAUSE_BREAK.has(rest[i - 1])) { cut = i; break }
    }
    if (cut < 0) {
      // Prefer a space near the limit for Latin text.
      const space = rest.lastIndexOf(' ', maxChars)
      cut = space >= Math.max(4, Math.floor(maxChars * 0.45)) ? space + 1 : maxChars
    }
    const piece = rest.slice(0, cut).trim()
    if (piece) parts.push(piece)
    rest = rest.slice(cut).trim()
  }
  if (rest) parts.push(rest)
  return parts
}

/**
 * Split one VAD segment into readable subtitle cues. Sentence punctuation ends a
 * cue; overlong sentences are split at clauses and their time is apportioned by
 * spoken text length. Timings inside a segment are estimates by design.
 */
export function splitSegmentIntoCues(text, start, end, options = {}) {
  const maxChars = Math.max(12, Math.floor(options.maxChars || 56))
  const source = String(text || '').replace(/\r/g, '').replace(/[ \t]+/g, ' ').replace(/\n+/g, '\n').trim()
  if (!source) return []
  const from = Math.max(0, clampNumber(start))
  const to = Math.max(from + 0.05, clampNumber(end, from + 0.05))

  const sentences = []
  let current = ''
  for (let i = 0; i < source.length; i += 1) {
    const char = source[i]
    if (char === '\n') {
      pushBalancedChunk(sentences, current)
      current = ''
      continue
    }
    current += char
    const isSentenceEnd = SENTENCE_END.has(char)
      || (char === '.' && (i + 1 === source.length || /\s/.test(source[i + 1])))
    if (isSentenceEnd) {
      pushBalancedChunk(sentences, current)
      current = ''
    }
  }
  pushBalancedChunk(sentences, current)

  const parts = []
  for (const sentence of sentences) {
    for (const piece of splitLongClause(sentence, maxChars)) parts.push(piece)
  }
  if (parts.length === 0) return []

  const totalWeight = parts.reduce((sum, part) => sum + textWeight(part), 0)
  const cues = []
  let cursor = from
  for (let i = 0; i < parts.length; i += 1) {
    const isLast = i === parts.length - 1
    const share = textWeight(parts[i]) / totalWeight
    const next = isLast ? to : Math.min(to, cursor + (to - from) * share)
    cues.push({ start: roundTime(cursor), end: roundTime(Math.max(cursor + 0.05, next)), text: parts[i] })
    cursor = next
  }
  return cues
}

export function buildCues(segments, options = {}) {
  const cues = []
  for (const segment of Array.isArray(segments) ? segments : []) {
    if (!segment || typeof segment.text !== 'string' || !segment.text.trim()) continue
    cues.push(...splitSegmentIntoCues(segment.text, segment.start, segment.end, options))
  }
  cues.sort((a, b) => a.start - b.start || a.end - b.end)
  return cues
}

export function joinFragments(left, right) {
  const a = String(left || '').replace(/\s+$/u, '')
  const b = String(right || '').replace(/^\s+/u, '')
  if (!a) return b
  if (!b) return a
  const aTail = a[a.length - 1]
  const bHead = b[0]
  const cjk = /[\u3400-\u9fff]/u
  const cjkPunctuation = /[，。！？；：、]/u
  const attachesToPrevious = /[.,!?;:%)\]]/.test(bHead)
  const needsSpace = !attachesToPrevious && !cjk.test(aTail) && !cjk.test(bHead) && !cjkPunctuation.test(aTail) && !cjkPunctuation.test(bHead)
  return a + (needsSpace ? ' ' : '') + b
}

/** Group nearby cues into comfortable reading paragraphs. */
export function buildParagraphs(cues, options = {}) {
  const maxGap = Number.isFinite(options.maxGap) ? options.maxGap : 1.5
  const maxChars = Number.isFinite(options.maxChars) ? options.maxChars : 360
  const paragraphs = []
  let current = null
  for (const cue of Array.isArray(cues) ? cues : []) {
    const text = String(cue.text || '').trim()
    if (!text) continue
    if (!current) {
      current = { start: cue.start, end: cue.end, text }
      continue
    }
    const gap = cue.start - current.end
    const candidate = joinFragments(current.text, text)
    if (gap > maxGap || candidate.length > maxChars) {
      paragraphs.push(current)
      current = { start: cue.start, end: cue.end, text }
    } else {
      current.text = candidate
      current.end = Math.max(current.end, cue.end)
    }
  }
  if (current) paragraphs.push(current)
  return paragraphs.map(paragraph => ({
    start: roundTime(paragraph.start),
    end: roundTime(paragraph.end),
    text: paragraph.text,
  }))
}

export function joinParagraphs(paragraphs) {
  return (Array.isArray(paragraphs) ? paragraphs : []).map(part => part.text).filter(Boolean).join('\n\n')
}

function asFileStem(name) {
  const safe = String(name || 'video').replace(/[\\/:*?"<>|]/g, '_')
  const stripped = safe.replace(/\.[A-Za-z0-9]{1,8}$/u, '')
  return stripped.trim() || 'video'
}

function formatBytesShort(bytes) {
  const value = Number(bytes) || 0
  if (value >= 1024 ** 3) return `${(value / 1024 ** 3).toFixed(2)} GB`
  if (value >= 1024 ** 2) return `${(value / 1024 ** 2).toFixed(1)} MB`
  if (value >= 1024) return `${(value / 1024).toFixed(0)} KB`
  return `${value} B`
}

function languageLabel(code, english) {
  const map = english
    ? { zh: 'Chinese', en: 'English', yue: 'Cantonese', ja: 'Japanese', ko: 'Korean', auto: 'Auto detect' }
    : { zh: '中文', en: 'English', yue: '粤语', ja: '日本語', ko: '한국어', auto: '自动检测' }
  return map[code] || code || (english ? 'Auto detect' : '自动检测')
}

export function platformLabel(platform, english = false) {
  if (english) return { douyin: 'Douyin', bilibili: 'Bilibili', youtube: 'YouTube' }[platform] || platform || 'Video'
  return { douyin: '抖音', bilibili: 'B站', youtube: 'YouTube' }[platform] || platform || '视频'
}

export function transcriptKindLabel(kind, english = false) {
  const zh = {
    'local-file': '本地语音转写',
    'manual-subtitles': '平台字幕（人工/官方）',
    'auto-subtitles': '平台字幕（自动）',
    'asr-fallback': '本地 ASR 兜底',
  }
  const en = {
    'local-file': 'local speech transcription',
    'manual-subtitles': 'platform subtitles (manual/official)',
    'auto-subtitles': 'platform subtitles (automatic)',
    'asr-fallback': 'local ASR fallback',
  }
  return (english ? en : zh)[kind] || (english ? 'local speech transcription' : '本地语音转写')
}

export function sourceSummary(job, english = false) {
  const source = job && job.source
  if (!source || source.kind !== 'url') return transcriptKindLabel('local-file', english)
  return `${platformLabel(source.platform, english)} · ${transcriptKindLabel(source.transcriptKind, english)}`
}

export function speakerLabel(speaker, english = false) {
  return `${english ? 'Speaker' : '说话人'} ${speaker}`
}

function exportWarningText(warning, english) {
  const zh = {
    OCR_FAILED: '画面文字识别未完成。',
    NO_SPEECH: '未在音轨中检测到清晰语音。',
    NO_AUDIO: '这个文件没有音轨，结果仅来自画面文字。',
    NO_VIDEO: '这个文件没有画面，本次只转写了语音。',
    OCR_INTERVAL_ADJUSTED: '视频较长，画面抽帧间隔已自动调整。',
    SUBTITLES_FALLBACK: '没有可用的平台字幕，已使用本地 ASR 兜底。',
    DIARIZATION_FAILED: '说话人区分未完成，已保留普通文稿。',
  }
  const en = {
    OCR_FAILED: 'On-screen text recognition did not finish.',
    NO_SPEECH: 'No clear speech was detected in the audio.',
    NO_AUDIO: 'This file has no audio track, so the transcript comes from on-screen text only.',
    NO_VIDEO: 'This file has no picture, so only the speech was transcribed.',
    OCR_INTERVAL_ADJUSTED: 'This video is long, so the frame sampling interval was adjusted.',
    SUBTITLES_FALLBACK: 'No platform subtitles were available; local ASR was used instead.',
    DIARIZATION_FAILED: 'Speaker diarization did not finish; the regular transcript was kept.',
  }
  const map = english ? en : zh
  if (warning && map[warning.code]) return map[warning.code]
  return (warning && warning.message) || (warning && warning.code) || (english ? 'Processing note' : '处理提示')
}

/** Build downloadable artifacts without touching the network or disk. */
export function buildExports(job, options = {}) {
  const english = options.lang === 'en'
  const speechParagraphs = Array.isArray(job.paragraphs) ? job.paragraphs : []
  const cues = Array.isArray(job.cues) ? job.cues : []
  const ocrBlocks = Array.isArray(job.ocr?.blocks) ? job.ocr.blocks : []
  const title = asFileStem(job.fileName)
  const dialogue = Boolean(job.diarization?.applied)
  const lines = []
  lines.push(`# ${title}`)
  lines.push('')
  if (job.source?.kind === 'url') {
    lines.push(english ? `- Platform: ${platformLabel(job.source.platform, true)}` : `- 平台：${platformLabel(job.source.platform, false)}`)
    if (job.source.author) lines.push(english ? `- Author: ${job.source.author}` : `- 作者：${job.source.author}`)
    if (job.source.url) lines.push(english ? `- Link: ${job.source.url}` : `- 链接：${job.source.url}`)
    lines.push(english ? `- Transcript source: ${transcriptKindLabel(job.source.transcriptKind, true)}` : `- 转写方式：${transcriptKindLabel(job.source.transcriptKind, false)}`)
  }
  if (job.cleaning) {
    const parts = []
    if (job.cleaning.replacements) parts.push(english ? `${job.cleaning.replacements} glossary replacements` : `术语替换 ${job.cleaning.replacements} 处`)
    if (job.cleaning.deduped) parts.push(english ? `${job.cleaning.deduped} duplicate cues removed` : `去重 ${job.cleaning.deduped} 处`)
    if (job.cleaning.removedNoise) parts.push(english ? `${job.cleaning.removedNoise} noise cues removed` : `去除噪声标注 ${job.cleaning.removedNoise} 处`)
    lines.push(english
      ? `- Cleaning: ${parts.length ? parts.join('; ') : 'normalized whitespace and punctuation'}`
      : `- 清洗：${parts.length ? parts.join('；') : '已整理空白与标点'}`)
  }
  if (dialogue) {
    const count = Number(job.diarization?.speakerCount) || 0
    lines.push(english ? `- Speakers: ${count}` : `- 说话人：${count} 位`)
  }
  if (job.aiCorrection?.applied) {
    const changed = Number(job.aiCorrection.changedCues) || 0
    const speakerChanged = Number(job.aiCorrection.changedSpeakers) || 0
    lines.push(english
      ? `- AI proofreading: ${job.aiCorrection.model || 'model'}; ${changed} cues changed, ${speakerChanged} speaker labels adjusted`
      : `- AI 校对：${job.aiCorrection.model || '模型'}；修改 ${changed} 句，调整说话人标记 ${speakerChanged} 句`)
  }
  if (job.media?.duration) lines.push(english ? `- Duration: ${formatClock(job.media.duration)}` : `- 视频时长：${formatClock(job.media.duration)}`)
  if (job.media?.width && job.media?.height) lines.push(english ? `- Resolution: ${job.media.width} × ${job.media.height}` : `- 画面尺寸：${job.media.width} × ${job.media.height}`)
  if (job.source?.kind !== 'url') lines.push(english ? `- File size: ${formatBytesShort(job.fileSize)}` : `- 文件大小：${formatBytesShort(job.fileSize)}`)
  if (job.language) lines.push(english ? `- Language: ${languageLabel(job.language, true)}` : `- 检测语言：${languageLabel(job.language, false)}`)
  if (job.completedAt) lines.push(english
    ? `- Generated: ${new Date(job.completedAt).toLocaleString('en-US', { hour12: false })}`
    : `- 生成时间：${new Date(job.completedAt).toLocaleString('zh-CN', { hour12: false })}`)
  lines.push(english
    ? `- Speech cues: ${cues.length}; on-screen text blocks: ${ocrBlocks.length}`
    : `- 语音片段：${cues.length} 句；画面文字：${ocrBlocks.length} 段`)
  lines.push('')
  lines.push(english
    ? (dialogue ? '## Dialogue transcript' : '## Speech transcript')
    : (dialogue ? '## 对话记录' : '## 语音文稿'))
  lines.push('')
  if (speechParagraphs.length > 0) {
    for (const paragraph of speechParagraphs) {
      const label = paragraph.speaker === undefined || paragraph.speaker === null
        ? ''
        : `**${speakerLabel(paragraph.speaker, english)}**${english ? ': ' : '：'}`
      lines.push(`**${formatClock(paragraph.start)}**${english ? '  ' : '　'}${label}${paragraph.text}`)
    }
  } else {
    lines.push(english ? '_No speech was recognized._' : '_未识别到语音内容。_')
  }
  lines.push('')
  lines.push(english ? '## On-screen text' : '## 画面文字')
  lines.push('')
  const ocrEnabled = job.ocr?.enabled !== false
  if (job.ocr?.hasVideo === false) {
    lines.push(english ? '_No picture in this file; only speech was transcribed._' : '_这个文件没有画面，本次只转写了语音。_')
  } else if (!ocrEnabled) {
    lines.push(english ? '_On-screen text recognition was off for this transcription._' : '_本次转写未启用画面文字识别。_')
  } else if (ocrBlocks.length === 0) {
    if (job.ocr?.error) {
      lines.push(english
        ? `_On-screen text recognition did not finish: ${job.ocr.error.message || job.ocr.error.code}_`
        : `_画面文字识别未完成：${job.ocr.error.message || job.ocr.error.code}_`)
    } else {
      lines.push(english ? '_No on-screen text was recognized._' : '_未识别到画面文字。_')
    }
  } else {
    for (const block of ocrBlocks) {
      lines.push(`### ${formatClock(block.start)} – ${formatClock(block.end)}`)
      lines.push('')
      lines.push(block.text)
      lines.push('')
    }
  }
  if (Array.isArray(job.warnings) && job.warnings.length > 0) {
    lines.push('')
    lines.push(english ? '## Notes' : '## 提示')
    lines.push('')
    for (const warning of job.warnings) lines.push(`- ${exportWarningText(warning, english)}`)
  }
  const markdown = `${lines.join('\n').trim()}\n`

  const plain = []
  plain.push(title, '')
  plain.push(english
    ? (dialogue ? '[Dialogue transcript]' : '[Speech transcript]')
    : (dialogue ? '【对话记录】' : '【语音文稿】'))
  if (speechParagraphs.length > 0) {
    for (const paragraph of speechParagraphs) {
      const label = paragraph.speaker === undefined || paragraph.speaker === null
        ? ''
        : `${speakerLabel(paragraph.speaker, english)}${english ? ': ' : '：'}`
      plain.push(`[${formatClock(paragraph.start)}] ${label}${paragraph.text}`)
    }
  } else {
    plain.push(english ? '(No speech was recognized.)' : '（未识别到语音内容）')
  }
  plain.push('', english ? '[On-screen text]' : '【画面文字】')
  if (job.ocr?.hasVideo === false) {
    plain.push(english ? '(No picture in this file; only speech was transcribed.)' : '（这个文件没有画面，本次只转写了语音）')
  } else if (!ocrEnabled) {
    plain.push(english ? '(On-screen text recognition was off)' : '（未启用画面文字识别）')
  } else if (ocrBlocks.length === 0) {
    plain.push(job.ocr?.error
      ? (english ? `(On-screen text recognition did not finish: ${job.ocr.error.message || job.ocr.error.code})` : `（画面文字识别未完成：${job.ocr.error.message || job.ocr.error.code}）`)
      : (english ? '(No on-screen text was recognized)' : '（未识别到画面文字）'))
  } else {
    for (const block of ocrBlocks) {
      plain.push(`[${formatClock(block.start)} – ${formatClock(block.end)}]`)
      plain.push(block.text)
      plain.push('')
    }
  }
  const text = `${plain.join('\n').trim()}\n`

  const subtitleCues = cues.length > 0 ? cues : ocrBlocks.map(block => ({ start: block.start, end: block.end, text: block.text }))
  const srtParts = []
  subtitleCues.forEach((cue, index) => {
    const start = Math.max(0, Number(cue.start) || 0)
    const end = Math.max(start + 0.05, Number(cue.end) || start + 0.05)
    srtParts.push(`${index + 1}`)
    srtParts.push(`${formatSrtTime(start)} --> ${formatSrtTime(end)}`)
    srtParts.push(String(cue.text))
    srtParts.push('')
  })
  const srt = srtParts.join('\n')

  const json = `${JSON.stringify({
    fileName: job.fileName,
    fileSize: job.fileSize,
    durationSeconds: job.media?.duration ?? null,
    language: job.language ?? null,
    source: job.source ?? null,
    cleaning: job.cleaning ?? null,
    diarization: job.diarization ?? null,
    aiCorrection: job.aiCorrection ?? null,
    speech: { paragraphs: speechParagraphs, segments: Array.isArray(job.segments) ? job.segments : [], cues },
    ocr: job.ocr ?? { enabled: false, blocks: [] },
    warnings: job.warnings ?? [],
    completedAt: job.completedAt ?? null,
  }, null, 2)}\n`

  return { markdown, text, srt, json, title, lang: english ? 'en' : 'zh' }
}

export function exportFilename(job, format, lang = 'zh') {
  return `${asFileStem(job.fileName)}-${lang === 'en' ? 'transcript' : '转写'}.${format}`
}
