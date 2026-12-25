function formatClock(value) {
  const total = Math.max(0, Math.floor(Number(value) || 0))
  const h = Math.floor(total / 3600)
  const m = Math.floor((total % 3600) / 60)
  const s = total % 60
  const mm = String(m).padStart(2, '0')
  const ss = String(s).padStart(2, '0')
  return h > 0 ? `${String(h).padStart(2, '0')}:${mm}:${ss}` : `${mm}:${ss}`
}

function formatBytes(value) {
  const bytes = Number(value) || 0
  if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toFixed(2)} GB`
  if (bytes >= 1024 ** 2) return `${(bytes / 1024 ** 2).toFixed(1)} MB`
  if (bytes >= 1024) return `${(bytes / 1024).toFixed(0)} KB`
  return `${bytes} B`
}

function fmt(t, key, vars) {
  let text = t(key)
  if (vars && typeof vars === 'object') {
    for (const name of Object.keys(vars)) text = text.split(`{${name}}`).join(String(vars[name]))
  }
  return text
}

function fileExtension(name) {
  const lower = String(name || '').toLowerCase()
  const dot = lower.lastIndexOf('.')
  return dot >= 0 ? lower.slice(dot + 1) : ''
}

function isAudioName(name) {
  return AUDIO_EXTENSIONS.has(fileExtension(name))
}

function fileStem(name) {
  return String(name || 'video').replace(/\.[A-Za-z0-9]{1,8}$/u, '')
}

function localizedError(error, t) {
  const code = error && typeof error.code === 'string' ? error.code : 'UNKNOWN'
  const detail = error && typeof error.message === 'string' ? error.message.trim() : ''
  // Invalid-output errors carry the concrete validation failure (truncated
  // output, duplicate cue index, text loss, ...). Keep that detail instead
  // of collapsing every case into a misleading generic toast.
  if (code === 'AI_OUTPUT_INVALID' && detail) return detail
  if (code === 'AI_PROOFREAD_FAILED' && detail.startsWith('用量账本')) return '用量账本异常，校对已暂停。请等运行中的任务结束后重启 DSH，如仍失败请检查账本备份。'
  const mapped = t('error.' + code)
  if (mapped && mapped !== 'error.' + code) return mapped
  if (detail) return detail
  return t('error.UNKNOWN')
}

function localizedWarning(warning, t) {
  if (!warning || typeof warning !== 'object') return ''
  const mapped = warning.code ? t('warning.' + warning.code) : ''
  if (mapped && mapped !== 'warning.' + warning.code) return mapped
  return warning.message || ''
}

function languageLabel(code, t) {
  const key = 'lang.' + (code || 'auto')
  const value = t(key)
  return value === key ? (code || t('lang.auto')) : value
}

function StageSteps({ job, t }) {
  const isUrlJob = job?.source?.kind === 'url'
  const labels = isUrlJob
    ? [t('stepLink'), t('stepSubtitle'), t('stepOcr'), t('stepClean')]
    : [t('stepPrepare'), t('stepSpeech'), t('stepOcr'), t('stepFinalize')]
  const stage = job?.stage || 'uploading'
  let current = 0
  if (isUrlJob) {
    if (stage === 'url_resolve') current = 0
    else if (['subtitles', 'download_media', 'extract_audio', 'model', 'speech', 'diarize'].includes(stage)) current = 1
    else if (stage === 'ocr') current = 2
    else if (stage === 'finalize') current = 3
    else if (stage === 'done') current = 4
  } else {
    if (['speech', 'diarize'].includes(stage)) current = 1
    else if (stage === 'ocr') current = 2
    else if (stage === 'finalize') current = 3
    else if (stage === 'done') current = 4
  }
  const skipped = isUrlJob
    ? [false, false, !job?.options?.ocr || (job?.media && job.media.hasVideo === false), false]
    : [
        false,
        job?.media && job.media.hasAudio === false,
        !job?.options?.ocr || (job?.media && job.media.hasVideo === false),
        false,
      ]
  return h('div', { className: 'vt-steps', 'aria-hidden': true },
    labels.map((label, index) => {
      const state = skipped[index] ? 'is-skipped' : index < current ? 'is-done' : index === current ? 'is-active' : ''
      return h('div', { key: label, className: `vt-step ${state}`.trim() },
        h('span', { className: 'vt-step-num' }, index < current && !skipped[index] ? h(CheckIcon, { size: 11 }) : String(index + 1)),
        h('span', null, skipped[index] ? `${label} · ${t('stepSkipped')}` : label))
    }))
}

function MetaChips({ job, t, lang }) {
  const chips = []
  if (job.source?.kind === 'url' && job.source.platform) chips.push(platformLabel(job.source.platform, t))
  if (job.media?.duration) chips.push(fmt(t, 'jobMetaDuration', { value: formatClock(job.media.duration) }))
  if (job.media?.width && job.media?.height) chips.push(fmt(t, 'jobMetaResolution', { w: job.media.width, h: job.media.height }))
  if (job.fileSize) chips.push(fmt(t, 'jobMetaSize', { value: formatBytes(job.fileSize) }))
  return h('div', { className: 'vt-meta-row' },
    chips.map((text, index) => h('span', { key: index, className: 'vt-chip' }, text)))
}

function stageDetail(job, t) {
  const progress = job?.progress || {}
  if (progress.waiting) {
    if (progress.stage === 'model') return t('stage.modelWaitingDetail')
    if (progress.stage === 'diarize') return t('stage.diarizeModelWaitingDetail')
  }
  switch (progress.stage) {
    case 'url_resolve':
      return t('stage.urlResolveDetail')
    case 'subtitles':
      return t('stage.subtitlesDetail')
    case 'download_media': {
      const downloaded = Number(progress.downloadedBytes) || 0
      const total = Number(progress.totalBytes) || 0
      if (total > 0) return fmt(t, 'stage.downloadDetail', { done: formatBytes(downloaded), total: formatBytes(total) })
      if (downloaded > 0) return formatBytes(downloaded)
      if (progress.kind === 'audio') return t('stage.downloadAudioDetail')
      if (progress.kind === 'video') return t('stage.downloadVideoDetail')
      if (progress.kind === 'douyin') return t('stage.downloadDouyinDetail')
      return t('stage.downloadAudioDetail')
    }
    case 'extract_audio':
      return fmt(t, 'stage.audioDetail', { current: formatClock(progress.currentSeconds), total: formatClock(progress.durationSeconds) })
    case 'model':
      if (progress.asset && progress.assetBytes) {
        return `${progress.asset} · ${formatBytes(progress.assetGot)} / ${formatBytes(progress.assetBytes)}`
      }
      return t('stage.modelDetail')
    case 'speech':
      return fmt(t, 'stage.speechDetail', {
        current: formatClock((progress.processedSamples || 0) / 16000),
        total: formatClock((progress.totalSamples || 0) / 16000),
        count: progress.segments || (job.segments || []).length,
      })
    case 'diarize':
      if (progress.phase === 'model') {
        if (progress.asset && progress.assetBytes) {
          return `${progress.asset} · ${formatBytes(progress.assetGot)} / ${formatBytes(progress.assetBytes)}`
        }
        return t('stage.diarizeModelDetail')
      }
      return t('stage.diarizeDetail')
    case 'ocr': {
      const text = fmt(t, 'stage.ocrDetail', {
        current: progress.current || 0, total: progress.total || 0, blocks: progress.blocks || 0,
      })
      return progress.adjusted ? `${text} · ${fmt(t, 'resultOcrAdjusted', { n: progress.intervalSeconds })}` : text
    }
    case 'finalize':
      return t('stage.finalizeDetail')
    default:
      return ''
  }
}

function stageLabel(job, t) {
  const stage = job?.progress?.stage || job?.stage || 'uploading'
  if (job?.progress?.waiting) {
    if (stage === 'model') return t('stage.modelWaiting')
    if (stage === 'diarize') return t('stage.diarizeModelWaiting')
  }
  if (stage === 'diarize' && job?.progress?.phase === 'model') return t('stage.diarizeModel')
  const key = 'stage.' + stage
  const value = t(key)
  return value === key ? '' : value
}

function visibleSpeakerCount(job) {
  const speakers = new Set()
  for (const key of ['paragraphs', 'cues']) {
    for (const item of Array.isArray(job && job[key]) ? job[key] : []) {
      const value = item && item.speaker
      if (value === undefined || value === null || value === '') continue
      const number = Number(value)
      if (Number.isFinite(number)) speakers.add(number)
    }
  }
  return speakers.size
}

function speakerToneClass(value) {
  if (value === undefined || value === null || value === '') return ''
  const number = Number(value)
  if (!Number.isInteger(number) || number < 1) return ''
  return ` vt-speaker-tone-${((number - 1) % SPEAKER_TONE_COUNT) + 1}`
}

function clipboardText(job, t, scope, lang) {
  const parts = []
  const includeSpeech = !scope || scope === 'all' || scope === 'speech'
  const includeOcr = !scope || scope === 'all' || scope === 'ocr'
  const heading = title => lang === 'zh' ? `【${title}】` : `[${title}]`
  const dialogue = visibleSpeakerCount(job) > 1
  if (scope === 'all') parts.push(fileStem(job.fileName), '')
  if (includeSpeech) {
    if (scope === 'all') parts.push(heading(dialogue ? t('resultDialogueTitle') : t('resultSpeechTitle')))
    const paragraphs = Array.isArray(job.paragraphs) ? job.paragraphs : []
    if (paragraphs.length > 0) {
      paragraphs.forEach(paragraph => {
        const speaker = dialogue && paragraph.speaker !== undefined && paragraph.speaker !== null && paragraph.speaker !== ''
          ? `${fmt(t, 'speakerLabel', { n: paragraph.speaker })}: `
          : ''
        parts.push(`${speaker}${paragraph.text}`)
      })
    } else {
      parts.push(t('resultSpeechEmpty'))
    }
    parts.push('')
  }
  if (includeOcr) {
    if (scope === 'all') parts.push(heading(t('resultScreenTitle')))
    const blocks = Array.isArray(job.ocr?.blocks) ? job.ocr.blocks : []
    if (blocks.length > 0) {
      blocks.forEach(block => {
        parts.push(`[${formatClock(block.start)} – ${formatClock(block.end)}]`)
        parts.push(block.text)
        parts.push('')
      })
    } else {
      parts.push(job.ocr?.hasVideo === false ? t('resultOcrNoVideo') : job.ocr?.enabled === false ? t('resultOcrDisabled') : job.ocr?.error ? t('resultOcrFailed') : t('resultOcrEmpty'))
      parts.push('')
    }
  }
  return parts.join('\n').trim()
}

function retranscriptionUrl(source) {
  if (source?.kind !== 'url') return ''
  const original = String(source.inputUrl || '').trim()
  const resolved = String(source.url || '').trim()
  // Preserve a direct URL's page and query. Avoid queuing extra lines from share text.
  return [original, resolved].find(value => /^https?:\/\/[^\s]+$/i.test(value))
    || (/^(?:BV[a-z0-9]{10}|\d{10,})$/i.test(original) ? original : '')
}

function detectLinkPlatform(raw) {
  const text = String(raw || '').trim()
  if (!text) return null
  if (/youtu\.be|youtube\.com/i.test(text)) return 'youtube'
  if (/bilibili\.com|b23\.tv|bili2233\.cn/i.test(text) || /\bBV[0-9A-Za-z]{10}\b/.test(text)) return 'bilibili'
  if (/douyin\.com|iesdouyin\.com/i.test(text) || /(?<!\d)\d{16,}(?!\d)/.test(text)) return 'douyin'
  return null
}

function platformLabel(platform, t) {
  const key = 'platform.' + (platform || '')
  const value = t(key)
  return value === key ? String(platform || '') : value
}

function sourceDisplay(job, t) {
  const source = job && job.source
  if (!source || source.kind !== 'url') return t('source.local-file')
  const key = 'source.' + (source.transcriptKind || 'asr-fallback')
  const method = t(key)
  return `${platformLabel(source.platform, t)} · ${method === key ? t('source.local-file') : method}`
}

function cleaningSummary(job, t) {
  const cleaning = job && job.cleaning
  if (!cleaning) return ''
  const parts = []
  if (cleaning.traditionalToSimplified) parts.push(t('cleaningTraditional'))
  if (cleaning.replacements) parts.push(fmt(t, 'cleaningReplaced', { n: cleaning.replacements }))
  if (cleaning.deduped) parts.push(fmt(t, 'cleaningDeduped', { n: cleaning.deduped }))
  if (cleaning.removedNoise) parts.push(fmt(t, 'cleaningNoise', { n: cleaning.removedNoise }))
  return parts.length > 0 ? parts.join(' · ') : t('cleaningNormalized')
}
