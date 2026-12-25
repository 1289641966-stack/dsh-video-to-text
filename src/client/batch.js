// Keep File handles in this DSH window only. The host owns accepted jobs.
function createUploadQueue() {
  const listeners = new Set()
  let pending = [], failures = [], current = null
  let paused = false, offline = false, checking = false, timer, nextId = 0, disposed = false
  const snapshot = () => ({
    pending, failures, paused, offline,
    upload: current && { isLink: Boolean(current.url), fileName: current.file.name, fileSize: current.file.size, percent: current.percent },
  })
  const emit = job => { for (const listener of listeners) listener(snapshot(), job) }
  function schedule(delay = 0) {
    clearTimeout(timer)
    if (!disposed && !checking && !current && !paused && pending.length) timer = setTimeout(pump, delay)
  }
  function reject(file, error) {
    failures = [...failures.slice(-99), { id: ++nextId, name: file.name, error }]
  }
  function add(files, options, limits) {
    const batch = []
    for (const file of files) {
      const ext = fileExtension(file.name)
      if (!ext || (limits.allowedExtensions && !limits.allowedExtensions.includes(ext))) reject(file, { code: 'UNSUPPORTED_MEDIA' })
      else if (!file.size) reject(file, { code: 'EMPTY_FILE' })
      else if (file.size > limits.maxUploadBytes) reject(file, { code: 'UPLOAD_TOO_LARGE' })
      else batch.push({ id: ++nextId, file, options: { ...options }, percent: 0 })
    }
    pending = pending.concat(batch)
    emit()
    schedule()
  }
  function addLinks(urls, options) {
    pending = pending.concat(urls.map(url => ({
      id: ++nextId, url, file: { name: url.split(/[?#]/)[0] }, options: { ...options },
    })))
    emit()
    schedule()
  }
  async function pump() {
    if (disposed || checking || paused || !pending.length || current) return
    checking = true
    let delay = 0, job
    try {
      let state
      try {
        state = await requestJson(API + '/state', { signal: AbortSignal.timeout(15000) })
        offline = false
      } catch {
        offline = true
        delay = 5000
        return
      }
      if (disposed || paused || !pending.length) return
      if (!state.runtime?.pythonReady || state.runtime.activeTranscriptions >= state.limits.maxConcurrentJobs) {
        delay = 2500
        return
      }
      current = pending[0]
      pending = pending.slice(1)
      current.controller = new AbortController()
      emit()
      try {
        if (current.url) {
          const result = await requestJson(API + '/url-jobs', {
            method: 'POST', headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ url: current.url, options: current.options }),
            signal: AbortSignal.any([current.controller.signal, AbortSignal.timeout(60000)]),
          })
          if (!result.job?.id) throw { code: 'URL_INVALID' }
          job = result.job
        } else job = await transferFile(current, percent => {
          if (!current || current.controller.signal.aborted) return
          current.percent = percent
          emit()
        })
      } catch (error) {
        if (!current.controller.signal.aborted && !disposed) {
          // Retry only a refused reservation. Never resubmit an ambiguous upload.
          if (error.code === 'BUSY' && !current.session) {
            pending = [current, ...pending]
            delay = 2500
          } else reject(current.file, error)
        }
      }
    } finally {
      current = null
      checking = false
      if (!pending.length) { paused = false; offline = false }
      emit(job)
      schedule(delay)
    }
  }
  function warn(event) {
    if (!current && !pending.length) return
    event.preventDefault()
    event.returnValue = ''
  }
  return {
    add, addLinks, snapshot,
    subscribe(listener) { listeners.add(listener); listener(snapshot()); return () => listeners.delete(listener) },
    toggle() { paused = !paused; emit(); schedule() },
    remove(id) {
      pending = pending.filter(item => item.id !== id)
      if (!pending.length) paused = false
      emit(); schedule()
    },
    clear() { pending = []; paused = false; emit(); schedule() },
    dismiss() { failures = []; emit() },
    cancel() { current?.controller.abort() },
    attach() {
      window.addEventListener?.('beforeunload', warn)
      return () => {
        disposed = true
        window.removeEventListener?.('beforeunload', warn)
        clearTimeout(timer)
        pending = []; failures = []; listeners.clear()
        current?.controller.abort()
      }
    },
  }
}

async function transferFile(item, progress) {
  const { file, options, controller: { signal } } = item
  const session = await requestJson(API + '/upload-sessions', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ fileName: file.name, fileSize: file.size, options }),
    signal: AbortSignal.any([signal, AbortSignal.timeout(60000)]),
  })
  item.session = session.job?.id || session.upload?.jobId
  try {
    signal.throwIfAborted()
    if (!item.session || !session.uploadUrl) throw { code: 'UPLOAD_FAILED' }
    return await new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest()
      xhr.open('POST', session.uploadUrl)
      xhr.setRequestHeader('Content-Type', 'application/octet-stream')
      xhr.timeout = 3600000
      xhr.upload.onprogress = e => progress(Math.min(100, e.loaded / (e.total || file.size) * 100))
      xhr.onload = () => {
        let payload
        try { payload = JSON.parse(xhr.responseText) } catch { /* invalid response */ }
        if (xhr.status >= 200 && xhr.status < 300 && payload?.ok && payload.job?.id) resolve(payload.job)
        else reject(payload?.error || { code: 'UPLOAD_FAILED' })
      }
      xhr.onerror = xhr.ontimeout = () => reject({ code: 'NETWORK_ERROR' })
      xhr.onabort = () => reject({ code: 'UPLOAD_CANCELLED' })
      signal.addEventListener('abort', () => xhr.abort(), { once: true })
      xhr.send(file)
    })
  } catch (error) {
    if (item.session) fetch(API + '/upload-sessions/' + item.session, { method: 'DELETE' }).catch(() => {})
    throw error
  }
}

