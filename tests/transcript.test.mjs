import test from 'node:test'
import assert from 'node:assert/strict'
import {
  formatClock, formatSrtTime, splitSegmentIntoCues, buildCues, joinFragments,
  buildParagraphs, joinParagraphs, buildExports, exportFilename,
} from '../lib/transcript.js'

test('clock and SRT timestamps stay stable across hour boundaries', () => {
  assert.equal(formatClock(0), '00:00')
  assert.equal(formatClock(75.9), '01:15')
  assert.equal(formatClock(3723.5), '01:02:03')
  assert.equal(formatSrtTime(0), '00:00:00,000')
  assert.equal(formatSrtTime(3723.456), '01:02:03,456')
})

test('sentence splitting keeps punctuation and apportions time by text length', () => {
  const cues = splitSegmentIntoCues('第一句话。第二句话更长一些！', 2, 10)
  assert.equal(cues.length, 2)
  assert.equal(cues[0].text, '第一句话。')
  assert.equal(cues[1].text, '第二句话更长一些！')
  assert.equal(cues[0].start, 2)
  assert.equal(cues.at(-1).end, 10)
  assert.ok(cues[0].end < cues[1].end)
  assert.ok(cues[0].end > cues[0].start)
})

test('long unpunctuated text is split without exceeding the cue limit', () => {
  const text = '这是一个没有标点的很长句子'.repeat(15)
  const cues = splitSegmentIntoCues(text, 0, 30, { maxChars: 24 })
  assert.ok(cues.length >= 6)
  assert.ok(cues.every(cue => cue.text.length <= 30))
  assert.ok(cues.every(cue => cue.end > cue.start))
  assert.equal(cues[0].start, 0)
  assert.equal(cues.at(-1).end, 30)
})

test('Latin sentences split at full stops and keep joining spaces', () => {
  const cues = splitSegmentIntoCues('Hello world. This is a second sentence!', 0, 6)
  assert.deepEqual(cues.map(cue => cue.text), ['Hello world.', 'This is a second sentence!'])
  assert.equal(joinFragments('Hello', 'world'), 'Hello world')
  assert.equal(joinFragments('你好', '世界'), '你好世界')
  assert.equal(joinFragments('end.', 'Next'), 'end. Next')
})

test('paragraphs group nearby cues and break on pauses or size', () => {
  const cues = buildCues([
    { start: 0, end: 2, text: '第一句。第二句。' },
    { start: 2.4, end: 4, text: '第三句。' },
    { start: 9, end: 11, text: '停顿之后的句子。' },
  ])
  const paragraphs = buildParagraphs(cues, { maxGap: 1.5, maxChars: 360 })
  assert.equal(paragraphs.length, 2)
  assert.match(paragraphs[0].text, /第一句。第二句。第三句。/)
  assert.equal(paragraphs[1].text, '停顿之后的句子。')
  assert.match(joinParagraphs(paragraphs), /\n\n/)
})

