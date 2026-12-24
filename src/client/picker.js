function pickerError(code, message, extra) {
  const error = new Error(message || code)
  error.code = code
  if (extra && typeof extra === 'object') Object.assign(error, extra)
  return error
}

function pickerCancelledError() {
  const error = new Error('Cancelled')
  error.code = 'PICKER_CANCELLED'
  error.name = 'AbortError'
  return error
}

function pickerAborted(signal) {
  return Boolean(signal && signal.aborted)
}

function pickerAbortCheck(signal) {
  if (pickerAborted(signal)) throw pickerCancelledError()
}

function pickerStateRecords(payload) {
  if (!payload || !Array.isArray(payload.jobs)) {
    throw pickerError('PICKER_STATE_INVALID', 'The transcript list response was incomplete')
  }
  return pickerTranscriptRecords(payload.jobs)
}

function pickerTranscriptRecords(jobs) {
  if (!Array.isArray(jobs)) return []
  const ready = []
  for (const job of jobs) {
    if (!job || typeof job !== 'object') continue
    if (job.status !== 'completed') continue
    if (typeof job.id !== 'string' || !/^[a-f0-9]{16}$/.test(job.id)) continue
    const excerpt = typeof job.excerpt === 'string' ? job.excerpt.trim() : ''
    const stats = job.stats && typeof job.stats === 'object' ? job.stats : {}
    const totalChars = Number(stats.totalChars) || (Number(stats.speechChars) || 0) + (Number(stats.ocrChars) || 0)
    if (!excerpt && !(Number.isFinite(totalChars) && totalChars > 0)) continue
    ready.push(job)
  }
  const time = value => {
    const ms = Date.parse(typeof value === 'string' ? value : '')
    return Number.isFinite(ms) ? ms : 0
  }
  return ready.sort((a, b) => time(b.completedAt || b.createdAt) - time(a.completedAt || a.createdAt))
}

function pickerSearchText(job) {
  const source = job && job.source && typeof job.source === 'object' ? job.source : null
  return [job && job.fileName, job && job.excerpt, job && job.language, source && source.platform]
    .filter(value => typeof value === 'string' && value)
    .join(' ')
    .toLocaleLowerCase()
}