function BatchPanel({ queue, batch, t, maxSize }) {
  const { pending, failures, paused, offline, upload } = batch
  if (!pending.length && !failures.length && !upload) return null
  const button = (label, action, aria) => h('button', { type: 'button', className: 'vt-btn is-sm', onClick: action, 'aria-label': aria }, label)
  return h('section', { className: 'vt-card vt-batch', 'aria-label': t('batchTitle') },
    upload || pending.length ? h('div', { className: 'vt-batch-row' },
      h('strong', { role: 'status' }, fmt(t, 'batchCount', { n: pending.length })),
      pending.length ? button(t(paused ? 'batchResume' : 'batchPause'), queue.toggle) : null,
      pending.length ? button(t('batchClear'), queue.clear) : null) : null,
    upload ? h('div', { className: 'vt-batch-row' },
      h('span', { title: upload.fileName }, t(upload.isLink ? 'announce.urlSubmitting' : 'status.uploading') + ' · ' + upload.fileName),
      upload.isLink ? h(Spinner, { size: 14 }) : h(React.Fragment, null, h('b', null, Math.round(upload.percent) + '%'), button(t('cancel'), queue.cancel))) : null,
    pending.length || upload ? h('p', null, t(offline ? 'batchOffline' : paused ? 'batchPaused' : 'batchHint')) : null,
    pending.length ? h('ol', null, pending.map(({ id, file, url }) =>
      h('li', { key: id, className: 'vt-batch-row' }, h('span', { title: file.name }, file.name),
        h('small', null, url ? t('sourceUrl') : formatBytes(file.size)), button(t('batchRemove'), () => queue.remove(id), t('batchRemove') + ' ' + file.name)))) : null,
    failures.length ? h('div', null,
      h('div', { className: 'vt-batch-row' }, h('strong', null, t('batchSkipped')), button(t('dismiss'), queue.dismiss)),
      h('ul', { role: 'alert' }, failures.map(({ id, name, error }) =>
        h('li', { key: id }, name + ' · ' + localizedUploadError(error, t, maxSize))))) : null)
}