test('exports include both speech and OCR and produce valid SRT', () => {
  const job = {
    fileName: '课程 第 1 讲.mp4',
    fileSize: 123456,
    media: { duration: 125, width: 1920, height: 1080 },
    language: 'zh',
    segments: [
      { start: 1, end: 4.2, text: '欢迎来到这节课。' },
      { start: 5, end: 9, text: 'This is a test.' },
    ],
    cues: [
      { start: 1, end: 4.2, text: '欢迎来到这节课。' },
      { start: 5, end: 9, text: 'This is a test.' },
    ],
    paragraphs: [
      { start: 1, end: 4.2, text: '欢迎来到这节课。' },
      { start: 5, end: 9, text: 'This is a test.' },
    ],
    text: '欢迎来到这节课。\n\nThis is a test.',
    ocr: {
      enabled: true,
      blocks: [
        { start: 0, end: 6, text: '第一章\n视频转文字' },
        { start: 7, end: 12, text: '<示例> 画面文字' },
      ],
    },
    warnings: [{ code: 'NO_AUDIO', message: '示例提示' }],
    completedAt: '2026-12-23T08:00:00.000Z',
  }
  const out = buildExports(job)
  assert.match(out.markdown, /# 课程 第 1 讲/)
  assert.match(out.markdown, /## 语音文稿/)
  assert.match(out.markdown, /## 画面文字/)
  assert.match(out.markdown, /欢迎来到这节课。/)
  assert.match(out.markdown, /第一章\n视频转文字/)
  assert.match(out.markdown, /这个文件没有音轨/)
  assert.match(out.text, /【语音文稿】/)
  assert.match(out.text, /画面文字/)
  assert.match(out.srt, /1\n00:00:01,000 --> 00:00:04,200\n欢迎来到这节课。/)
  assert.ok(out.srt.includes('2\n00:00:05,000 --> 00:00:09,000\nThis is a test.'))
  const parsed = JSON.parse(out.json)
  assert.equal(parsed.speech.cues.length, 2)
  assert.equal(parsed.ocr.blocks.length, 2)
  assert.equal(exportFilename(job, 'md'), '课程 第 1 讲-转写.md')

  const english = buildExports(job, { lang: 'en' })
  assert.match(english.markdown, /## Speech transcript/)
  assert.match(english.markdown, /## On-screen text/)
  assert.match(english.markdown, /- Duration: 02:05/)
  assert.match(english.markdown, /- Generated: /)
  assert.match(english.text, /\[Speech transcript\]/)
  assert.doesNotMatch(english.markdown, /## 语音文稿|## 画面文字|视频时长：/)
  assert.equal(exportFilename(job, 'md', 'en'), '课程 第 1 讲-transcript.md')
})

test('OCR-only export produces a subtitle track from visual text blocks', () => {
  const out = buildExports({
    fileName: 'silent.mp4', fileSize: 1,
    paragraphs: [], cues: [], segments: [],
    ocr: { enabled: true, blocks: [{ start: 0, end: 4, text: '封面文字' }] },
    warnings: [],
  })
  assert.match(out.srt, /00:00:00,000 --> 00:00:04,000\n封面文字/)
  assert.match(out.markdown, /未识别到语音内容/)
  assert.match(out.markdown, /封面文字/)
  assert.doesNotMatch(out.markdown, /00:00|###/)
  assert.match(out.text, /封面文字/)
  assert.doesNotMatch(out.text, /\[00:00|00:04/)
  assert.equal(JSON.parse(out.json).ocr.blocks[0].start, 0)
})

test('URL source and cleaning details are included in both export languages', () => {
  const job = {
    fileName: '示例视频',
    fileSize: 0,
    media: { duration: 90 },
    language: 'zh',
    source: {
      kind: 'url', platform: 'bilibili', url: 'https://www.bilibili.com/video/BV1demo',
      author: '示例作者', transcriptKind: 'manual-subtitles',
    },
    cleaning: { replacements: 3, deduped: 2, removedNoise: 1 },
    paragraphs: [{ start: 0, end: 5, text: '这是清洗后的文稿。' }],
    cues: [{ start: 0, end: 5, text: '这是清洗后的文稿。' }],
    segments: [{ start: 0, end: 5, text: '这是清洗后的文稿。' }],
    text: '这是清洗后的文稿。',
    ocr: { enabled: false, blocks: [] },
    warnings: [{ code: 'SUBTITLES_FALLBACK' }],
  }
  const zh = buildExports(job)
  assert.match(zh.markdown, /- 平台：B站/)
  assert.match(zh.markdown, /- 作者：示例作者/)
  assert.match(zh.markdown, /- 链接：https:\/\/www\.bilibili\.com/)
  assert.match(zh.markdown, /- 转写方式：平台字幕（人工\/官方）/)
  assert.match(zh.markdown, /- 清洗：术语替换 3 处；去重 2 处；去除噪声标注 1 处/)
  assert.match(zh.markdown, /平台字幕，已使用本地 ASR 兜底/)
  assert.doesNotMatch(zh.markdown, /- 文件大小：/)

  const en = buildExports(job, { lang: 'en' })
  assert.match(en.markdown, /- Platform: Bilibili/)
  assert.match(en.markdown, /- Transcript source: platform subtitles \(manual\/official\)/)
  assert.match(en.markdown, /- Cleaning: 3 glossary replacements; 2 duplicate cues removed/)
  assert.match(en.markdown, /No platform subtitles were available; local ASR was used instead/)
  const parsed = JSON.parse(en.json)
  assert.equal(parsed.source.platform, 'bilibili')
  assert.equal(parsed.cleaning.replacements, 3)
})

test('dialogue exports include anonymous speaker labels and diarization metadata', () => {
  const job = {
    fileName: '访谈示例',
    fileSize: 1000,
    media: { duration: 12 },
    language: 'zh',
    diarization: {
      enabled: true, applied: true, speakerCount: 2, engine: 'sherpa-onnx OfflineSpeakerDiarization',
      turns: [{ start: 0, end: 4, speaker: 1 }, { start: 5, end: 8, speaker: 2 }],
    },
    paragraphs: [
      { start: 0, end: 4, speaker: 1, text: '你好，欢迎收听。' },
      { start: 5, end: 8, speaker: 2, text: '谢谢，很高兴来到这里。' },
    ],
    cues: [
      { start: 0, end: 2, speaker: 1, text: '你好，' },
      { start: 2, end: 4, speaker: 1, text: '欢迎收听。' },
      { start: 5, end: 8, speaker: 2, text: '谢谢，很高兴来到这里。' },
    ],
    segments: [{ start: 0, end: 8, text: '你好，欢迎收听。谢谢，很高兴来到这里。' }],
    text: '你好，欢迎收听。谢谢，很高兴来到这里。',
    ocr: { enabled: false, blocks: [] },
  }
  const zh = buildExports(job)
  assert.match(zh.markdown, /- 说话人：2 位/)
  assert.match(zh.markdown, /## 对话记录/)
  assert.match(zh.markdown, /\n\*\*speaker 1\*\*：你好，欢迎收听。\n\*\*speaker 2\*\*：谢谢，很高兴来到这里。/)
  assert.doesNotMatch(zh.markdown, /\*\*\d\d:\d\d\*\*|\[00:\d\d\]/)
  assert.match(zh.text, /【对话记录】/)
  assert.match(zh.text, /\n【对话记录】\nspeaker 1：你好，欢迎收听。\nspeaker 2：谢谢/)
  assert.doesNotMatch(zh.text, /\[00:\d\d\]/)
  assert.match(zh.srt, /00:00:00,000 --> 00:00:02,000/)

  const en = buildExports(job, { lang: 'en' })
  assert.match(en.markdown, /- Speakers: 2/)
  assert.match(en.markdown, /## Dialogue transcript/)
  assert.match(en.markdown, /\n\*\*speaker 1\*\*: 你好/)
  assert.match(en.text, /\nspeaker 2: 谢谢/)
  assert.doesNotMatch(en.markdown, /\*\*\d\d:\d\d\*\*|\[00:\d\d\]/)
  assert.doesNotMatch(en.text, /\[00:\d\d\]/)
  const parsed = JSON.parse(en.json)
  assert.equal(parsed.diarization.speakerCount, 2)
  assert.equal(parsed.speech.cues[0].speaker, 1)
  assert.equal(parsed.speech.paragraphs[1].speaker, 2)
})

test('a single detected speaker exports as a plain transcript without a speaker label', () => {
  const single = buildExports({
    fileName: '单人讲述',
    paragraphs: [{ start: 0, end: 2, speaker: 1, text: '第一段。' }, { start: 3, end: 5, speaker: 1, text: '第二段。' }],
    cues: [{ start: 0, end: 2, speaker: 1, text: '第一段。' }, { start: 3, end: 5, speaker: 1, text: '第二段。' }],
    diarization: { applied: true, speakerCount: 1 },
    ocr: { enabled: false, blocks: [] },
  })
  assert.match(single.markdown, /## 语音文稿/)
  assert.doesNotMatch(single.markdown, /speaker 1|说话人：|对话记录/)
  assert.match(single.text, /\n第一段。\n第二段。/)
  assert.doesNotMatch(single.text, /speaker 1|对话记录/)
})

test('AI proofreading metadata is recorded in Markdown and JSON exports', () => {
  const job = {
    fileName: '校对示例', fileSize: 100, media: { duration: 10 }, language: 'zh',
    aiCorrection: {
      applied: true, model: 'deepseek-flash', provider: 'deepseek-account',
      changedCues: 2, changedSpeakers: 1, usage: { inputTokens: 100, outputTokens: 30 },
      notes: ['修正专名'],
    },
    paragraphs: [{ start: 0, end: 5, text: '已校对。' }],
    cues: [{ start: 0, end: 5, text: '已校对。' }],
    segments: [{ start: 0, end: 5, text: '已校对。' }],
    text: '已校对。', ocr: { enabled: false, blocks: [] },
  }
  const zh = buildExports(job)
  assert.match(zh.markdown, /- AI 校对：deepseek-flash；修改 2 句，调整说话人标记 1 句/)
  const en = buildExports(job, { lang: 'en' })
  assert.match(en.markdown, /- AI proofreading: deepseek-flash; 2 cues changed, 1 speaker labels adjusted/)
  const parsed = JSON.parse(en.json)
  assert.equal(parsed.aiCorrection.model, 'deepseek-flash')
  assert.equal(parsed.aiCorrection.notes[0], '修正专名')
})
