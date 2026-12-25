import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import vm from 'node:vm'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const source = fs.readFileSync(path.join(root, 'client.js'), 'utf8')
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'))

function loadClientForTest(urlInput = '', pageState) {
  let stateIndex = 0
  let definition
  const sandbox = {
    window: {
      __ModuleLoader__: { load(value) { definition = value } },
      localStorage: { getItem() { return null }, removeItem() {} },
    },
    console, setTimeout, clearTimeout, setInterval, clearInterval,
    AbortController, File, Blob, TextEncoder, TextDecoder,
    fetch: async () => { throw new Error('fetch was not mocked in this test') },
  }
  const marker = '    return {\n      inject:'
  const injection = '    globalThis.__videoToTextPicker = { makePage, createUploadQueue, ComposeView, STRINGS, MAX_PICKER_TRANSCRIPTS, pickerStateRecords, pickerTranscriptRecords, pickerSearchText, transcriptAttachmentName, fetchTranscriptMarkdown, prepareTranscriptAttachments, pickerTargetBlocker, pickerLoadErrorText, pickerExportErrorText, transcriptMeta, addTranscriptsToDraft }\n'
  const index = source.lastIndexOf(marker)
  assert.ok(index > 0)
  vm.runInNewContext(source.slice(0, index) + injection + source.slice(index), sandbox, { filename: 'client.js' })
  assert.ok(definition)
  const React = {
    createElement(type, props, ...children) { return { type, props: props || {}, children } },
    Fragment: Symbol('Fragment'),
    useState(initial) {
      if (pageState && stateIndex++ === 0) return [pageState, () => {}]
      if (pageState && stateIndex === 2) return [false, () => {}]
      return [initial === '' ? urlInput : typeof initial === 'function' ? initial() : initial, () => {}] },
    useCallback(fn) { return fn },
    useEffect() {},
    useMemo(fn) { return fn() },
    useRef(value) { return { current: value } },
    useReducer(initial) { return [initial, () => {}] },
  }
  const plugin = definition.factory(name => {
    if (name === 'react') return React
    throw new Error(`unexpected require: ${name}`)
  })
  return { ...sandbox.__videoToTextPicker, plugin, resetHooks() { stateIndex = 0 } }
}

const {
  STRINGS, MAX_PICKER_TRANSCRIPTS, pickerStateRecords, pickerTranscriptRecords, pickerSearchText,
  transcriptAttachmentName, fetchTranscriptMarkdown, prepareTranscriptAttachments, pickerTargetBlocker,
  pickerLoadErrorText, pickerExportErrorText, transcriptMeta, addTranscriptsToDraft, plugin,
} = loadClientForTest()

const zh = key => STRINGS.zh[key] ?? key
const en = key => STRINGS.en[key] ?? key
const tick = () => new Promise(resolve => setTimeout(resolve, 0))

async function waitFor(check) {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    if (check()) return
    await tick()
  }
  assert.fail('condition was not reached')
}

async function capture(promise) {
  try { await promise } catch (error) { return error }
  assert.fail('expected the promise to reject')
}

function record(id, fileName, extra = {}) {
  return {
    id,
    fileName,
    status: 'completed',
    excerpt: '示例文稿',
    stats: { totalChars: 4 },
    media: { duration: 65 },
    language: 'zh',
    diarization: null,
    createdAt: '2026-01-01T10:00:00.000Z',
    completedAt: '2026-01-01T10:01:00.000Z',
    ...extra,
  }
}

function okResponse(text, headers = {}) {
  const normalized = new Map(Object.entries(headers).map(([key, value]) => [key.toLowerCase(), String(value)]))
  return {
    ok: true, status: 200, statusText: 'OK',
    headers: { get: name => normalized.get(String(name).toLowerCase()) ?? null },
    text: async () => text,
  }
}

function jsonErrorResponse(status, payload) {
  return {
    ok: false, status, statusText: 'Error',
    headers: { get: () => null },
    json: async () => payload,
  }
}

