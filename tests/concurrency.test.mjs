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

test('model streams keep alignment prompt isolated and never send attachments',async()=>{
 const {ask}=await import('../lib/model.js')
 let call
 const services={agentDefaultModel:{currentSelection:()=>({model:'m',provider:'p'})},llm:{async *stream(options){call=options;yield {type:'text-delta',text:'ok'}}}}
 assert.equal(await ask({get:key=>services[key]},'translate','sample'),'ok')
 assert.deepEqual(call.messages,[{role:'user',content:[{type:'text',text:'sample'}]}])
})
test('resume files and content hashes stay out of public job payloads',async()=>{
 const {publicJob}=await import('../lib/jobs.js')
 const job=publicJob({resumeSegments:['hidden'],contentKey:'hidden',segments:[]})
 assert.equal(JSON.stringify(job).includes('hidden'),false)
})
