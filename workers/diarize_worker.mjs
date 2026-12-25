import {fastPair} from '../lib/fast-pair.js'
import {separateLong} from '../lib/long-diarization.js'
import {lengthOf,readSamples} from '../lib/pcm.js'
/**
 * Isolated local speaker diarization worker.
 *
 * Usage: node diarize_worker.mjs <config.json>
 * Reads 16 kHz mono PCM16LE from config.pcmPath and writes the speaker turns
 * to config.outputPath. sherpa-onnx-node is provided by the Host's DSH install.
 * Speaker labels returned here are raw ids; the Host maps them to 1-based
 * anonymous labels in first-appearance order.
 */
import fs from 'node:fs'
import { createRequire } from 'node:module'
import { performance } from 'node:perf_hooks'

const SAMPLE_RATE = 16000
let finished = false

function emit(event) {
  process.stdout.write(`${JSON.stringify(event)}\n`)
}

function fail(error, code = 'DIARIZATION_FAILED') {
  if (finished) return
  finished = true
  emit({ type: 'error', code, message: error instanceof Error ? error.message : String(error) })
  setImmediate(() => process.exit(1))
}

process.on('uncaughtException', error => fail(error))
process.on('unhandledRejection', error => fail(error))

function round(value) {
  return Math.round(Number(value) * 1000) / 1000
}

function main() {
  const configPath = process.argv[2]
  if (!configPath) throw new Error('Missing worker config path')
  const config = JSON.parse(fs.readFileSync(configPath, 'utf8'))
  const sherpa = createRequire(import.meta.url)(config.sherpaModule)
  const startedAt = performance.now()
  const diarizer = new sherpa.OfflineSpeakerDiarization({
    segmentation: {
      pyannote: { model: config.segmentationModel },
      numThreads: Math.max(1, Number(config.threads) || 4),
      debug: 0,
      provider: 'cpu',
    },
    embedding: {
      model: config.embeddingModel,
      numThreads: Math.max(1, Number(config.threads) || 4),
      debug: 0,
      provider: 'cpu',
    },
    clustering: {
      numClusters: Number.isInteger(Number(config.numClusters)) ? Number(config.numClusters) : -1,
      threshold: Number(config.threshold) || 0.5,
    },
    minDurationOn: Number(config.minDurationOn) || 0.2,
    minDurationOff: Number(config.minDurationOff) || 0.5,
  })
  if (diarizer.sampleRate !== SAMPLE_RATE) {
    throw new Error(`Unsupported diarizer sample rate: ${diarizer.sampleRate}`)
  }
  emit({ type: 'progress', percent: 5, phase: 'load' })

  const totalSamples = lengthOf(config.pcmPath)
  if (totalSamples <= 0) throw new Error('The PCM input is empty')
  const mb=Number(config.sampleMB)||256
  emit({ type: 'progress', percent: 15, phase: 'process' })
  const processStartedAt = performance.now()
  let fast=null
  if(config.numClusters===2 && config.intervals){
    try{fast=fastPair(config,totalSamples,sherpa,
      fraction=>emit({type:'progress',percent:15+fraction*80,phase:'process'}))}
    catch { /* The regular model handles unsupported runtimes or unsuitable input. */ }
  }
  const rawSegments = fast || (totalSamples*4<=mb*1048576
    ? diarizer.process(readSamples(config.pcmPath,totalSamples,mb))
    : separateLong(config.pcmPath,totalSamples,mb,samples=>diarizer.process(samples),
        fraction=>emit({type:'progress',percent:15+fraction*83,phase:'process'}),config.numClusters))
  const processSeconds = (performance.now() - processStartedAt) / 1000
  const segments = (Array.isArray(rawSegments) ? rawSegments : [])
    .filter(segment => segment && Number.isFinite(Number(segment.start)) && Number.isFinite(Number(segment.end)))
    .map(segment => ({
      start: round(segment.start),
      end: round(segment.end),
      speaker: Number(segment.speaker),
    }))
    .filter(segment => segment.end > segment.start && Number.isFinite(segment.speaker))
    .sort((a, b) => a.start - b.start || a.end - b.end)
  const speakerCount = new Set(segments.map(segment => segment.speaker)).size
  const result = {
    segments,
    speakerCount,
    fastPair:Boolean(fast),
    sampleRate: diarizer.sampleRate,
    durationSeconds: round(totalSamples / SAMPLE_RATE),
    inferenceSeconds: Math.round((performance.now() - startedAt) / 100) / 10,
    processSeconds: Math.round(processSeconds * 100) / 100,
  }
  if (config.outputPath) {
    const temporary = `${config.outputPath}.tmp`
    fs.writeFileSync(temporary, JSON.stringify(result), 'utf8')
    fs.renameSync(temporary, config.outputPath)
  }
  finished = true
  emit({ type: 'done', ...result })
}

try {
  main()
} catch (error) {
  fail(error)
}