function makePickerTarget(options = {}) {
  const state = { phase: 'plain', exists: true, removed: false, subagent: null, ...(options.state || {}) }
  const behavior = options.behavior || {}
  const calls = {
    createDrafts: [], addAttachments: [], release: [],
    send: 0, submit: 0, inputSubmit: 0, focus: 0, notify: [],
  }
  const input = {
    state: { getSnapshot: () => ({ phase: state.phase }) },
    addAttachments(ids) {
      calls.addAttachments.push([...ids])
      if (behavior.addAttachments === 'throw') throw new Error('addAttachments rejected')
      return behavior.addAttachments !== false
    },
    focus() { calls.focus += 1 },
    notify(level, text) { calls.notify.push([level, text]) },
    submit() { calls.inputSubmit += 1 },
  }
  const conversation = {
    input: { for() { return input } },
    createDrafts(sessionId, files, uploadImages) {
      calls.createDrafts.push({ sessionId, files, uploadImages })
      if (behavior.createDrafts === 'throw') throw new Error('createDrafts failed')
      return files.map((file, index) => ({ id: `draft-${index}`, file }))
    },
    releaseDraftAttachments(drafts) { calls.release.push(drafts) },
    send() { calls.send += 1 },
    submit() { calls.submit += 1 },
  }
  const sessions = {
    binding(sessionId) {
      if (sessionId !== 'sess-1' || !state.exists) return undefined
      return {
        ctx: { bindingCtx: true },
        session: { getSnapshot: () => ({ removed: state.removed, subagent: state.subagent }) },
      }
    },
  }
  const services = { sessions, conversation }
  return { ctx: { get: name => services[name] }, services, state, behavior, calls, input, conversation, sessions }
}

function createApplyHarness() {
  const target = makePickerTarget()
  const localeState = { active: 'en' }
  const dictionaries = new Map()
  const calls = { registrations: [], slots: [], effects: [], injections: [] }
  const locale = {
    register(namespace, lang, dictionary) {
      dictionaries.set(`${namespace}:${lang}`, dictionary)
      return () => {}
    },
    bind(namespace) {
      return key => {
        const dictionary = dictionaries.get(`${namespace}:${localeState.active}`)
        return dictionary && Object.prototype.hasOwnProperty.call(dictionary, key) ? dictionary[key] : key
      }
    },
    getLocale() { return { active: localeState.active } },
    subscribe() { return () => {} },
  }
  target.services.commandUi = {
    register(contribution) { calls.registrations.push(contribution); return () => {} },
  }
  const effect = (fn, label) => {
    const dispose = fn()
    calls.effects.push({ label, dispose })
    return () => {}
  }
  const slots = {
    inject(name, callback) { callback() },
    register(definition, component) { calls.slots.push({ definition, component }); return () => {} },
  }
  const ctx = {
    locale, slots, effect,
    inject(dependencies, callback) {
      calls.injections.push([...dependencies])
      callback({ get: name => target.services[name], effect })
    },
    get(name) { return target.services[name] },
  }
  return { target, ctx, localeState, calls }
}

test('manifest declares the picker command dependencies and test file', () => {
  assert.match(pkg.version, /^\d+\.\d+\.\d+$/)
  assert.ok(pkg.dsh.client.inject.includes('@deepseek-ai/dsh-client-ui-conversation'))
  assert.ok(pkg.dsh.client.inject.includes('@deepseek-ai/dsh-client-ui-commands'))
  assert.match(pkg.scripts.test, /tests\/transcript-picker\.test\.mjs/)
  assert.doesNotMatch(source, /node:fs|writeFile|createWriteStream/)
})

test('both UI dictionaries contain the new picker copy and identical keys', () => {
  assert.deepEqual(Object.keys(STRINGS.zh).sort(), Object.keys(STRINGS.en).sort())
  assert.equal(STRINGS.zh.commandLabel, 'Video to Text')
  assert.equal(STRINGS.en.commandLabel, 'Video to Text')
  assert.match(STRINGS.zh.commandDescription, /转写/)
  assert.match(STRINGS.zh.commandDescription, /草稿/)
  assert.match(STRINGS.zh.commandDescription, /不会自动发送/)
  assert.match(STRINGS.en.commandDescription, /transcript/i)
  assert.match(STRINGS.en.commandDescription, /chat draft/i)
  assert.match(STRINGS.en.commandDescription, /not sent automatically/i)
  assert.equal(typeof MAX_PICKER_TRANSCRIPTS, 'number')
  assert.ok(MAX_PICKER_TRANSCRIPTS > 0 && MAX_PICKER_TRANSCRIPTS <= 10)
})

