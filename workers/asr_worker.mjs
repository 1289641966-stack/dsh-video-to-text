import {lengthOf,chunks} from '../lib/pcm.js'
/**
 * Isolated local speech recognizer.
 *
 * Usage: node asr_worker.mjs <config.json>
 * The Host writes the config and reads NDJSON progress from stdout plus the
 * final result file. Running inference in its own process keeps the DSH Host
 * event loop responsive while SenseVoice decodes CPU-heavy segments.
 */
import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'
import { performance } from 'node:perf_hooks'

const SAMPLE_RATE = 16000
const WINDOW = 512
let config
let finished = false

function emit(event) {
  process.stdout.write(`${JSON.stringify(event)}\n`)
}

function fail(error, code = 'ASR_FAILED') {
  if (finished) return
  finished = true
  emit({ type: 'error', code, message: error instanceof Error ? error.message : String(error) })
  // Native recognizers can keep the process alive; the parent also kills us on error.
  setImmediate(() => process.exit(1))
}

process.on('uncaughtException', error => fail(error))
process.on('unhandledRejection', error => fail(error))

function readConfig() {
  const configPath = process.argv[2]
  if (!configPath) throw new Error('Missing worker config path')
  return JSON.parse(fs.readFileSync(configPath, 'utf8'))
}

function sanitizeText(value) {
  return String(value || '').replace(/\s+/g, ' ').trim()
}

function main() {
  config = readConfig()
  const sherpa = createRequire(import.meta.url)(config.sherpaModule)
  const nativeConfig = {
    featConfig: { sampleRate: SAMPLE_RATE, featureDim: 80 },
    modelConfig: {
      senseVoice: {
        model: config.modelPath,
        language: config.language || 'auto',
        useInverseTextNormalization: 1,
      },
      tokens: config.tokensPath,
      numThreads: Math.max(1, Number(config.threads) || 4),
      provider: 'cpu',
      debug: 0,
    },
  }
  const recognizer = new sherpa.OfflineRecognizer(nativeConfig)
  const detector = new sherpa.Vad({
    sileroVad: {
      model: config.vadPath,
      threshold: Number(config.vadThreshold) || 0.5,
      minSilenceDuration: Number(config.minSilenceSeconds) || 0.5,
      minSpeechDuration: Number(config.minSpeechSeconds) || 0.25,
      maxSpeechDuration: Number(config.segmentSeconds) || 30,
      windowSize: 512,
    },
    sampleRate: SAMPLE_RATE,
    numThreads: Math.max(1, Number(config.threads) || 4),
    provider: 'cpu',
    debug: 0,
  }, Math.max(2, Number(config.segmentSeconds) || 30) + (Number(config.minSilenceSeconds) || 0.5) + 1)

  const totalSamples = lengthOf(config.pcmPath)
  const segments = []
  const completed=new Map((config.resume||[]).map(s=>[s.start,s]))
  const languageCounts = new Map()
  const startedAt = performance.now()
  let processed = 0
  let lastProgressAt = 0
  let frameBuffer = new Float32Array(WINDOW)
  let speechSeconds = 0

  const drain = () => {
    while (!detector.isEmpty()) {
      // `false` requests a copied buffer (Electron's V8 memory cage requires it).
      const segment = detector.front(false)
      const samples = segment.samples
      const startSample = Math.max(0, Number(segment.start) || 0)
      const start = startSample / SAMPLE_RATE
      const end = Math.min(totalSamples / SAMPLE_RATE, start + samples.length / SAMPLE_RATE)
      const saved=completed.get(Math.round(start*1000)/1000)
      if(saved&&saved.end===Math.round(Math.max(start+0.05,end)*1000)/1000){
        segments.push({...saved,index:segments.length})
        speechSeconds+=Math.max(0,end-start)
        if(saved.language)languageCounts.set(saved.language,(languageCounts.get(saved.language)||0)+saved.text.length)
        detector.pop()
        continue
      }
      const stream = recognizer.createStream()
      stream.acceptWaveform({ sampleRate: SAMPLE_RATE, samples })
      recognizer.decode(stream)
      const result = recognizer.getResult(stream)
      detector.pop()
      const text = sanitizeText(result && result.text)
      if (!text) continue
      const rawLanguage = typeof result.lang === 'string' ? result.lang.trim().toLowerCase() : ''
      const language = rawLanguage.replace(/[<|>]/g, '') || ''
      if (language) languageCounts.set(language, (languageCounts.get(language) || 0) + text.length)
      speechSeconds += Math.max(0, end - start)
      const record = {
        index: segments.length,
        start: Math.round(start * 1000) / 1000,
        end: Math.round(Math.max(start + 0.05, end) * 1000) / 1000,
        text,
        ...(language ? { language } : {}),
      }
      segments.push(record)
      emit({ type: 'segment', segment: record })
    }
  }

  const reportProgress = (force = false) => {
    const now = performance.now()
    if (!force && now - lastProgressAt < 200) return
    lastProgressAt = now
    const percent = totalSamples > 0 ? Math.min(100, processed / totalSamples * 100) : 100
    emit({
      type: 'progress',
      percent: Math.round(percent * 100) / 100,
      processedSamples: Math.min(processed, totalSamples),
      totalSamples,
      segments: segments.length,
    })
  }

  emit({ type: 'phase', phase: 'vad+decode', totalSamples })
  for(const raw of chunks(config.pcmPath,totalSamples))for (let offset = 0; offset < raw.length/2; offset += WINDOW) {
    const count = Math.min(WINDOW, raw.length/2 - offset)
    if (frameBuffer.length !== count) frameBuffer = new Float32Array(count)
    for (let i = 0; i < count; i += 1) {
      frameBuffer[i] = raw.readInt16LE((offset + i) * 2) / 32768
    }
    detector.acceptWaveform(count === WINDOW ? frameBuffer : frameBuffer.subarray(0, count))
    drain()
    processed += count
    reportProgress()
  }
  detector.flush()
  drain()
  reportProgress(true)
  if (!finished) {
    let language = ''
    let best = 0
    for (const [code, count] of languageCounts.entries()) {
      if (count > best) { best = count; language = code }
    }
    const result = {
      segments,
      language: language || (config.language && config.language !== 'auto' ? config.language : null),
      durationSeconds: Math.round(totalSamples / SAMPLE_RATE * 1000) / 1000,
      speechSeconds: Math.round(speechSeconds * 1000) / 1000,
      inferenceSeconds: Math.round((performance.now() - startedAt) / 100) / 10,
    }
    if (config.outputPath) {
      const tempPath = `${config.outputPath}.tmp`
      fs.writeFileSync(tempPath, JSON.stringify(result), 'utf8')
      fs.renameSync(tempPath, config.outputPath)
    }
    finished = true
    emit({ type: 'done', ...result })
  }
}

try {
  main()
} catch (error) {
  fail(error)
}
