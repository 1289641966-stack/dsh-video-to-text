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
  const injection = '    globalThis.__videoToTextView = { clipboardText, transcriptMeta, ResultView, RunningView, HistoryPanel, STRINGS, CSS }\n'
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

const { clipboardText, transcriptMeta, ResultView, RunningView, HistoryPanel, STRINGS, CSS } = loadClientForTest()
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

test('each speaker keeps a stable color tone in the full transcript and timeline', () => {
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

  const timelineLabels = nodes(ResultView({ ...viewProps, job, tab: 'timeline' }))
    .filter(node => hasClass(node, 'vt-speaker-label'))
  assert.deepEqual(timelineLabels.map(speakerTone), [1, 2, 3, 1, 1])
})

test('speaker labels use eight widely separated, readable solid box colors', () => {
  const palette = [...CSS.matchAll(/\.vt-root \.vt-speaker-tone-(\d+) \{ --vt-speaker-bg:(#[0-9a-f]{6}); --vt-speaker-fg:(#[0-9a-f]{6}); \}/g)]
    .map(([, number, background, foreground]) => ({ number: Number(number), background, foreground }))
  assert.deepEqual(palette.map(entry => entry.number), [1, 2, 3, 4, 5, 6, 7, 8])
  assert.deepEqual(palette.map(entry => entry.background), [
    '#0072b2', '#e69f00', '#009e73', '#cc79a7', '#d55e00', '#56b4e9', '#f0e442', '#111111',
  ])
  const luminance = color => {
    const channels = color.slice(1).match(/../g).map(hex => parseInt(hex, 16) / 255)
      .map(value => value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4)
    return 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2]
  }
  for (const { background, foreground } of palette) {
    const contrast = (Math.max(luminance(background), luminance(foreground)) + 0.05) /
      (Math.min(luminance(background), luminance(foreground)) + 0.05)
    assert.ok(contrast >= 4.5, `${background} with ${foreground} has contrast ${contrast.toFixed(2)}`)
  }

  // OKLab distances keep neighboring tone numbers visibly apart, including the
  // first four speakers that appear most often in a conversation.
  const lab = color => {
    const [r, g, b] = color.slice(1).match(/../g).map(hex => {
      const value = parseInt(hex, 16) / 255
      return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4
    })
    const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b)
    const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b)
    const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b)
    return [
      0.2104542553 * l + 0.7936177850 * m - 0.0040720468 * s,
      1.9779984951 * l - 2.4285922050 * m + 0.4505937099 * s,
      0.0259040371 * l + 0.7827717662 * m - 0.8086757660 * s,
    ]
  }
  const distance = (left, right) => Math.hypot(...lab(left).map((value, index) => value - lab(right)[index])) * 100
  for (let i = 0; i < palette.length; i += 1) {
    for (let j = i + 1; j < palette.length; j += 1) {
      const delta = distance(palette[i].background, palette[j].background)
      assert.ok(delta >= 15, `tones ${i + 1} and ${j + 1} are too close: OKLab distance ${delta.toFixed(1)}`)
    }
  }

  for (const selector of ['.vt-paragraph-speaker', '.vt-speaker-label']) {
    const rule = CSS.split('\n').find(line => line.startsWith(`${selector} {`))
    assert.ok(rule, `missing style for ${selector}`)
    assert.match(rule, /background:var\(--vt-speaker-bg\)/)
    assert.match(rule, /color:var\(--vt-speaker-fg\)/)
    assert.doesNotMatch(rule, /filter:|hue-rotate/)
  }
  const paragraphRule = CSS.split('\n').find(line => line.startsWith('.vt-paragraph-speaker {'))
  assert.match(paragraphRule, /border:1px solid var\(--vt-speaker-bg\)/)
})