test('completed records with an available transcript are sorted and shown only', () => {
  const jobs = [
    record('aaaaaaaaaaaaaaaa', '最新.mp4', { completedAt: '2026-01-03T10:00:00.000Z' }),
    record('bbbbbbbbbbbbbbbb', '按字数可用.mp4', { excerpt: ' ', stats: { totalChars: 42 }, completedAt: '2026-01-02T10:00:00.000Z' }),
    record('cccccccccccccccc', '空记录.mp4', { excerpt: '  ', stats: { totalChars: 0 }, completedAt: '2026-01-06T10:00:00.000Z' }),
    record('dddddddddddddddd', '进行中.mp4', { status: 'processing' }),
    record('eeeeeeeeeeeeeeee', '失败.mp4', { status: 'failed' }),
    record('ffffffffffffffff', '取消.mp4', { status: 'cancelled' }),
    record('not-a-job-id', '非法ID.mp4'),
    record('1111111111111111', '最早.mp4', { stats: null, completedAt: '2026-01-01T10:00:00.000Z' }),
    null,
  ]
  const ready = pickerTranscriptRecords(jobs)
  assert.deepEqual([...ready.map(job => job.id)], [
    'aaaaaaaaaaaaaaaa', 'bbbbbbbbbbbbbbbb', '1111111111111111',
  ])
  assert.equal(pickerTranscriptRecords(null).length, 0)
  assert.equal(pickerStateRecords({ ok: true, jobs }).length, 3)
  assert.throws(() => pickerStateRecords({ ok: true }), error => error.code === 'PICKER_STATE_INVALID')
  assert.throws(() => pickerStateRecords(null), error => error.code === 'PICKER_STATE_INVALID')
  assert.match(pickerSearchText(jobs[0]), /最新\.mp4/)
  assert.match(pickerSearchText(jobs[0]), /zh/)

  assert.equal(pickerLoadErrorText({ code: 'NETWORK_ERROR' }, zh), STRINGS.zh.pickerLoadNetwork)
  assert.equal(pickerLoadErrorText({ code: 'PICKER_STATE_INVALID' }, en), STRINGS.en.pickerInvalidResponse)
})

test('attachment names are readable, unique, extension-safe and Windows-safe', () => {
  const dirty = record('0123456789abcdef', 'C:\\videos\\季度<复盘>:"最终版"?*.mp4')
  const name = transcriptAttachmentName(dirty, 'zh')
  assert.ok(name.startsWith('转写-'))
  assert.ok(name.endsWith('-0123456789abcdef.md'))
  assert.ok(name.includes('季度'))
  assert.ok(name.includes('最终版'))
  assert.ok(!name.endsWith('.mp4.md'))
  for (const bad of ['<', '>', ':', '"', '/', '\\', '|', '?', '*']) {
    assert.equal(name.includes(bad), false, `illegal Windows character remained: ${bad}`)
  }
  assert.equal(/[\u0000-\u001F\u007F]/.test(name), false)
  const control = transcriptAttachmentName(record('0123456789abcdef', '换\n行.mp4'), 'zh')
  assert.equal(/[\u0000-\u001F\u007F]/.test(control), false)

  const long = transcriptAttachmentName(record('0123456789abcdef', `${'很长的转录文件名'.repeat(50)}.mp4`), 'zh')
  assert.ok(Array.from(long).length < 100)
  assert.ok(long.endsWith('-0123456789abcdef.md'))
  assert.equal(long.includes('/'), false)
  assert.equal(long.includes('\\'), false)

  assert.match(transcriptAttachmentName(record('0123456789abcdef', ''), 'zh'), /^转写-转写稿-0123456789abcdef\.md$/)
  const english = transcriptAttachmentName(record('0123456789abcdef', 'Meeting notes.mp4'), 'en')
  assert.match(english, /^transcript-Meeting notes-0123456789abcdef\.md$/)
  assert.notEqual(
    transcriptAttachmentName(record('aaaaaaaaaaaaaaaa', '同名.mp4'), 'zh'),
    transcriptAttachmentName(record('bbbbbbbbbbbbbbbb', '同名.mp4'), 'zh'),
  )
})

test('summary metadata is read defensively, labels optional fields, and hides wall-clock dates', () => {
  const full = record('0123456789abcdef', '元数据.mp4', {
    media: { duration: 65 }, language: 'zh', diarization: { speakerCount: 2 },
    source: { platform: 'youtube' },
    createdAt: '2026-12-24T08:29:00.000Z', completedAt: '2026-12-24T08:31:00.000Z',
  })
  const items = transcriptMeta(full, en)
  assert.ok(items.includes('Completed'))
  assert.ok(items.some(item => item.includes('01:05')))
  assert.ok(items.some(item => item.includes('Chinese')))
  assert.ok(items.some(item => item.includes('2')))
  assert.ok(items.some(item => item.includes('YouTube')))
  const timestampFormat = new Intl.DateTimeFormat('en', {
    month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false,
  })
  for (const field of ['createdAt', 'completedAt']) {
    assert.equal(items.join(' ').includes(timestampFormat.format(new Date(full[field]))), false)
  }
  assert.doesNotMatch(items.join(' '), /Created |Completed [A-Z][a-z]{2} |2026|Dec 24|16:29|16:31/)
  assert.doesNotThrow(() => transcriptMeta({ status: 'completed' }, zh))
  assert.deepEqual([...transcriptMeta({ status: 'completed' }, zh)], [STRINGS.zh['status.completed'] ?? 'status.completed'])
  const fallback = transcriptMeta(record('0123456789abcdef', '按统计.mp4', {
    media: null, diarization: null, stats: { durationSeconds: 90, speakerCount: 3 },
  }), zh)
  assert.ok(fallback.some(item => item.includes('01:30')))
  assert.ok(fallback.some(item => item.includes('3')))
  assert.doesNotMatch(fallback.join(' '), /创建于|完成于|2026|12月|16:29|16:31/)
})