function transcriptAttachmentName(job, lang) {
  const zh = String(lang || '').toLowerCase().startsWith('zh')
  let raw = job && typeof job.fileName === 'string' ? job.fileName : ''
  raw = raw.split(/[\\/]/).pop() || ''
  let stem = raw.replace(/\.[^./\\]{1,16}$/u, '')
  stem = stem.replace(/[<>:"/\\|?*\u0000-\u001f\u007f\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, ' ')
  stem = stem.replace(/\s+/g, ' ').replace(/^[ .]+|[ .]+$/g, '')
  const chars = Array.from(stem)
  if (chars.length > 60) stem = chars.slice(0, 60).join('').replace(/[ .]+$/g, '')
  if (!stem) stem = zh ? '转写稿' : 'transcript'
  let id = String(job && job.id || '').toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 16)
  if (!id) id = 'unknown'
  return `${zh ? '转写' : 'transcript'}-${stem}-${id}.md`
}

async function fetchTranscriptMarkdown(job, lang, options) {
  const opts = options || {}
  const fetchImpl = typeof opts.fetchImpl === 'function' ? opts.fetchImpl : fetch
  const signal = opts.signal
  const recordName = job && typeof job.fileName === 'string' ? job.fileName : ''
  const langCode = String(lang || '').toLowerCase().startsWith('zh') ? 'zh' : 'en'
  pickerAbortCheck(signal)
  const jobId = job && job.id
  let response
  try {
    response = await fetchImpl(`${API}/jobs/${encodeURIComponent(String(jobId))}/export?format=markdown&lang=${langCode}`, {
      method: 'GET',
      credentials: 'same-origin',
      cache: 'no-store',
      headers: { accept: 'text/markdown, text/plain;q=0.9, */*;q=0.1' },
      ...(signal ? { signal } : {}),
    })
  } catch (cause) {
    if (pickerAborted(signal) || (cause && cause.name === 'AbortError')) throw pickerCancelledError()
    throw pickerError('PICKER_EXPORT_NETWORK', 'Network request failed', { cause, recordName })
  }
  if (!response || typeof response.ok !== 'boolean') {
    throw pickerError('PICKER_EXPORT_INVALID', 'Unexpected export response', { recordName })
  }
  if (!response.ok) {
    let payload = null
    try { payload = await response.json() } catch { /* non-JSON error body */ }
    if (pickerAborted(signal)) throw pickerCancelledError()
    const status = Number(response.status) || 0
    if (status === 404) throw pickerError('PICKER_EXPORT_NOT_FOUND', 'Transcription record not found', { status, recordName })
    const info = payload && payload.error && typeof payload.error === 'object' ? payload.error : null
    const code = info && typeof info.code === 'string' && info.code ? info.code : 'PICKER_EXPORT_HTTP'
    throw pickerError(code, info && typeof info.message === 'string' ? info.message : `HTTP ${status}`, { status, recordName })
  }
  let text
  try { text = await response.text() } catch (cause) {
    if (pickerAborted(signal) || (cause && cause.name === 'AbortError')) throw pickerCancelledError()
    throw pickerError('PICKER_EXPORT_INCOMPLETE', 'Could not read the export body', { cause, status: Number(response.status) || 0, recordName })
  }
  if (pickerAborted(signal)) throw pickerCancelledError()
  if (typeof text !== 'string' || text.trim() === '') {
    throw pickerError('PICKER_EXPORT_EMPTY', 'The export is empty', { recordName })
  }
  const headers = response.headers
  let contentType = ''
  if (headers && typeof headers.get === 'function') contentType = String(headers.get('content-type') || '').toLowerCase()
  if (/text\/html|application\/json/.test(contentType)) {
    throw pickerError('PICKER_EXPORT_INVALID', 'Unexpected export content type', { recordName })
  }
  if (headers && typeof headers.get === 'function' && typeof TextEncoder === 'function') {
    const encoding = String(headers.get('content-encoding') || '').toLowerCase()
    const declared = Number(headers.get('content-length'))
    if (!encoding && Number.isFinite(declared) && declared > 0) {
      let bytes = null
      try { bytes = new TextEncoder().encode(text).length } catch { bytes = null }
      if (bytes !== null && bytes !== declared) {
        throw pickerError('PICKER_EXPORT_INCOMPLETE', 'The export body was truncated', { recordName })
      }
    }
  }
  return text
}

async function prepareTranscriptAttachments(records, lang, options) {
  const opts = options || {}
  const list = Array.isArray(records) ? records : []
  const FileCtor = typeof opts.File === 'function' ? opts.File : File
  const files = []
  for (let index = 0; index < list.length; index += 1) {
    pickerAbortCheck(opts.signal)
    const record = list[index]
    try {
      if (typeof opts.onProgress === 'function') {
        opts.onProgress({ current: index + 1, total: list.length, name: record && record.fileName || '' })
      }
    } catch { /* progress is best-effort */ }
    let text
    try { text = await fetchTranscriptMarkdown(record, lang, opts) } catch (error) {
      if (error && typeof error === 'object' && !error.recordName) {
        try { error.recordName = record && record.fileName || '' } catch { /* ignore */ }
      }
      throw error
    }
    pickerAbortCheck(opts.signal)
    files.push(new FileCtor([text], transcriptAttachmentName(record, lang), {
      type: 'text/markdown;charset=utf-8',
      lastModified: Date.now(),
    }))
  }
  pickerAbortCheck(opts.signal)
  return files
}

function pickerTargetBlocker(sessions, conversation, sessionId) {
  if (typeof sessionId !== 'string' || !sessionId) return 'unavailable'
  if (!sessions || typeof sessions.binding !== 'function' || !conversation) return 'unavailable'
  if (!conversation.input || typeof conversation.input.for !== 'function') return 'unavailable'
  if (typeof conversation.createDrafts !== 'function' || typeof conversation.releaseDraftAttachments !== 'function') return 'unavailable'
  try {
    const binding = sessions.binding(sessionId)
    if (!binding || !binding.session || typeof binding.session.getSnapshot !== 'function') return 'unavailable'
    const snapshot = binding.session.getSnapshot()
    if (!snapshot || snapshot.removed || (snapshot.subagent !== null && snapshot.subagent !== undefined)) return 'unavailable'
    const input = conversation.input.for(binding.ctx)
    if (!input || typeof input.addAttachments !== 'function' || !input.state || typeof input.state.getSnapshot !== 'function') return 'unavailable'
    const inputState = input.state.getSnapshot()
    const phase = inputState && inputState.phase
    if (phase === 'adjudicating' || phase === 'submitting' || phase === 'sending') return 'busy'
    return ''
  } catch {
    return 'unavailable'
  }
}

function pickerTargetError(blocker) {
  const busy = blocker === 'busy'
  return pickerError(
    busy ? 'PICKER_SESSION_BUSY' : 'PICKER_SESSION_UNAVAILABLE',
    busy ? 'The chat is busy' : 'The chat is unavailable',
  )
}

function pickerLoadErrorText(error, t) {
  const code = error && typeof error.code === 'string' ? error.code : ''
  if (code === 'PICKER_STATE_INVALID') return t('pickerInvalidResponse')
  if (code === 'NETWORK_ERROR') return t('pickerLoadNetwork')
  if (code) {
    const mapped = t('error.' + code)
    if (mapped && mapped !== 'error.' + code) return mapped
  }
  return t('pickerLoadFailed')
}

function pickerExportErrorText(error, t) {
  const code = error && typeof error.code === 'string' ? error.code : ''
  const rawName = error && typeof error.recordName === 'string' ? error.recordName.trim() : ''
  const name = rawName || t('pickerThisRecord')
  if (code === 'PICKER_EXPORT_NOT_FOUND') return fmt(t, 'pickerExportNotFound', { name })
  if (code === 'PICKER_EXPORT_NETWORK' || code === 'NETWORK_ERROR') return fmt(t, 'pickerExportNetwork', { name })
  if (code === 'PICKER_EXPORT_EMPTY') return fmt(t, 'pickerExportEmpty', { name })
  if (code === 'PICKER_EXPORT_INVALID' || code === 'PICKER_EXPORT_INCOMPLETE') return fmt(t, 'pickerExportInvalid', { name })
  if (code === 'PICKER_EXPORT_HTTP') return fmt(t, 'pickerExportHttp', { name, status: error && error.status ? error.status : '?' })
  if (code === 'PICKER_SESSION_UNAVAILABLE') return t('pickerSessionUnavailable')
  if (code === 'PICKER_SESSION_BUSY') return t('pickerSessionBusy')
  if (code === 'PICKER_ATTACH_FAILED') return t('pickerAttachFailed')
  const mapped = code ? t('error.' + code) : ''
  if (mapped && mapped !== 'error.' + code) return fmt(t, 'pickerExportFailed', { name, reason: mapped })
  const detail = error && typeof error.message === 'string' ? error.message.trim() : ''
  return fmt(t, 'pickerExportFailed', { name, reason: detail || t('error.UNKNOWN') })
}

function transcriptMeta(job, t) {
  const items = []
  if (job && job.status === 'completed') items.push(t('status.completed'))
  const mediaDuration = Number(job && job.media && job.media.duration)
  const statsDuration = Number(job && job.stats && job.stats.durationSeconds)
  const seconds = Number.isFinite(mediaDuration) && mediaDuration > 0
    ? mediaDuration
    : (Number.isFinite(statsDuration) && statsDuration > 0 ? statsDuration : 0)
  if (seconds > 0) items.push(fmt(t, 'jobMetaDuration', { value: formatClock(seconds) }))
  if (job && typeof job.language === 'string' && job.language.trim()) {
    items.push(fmt(t, 'resultMetaLanguage', { value: languageLabel(job.language.trim(), t) }))
  }
  let speakerCount = 0
  for (const value of [job && job.diarization && job.diarization.speakerCount, job && job.stats && job.stats.speakerCount]) {
    const number = Number(value)
    if (Number.isFinite(number) && number > 0) { speakerCount = number; break }
  }
  if (speakerCount > 0) items.push(fmt(t, 'pickerMetaSpeakers', { n: speakerCount }))
  if (job && job.source && typeof job.source.platform === 'string' && job.source.platform) {
    items.push(platformLabel(job.source.platform, t))
  }
  return items
}

function commitTranscriptDrafts(conversation, input, sessionId, files) {
  let drafts
  try { drafts = conversation.createDrafts(sessionId, files, true) } catch (cause) {
    throw pickerError('PICKER_ATTACH_FAILED', 'Could not create draft attachments', { cause })
  }
  if (!Array.isArray(drafts) || drafts.length !== files.length) {
    if (Array.isArray(drafts)) {
      try { conversation.releaseDraftAttachments(drafts) } catch { /* best-effort cleanup */ }
    }
    throw pickerError('PICKER_ATTACH_FAILED', 'Draft attachments were not created')
  }
  let accepted = false
  try { accepted = input.addAttachments(drafts.map(draft => draft.id)) === true } catch { accepted = false }
  if (!accepted) {
    try { conversation.releaseDraftAttachments(drafts) } catch { /* best-effort cleanup */ }
    throw pickerError('PICKER_ATTACH_FAILED', 'The chat did not accept the draft attachments')
  }
  return drafts
}

async function addTranscriptsToDraft(options) {
  const opts = options || {}
  const ctx = opts.ctx
  const sessionId = opts.sessionId
  const records = Array.isArray(opts.records) ? opts.records : []
  let services = {}
  try { services = { sessions: ctx.get('sessions'), conversation: ctx.get('conversation') } } catch { services = {} }
  const before = pickerTargetBlocker(services.sessions, services.conversation, sessionId)
  if (before) throw pickerTargetError(before)
  if (records.length === 0) return { drafts: [], input: null }
  const files = await prepareTranscriptAttachments(records, opts.lang, opts)
  pickerAbortCheck(opts.signal)
  let current = {}
  try { current = { sessions: ctx.get('sessions'), conversation: ctx.get('conversation') } } catch { current = {} }
  const blocker = pickerTargetBlocker(current.sessions, current.conversation, sessionId)
  if (blocker) throw pickerTargetError(blocker)
  let binding
  try { binding = current.sessions.binding(sessionId) } catch { binding = null }
  if (!binding) throw pickerTargetError('unavailable')
  let input
  try { input = current.conversation.input.for(binding.ctx) } catch { input = null }
  if (!input || typeof input.addAttachments !== 'function') throw pickerTargetError('unavailable')
  const drafts = commitTranscriptDrafts(current.conversation, input, sessionId, files)
  return { drafts, input }
}

function createTranscriptPickerStore() {
  let state = { open: false, sessionId: null, generation: 0 }
  const listeners = new Set()
  const emit = () => { for (const listener of listeners) listener() }
  return {
    getSnapshot: () => state,
    subscribe(listener) { listeners.add(listener); return () => { listeners.delete(listener) } },
    open(sessionId) {
      state = { open: true, sessionId, generation: state.generation + 1 }
      emit()
    },
    close() {
      if (!state.open) return
      state = { ...state, open: false, sessionId: null }
      emit()
    },
  }
}

function useTranscriptPickerStore(store) {
  const [, force] = React.useReducer(value => value + 1, 0)
  useEffect(() => store.subscribe(() => force(value => value + 1)), [store])
  return store.getSnapshot()
}

function useTranscriptDialogTrap(dialogRef, onEscape, onBackdrop) {
  const callbacks = useRef({ onEscape, onBackdrop })
  callbacks.current = { onEscape, onBackdrop }
  useEffect(() => {
    const previous = document.activeElement
    const body = document.body
    const previousOverflow = body ? body.style.overflow : ''
    if (body) body.style.overflow = 'hidden'
    const focusFirst = () => {
      const root = dialogRef.current
      if (!root) return
      const target = root.querySelector('[data-vt-picker-autofocus]')
        || root.querySelector('input:not([disabled]), button:not([disabled]), [href], select:not([disabled]), textarea:not([disabled])')
      if (target && typeof target.focus === 'function') target.focus()
      else if (typeof root.focus === 'function') root.focus()
    }
    const focusTimer = window.setTimeout(focusFirst, 0)
    const keydown = event => {
      if (event.key === 'Escape') {
        event.preventDefault()
        if (callbacks.current.onEscape) callbacks.current.onEscape()
        return
      }
      if (event.key !== 'Tab' || !dialogRef.current) return
      const nodes = [...dialogRef.current.querySelectorAll('button:not([disabled]), input:not([disabled]), [href], select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])')]
        .filter(node => node.offsetParent !== null)
      if (nodes.length === 0) { event.preventDefault(); return }
      const first = nodes[0]
      const last = nodes[nodes.length - 1]
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus() }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus() }
    }
    document.addEventListener('keydown', keydown)
    return () => {
      window.clearTimeout(focusTimer)
      document.removeEventListener('keydown', keydown)
      if (body) body.style.overflow = previousOverflow
      if (previous && previous.isConnected && typeof previous.focus === 'function') {
        try { previous.focus() } catch { /* element disappeared */ }
      }
    }
  }, [])
  return event => { if (event.target === event.currentTarget && callbacks.current.onBackdrop) callbacks.current.onBackdrop() }
}

