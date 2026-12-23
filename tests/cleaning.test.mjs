import test from 'node:test'
import assert from 'node:assert/strict'
import {
  parseGlossary, applyGlossary, normalizeCueText, cleanTranscriptSegments,
} from '../lib/cleaning.js'

test('glossary parses term lists, comments and literal replacement rules', () => {
  const glossary = parseGlossary([
    '# 人名与领域词汇',
    'GitHub, VS Code；张三',
    '张珊=>张三',
    'wrong phrase => right phrase',
    'GitHub',
    '=>ignored',
    'same=>same',
  ].join('\n'))
  assert.deepEqual(glossary.terms, ['GitHub', 'VS Code', '张三'])
  assert.deepEqual(glossary.rules, [
    { from: '张珊', to: '张三' },
    { from: 'wrong phrase', to: 'right phrase' },
  ])
  assert.equal(glossary.count, 5)
})

test('glossary repairs literal errors and canonicalizes Latin term casing', () => {
  const glossary = parseGlossary('GitHub\n张珊=>张三\nJavaScript\nOpen AI=>OpenAI')
  const result = applyGlossary('张珊用 github 和 javascript 写了 Open AI 的代码。', glossary)
  assert.equal(result.text, '张三用 GitHub 和 JavaScript 写了 OpenAI 的代码。')
  assert.ok(result.replacements >= 4)
  assert.ok(result.matchedTerms >= 2)
})

test('cue cleanup removes spacing noise, repeated lines and speaker arrows', () => {
  assert.equal(normalizeCueText('  >> Hello   world .  '), 'Hello world.')
  assert.equal(normalizeCueText('你 好 ， 世 界'), '你好，世界')
  assert.equal(normalizeCueText('Same line\n same line\nNext line'), 'Same line Next line')
  assert.equal(normalizeCueText('\u200bＡ\u00a0Ｂ'), 'Ａ Ｂ')
})

test('noise-only captions are dropped while lyric lines are kept', () => {
  const cleaned = cleanTranscriptSegments([
    { start: 0, end: 2, text: '[Music]' },
    { start: 2, end: 4, text: '♪ We are the champions ♪' },
    { start: 4, end: 5, text: '(applause)' },
    { start: 5, end: 8, text: 'Real speech here.' },
  ])
  assert.deepEqual(cleaned.segments.map(segment => segment.text), [
    '♪ We are the champions ♪',
    'Real speech here.',
  ])
  assert.equal(cleaned.stats.removedNoise, 2)
})

test('rolling automatic VTT captions are reconstructed into continuous text', () => {
  const raw = [
    { start: 0.32, end: 18.79, text: '[Music]' },
    { start: 18.79, end: 18.8, text: 'We are safe' },
    { start: 18.8, end: 21.79, text: "We're no strangers to" },
    { start: 21.79, end: 21.8, text: "We're no strangers to" },
    { start: 21.8, end: 25.95, text: "We're no strangers to love. You know the rules and so do" },
    { start: 25.95, end: 25.96, text: 'love. You know the rules and so do' },
    { start: 25.96, end: 29.109, text: "love. You know the rules and so do I. I feel commitments from what I'm" },
    { start: 29.109, end: 29.119, text: "I. I feel commitments from what I'm" },
    { start: 29.119, end: 30.269, text: "I. I feel commitments from what I'm thinking" },
    { start: 30.269, end: 30.279, text: 'thinking' },
    { start: 30.279, end: 34.35, text: "thinking of. You wouldn't get this from any other" },
    { start: 34.35, end: 34.36, text: "of. You wouldn't get this from any other" },
    { start: 34.36, end: 39.549, text: "of. You wouldn't get this from any other guy. I just want to tell you how I'm" },
    { start: 39.549, end: 39.559, text: "guy. I just want to tell you how I'm" },
    { start: 39.559, end: 43.11, text: "guy. I just want to tell you how I'm feeling. Got to make you understand." },
  ]
  const cleaned = cleanTranscriptSegments(raw, { rolling: true, dropTiny: true, coalesce: true })
  assert.equal(cleaned.segments.length, 1)
  assert.equal(cleaned.segments[0].start, 18.8)
  assert.equal(cleaned.segments[0].end, 43.11)
  assert.equal(
    cleaned.segments[0].text,
    "We're no strangers to love. You know the rules and so do I. I feel commitments from what I'm thinking of. You wouldn't get this from any other guy. I just want to tell you how I'm feeling. Got to make you understand.",
  )
  assert.ok(cleaned.stats.droppedCues >= 5)
  assert.ok(cleaned.stats.removedNoise >= 1)
})

test('JSON3-style caption fragments coalesce until sentence punctuation', () => {
  const raw = [
    { start: 0, end: 3, text: "We're no strangers to" },
    { start: 3, end: 6, text: 'love. You know the rules' },
    { start: 6, end: 8, text: 'and so do I. I feel fine.' },
    { start: 8, end: 9, text: '[Music]' },
  ]
  const cleaned = cleanTranscriptSegments(raw, { coalesce: true })
  assert.equal(cleaned.segments.length, 1)
  assert.equal(
    cleaned.segments[0].text,
    "We're no strangers to love. You know the rules and so do I. I feel fine.",
  )
  assert.equal(cleaned.stats.coalesced, 2)
})

test('duplicate consecutive cues merge within a short gap and glossary applies', () => {
  const cleaned = cleanTranscriptSegments([
    { start: 1, end: 2.4, text: 'github is a tool.' },
    { start: 2.5, end: 3.8, text: 'GitHub is a tool.' },
    { start: 20, end: 21, text: 'github is a tool.' },
  ], { glossary: 'GitHub' })
  assert.equal(cleaned.segments.length, 2)
  assert.equal(cleaned.segments[0].text, 'GitHub is a tool.')
  assert.equal(cleaned.segments[0].end, 3.8)
  assert.equal(cleaned.segments[1].start, 20)
  assert.equal(cleaned.stats.deduped, 1)
  assert.ok(cleaned.stats.replacements >= 1)
})

test('non-rolling segments do not get merged across long sentence-ending pauses', () => {
  const cleaned = cleanTranscriptSegments([
    { start: 0, end: 2, text: 'First sentence.' },
    { start: 2.2, end: 4, text: 'Second sentence.' },
    { start: 8, end: 9.5, text: 'Last sentence.' },
  ], { coalesce: true })
  assert.deepEqual(cleaned.segments.map(segment => segment.text), [
    'First sentence.',
    'Second sentence.',
    'Last sentence.',
  ])
})