test('Markdown export uses the same-origin export endpoint and the active language', async () => {
  let seen
  const controller = new AbortController()
  const fetchImpl = async (url, options) => {
    seen = { url, options }
    return okResponse('# 标题\n\n正文', { 'content-type': 'text/markdown; charset=utf-8' })
  }
  const job = record('0123456789abcdef', '示例.mp4')
  const text = await fetchTranscriptMarkdown(job, 'zh', { fetchImpl, signal: controller.signal })
  assert.equal(text, '# 标题\n\n正文')
  assert.equal(seen.url, '/api/video-to-text/jobs/0123456789abcdef/export?format=markdown&lang=zh')
  assert.equal(seen.options.credentials, 'same-origin')
  assert.equal(seen.options.cache, 'no-store')
  assert.equal(seen.options.signal, controller.signal)
  assert.match(seen.options.headers.accept, /text\/markdown/)

  let englishUrl
  await fetchTranscriptMarkdown(job, 'en', { fetchImpl: async url => { englishUrl = url; return okResponse('# Title') } })
  assert.match(englishUrl, /\?format=markdown&lang=en$/)
})

test('export errors expose friendly, record-specific messages and incomplete bodies are rejected', async () => {
  const job = record('0123456789abcdef', '会议.mp4')
  let error = await capture(fetchTranscriptMarkdown(job, 'zh', {
    fetchImpl: async () => jsonErrorResponse(404, { ok: false, error: { code: 'NOT_FOUND', message: 'gone' } }),
  }))
  assert.equal(error.code, 'PICKER_EXPORT_NOT_FOUND')
  assert.equal(error.recordName, '会议.mp4')
  assert.match(pickerExportErrorText(error, zh), /会议\.mp4/)
  assert.match(pickerExportErrorText(error, zh), /找不到/)

  error = await capture(fetchTranscriptMarkdown(job, 'zh', {
    fetchImpl: async () => ({ ok: false, status: 404, json: async () => { throw new SyntaxError('not json') } }),
  }))
  assert.equal(error.code, 'PICKER_EXPORT_NOT_FOUND')
  assert.match(pickerExportErrorText(error, en), /会议\.mp4/)
  assert.match(pickerExportErrorText(error, en), /could not be found/i)

  error = await capture(fetchTranscriptMarkdown(job, 'zh', {
    fetchImpl: async () => { throw new TypeError('offline') },
  }))
  assert.equal(error.code, 'PICKER_EXPORT_NETWORK')
  assert.match(pickerExportErrorText(error, zh), /网络连接失败/)

  error = await capture(fetchTranscriptMarkdown(job, 'zh', {
    fetchImpl: async () => ({ ok: false, status: 500, json: async () => { throw new SyntaxError('<html>') } }),
  }))
  assert.equal(error.code, 'PICKER_EXPORT_HTTP')
  assert.equal(error.status, 500)
  assert.match(pickerExportErrorText(error, zh), /HTTP 500/)
  assert.match(pickerExportErrorText(error, zh), /会议\.mp4/)

  error = await capture(fetchTranscriptMarkdown(job, 'zh', {
    fetchImpl: async () => okResponse('   ', { 'content-type': 'text/markdown' }),
  }))
  assert.equal(error.code, 'PICKER_EXPORT_EMPTY')
  assert.match(pickerExportErrorText(error, zh), /为空/)

  error = await capture(fetchTranscriptMarkdown(job, 'zh', {
    fetchImpl: async () => okResponse('<html>login</html>', { 'content-type': 'text/html; charset=utf-8' }),
  }))
  assert.equal(error.code, 'PICKER_EXPORT_INVALID')

  error = await capture(fetchTranscriptMarkdown(job, 'zh', {
    fetchImpl: async () => okResponse('abc', { 'content-type': 'text/markdown', 'content-length': '100' }),
  }))
  assert.equal(error.code, 'PICKER_EXPORT_INCOMPLETE')
  assert.match(pickerExportErrorText(error, zh), /不完整/)
})