function TranscriptPickerOverlay({ appCtx, store }) {
  const state = useTranscriptPickerStore(store)
  const [, forceLocale] = React.useReducer(value => value + 1, 0)
  useEffect(() => {
    if (!appCtx.locale || typeof appCtx.locale.subscribe !== 'function') return undefined
    const stop = appCtx.locale.subscribe(() => forceLocale(value => value + 1))
    return typeof stop === 'function' ? stop : undefined
  }, [appCtx])
  if (!state.open) return null
  const locale = appCtx.locale
  const snapshot = locale && typeof locale.getSnapshot === 'function' ? locale.getSnapshot() : null
  const active = locale && typeof locale.getLocale === 'function' ? locale.getLocale().active : snapshot && snapshot.active
  const lang = String(active || '').toLowerCase().startsWith('zh') ? 'zh' : 'en'
  return h(TranscriptPickerDialog, {
    key: state.generation,
    appCtx,
    store,
    sessionId: state.sessionId,
    t: locale.bind(NS),
    lang,
  })
}

function TranscriptPickerDialog({ appCtx, store, sessionId, t, lang }) {
  const [jobs, setJobs] = useState([])
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState(null)
  const [loadTick, setLoadTick] = useState(0)
  const [query, setQuery] = useState('')
  const [selected, setSelected] = useState(() => new Map())
  const [busy, setBusy] = useState(false)
  const [progress, setProgress] = useState(null)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const dialogRef = useRef(null)
  const abortRef = useRef(null)
  const loadSeq = useRef(0)
  const mountedRef = useRef(true)
  const busyRef = useRef(false)

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      const controller = abortRef.current
      if (controller) {
        try { controller.abort() } catch { /* already aborted */ }
      }
    }
  }, [])

  useEffect(() => {
    const controller = new AbortController()
    const seq = loadSeq.current + 1
    loadSeq.current = seq
    let alive = true
    setLoading(true)
    setLoadError(null)
    requestJson(`${API}/state`, { signal: controller.signal }).then(payload => {
      if (!alive || seq !== loadSeq.current) return
      let records
      try { records = pickerStateRecords(payload) } catch (cause) {
        setLoadError(cause)
        setLoading(false)
        return
      }
      setJobs(records)
      setLoading(false)
    }).catch(cause => {
      if (!alive || seq !== loadSeq.current || controller.signal.aborted) return
      setLoadError(cause)
      setLoading(false)
    })
    return () => {
      alive = false
      controller.abort()
    }
  }, [loadTick])

  const selectedCount = selected.size
  const normalizedQuery = query.trim().toLocaleLowerCase()
  const visible = normalizedQuery ? jobs.filter(job => pickerSearchText(job).includes(normalizedQuery)) : jobs

  function close() {
    if (busyRef.current) return
    store.close()
  }

  const onBackdrop = useTranscriptDialogTrap(dialogRef, close, close)

  function reload() {
    if (busyRef.current) return
    setNotice('')
    setLoadTick(value => value + 1)
  }

  function toggle(job) {
    if (busyRef.current) return
    setError('')
    setNotice('')
    const next = new Map(selected)
    if (next.has(job.id)) {
      next.delete(job.id)
      setSelected(next)
      return
    }
    if (next.size >= MAX_PICKER_TRANSCRIPTS) {
      setError(fmt(t, 'pickerLimit', { max: MAX_PICKER_TRANSCRIPTS }))
      return
    }
    next.set(job.id, job)
    setSelected(next)
  }

  function clearSelection() {
    if (busyRef.current) return
    setSelected(new Map())
    setError('')
    setNotice('')
  }

  function cancelExport() {
    const controller = abortRef.current
    if (!controller) return
    try { controller.abort() } catch { /* already aborted */ }
  }

  async function addSelected() {
    if (busyRef.current || selected.size === 0) return
    busyRef.current = true
    setBusy(true)
    setError('')
    setNotice('')
    setProgress(null)
    const controller = new AbortController()
    abortRef.current = controller
    try {
      const result = await addTranscriptsToDraft({
        ctx: appCtx,
        sessionId,
        lang,
        records: Array.from(selected.values()),
        signal: controller.signal,
        onProgress: value => { if (mountedRef.current) setProgress(value) },
      })
      if (!mountedRef.current) return
      try { if (result.input && typeof result.input.focus === 'function') result.input.focus() } catch { /* focus is best-effort */ }
      try {
        if (result.input && typeof result.input.notify === 'function') {
          result.input.notify('info', fmt(t, 'pickerAdded', { count: result.drafts.length }))
        }
      } catch { /* notice is best-effort */ }
      busyRef.current = false
      if (abortRef.current === controller) abortRef.current = null
      store.close()
    } catch (cause) {
      if (!mountedRef.current) return
      setBusy(false)
      busyRef.current = false
      setProgress(null)
      if (cause && cause.code === 'PICKER_CANCELLED') {
        setNotice(t('pickerCancelled'))
      } else {
        setError(pickerExportErrorText(cause, t))
      }
    } finally {
      if (abortRef.current === controller) abortRef.current = null
    }
  }

  function renderRow(job) {
    const checked = selected.has(job.id)
    const excerpt = typeof job.excerpt === 'string' ? job.excerpt.replace(/\s+/g, ' ').trim() : ''
    const meta = transcriptMeta(job, t)
    const name = typeof job.fileName === 'string' && job.fileName ? job.fileName : t('pickerThisRecord')
    return h('label', { key: job.id, className: `vtp-row${checked ? ' is-selected' : ''}` },
      h('input', {
        type: 'checkbox', checked, disabled: busy,
        'aria-label': fmt(t, 'pickerSelect', { name }),
        onChange: () => toggle(job),
      }),
      h('span', { className: 'vtp-row-copy' },
        h('span', { className: 'vtp-name' }, name),
        excerpt ? h('span', { className: 'vtp-excerpt' }, excerpt) : null,
        meta.length > 0 ? h('span', { className: 'vtp-meta' },
          meta.map((item, index) => h('span', { key: index, className: 'vtp-chip' }, item))) : null,
      ))
  }

  let content
  if (loading && jobs.length === 0) {
    content = h('div', { className: 'vtp-center', role: 'status' },
      h(Spinner, { size: 22 }),
      h('p', null, t('pickerLoading')))
  } else if (loadError && jobs.length === 0) {
    content = h('div', { className: 'vtp-center' },
      h('span', { className: 'vtp-center-icon' }, h(AlertIcon, { size: 22 })),
      h('h3', null, t('pickerLoadFailed')),
      h('p', null, pickerLoadErrorText(loadError, t)),
      h('p', null, t('pickerLoadFailedHint')),
      h('button', { type: 'button', className: 'vt-btn is-sm', onClick: reload },
        h(RefreshIcon, { size: 13 }), t('retry')))
  } else if (jobs.length === 0) {
    content = h('div', { className: 'vtp-center' },
      h('span', { className: 'vtp-center-icon' }, h(DocIcon, { size: 22 })),
      h('h3', null, t('pickerEmptyTitle')),
      h('p', null, t('pickerEmptyHint')))
  } else if (visible.length === 0) {
    content = h('div', { className: 'vtp-center' },
      h('span', { className: 'vtp-center-icon' }, h(DocIcon, { size: 22 })),
      h('h3', null, t('pickerSearchEmptyTitle')),
      h('p', null, t('pickerSearchEmptyHint')),
      h('button', { type: 'button', className: 'vt-btn is-sm', onClick: () => setQuery('') }, t('pickerClearSearch')))
  } else {
    content = h('div', { className: 'vtp-list', role: 'group', 'aria-label': t('pickerListLabel') },
      visible.map(renderRow))
  }

  const loadAlert = loadError && jobs.length > 0
    ? h('div', { className: 'vtp-alert', role: 'alert' },
      h('span', { className: 'vtp-alert-icon' }, h(AlertIcon, { size: 14 })),
      h('div', { className: 'vtp-alert-copy' },
        h('span', null, pickerLoadErrorText(loadError, t)),
        h('button', { type: 'button', className: 'vt-btn is-sm', onClick: reload }, t('retry'))))
    : null
  const actionAlert = error
    ? h('div', { className: 'vtp-alert', role: 'alert' },
      h('span', { className: 'vtp-alert-icon' }, h(AlertIcon, { size: 14 })),
      h('div', { className: 'vtp-alert-copy' }, h('span', null, error)))
    : null
  const busyLabel = progress
    ? fmt(t, 'pickerProgress', { current: progress.current, total: progress.total, name: progress.name || '' })
    : t('pickerConfirming')

  return h('div', { className: 'vtp-backdrop', onMouseDown: onBackdrop },
    h('style', null, CSS),
    h('section', {
      ref: dialogRef, className: 'vtp-dialog', role: 'dialog', 'aria-modal': 'true',
      'aria-labelledby': 'vtp-title', 'aria-describedby': 'vtp-subtitle', tabIndex: -1,
      'aria-busy': busy ? 'true' : undefined,
    },
    h('header', { className: 'vtp-head' },
      h('div', { className: 'vtp-heading' },
        h('h2', { id: 'vtp-title' }, t('pickerTitle')),
        h('p', { id: 'vtp-subtitle' }, t('pickerSubtitle'))),
      h('button', { type: 'button', className: 'vtp-close', 'aria-label': t('pickerClose'), onClick: close, disabled: busy },
        h(XIcon, { size: 16 }))),
    h('div', { className: 'vtp-body' },
      h('div', { className: 'vtp-toolbar' },
        h('input', {
          className: 'vtp-search', type: 'search', value: query,
          placeholder: t('pickerSearchPlaceholder'), 'aria-label': t('pickerSearchPlaceholder'),
          'data-vt-picker-autofocus': 'true', autoFocus: true, disabled: busy,
          onChange: event => setQuery(event.target.value),
        }),
        h('button', { type: 'button', className: 'vt-btn is-sm', onClick: reload, disabled: busy || loading, title: t('pickerRefresh') },
          h(RefreshIcon, { size: 13 }), t(loading ? 'pickerRefreshing' : 'pickerRefresh')),
        selectedCount > 0
          ? h('button', { type: 'button', className: 'vt-btn is-sm', onClick: clearSelection, disabled: busy }, t('pickerClearSelection'))
          : null),
      loadAlert,
      actionAlert,
      h('div', { className: 'vtp-scroll' }, content)),
    h('footer', { className: 'vtp-foot' },
      h('div', { className: 'vtp-foot-copy' },
        h('span', { className: 'vtp-count' }, fmt(t, 'pickerSelectedCount', { count: selectedCount, max: MAX_PICKER_TRANSCRIPTS })),
        busy || notice
          ? h('span', { className: 'vtp-hint', role: 'status' }, busy ? busyLabel : notice)
          : null),
      h('div', { className: 'vtp-actions' },
        h('button', { type: 'button', className: 'vt-btn', onClick: busy ? cancelExport : close }, busy ? t('pickerCancelExport') : t('cancel')),
        h('button', { type: 'button', className: 'vt-btn is-primary', disabled: busy || selectedCount === 0, onClick: addSelected },
          busy ? t('pickerConfirming') : t('pickerConfirm'))))))
}
