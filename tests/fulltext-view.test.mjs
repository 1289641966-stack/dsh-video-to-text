import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import vm from 'node:vm'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const source = fs.readFileSync(path.join(root, 'client.js'), 'utf8')

function loadClientForTest() {
  let definition
  const sandbox = {
    window: {
      __ModuleLoader__: { load(value) { definition = value } },
      localStorage: { getItem() { return null }, removeItem() {} },
    },
    console, setTimeout, clearTimeout, setInterval, clearInterval,
  }
  // The factory returns only the DSH plugin surface. Add the two view helpers
  // to this in-memory copy so the actual renderer can be exercised in Node.
  const marker = '    return {\n      inject:'
  const injection = '    globalThis.__videoToTextView = { clipboardText, ResultView, STRINGS, CSS }\n'
  const index = source.lastIndexOf(marker)
  assert.ok(index > 0)
  const instrumented = source.slice(0, index) + injection + source.slice(index)
  vm.runInNewContext(instrumented, sandbox, { filename: 'client.js' })
  assert.ok(definition)
  const React = {
    createElement(type, props, ...children) {
      return { type, props: props || {}, children }
    },
    Fragment: Symbol('Fragment'),
    useState(initial) { return [initial, () => {}] },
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
  return { ...sandbox.__videoToTextView, plugin }
}

const { clipboardText, ResultView, STRINGS, CSS } = loadClientForTest()
const t = key => STRINGS.zh[key] ?? key
const viewProps = {
  t, lang: 'zh', tab: 'all', copyState: null, onCopy() {}, onTab() {},
  tabRefs: { current: [] }, onTabKeyDown() {}, onNew() {}, onAiCorrect() {}, onAiRevert() {},
  aiModelCatalog: { models: [] }, aiModel: '', onAiModelChange() {},
  confirmDeleteId: null, onAskDelete() {}, onCancelDelete() {}, onConfirmDelete() {}, deletingId: null,
}

function makeJob(paragraphs, diarization = { applied: true, speakerCount: 2 }) {
  return {
    id: '0123456789abcdef', fileName: '示例.mp4', status: 'completed',
    options: {}, stats: {}, warnings: [], ocr: { enabled: false, blocks: [] },
    cues: paragraphs, paragraphs, diarization,
  }
}

function nodes(value, result = []) {
  if (Array.isArray(value)) {
    for (const item of value) nodes(item, result)
  } else if (value && typeof value === 'object' && value.type) {
    result.push(value)
    for (const child of value.children || []) nodes(child, result)
  }
  return result
}

function textOf(node) {
  if (node === null || node === undefined || typeof node === 'boolean') return ''
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  if (Array.isArray(node)) return node.map(textOf).join('')
  return (node.children || []).map(textOf).join('')
}

function hasClass(node, name) {
  return String(node.props.className || '').split(/\s+/).includes(name)
}

function speakerTone(node) {
  const tone = String(node.props.className || '').split(/\s+/).find(name => name.startsWith('vt-speaker-tone-'))
  return tone ? Number(tone.slice('vt-speaker-tone-'.length)) : null
}

test('full transcript uses a speaker column and no timestamps for multiple speakers', () => {
  const job = makeJob([
    { start: 1, end: 3, speaker: 1, text: '你好，欢迎收听。' },
    { start: 4, end: 6, speaker: 2, text: '谢谢。' },
  ])
  const result = ResultView({ ...viewProps, job })
  const paragraphs = nodes(result).filter(node => hasClass(node, 'vt-paragraph'))
  assert.equal(paragraphs.length, 2)
  for (const paragraph of paragraphs) assert.ok(hasClass(paragraph, 'has-speaker'))
  assert.equal(textOf(paragraphs[0]), 'speaker 1你好，欢迎收听。')
  assert.equal(textOf(paragraphs[1]), 'speaker 2谢谢。')
  assert.doesNotMatch(textOf(result), /00:0[16]/)
  assert.match(textOf(result), /对话记录 · 2/)
  assert.equal(nodes(result).some(node => hasClass(node, 'vt-paragraph-time')), false)
})

test('single-speaker result looks like a plain cleaned transcript', () => {
  const job = makeJob([
    { start: 1, end: 3, speaker: 1, text: '第一段。' },
    { start: 4, end: 6, speaker: 1, text: '第二段。' },
  ], { applied: true, speakerCount: 1 })
  const result = ResultView({ ...viewProps, job })
  const paragraphs = nodes(result).filter(node => hasClass(node, 'vt-paragraph'))
  assert.equal(paragraphs.length, 2)
  assert.ok(paragraphs.every(paragraph => !hasClass(paragraph, 'has-speaker')))
  assert.equal(nodes(result).some(node => hasClass(node, 'vt-paragraph-speaker')), false)
  assert.equal(textOf(paragraphs[0]), '第一段。')
  assert.equal(textOf(paragraphs[1]), '第二段。')
  assert.match(textOf(result), /语音文稿 · 2/)
  assert.doesNotMatch(textOf(result), /对话记录 · 2/)
  assert.doesNotMatch(textOf(result), /00:0[16]/)
})

test('copying text mirrors the full view without times and hides a lone speaker', () => {
  const multi = makeJob([
    { start: 1, end: 3, speaker: 1, text: '你好。' },
    { start: 4, end: 6, speaker: 2, text: '谢谢。' },
  ])
  assert.equal(clipboardText(multi, t, 'speech', 'zh'), 'speaker 1: 你好。\nspeaker 2: 谢谢。')
  assert.match(clipboardText(multi, t, 'all', 'zh'), /^示例\n\n【对话记录】\nspeaker 1: 你好。\nspeaker 2: 谢谢。\n\n【画面文字】/)

  const single = makeJob([
    { start: 1, end: 3, speaker: 1, text: '第一段。' },
    { start: 4, end: 6, speaker: 1, text: '第二段。' },
  ], { applied: true, speakerCount: 1 })
  assert.equal(clipboardText(single, t, 'speech', 'zh'), '第一段。\n第二段。')
  assert.match(clipboardText(single, t, 'all', 'zh'), /^示例\n\n【语音文稿】\n第一段。\n第二段。\n\n【画面文字】/)
})

test('speaker column and clipboard both use the speaker label in English', () => {
  const job = makeJob([
    { start: 1, end: 3, speaker: 1, text: 'Hello.' },
    { start: 4, end: 6, speaker: 2, text: 'Hi.' },
  ])
  assert.equal(STRINGS.zh.speakerLabel, 'speaker {n}')
  assert.equal(STRINGS.en.speakerLabel, 'speaker {n}')
  assert.equal(clipboardText(job, key => STRINGS.en[key] ?? key, 'speech', 'en'), 'speaker 1: Hello.\nspeaker 2: Hi.')
})

test('each speaker keeps a stable color tone in every transcript label', () => {
  const items = [
    { start: 1, end: 3, speaker: 1, text: '第一句。' },
    { start: 4, end: 6, speaker: 2, text: '第二句。' },
    { start: 7, end: 9, speaker: 3, text: '第三句。' },
    { start: 10, end: 12, speaker: 1, text: '第四句。' },
    { start: 13, end: 15, speaker: 9, text: '第五句。' },
  ]
  const job = makeJob(items, { applied: true, speakerCount: 8 })
  const fullLabels = nodes(ResultView({ ...viewProps, job, tab: 'all' }))
    .filter(node => hasClass(node, 'vt-paragraph-speaker'))
  assert.deepEqual(fullLabels.map(speakerTone), [1, 2, 3, 1, 1])

  const legacyTimeline = ResultView({ ...viewProps, job, tab: 'timeline' })
  const legacyLabels = nodes(legacyTimeline).filter(node => hasClass(node, 'vt-paragraph-speaker'))
  assert.deepEqual(legacyLabels.map(speakerTone), [1, 2, 3, 1, 1])
  assert.equal(textOf(legacyTimeline), textOf(ResultView({ ...viewProps, job, tab: 'all' })))
})

test('speaker labels use eight distinct, readable solid box colors', () => {
  const palette = [...CSS.matchAll(/\.vt-root \.vt-speaker-tone-(\d+) \{ --vt-speaker-bg:(#[0-9a-f]{6}); --vt-speaker-fg:(#[0-9a-f]{6}); \}/g)]
  assert.deepEqual(palette.map(match => Number(match[1])), [1, 2, 3, 4, 5, 6, 7, 8])
  assert.equal(new Set(palette.map(match => match[2])).size, 8)
  const luminance = color => {
    const channels = color.slice(1).match(/../g).map(hex => parseInt(hex, 16) / 255)
      .map(value => value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4)
    return 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2]
  }
  for (const [, , background, foreground] of palette) {
    const contrast = (Math.max(luminance(background), luminance(foreground)) + 0.05) /
      (Math.min(luminance(background), luminance(foreground)) + 0.05)
    assert.ok(contrast >= 4.5, `${background} with ${foreground} has contrast ${contrast.toFixed(2)}`)
  }

  const rule = CSS.split('\n').find(line => line.startsWith('.vt-paragraph-speaker {'))
  assert.ok(rule, 'missing style for .vt-paragraph-speaker')
  assert.match(rule, /background:var\(--vt-speaker-bg\)/)
  assert.match(rule, /color:var\(--vt-speaker-fg\)/)
  assert.match(rule, /border:1px solid var\(--vt-speaker-bg\)/)
  assert.doesNotMatch(rule, /filter:|hue-rotate/)
})

test('transcript views contain no timeline tab or per-item times', () => {
  const job = makeJob([
    { start: 1, end: 3, speaker: 1, text: '第一句。' },
    { start: 4, end: 6, speaker: 2, text: '第二句。' },
  ])
  job.ocr = { enabled: true, blocks: [{ start: 7, end: 9, text: '画面中的文字' }] }
  for (const tab of ['all', 'ocr', 'timeline']) {
    const result = ResultView({ ...viewProps, job, tab })
    const text = textOf(result)
    assert.doesNotMatch(text, /\b00:0[1-9]\b/)
    assert.doesNotMatch(text, /逐句时间轴|Timeline/)
    assert.equal(nodes(result).filter(node => hasClass(node, 'vt-cue-time') || hasClass(node, 'vt-ocr-time')).length, 0)
  }
  assert.match(textOf(ResultView({ ...viewProps, job, tab: 'all' })), /画面中的文字/)
})