test('an aborted export rejects without requesting the endpoint and in-flight cancellation works', async () => {
  const job = record('0123456789abcdef', '中断.mp4')
  const preAborted = new AbortController()
  preAborted.abort()
  let requested = false
  let error = await capture(fetchTranscriptMarkdown(job, 'zh', {
    signal: preAborted.signal,
    fetchImpl: async () => { requested = true; return okResponse('# never') },
  }))
  assert.equal(error.code, 'PICKER_CANCELLED')
  assert.equal(requested, false)

  const controller = new AbortController()
  let started = false
  const pending = fetchTranscriptMarkdown(job, 'zh', {
    signal: controller.signal,
    fetchImpl: (url, options) => new Promise((resolve, reject) => {
      started = true
      options.signal.addEventListener('abort', () => {
        const cause = new Error('Aborted')
        cause.name = 'AbortError'
        reject(cause)
      })
    }),
  })
  await waitFor(() => started)
  controller.abort()
  error = await capture(pending)
  assert.equal(error.code, 'PICKER_CANCELLED')
})

test('all Markdown exports finish before one synchronous draft batch is attached', async () => {
  const target = makePickerTarget()
  const records = [
    record('aaaaaaaaaaaaaaaa', '第一篇.mp4'),
    record('bbbbbbbbbbbbbbbb', '第二篇.mp4'),
  ]
  const pending = []
  const urls = []
  const fetchImpl = url => new Promise(resolve => {
    urls.push(url)
    pending.push(resolve)
  })
  const promise = addTranscriptsToDraft({
    ctx: target.ctx, sessionId: 'sess-1', records, lang: 'zh', fetchImpl,
  })
  await waitFor(() => pending.length === 1)
  assert.equal(target.calls.createDrafts.length, 0)
  pending.shift()(okResponse('# 第一篇', { 'content-type': 'text/markdown; charset=utf-8' }))
  await waitFor(() => pending.length === 1)
  assert.equal(target.calls.createDrafts.length, 0)
  pending.shift()(okResponse('# 第二篇', { 'content-type': 'text/markdown; charset=utf-8' }))
  const result = await promise

  assert.equal(urls.length, 2)
  for (const url of urls) assert.match(url, /^\/api\/video-to-text\/jobs\/[a-f0-9]{16}\/export\?format=markdown&lang=zh$/)
  assert.equal(target.calls.createDrafts.length, 1)
  const created = target.calls.createDrafts[0]
  assert.equal(created.sessionId, 'sess-1')
  assert.equal(created.uploadImages, true)
  assert.equal(created.files.length, 2)
  assert.deepEqual([...created.files.map(file => file.name)], [
    transcriptAttachmentName(records[0], 'zh'),
    transcriptAttachmentName(records[1], 'zh'),
  ])
  assert.deepEqual(await Promise.all(created.files.map(file => file.text())), ['# 第一篇', '# 第二篇'])
  assert.deepEqual(target.calls.addAttachments, [['draft-0', 'draft-1']])
  assert.equal(target.calls.release.length, 0)
  assert.equal(result.drafts.length, 2)
  assert.equal(result.input, target.input)
  assert.equal(target.calls.send, 0)
  assert.equal(target.calls.submit, 0)
  assert.equal(target.calls.inputSubmit, 0)
})

test('a failed export adds nothing and the same selection can be retried', async () => {
  const target = makePickerTarget()
  const records = [
    record('aaaaaaaaaaaaaaaa', '第一篇.mp4'),
    record('bbbbbbbbbbbbbbbb', '第二篇.mp4'),
  ]
  let failSecond = true
  const fetchImpl = async url => {
    if (url.includes('bbbbbbbbbbbbbbbb') && failSecond) {
      return jsonErrorResponse(404, { ok: false, error: { code: 'NOT_FOUND', message: 'gone' } })
    }
    return okResponse('# 文稿', { 'content-type': 'text/markdown; charset=utf-8' })
  }
  const options = { ctx: target.ctx, sessionId: 'sess-1', records, lang: 'zh', fetchImpl }
  const error = await capture(addTranscriptsToDraft(options))
  assert.equal(error.code, 'PICKER_EXPORT_NOT_FOUND')
  assert.match(pickerExportErrorText(error, zh), /第二篇\.mp4/)
  assert.equal(target.calls.createDrafts.length, 0)
  assert.equal(target.calls.addAttachments.length, 0)
  assert.equal(target.calls.release.length, 0)

  failSecond = false
  const result = await addTranscriptsToDraft(options)
  assert.equal(result.drafts.length, 2)
  assert.equal(target.calls.createDrafts.length, 1)
  assert.equal(target.calls.addAttachments.length, 1)
  assert.equal(target.calls.release.length, 0)
  assert.equal(target.calls.send, 0)
})

