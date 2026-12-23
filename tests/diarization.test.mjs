import test from 'node:test'
import assert from 'node:assert/strict'
import {
  normalizeSpeakerTurns, assignSpeakersToCues, buildDialogueParagraphs,
} from '../lib/diarization.js'

test('speaker ids are relabeled by first appearance and adjacent turns are merged', () => {
  const turns = normalizeSpeakerTurns([
    { start: 5, end: 6, speaker: 'B' },
    { start: 0, end: 2, speaker: 'A' },
    { start: 2.2, end: 3, speaker: 'A' },
    { start: 10, end: 11, speaker: 'B' },
    { start: 1, end: 1, speaker: 'ignored' },
    { start: 20, end: 21, speaker: null },
  ])
  assert.deepEqual(turns, [
    { start: 0, end: 3, speaker: 1 },
    { start: 5, end: 6, speaker: 2 },
    { start: 10, end: 11, speaker: 2 },
  ])
})

test('cues take the speaker with the largest overlap, with a short-gap nearest fallback', () => {
  const turns = [
    { start: 0, end: 10, speaker: 1 },
    { start: 10, end: 20, speaker: 2 },
  ]
  const cues = assignSpeakersToCues([
    { start: 0, end: 4, text: 'one' },
    { start: 8, end: 14, text: 'two' },
    { start: 20.5, end: 21, text: 'three' },
    { start: 30, end: 31, text: 'far away' },
  ], turns)
  assert.equal(cues[0].speaker, 1)
  assert.equal(cues[1].speaker, 2)
  assert.equal(cues[2].speaker, 2)
  assert.equal('speaker' in cues[3], false)
})

test('dialogue paragraphs group consecutive cues from the same speaker', () => {
  const paragraphs = buildDialogueParagraphs([
    { start: 0, end: 2, speaker: 1, text: 'Hello.' },
    { start: 2.1, end: 4, speaker: 2, text: 'How are you?' },
    { start: 4.2, end: 6, speaker: 2, text: 'Fine.' },
    { start: 6.1, end: 8, speaker: 2, text: 'Great.' },
    { start: 8.2, end: 10, speaker: 1, text: 'Later.' },
  ])
  assert.deepEqual(paragraphs, [
    { start: 0, end: 2, speaker: 1, text: 'Hello.' },
    { start: 2.1, end: 8, speaker: 2, text: 'How are you? Fine. Great.' },
    { start: 8.2, end: 10, speaker: 1, text: 'Later.' },
  ])
})

test('dialogue grouping breaks on long silence or the character cap', () => {
  const paragraphs = buildDialogueParagraphs([
    { start: 0, end: 2, speaker: 1, text: 'First.' },
    { start: 10, end: 12, speaker: 1, text: 'After a pause.' },
    { start: 12.1, end: 14, speaker: 1, text: 'Chinese: 第一段。' },
    { start: 14.1, end: 16, speaker: 1, text: '第二段。' },
  ], { maxGapSeconds: 3, maxChars: 14 })
  assert.equal(paragraphs.length, 4)
  assert.equal(paragraphs[2].text, 'Chinese: 第一段。')
  assert.equal(paragraphs[3].speaker, 1)
})

test('Chinese same-speaker cues join without inserting spaces', () => {
  const paragraphs = buildDialogueParagraphs([
    { start: 0, end: 1, speaker: 1, text: '你好。' },
    { start: 1.05, end: 2, speaker: 1, text: '世界。' },
  ])
  assert.equal(paragraphs.length, 1)
  assert.equal(paragraphs[0].text, '你好。世界。')
})
