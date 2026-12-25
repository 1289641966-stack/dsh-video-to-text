import test from 'node:test'
import assert from 'node:assert/strict'
import {
  addProofreadUsage, buildProofreadPrompt, mergeProofreadResults, parseProofreadResponse,
  runProofreadChunks, splitProofreadCues,
  PROOFREAD_IDLE_TIMEOUT_MS, proofreadTimeoutBudgetMs,
} from '../lib/ai_proofread.js'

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

test('proofreading parser keeps the original sentence when the model empties it', () => {
  const parsed = parseProofreadResponse(JSON.stringify({
    cues: [{ i: 0, text: '好的！' }, { i: 1, text: '   ' }],
    notes: [],
  }), {
    cueCount: 2, originalChars: 4, originalTexts: ['好的', 'A。'],
  })
  assert.deepEqual(parsed.cues, [{ text: '好的！', speaker: null }, { text: 'A。', speaker: null }])
  assert.deepEqual(parsed.notes, ['已保留 1 句被模型清空的原文。'])
  assert.throws(() => parseProofreadResponse('{"cues":[{"i":0}]}', {
    cueCount: 1, originalTexts: ['A。'],
  }), /空句子/)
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

test('proofreading splits by both cue count and text budget without losing order', () => {
  const cues = Array.from({ length: 498 }, (_, index) => ({
    start: index, end: index + 1, speaker: index % 2 + 1, text: `旧句子 ${index} 的正文。`,
  }))
  const chunks = splitProofreadCues(cues)
  assert.equal(chunks.reduce((total, chunk) => total + chunk.length, 0), cues.length)
  assert.ok(chunks.every(chunk => chunk.length <= 80))
  assert.ok(chunks.every(chunk => chunk.reduce((sum, cue) => sum + cue.text.length, 0) <= 5000))
  assert.equal(chunks.flat()[0], cues[0])
  assert.equal(chunks.flat().at(-1), cues.at(-1))

  const byChars = splitProofreadCues(cues.slice(0, 3).map((cue, index) => ({ ...cue, text: String(index).repeat(10) })), {
    maxCues: 99, maxChars: 25,
  })
  assert.deepEqual(byChars.map(chunk => chunk.length), [2, 1])
})

test('chunked speaker review only permits existing anonymous numbers', () => {
  const prompt = buildProofreadPrompt(
    { ...baseJob, cues: [baseJob.cues[0]] },
    '',
    { hasSpeakers: true, speakerCount: 2, allowNewSpeakers: false, multiPart: true },
  )
  assert.equal(prompt.maxSpeaker, 2)
  assert.equal(prompt.allowNewSpeakers, false)
  assert.match(prompt.system, /existing numbers 1\.\.N only/)
  assert.doesNotMatch(prompt.system, /new anonymous numbers/)
  assert.match(prompt.user, /Do not introduce new speaker numbers in this request/)
  assert.match(prompt.user, /Multi-part review/)
})

test('long proofreading runs bounded batches and merges every corrected cue', async () => {
  const cues = Array.from({ length: 498 }, (_, index) => ({
    start: index, end: index + 1, speaker: index % 2 + 1,
    text: `旧句子 ${index} 的内容用于验证长文稿会自动分段校对。`,
  }))
  const job = { ...baseJob, cues, diarization: { applied: true, speakerCount: 2 } }
  const prompts = []
  let offset = 0
  const result = await runProofreadChunks(job, '', async prompt => {
    prompts.push(prompt)
    const corrected = Array.from({ length: prompt.cueCount }, (_, index) => {
      const cue = cues[offset + index]
      return { i: index, text: cue.text.replace('旧', '新'), speaker: cue.speaker }
    })
    offset += prompt.cueCount
    const parsed = parseProofreadResponse(JSON.stringify({ cues: corrected, notes: ['统一说明'] }), prompt)
    return {
      parsed,
      usage: { inputTokens: 10, outputTokens: 20, cacheReadTokens: 0, cacheWriteTokens: 0, totalTokens: 30 },
    }
  })

  assert.equal(prompts.length, 7)
  assert.ok(prompts.every(prompt => prompt.cueCount <= 80))
  assert.ok(prompts.every(prompt => prompt.originalChars <= 5000))
  assert.ok(prompts.every(prompt => prompt.maxSpeaker === 2 && prompt.allowNewSpeakers === false))
  assert.ok(prompts.every(prompt => /Multi-part review/.test(prompt.user)))
  assert.equal(result.parsed.cues.length, 498)
  assert.equal(result.parsed.cues[0].text, cues[0].text.replace('旧', '新'))
  assert.equal(result.parsed.cues[80].text, cues[80].text.replace('旧', '新'))
  assert.deepEqual(result.parsed.notes, ['统一说明'])
  assert.deepEqual(result.usage, {
    inputTokens: 70, outputTokens: 140, cacheReadTokens: 0, cacheWriteTokens: 0, totalTokens: 210,
  })
})

test('a max-tokens batch is retried in halves and usage is accumulated', async () => {
  const cues = Array.from({ length: 4 }, (_, index) => ({
    start: index, end: index + 1, speaker: index % 2 + 1, text: `这是第 ${index + 1} 个原始句子。`,
  }))
  const job = { ...baseJob, cues, diarization: { applied: true, speakerCount: 2 } }
  const prompts = []
  let successOffset = 0
  const result = await runProofreadChunks(job, '', async prompt => {
    prompts.push(prompt)
    if (prompt.cueCount > 2) {
      const error = new Error('模型输出达到长度上限，校对结果不完整。')
      error.code = 'AI_OUTPUT_TRUNCATED'
      error.usage = { inputTokens: 3, outputTokens: 5, totalTokens: 8 }
      throw error
    }
    const corrected = cues.slice(successOffset, successOffset + prompt.cueCount).map((cue, index) => ({
      i: index, text: cue.text.replace('原始', '修订'), speaker: cue.speaker,
    }))
    successOffset += prompt.cueCount
    return {
      parsed: parseProofreadResponse(JSON.stringify({ cues: corrected, notes: ['同一条说明'] }), prompt),
      usage: { inputTokens: 10, outputTokens: 20, totalTokens: 30 },
    }
  }, { maxCues: 4, maxChars: 10000 })

  assert.deepEqual(prompts.map(prompt => prompt.cueCount), [4, 2, 2])
  assert.equal(prompts[0].allowNewSpeakers, true)
  assert.ok(prompts.slice(1).every(prompt => prompt.allowNewSpeakers === false))
  assert.ok(prompts.slice(1).every(prompt => /Multi-part review/.test(prompt.user)))
  assert.deepEqual(result.parsed.cues.map(cue => cue.text), cues.map(cue => cue.text.replace('原始', '修订')))
  assert.deepEqual(result.parsed.notes, ['同一条说明'])
  assert.deepEqual(result.usage, { inputTokens: 23, outputTokens: 45, totalTokens: 68 })
})

test('non-truncation errors are not retried and a single cue truncation keeps its code', async () => {
  const cues = [{ start: 0, end: 1, speaker: 1, text: '只有一句需要校对。' }]
  const job = { ...baseJob, cues }
  let calls = 0
  await assert.rejects(runProofreadChunks(job, '', async () => {
    calls += 1
    const error = new Error('模型返回的 JSON 无法解析。')
    error.code = 'AI_OUTPUT_INVALID'
    throw error
  }), /JSON/)
  assert.equal(calls, 1)
  await assert.rejects(runProofreadChunks(job, '', async () => {
    const error = new Error('模型输出达到长度上限。')
    error.code = 'AI_OUTPUT_TRUNCATED'
    throw error
  }), error => error.code === 'AI_OUTPUT_TRUNCATED')
})

test('usage accumulation and note merging keep totals and remove duplicates', () => {
  assert.deepEqual(addProofreadUsage(
    { inputTokens: 5, outputTokens: 7, totalTokens: 12 },
    { inputTokens: 2, outputTokens: 3, cacheReadTokens: 1, totalTokens: 6 },
  ), { inputTokens: 7, outputTokens: 10, totalTokens: 18, cacheReadTokens: 1 })
  assert.equal(addProofreadUsage(null, null), null)
  const merged = mergeProofreadResults([
    { cues: [{ text: 'a', speaker: 1 }], notes: ['说明', '另一条'], chars: 1 },
    { cues: [{ text: 'b', speaker: 2 }], notes: ['说明'], chars: 1 },
  ])
  assert.deepEqual(merged, { cues: [{ text: 'a', speaker: 1 }, { text: 'b', speaker: 2 }], notes: ['说明', '另一条'], chars: 2 })
})

test('proofreading timeout budgets give slow reasoning room while staying bounded', () => {
  // A 221-cue transcript is split into three batches. The former fixed
  // nine-minute ceiling could abort it while the model was still working.
  assert.equal(proofreadTimeoutBudgetMs(3), 24 * 60 * 1000)
  assert.equal(proofreadTimeoutBudgetMs(5), 40 * 60 * 1000)
  assert.equal(proofreadTimeoutBudgetMs(20), 60 * 60 * 1000)
  assert.equal(PROOFREAD_IDLE_TIMEOUT_MS, 5 * 60 * 1000)
  assert.ok(PROOFREAD_IDLE_TIMEOUT_MS > 3 * 60 * 1000)
})

import { illustrate, parseHighlights, contextFor } from '../lib/illustrated.js'

test('illustration requires opt-in and image capability, attaches only selected job frames', async () => {
  const frames = [{time:3,jpeg:'YWJj'},{time:50,jpeg:'ZGVm'}]
  const job = {cues:[{start:2,end:4,text:'near'},{start:22,end:23,text:'far'}],ocr:{blocks:[{start:51,text:'chart'}]}}
  assert.deepEqual(contextFor(job,3),{speech:'near',ocr:''})
  const signal = new AbortController().signal
  let enabled = false, stored = 0, sent
  const attachments = {saveImages:async inputs=>{
    stored++
    assert.equal(inputs[1].data.toString(),'def')
    return inputs.map((x,i)=>({ attachmentId:String(i),mediaType:x.mediaType }))
  }}
  const llm = {
    resolveModelInfo:async()=>({inputModalities:enabled?['text','image']:['text']}),
    async *stream(options) {
      sent=options.messages[0].content
      yield {type:'text-delta',text:'[{"id":2,"title":"图表","caption":"要点"}]'}
    },
  }
  const ctx = {get:name=>({llm,attachments})[name]}
  const run = choice=>illustrate(ctx,job,frames,{provider:'test',model:'demo',vision:true,...choice},signal,(o,fn)=>fn(o))
  await assert.rejects(run({}),/确认/)
  await assert.rejects(run({confirmed:true}),/图片输入/)
  assert.equal(stored,0)
  const text=await run({confirmed:true,vision:false})
  assert.equal(stored,0)
  assert.equal(text.vision,false)
  assert.equal(sent.length,1)
  assert.ok(!sent[0].text.includes('far'))
  enabled=true
  const report=await run({confirmed:true})
  assert.equal(report.items[0].id,2)
  assert.deepEqual(sent.filter(x=>x.type==='image').map(x=>x.attachment.attachmentId),['0','1'])
})

test('illustrations reject invalid or duplicated screenshot references', () => {
  const row = {id:1,title:'one',caption:'text'}
  for(const bad of [[],[row,row],[{...row,id:2}],[{...row,id:0}],[{...row,caption:''}]]){
    assert.throws(()=>parseHighlights(JSON.stringify(bad),1))
  }
  assert.deepEqual(parseHighlights(JSON.stringify([{...row,id:2},row]),2).map(x=>x.id),[1,2])
})