test('addAttachments returning false or throwing releases every draft attachment', async () => {
  for (const mode of [false, 'throw']) {
    const target = makePickerTarget({ behavior: { addAttachments: mode } })
    const records = [
      record('aaaaaaaaaaaaaaaa', '甲.mp4'),
      record('bbbbbbbbbbbbbbbb', '乙.mp4'),
    ]
    const error = await capture(addTranscriptsToDraft({
      ctx: target.ctx, sessionId: 'sess-1', records, lang: 'zh',
      fetchImpl: async () => okResponse('# 文稿', { 'content-type': 'text/markdown; charset=utf-8' }),
    }))
    assert.equal(error.code, 'PICKER_ATTACH_FAILED')
    assert.equal(pickerExportErrorText(error, zh), STRINGS.zh.pickerAttachFailed)
    assert.equal(target.calls.createDrafts.length, 1)
    assert.equal(target.calls.addAttachments.length, 1)
    assert.equal(target.calls.release.length, 1)
    assert.deepEqual([...target.calls.release[0].map(draft => draft.id)], ['draft-0', 'draft-1'])
    assert.equal(target.calls.send, 0)
  }
})

test('missing, removed, subagent and busy chat targets are rejected before export', async () => {
  const cases = [
    [{ exists: false }, 'PICKER_SESSION_UNAVAILABLE'],
    [{ removed: true }, 'PICKER_SESSION_UNAVAILABLE'],
    [{ subagent: { id: 'child' } }, 'PICKER_SESSION_UNAVAILABLE'],
    [{ phase: 'adjudicating' }, 'PICKER_SESSION_BUSY'],
    [{ phase: 'submitting' }, 'PICKER_SESSION_BUSY'],
    [{ phase: 'sending' }, 'PICKER_SESSION_BUSY'],
  ]
  let fetched = 0
  for (const [state, expected] of cases) {
    const target = makePickerTarget({ state })
    const error = await capture(addTranscriptsToDraft({
      ctx: target.ctx, sessionId: 'sess-1', records: [record('aaaaaaaaaaaaaaaa', '甲.mp4')], lang: 'zh',
      fetchImpl: async () => { fetched += 1; return okResponse('# 文稿') },
    }))
    assert.equal(error.code, expected)
    assert.equal(target.calls.createDrafts.length, 0)
  }
  assert.equal(fetched, 0)
  const valid = makePickerTarget()
  assert.equal(pickerTargetBlocker(valid.services.sessions, valid.services.conversation, 'sess-1'), '')
})

test('a chat that becomes busy during export is rechecked before drafts are created', async () => {
  const target = makePickerTarget()
  const pending = []
  const promise = addTranscriptsToDraft({
    ctx: target.ctx, sessionId: 'sess-1', records: [record('aaaaaaaaaaaaaaaa', '甲乙.mp4')], lang: 'zh',
    fetchImpl: () => new Promise(resolve => { pending.push(resolve) }),
  })
  await waitFor(() => pending.length === 1)
  target.state.phase = 'sending'
  pending.shift()(okResponse('# 文稿'))
  const error = await capture(promise)
  assert.equal(error.code, 'PICKER_SESSION_BUSY')
  assert.equal(target.calls.createDrafts.length, 0)
  assert.equal(target.calls.addAttachments.length, 0)
  assert.equal(target.calls.release.length, 0)
})

test('aborting an in-flight draft export rejects with PICKER_CANCELLED and creates no drafts', async () => {
  const target = makePickerTarget()
  const controller = new AbortController()
  let started = false
  const pending = addTranscriptsToDraft({
    ctx: target.ctx, sessionId: 'sess-1', records: [record('aaaaaaaaaaaaaaaa', '取消.mp4')], lang: 'zh',
    signal: controller.signal,
    fetchImpl: (url, options) => new Promise((resolve, reject) => {
      started = true
      options.signal.addEventListener('abort', () => {
        const cause = new Error('Aborted')
        cause.name = 'AbortError'
        reject(cause)
      })
    }),
  })
  await waitFor(() => started)
  controller.abort()
  const error = await capture(pending)
  assert.equal(error.code, 'PICKER_CANCELLED')
  assert.equal(target.calls.createDrafts.length, 0)
  assert.equal(target.calls.addAttachments.length, 0)
  assert.equal(target.calls.release.length, 0)
})