test('timeline keeps cue timestamps and speaker tags; the full speech transcript stays time-free', () => {
  const job = makeJob([
    { start: 1, end: 3, speaker: 1, text: '第一句。' },
    { start: 4, end: 6, speaker: 2, text: '第二句。' },
  ])
  job.ocr = { enabled: true, blocks: [{ start: 7, end: 9, text: '画面中的文字' }] }
  const timeline = ResultView({ ...viewProps, job, tab: 'timeline' })
  assert.match(textOf(timeline), /00:01 – 00:03/)
  assert.match(textOf(timeline), /00:04 – 00:06/)
  assert.match(textOf(timeline), /speaker 1: 第一句。/)
  assert.match(textOf(timeline), /speaker 2: 第二句。/)
  assert.equal(nodes(timeline).filter(node => hasClass(node, 'vt-cue-time')).length, 2)

  const ocr = textOf(ResultView({ ...viewProps, job, tab: 'ocr' }))
  assert.match(ocr, /00:07 – 00:09/)
  assert.match(ocr, /画面中的文字/)

  const all = textOf(ResultView({ ...viewProps, job, tab: 'all' }))
  assert.match(all, /画面中的文字/)
  assert.match(all, /00:07 – 00:09/)
  assert.doesNotMatch(all, /00:01 – 00:03|00:04 – 00:06/)
})

test('running transcription progress still shows each recognized segment offset', () => {
  const job = {
    fileName: '进行中.mp4', status: 'processing', options: {}, stats: {},
    progress: { stage: 'asr', percent: 42, processedSeconds: 10, durationSeconds: 30 },
    segments: [{ index: 0, start: 65, text: '正在转写的片段' }],
  }
  const view = RunningView({ job, t, cancelling: false, cancelError: null, onCancel() {} })
  assert.deepEqual(nodes(view).filter(node => hasClass(node, 'vt-partial-time')).map(textOf), ['01:05'])
  assert.match(textOf(view), /正在转写的片段/)
})

test('history records and transcript picker metadata hide wall-clock dates', () => {
  const job = {
    ...makeJob([
      { start: 1, end: 3, speaker: 1, text: '第一句。' },
      { start: 4, end: 6, speaker: 2, text: '第二句。' },
    ]),
    createdAt: '2026-12-24T08:29:00.000Z',
    completedAt: '2026-12-24T08:31:00.000Z',
    updatedAt: '2026-12-24T08:31:00.000Z',
    media: { duration: 65 },
    stats: { speechCues: 2, ocrBlocks: 0 },
  }
  const first = new Intl.DateTimeFormat('zh-CN', {
    month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false,
  }).format(new Date(job.updatedAt))
  const historyText = textOf(HistoryPanel({
    jobs: [job], currentId: null, t, confirmDeleteId: null,
    onSelect() {}, onNew() {}, onAskDelete() {}, onCancelDelete() {}, onConfirmDelete() {},
    deletingId: null, busy: false, busyMessage: '', locked: false,
  }))
  assert.match(historyText, /示例\.mp4/)
  assert.match(historyText, /语音 2 句/)
  assert.equal(historyText.includes(first), false, `history still shows wall-clock time: ${first}`)
  assert.doesNotMatch(historyText, /2026|12月|16:29|16:31/)

  const meta = transcriptMeta(job, t)
  assert.ok(meta.includes(STRINGS.zh['status.completed']))
  assert.ok(meta.some(item => item.includes('01:05'))) // media duration is not a wall-clock date
  assert.doesNotMatch(meta.join(' '), /创建于|完成于|2026|12月|16:29|16:31/)
})

test('offline illustrated transcript keeps speaker text, timestamps and real frame indices', () => {
  const code = source.slice(source.indexOf('function illustratedHtml('),source.indexOf('function IllustratedReport('))
  const build = vm.runInNewContext(code+'\nillustratedHtml',{formatClock:t=>'time-'+t})
  const job = {fileName:'<video>',cues:[{start:3,speaker:1,text:'intro'},{start:10,text:'<end>'}]}
  const frames = [{time:1,jpeg:'YWJj'},{time:6,jpeg:'ZGVm'}]
  const html=build(job,frames,{vision:true,model:'demo',items:[{id:2,title:'chart',caption:'<script>bad</script>'}]})
  assert.ok(html.includes('说话人 1'))
  assert.ok(html.includes('base64,ZGVm')&&!html.includes('base64,YWJj'))
  assert.ok(!html.includes('<script>'))
  assert.ok(html.indexOf('intro')<html.indexOf('time-6')&&html.indexOf('time-6')<html.indexOf('&lt;end&gt;'))
  assert.equal(build(job,frames).match(/<img /g).length,2)
})
