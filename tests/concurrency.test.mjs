import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  ActiveRunRegistry, countActiveTranscriptions, listActiveJobIds, withAbortableLock,
} from '../lib/concurrency.js'
import { resolveSettings } from '../index.js'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

function deferred() {
  let resolve
  const promise = new Promise(done => { resolve = done })
  return { promise, resolve }
}

const tick = () => new Promise(resolve => setImmediate(resolve))

test('concurrency defaults to two jobs and accepts a bounded per-plugin override', () => {
  assert.equal(resolveSettings({}).maxConcurrentJobs, 2)
  assert.equal(resolveSettings({ maxConcurrentJobs: 1 }).maxConcurrentJobs, 1)
  assert.equal(resolveSettings({ maxConcurrentJobs: '4' }).maxConcurrentJobs, 4)
  assert.equal(resolveSettings({ maxConcurrentJobs: 100 }).maxConcurrentJobs, 8)
  assert.equal(resolveSettings({ maxConcurrentJobs: 0 }).maxConcurrentJobs, 1)
  assert.equal(resolveSettings({ maxConcurrentJobs: 'not-a-number' }).maxConcurrentJobs, 2)
  assert.equal(resolveSettings({ maxConcurrentJobs: 3.9 }).maxConcurrentJobs, 3)
})

test('runs for different jobs coexist and releasing a stale run cannot remove its replacement', () => {
  const runs = new ActiveRunRegistry()
  const first = { jobId: 'a' }
  const second = { jobId: 'b' }
  const proofread = { jobId: 'a', kind: 'proofread' }
  runs.set('a', first)
  runs.set('b', second)
  assert.equal(runs.size, 2)
  assert.equal(runs.get('a'), first)
  assert.equal(runs.get('b'), second)

  runs.set('a', proofread)
  assert.equal(runs.release('a', first), false)
  assert.equal(runs.get('a'), proofread, 'the completed pipeline must not clear automatic proofreading')
  assert.equal(runs.release('b', second), true)
  assert.equal(runs.has('b'), false)
  assert.equal(runs.release('a', proofread), true)
  assert.equal(runs.size, 0)
})

test('active job IDs include uploads/transcriptions and independent AI proofreading', () => {
  const runs = new ActiveRunRegistry()
  runs.set('proofreading', {})
  const jobs = [
    { id: 'proofreading', status: 'completed' },
    { id: 'uploading', status: 'processing' },
    { id: 'transcribing', status: 'processing' },
    { id: 'done', status: 'completed' },
    { id: 'failed', status: 'failed' },
  ]
  assert.deepEqual(listActiveJobIds(jobs, runs), ['proofreading', 'uploading', 'transcribing'])
  // Proofreading is network-bound and does not consume a local transcription slot.
  assert.equal(countActiveTranscriptions(jobs), 2)
  runs.clear()
  assert.deepEqual(listActiveJobIds(jobs, runs), ['uploading', 'transcribing'])
})

test('shared model preparation is serialized but queued jobs remain cancellable', async () => {
  const locks = new Map()
  const gate = deferred()
  const events = []
  const first = withAbortableLock(locks, 'model', new AbortController().signal, async () => {
    events.push('first:start')
    await gate.promise
    events.push('first:end')
  })
  await tick()
  assert.deepEqual(events, ['first:start'])

  const second = withAbortableLock(locks, 'model', new AbortController().signal, async () => {
    events.push('second:start')
  })
  await tick()
  assert.deepEqual(events, ['first:start'], 'a second worker must not download into the same model directory')

  gate.resolve()
  await Promise.all([first, second])
  assert.deepEqual(events, ['first:start', 'first:end', 'second:start'])
  assert.equal(locks.size, 0)

  const ownerGate = deferred()
  const abortedController = new AbortController()
  const owner = withAbortableLock(locks, 'model', new AbortController().signal, async () => {
    events.push('owner:start')
    await ownerGate.promise
  })
  await tick()
  const cancelled = withAbortableLock(locks, 'model', abortedController.signal, async () => {
    events.push('cancelled:start')
  })
  abortedController.abort()
  await assert.rejects(cancelled, error => error.name === 'AbortError')
  const third = withAbortableLock(locks, 'model', new AbortController().signal, async () => {
    events.push('third:start')
  })
  await tick()
  assert.equal(events.includes('cancelled:start'), false)
  assert.equal(events.includes('third:start'), false, 'an aborted waiter must not let another job enter early')
  ownerGate.resolve()
  await Promise.all([owner, third])
  assert.equal(events.filter(event => event === 'third:start').length, 1)
  assert.equal(locks.size, 0)
})