test('client registers the Video to Text + menu command and overlay with locale-aware copy', () => {
  const harness = createApplyHarness()
  plugin.apply(harness.ctx)
  const command = harness.calls.registrations.find(entry => entry.name === 'video-to-text')
  assert.ok(command)
  assert.equal(command.ui.kind, 'action')
  assert.equal(typeof command.available, 'function')
  assert.equal(typeof command.icon, 'function')
  assert.equal(command.label(), 'Video to Text')
  assert.match(command.description(), /transcript/i)
  assert.match(command.description(), /chat draft/i)
  for (const dependency of ['commandUi', 'sessions', 'conversation']) {
    assert.ok(harness.calls.injections[0].includes(dependency), dependency)
  }

  harness.localeState.active = 'zh'
  assert.equal(command.label(), 'Video to Text')
  assert.match(command.description(), /转写/)
  assert.match(command.description(), /草稿/)
  assert.match(command.description(), /不会自动发送/)
  harness.localeState.active = 'en'

  assert.equal(command.available({ sessionId: 'sess-1' }), true)
  harness.target.state.phase = 'sending'
  assert.equal(command.available({ sessionId: 'sess-1' }), false)
  harness.target.state.phase = 'plain'
  harness.target.state.removed = true
  assert.equal(command.available({ sessionId: 'sess-1' }), false)
  harness.target.state.removed = false
  harness.target.state.subagent = { id: 'child' }
  assert.equal(command.available({ sessionId: 'sess-1' }), false)
  harness.target.state.subagent = null

  const overlay = harness.calls.slots.find(entry => entry.definition.name === 'shell.overlay')
  assert.ok(overlay)
  assert.equal(overlay.definition.id, 'video-to-text-transcript-picker')
  const element = overlay.component()
  assert.ok(element && element.props && element.props.store)
  const store = element.props.store
  assert.equal(store.getSnapshot().open, false)
  command.ui.run({ sessionId: 'sess-1' })
  assert.equal(store.getSnapshot().open, true)
  assert.equal(store.getSnapshot().sessionId, 'sess-1')
  assert.equal(harness.target.calls.createDrafts.length, 0)
  assert.equal(harness.target.calls.addAttachments.length, 0)
  assert.equal(harness.target.calls.send, 0)
  assert.equal(harness.target.calls.submit, 0)
  store.close()
  assert.equal(store.getSnapshot().open, false)
})

test('the picker dialog renders an accessible modal with search, count and unsent draft actions', () => {
  const harness = createApplyHarness()
  harness.localeState.active = 'zh'
  plugin.apply(harness.ctx)
  const command = harness.calls.registrations.find(entry => entry.name === 'video-to-text')
  const overlay = harness.calls.slots.find(entry => entry.definition.name === 'shell.overlay')
  command.ui.run({ sessionId: 'sess-1' })
  const overlayElement = overlay.component()
  const dialogElement = overlayElement.type(overlayElement.props)
  assert.equal(typeof dialogElement.type, 'function')
  const root = dialogElement.type(dialogElement.props)
  assert.equal(root.props.className, 'vtp-backdrop')

  const nodes = []
  const walk = value => {
    if (Array.isArray(value)) { for (const item of value) walk(item); return }
    if (value && typeof value === 'object' && value.type) {
      nodes.push(value)
      for (const child of value.children || []) walk(child)
    }
  }
  walk(root)
  const textOf = value => {
    if (value === null || value === undefined || typeof value === 'boolean') return ''
    if (typeof value === 'string' || typeof value === 'number') return String(value)
    if (Array.isArray(value)) return value.map(textOf).join('')
    return (value.children || []).map(textOf).join('')
  }
  const dialog = nodes.find(node => node.props && node.props.role === 'dialog')
  assert.ok(dialog)
  assert.equal(dialog.props['aria-modal'], 'true')
  assert.equal(dialog.props['aria-labelledby'], 'vtp-title')
  assert.equal(dialog.props['aria-describedby'], 'vtp-subtitle')
  const search = nodes.find(node => node.props && node.props['data-vt-picker-autofocus'])
  assert.ok(search)
  assert.equal(search.props.type, 'search')
  assert.equal(search.props.placeholder, STRINGS.zh.pickerSearchPlaceholder)
  const allText = textOf(root)
  assert.match(allText, /已选择 0 \/ 10 条/)
  assert.match(allText, /加入当前对话/)
  assert.match(allText, /取消/)
  assert.ok(allText.includes(STRINGS.zh.pickerLoading))
  const buttons = nodes.filter(node => node.type === 'button')
  const confirm = buttons.find(button => textOf(button) === STRINGS.zh.pickerConfirm)
  assert.ok(confirm)
  assert.equal(confirm.props.disabled, true)
})

