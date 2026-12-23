import test from 'node:test'
import assert from 'node:assert/strict'
import { buildProofreadPrompt, parseProofreadResponse } from '../lib/ai_proofread.js'

const baseJob = {
  fileName: '访谈示例',
  language: 'zh',
  source: { kind: 'url', platform: 'bilibili', author: '示例作者' },
  options: { glossary: 'DeepSeek\n张珊=>张三' },
  diarization: { applied: true, speakerCount: 2 },
  cues: [
    { start: 0, end: 2, speaker: 1, text: '张珊说 deepseek。' },
    { start: 2, end: 4, speaker: 2, text: '真的吗？' },
  ],
}

test('proofreading prompt carries metadata, glossary and every cue as data', () => {
  const prompt = buildProofreadPrompt(baseJob, '把说话人 1 当主持人')
  assert.match(prompt.system, /Return exactly ONE JSON object/)
  assert.match(prompt.user, /Cue count: 2/)
  assert.match(prompt.user, /Has speaker labels: yes/)
  assert.match(prompt.user, /Existing speaker numbers: 1\.\.2/)
  assert.match(prompt.user, /Allowed speaker numbers for output: 1\.\.2/)
  assert.match(prompt.user, /DeepSeek/)
  assert.match(prompt.user, /把说话人 1 当主持人/)
  assert.match(prompt.user, /"i":0/)
  assert.match(prompt.user, /"speaker":2/)
  assert.equal(prompt.cueCount, 2)
  assert.equal(prompt.hasSpeakers, true)
})

test('proofreading prompt budgets new anonymous speakers for content-based review', () => {
  const cues = Array.from({ length: 12 }, (_, index) => ({
    start: index * 2, end: index * 2 + 1, speaker: index % 2 + 1, text: `第 ${index + 1} 句`,
  }))
  const prompt = buildProofreadPrompt({ ...baseJob, cues, diarization: { applied: true, speakerCount: 2 } })
  assert.equal(prompt.speakerCount, 2)
  assert.equal(prompt.maxSpeaker, 4)
  assert.match(prompt.user, /Allowed speaker numbers for output: 1\.\.4/)
  assert.match(prompt.user, /Speaker review: after correcting the text/)
  assert.match(prompt.system, /new anonymous numbers/)
})

test('proofreading parser accepts content-based extra speakers within the allowed budget', () => {
  const raw = JSON.stringify({
    cues: [{ i: 0, text: '甲', speaker: 1 }, { i: 1, text: '乙', speaker: 3 }],
    notes: [],
  })
  const parsed = parseProofreadResponse(raw, {
    cueCount: 2, hasSpeakers: true, speakerCount: 2, maxSpeaker: 4, originalChars: 2,
  })
  assert.equal(parsed.cues[1].speaker, 3)
  assert.throws(() => parseProofreadResponse(
    '{"cues":[{"i":0,"text":"甲","speaker":1},{"i":1,"text":"乙","speaker":5}]}',
    { cueCount: 2, hasSpeakers: true, speakerCount: 2, maxSpeaker: 4 },
  ), /说话人/)
})

test('proofreading parser accepts fenced JSON, reorders by index and keeps notes', () => {
  const parsed = parseProofreadResponse([
    '```json',
    '{"cues":[{"i":1,"text":"真的吗？","speaker":2},{"i":0,"text":"张三说 DeepSeek。","speaker":1}],"notes":["修正专名"]}',
    '```',
  ].join('\n'), { cueCount: 2, hasSpeakers: true, speakerCount: 2, originalChars: 20 })
  assert.deepEqual(parsed.cues, [
    { text: '张三说 DeepSeek。', speaker: 1 },
    { text: '真的吗？', speaker: 2 },
  ])
  assert.deepEqual(parsed.notes, ['修正专名'])
})

test('proofreading parser preserves a missing speaker and ignores speaker when input has none', () => {
  const parsed = parseProofreadResponse('{"cues":[{"i":0,"text":"只有一句。"}]}', {
    cueCount: 1, hasSpeakers: false, speakerCount: 0, originalChars: 6,
  })
  assert.equal(parsed.cues[0].speaker, null)
  assert.equal(parsed.cues[0].text, '只有一句。')
})

test('proofreading parser rejects missing, duplicate, invalid and destructive responses', () => {
  assert.throws(() => parseProofreadResponse('not json', { cueCount: 2 }), /JSON/)
  assert.throws(() => parseProofreadResponse('{"cues":[{"i":0,"text":"x"}]}', { cueCount: 2 }), /有 1 个句子|有 2 句|数量/)
  assert.throws(() => parseProofreadResponse('{"cues":[{"i":0,"text":"x"},{"i":0,"text":"y"}]}', { cueCount: 2 }), /重复/)
  assert.throws(() => parseProofreadResponse('{"cues":[{"i":0,"text":"x","speaker":9},{"i":1,"text":"y","speaker":1}]}', {
    cueCount: 2, hasSpeakers: true, speakerCount: 2,
  }), /说话人/)
  assert.throws(() => parseProofreadResponse('{"cues":[{"i":0,"text":""},{"i":1,"text":"y"}]}', { cueCount: 2 }), /空句子/)
  assert.throws(() => parseProofreadResponse('{"cues":[{"i":0,"text":"短"},{"i":1,"text":"短"}]}', {
    cueCount: 2, originalChars: 200,
  }), /长度/)
})