test('the client has an active-job list and no global busy gate before posting jobs', () => {
  const client = fs.readFileSync(path.join(root, 'client.js'), 'utf8')
  assert.match(client, /activeJobIdsFromState/)
  assert.match(client, /const live = Boolean\(upload\) \|\| activeJobIdsFromState\(server\)\.length > 0/)
  assert.match(client, /busy: atCapacity/)
  assert.match(client, /runningCount: activeTranscriptions/)
  assert.doesNotMatch(client, /if \(server\.activeJobId\) \{ setUploadError/)
  assert.match(client, /maxConcurrentJobs/)
  const host = fs.readFileSync(path.join(root, 'index.js'), 'utf8')
  assert.match(host, /activeJobId: activeJobIds\[0\] \|\| null/)
  assert.match(host, /activeJobIds,/)
  assert.match(host, /countActiveTranscriptions\(jobs\.values\(\)\)/)
  assert.doesNotMatch(host, /\blet activeRun\b|\blet activeJobId\b/)
})

test('the model downloader uses a unique partial file per worker', () => {
  const source = fs.readFileSync(path.join(root, 'python', 'media_worker.py'), 'utf8')
  assert.match(source, /tempfile\.mkstemp\(prefix=target\.name \+ "\."/)
  assert.match(source, /os\.replace\(temporary, target\)/)
  assert.doesNotMatch(source, /temporary = target\.with_name\(target\.name \+ "\.part"\)/)
})

test('progress reuses details while transcript, correction and terminal changes invalidate', async () => {
  const { detailVersion } = await import('../index.js')
  const job = { segments: [], status: 'processing' }
  let v = detailVersion(job)
  job.progress = { percent: 40 }
  assert.equal(detailVersion(job), v)
  for (const update of [() => job.segments.push({}), () => { job.segments = [{}] },
    () => { job.status = 'completed' }, () => { job.aiCorrection = { status: 'processing' } },
    () => { job.aiCorrection.status = 'completed' }]) {
    update()
    assert.notEqual(detailVersion(job), v)
    v = detailVersion(job)
  }
})

test('summary and detail agree, omit glossary text and stop reading long OCR input', async () => {
  const { createJob, summarizeJob, publicJob } = await import('../lib/jobs.js')
  const job = createJob('example.mp4', 100, { glossary:'Example', ocr:true })
  job.ocr.blocks = [{ text: 'A'.repeat(3000) }, { get text() { throw Error('read past excerpt') } }]
  const summary = summarizeJob(job)
  assert.equal(summary.excerpt, 'A'.repeat(140))
  assert.equal(summary.detailVersion, publicJob(job).detailVersion)
  assert.ok(!('glossary' in summary.options))
})

test('worker bridge returns the final event and handles structured errors and cancellation', async () => {
  const { runJsonLinesProcess } = await import('../lib/worker-process.js')
  const seen = []
  const result = await runJsonLinesProcess(process.execPath, ['-e',
    'console.log("not JSON"); console.log(JSON.stringify({type:"progress"})); console.log(JSON.stringify({type:"done",value:42}))'],
    { onEvent: event => seen.push(event.type) })
  assert.deepEqual(seen, ['progress', 'done'])
  assert.equal(result.value, 42)
  await assert.rejects(runJsonLinesProcess(process.execPath, ['-e',
    'console.log(JSON.stringify({type:"error",code:"BAD_INPUT",message:"bad"}))']), { code:'BAD_INPUT' })
  await assert.rejects(runJsonLinesProcess(process.execPath, [], { signal:AbortSignal.abort() }), { code:'CANCELLED' })
})

test('model streams keep alignment prompt isolated and never send attachments',async t=>{
 const {tmpdir}=await import('node:os')
 const temporary=fs.mkdtempSync(path.join(tmpdir(),'dsh-video-meter-'))
 const previous=process.env.DSH_HOME
 t.after(()=>{
   if(previous===undefined)delete process.env.DSH_HOME
   else process.env.DSH_HOME=previous
   fs.rmSync(temporary,{recursive:true,force:true})
 })
 process.env.DSH_HOME=temporary
 const {ask}=await import('../lib/model.js')
 let call
 const services={agentDefaultModel:{currentSelection:()=>({model:'m',provider:'p'})},llm:{async *stream(options){call=options;yield {type:'text-delta',text:'ok'}}}}
 assert.equal(await ask({get:key=>services[key]},'translate','sample'),'ok')
 const meter=JSON.parse(fs.readFileSync(path.join(temporary,'video-to-text','resources.json'),'utf8'))
 assert.equal(Object.values(meter.days)[0].calls,1)
 assert.deepEqual(call.messages,[{role:'user',content:[{type:'text',text:'sample'}]}])
})
test('resume files and content hashes stay out of public job payloads',async()=>{
 const {publicJob}=await import('../lib/jobs.js')
 const job=publicJob({resumeSegments:['hidden'],contentKey:'hidden',segments:[]})
 assert.equal(JSON.stringify(job).includes('hidden'),false)
})

import vm from 'node:vm'

const files = (...names) => names.map(name => ({ name, size: 12 }))
const limits = { allowedExtensions: ['mp4', 'wav'], maxUploadBytes: 100, maxConcurrentJobs: 2 }
function batchFixture() {
  const source = fs.readFileSync(path.join(root, 'client.js'), 'utf8')
  const code = source.slice(source.indexOf('function createUploadQueue()'), source.indexOf('function BatchPanel('))
  const runtime = { pythonReady: true, activeTranscriptions: 0 }
  const sent = [], deleted = [], calls = []
  let next, xhr, busy = false, offline = false
  class Upload {
    upload = {}
    open() {}
    setRequestHeader() {}
    send(file) { xhr = this; sent.push(file.name) }
    abort() { this.onabort() }
  }
  const queue = vm.runInNewContext(code + '\ncreateUploadQueue()', {
    window: {}, AbortSignal, AbortController, XMLHttpRequest: Upload, API: '',
    clearTimeout() { next = undefined },
    setTimeout(fn) { next = fn },
    fileExtension: name => name.split('.').pop(),
    fetch: async url => { deleted.push(url) },
    requestJson: async (url, init) => {
      if (offline) throw Error('offline')
      if (url === '/state') return { runtime, limits }
      calls.push(JSON.parse(init.body))
      if (busy) throw { code: 'BUSY' }
      if (url === '/url-jobs') {
        if (calls.at(-1).url === 'bad') throw { code: 'URL_INVALID' }
        return { job: { id: String(calls.length), status: 'processing' } }
      }
      return { job: { id: String(calls.length) }, uploadUrl: '/file' }
    },
  })
  const pump = async () => { assert.ok(next); const run = next; next = undefined; run(); await tick() }
  const finish = async () => {
    xhr.status = 201
    xhr.responseText = JSON.stringify({ ok: true, job: { id: String(calls.length) } })
    xhr.onload()
    await tick()
  }
  return { runtime, sent, calls, deleted, queue, pump, finish, busy(v) { busy = v }, offline(v) { offline = v },
    idle: () => !next, fail: async () => { xhr.onerror(); await tick() } }
}

test('20 files wait at capacity, preserve order and options, and continue without a mounted page', async () => {
  const f = batchFixture()
  const options = { language: 'zh', aiProofread: false }
  const names = Array.from({ length: 20 }, (_, i) => i + '.mp4')
  const leave = f.queue.subscribe(() => {})
  f.runtime.activeTranscriptions = 2
  f.queue.add(files(...names.slice(0, 15)), options, limits)
  await f.pump()
  assert.equal(f.calls.length, 0)
  options.language = 'en'
  f.queue.add(files(...names.slice(15)), options, limits)
  leave()
  f.runtime.activeTranscriptions = 1
  for (let i = 0; i < 20; i++) {
    await f.pump()
    assert.equal(f.calls[i].options.language, i < 15 ? 'zh' : 'en')
    assert.ok(f.idle(), 'no second transfer while an upload is active')
    await f.finish()
  }
  assert.deepEqual(f.sent, names)
  assert.ok(f.idle())
})

test('retry refused reservations and state reads, skip invalid files and never replay an ambiguous upload', async () => {
  const f = batchFixture()
  f.queue.add([...files('bad.txt','1.wav','2.mp4'), { name: 'empty.wav', size: 0 }, { name: 'huge.mp4', size: 101 }], {}, limits)
  f.offline(true); await f.pump()
  assert.equal(f.queue.snapshot().offline, true)
  f.offline(false); f.busy(true); await f.pump()
  assert.equal(f.queue.snapshot().pending.length, 2)
  f.busy(false); await f.pump(); await f.fail()
  await f.pump(); await f.finish()
  assert.deepEqual(f.sent, ['1.wav', '2.mp4'])
  assert.equal(f.queue.snapshot().failures.length, 4)
  assert.equal(f.deleted.length, 1)
  assert.ok(f.idle())
})

test('pause, remove, clear and cancel target only the selected work', async () => {
  const f = batchFixture()
  f.queue.add(files('a.mp4','b.mp4','c.mp4','d.mp4'), {}, limits)
  await f.pump()
  f.queue.toggle()
  f.queue.remove(f.queue.snapshot().pending[0].id)
  f.queue.cancel(); await tick()
  assert.ok(f.idle())
  assert.equal(f.deleted.length, 1)
  f.queue.toggle(); await f.pump()
  f.queue.clear()
  assert.ok(f.queue.snapshot().upload)
  await f.finish()
  assert.deepEqual(f.sent, ['a.mp4','c.mp4'])
  assert.equal(f.queue.snapshot().failures.length, 0)
  assert.ok(f.idle())
})

test('history keeps the twentieth reserved job and prunes only on overflow', async () => {
  const source = fs.readFileSync(path.join(root, 'index.js'), 'utf8')
  const jobs = new Map(Array.from({ length: 20 }, (_, i) => [i, { id: i, createdAt: String(i).padStart(2,'0') }]))
  const code = source.slice(source.indexOf('async function pruneHistory('),source.indexOf('// Also clear ancient orphan'))
  const prune = vm.runInNewContext(code + '}\npruneHistory', { jobs, settings: { historyLimit: 20 }, activeRuns: new Map(), removeJobDirectory: async () => {} })
  await prune(19)
  assert.equal(jobs.size, 20)
  jobs.set(20, { id: 20 })
  await prune(20)
  assert.equal(jobs.size, 20)
  assert.equal(jobs.has(0), false)
})

test('a full host accepts links, retries BUSY, and drains mixed jobs in FIFO order', async () => {
  const f = batchFixture()
  const options = { language: 'zh' }
  f.runtime.activeTranscriptions = limits.maxConcurrentJobs
  f.queue.addLinks(['first', 'bad'], options)
  f.queue.add(files('a.mp4'), {}, limits)
  f.queue.addLinks(['last'], { language: 'en' })
  options.language = 'ja'
  await f.pump()
  assert.equal(f.queue.snapshot().pending.length, 4)
  assert.equal(f.calls.length, 0)
  f.runtime.activeTranscriptions = 0
  f.busy(true); await f.pump()
  assert.equal(f.queue.snapshot().pending.length, 4)
  f.busy(false); await f.pump(); await f.pump()
  assert.equal(f.queue.snapshot().failures[0].error.code, 'URL_INVALID')
  await f.pump(); await f.finish(); await f.pump()
  assert.deepEqual(f.calls.map(c => c.url || c.fileName), ['first','first','bad','a.mp4','last'])
  assert.equal(f.calls[1].options.language, 'zh')
  assert.equal(f.calls.at(-1).options.language, 'en')
  assert.ok(f.idle())
})

test('retranscription keeps one original video link and ignores local files',()=>{
  const source=fs.readFileSync(path.join(root,'client.js'),'utf8')
  const start=source.indexOf('function retranscriptionUrl(')
  const url=vm.runInNewContext('('+source.slice(start,source.indexOf('function detectLinkPlatform(',start)).trim()+')')
  const direct='https://www.bilibili.com/video/BV1234567890?p=2&t=45'
  assert.equal(url({kind:'url',inputUrl:direct,url:'https://b23.tv/demo'}),direct)
  assert.equal(url({kind:'url',inputUrl:'分享文本\nhttps://b23.tv/demo',url:direct}),direct)
  assert.equal(url({kind:'url',inputUrl:'BV1234567890'}),'BV1234567890')
  assert.equal(url({kind:'file',url:direct}),'')
  assert.equal(url({kind:'url'}),'')
})