test('prepareTranscriptAttachments returns all UTF-8 Markdown files only after every fetch succeeds', async () => {
  const records = [
    record('aaaaaaaaaaaaaaaa', '甲.mp4'),
    record('bbbbbbbbbbbbbbbb', '乙.mp4'),
  ]
  const progress = []
  const files = await prepareTranscriptAttachments(records, 'zh', {
    fetchImpl: async url => okResponse(`# 文稿\n\n${url}`, { 'content-type': 'text/markdown; charset=utf-8' }),
    onProgress: value => progress.push(value),
  })
  assert.equal(files.length, 2)
  assert.deepEqual(progress.map(entry => entry.current), [1, 2])
  for (const file of files) {
    assert.equal(file.type, 'text/markdown;charset=utf-8')
    assert.ok(file.name.endsWith('.md'))
    assert.match(await file.text(), /^# 文稿/)
  }
  assert.match(await files[0].text(), /aaaaaaaaaaaaaaaa/)
  const error = await capture(prepareTranscriptAttachments(records, 'zh', {
    fetchImpl: async url => url.includes('bbbbbbbbbbbbbbbb')
      ? jsonErrorResponse(500, { ok: false, error: { code: 'INTERNAL', message: 'boom' } })
      : okResponse('# 甲'),
  }))
  assert.equal(error.code, 'INTERNAL')
  assert.equal(error.recordName, '乙.mp4')
})

test('link form stays enabled at 1/1, accepts multiple lines and shows the queue hint', () => {
  const { ComposeView } = loadClientForTest('  BV1234567890\r\n\nhttps://youtu.be/example ')
  let received
  const tree = ComposeView({
    server: { runtime: { pythonReady: true }, limits: {} }, prefs: { mode: 'url', terms: '' },
    busy: true, runningCount: 1, maxConcurrent: 1, t: zh, onUrlSubmit: urls => { received = [...urls]; return true },
  })
  const nodes = []
  function walk(node) {
    if (Array.isArray(node)) return node.forEach(walk)
    if (!node) return
    nodes.push(node)
    if (node.children) walk(node.children)
  }
  walk(tree)
  assert.equal(nodes.find(n => n.type === 'textarea' && n.props.id === 'vt-url-input').props.disabled, false)
  assert.equal(nodes.find(n => n.props?.type === 'submit').props.disabled, false)
  assert.ok(nodes.some(n => typeof n === 'string' && n.includes('仍可添加链接或文件')))
  nodes.find(n => n.type === 'form').props.onSubmit({ preventDefault() {} })
  assert.deepEqual(received, ['BV1234567890', 'https://youtu.be/example'])
})

test('main panel renders after Python becomes ready and protects rebuild during queue activity', () => {
  const state = {
    jobs: [], activeJobIds: [], limits: { maxConcurrentJobs: 1 },
    runtime: { pythonReady: true, pythonRuntime: { status: 'ready', version: '3.12' }, activeTranscriptions: 0 },
  }
  const { makePage, createUploadQueue, resetHooks } = loadClientForTest('', state)
  const queue = createUploadQueue()
  const Page = makePage(zh, () => 'zh', queue)
  function render() {
    resetHooks()
    const tree = Page()
    assert.equal(tree.props.className, 'vt-root')
    const nodes = []
    function walk(node) {
      if (Array.isArray(node)) return node.forEach(walk)
      if (!node?.children) return
      nodes.push(node)
      walk(node.children)
    }
    walk(tree)
    assert.ok(nodes.some(n => n.props.id === 'vt-page-title'))
    assert.ok(nodes.some(n => n.type?.name === 'ComposeView'))
    return nodes.find(n => n.props.title === 'Python 3.12').props.disabled
  }
  assert.equal(render(), false)
  state.activeJobIds = ['active']
  assert.equal(render(), true)
  state.activeJobIds = []
  queue.addLinks(['BV1234567890'], {})
  queue.toggle()
  assert.equal(render(), true)
  queue.clear()
  assert.equal(render(), false)
})
