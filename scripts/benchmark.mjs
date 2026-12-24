import { measure } from './measure.mjs'
import assert from 'node:assert/strict'
import { createJob, summarizeJob } from '../lib/jobs.js'
const job = createJob('sample.mp4', 1000, { ocr: true })
job.ocr.blocks = Array.from({ length: 10000 }, (_,i) => ({ text: 'sample ' + i + ' '.repeat(32) }))
let reads = 0
const blocks = job.ocr.blocks
job.ocr.blocks = new Proxy(blocks, { get(target, key) {
  if (/^\d+$/.test(String(key))) reads++
  return target[key]
}})
const initial = summarizeJob(job).detailVersion
await measure('ocr-summary', () => {
  reads = 0
  job.progress.percent++
  const summary = summarizeJob(job)
  const bytes = Buffer.byteLength(JSON.stringify(summary))
  assert.equal(summary.detailVersion, initial)
  assert.ok(bytes < 2048 && reads <= 64)
  return { blocks: blocks.length, reads, bytes }
})
