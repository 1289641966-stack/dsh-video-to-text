/**
 * Speaker turn normalization and dialogue formatting helpers.
 *
 * Diarization itself runs in the local sherpa-onnx worker. These pure helpers
 * map anonymous speaker ids to stable labels, align speaker turns to timed
 * cues, and group consecutive same-speaker cues into dialogue paragraphs.
 */
import { joinFragments } from './transcript.js'

function roundSeconds(value) {
  return Math.round(value * 1000) / 1000
}

function speakerNumber(value) {
  if (value === null || value === undefined || value === '') return null
  const number = Number(value)
  return Number.isFinite(number) ? number : null
}

/**
 * Sort raw speaker segments, map their raw ids to 1-based labels in order of
 * first appearance, and merge adjacent same-speaker turns with short gaps.
 */
export function normalizeSpeakerTurns(rawSegments, { mergeGapSeconds = 0.35 } = {}) {
  const raw = []
  for (const segment of Array.isArray(rawSegments) ? rawSegments : []) {
    if (!segment) continue
    const start = Number(segment.start)
    const end = Number(segment.end)
    const speaker = segment.speaker
    if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) continue
    if (speaker === null || speaker === undefined || speaker === '') continue
    raw.push({ start: Math.max(0, start), end, speaker: String(speaker) })
  }
  raw.sort((a, b) => a.start - b.start || a.end - b.end)
  const labels = new Map()
  const turns = []
  let nextLabel = 0
  for (const segment of raw) {
    if (!labels.has(segment.speaker)) labels.set(segment.speaker, ++nextLabel)
    const speaker = labels.get(segment.speaker)
    const previous = turns[turns.length - 1]
    if (previous && previous.speaker === speaker && segment.start <= previous.end + mergeGapSeconds) {
      previous.end = Math.max(previous.end, roundSeconds(segment.end))
      continue
    }
    turns.push({
      start: roundSeconds(segment.start),
      end: roundSeconds(Math.max(segment.start + 0.05, segment.end)),
      speaker,
    })
  }
  return turns
}

/**
 * Attach a speaker label to each timed cue using the largest overlap with a
 * diarization turn. Cues in a short gap fall back to the nearest turn; cues
 * far from any speaker turn are left unlabelled.
 */
export function assignSpeakersToCues(cues, turns, { nearestSeconds = 2.5, minOverlapSeconds = 0.15 } = {}) {
  const orderedTurns = [...(Array.isArray(turns) ? turns : [])]
    .map(turn => ({ ...turn, start: Number(turn.start), end: Number(turn.end) }))
    .filter(turn => Number.isFinite(turn.start) && Number.isFinite(turn.end) && turn.end > turn.start)
    .sort((a, b) => a.start - b.start || a.end - b.end)
  const list = Array.isArray(cues) ? cues : []
  return list.map(cue => {
    const start = Number(cue.start) || 0
    const end = Math.max(start + 0.05, Number(cue.end) || start + 0.05)
    const overlaps = new Map()
    let nearest = null
    let nearestDistance = Infinity
    const center = (start + end) / 2
    for (const turn of orderedTurns) {
      const overlap = Math.max(0, Math.min(end, turn.end) - Math.max(start, turn.start))
      if (overlap > 0) overlaps.set(turn.speaker, (overlaps.get(turn.speaker) || 0) + overlap)
      const distance = center < turn.start ? turn.start - center : center > turn.end ? center - turn.end : 0
      if (distance < nearestDistance) {
        nearestDistance = distance
        nearest = turn
      }
    }
    let bestSpeaker = null
    let bestOverlap = 0
    for (const [speaker, overlap] of overlaps.entries()) {
      if (overlap > bestOverlap + 1e-6) {
        bestOverlap = overlap
        bestSpeaker = speaker
      }
    }
    let speaker = bestSpeaker !== null && bestOverlap >= minOverlapSeconds ? bestSpeaker : null
    if (speaker === null && nearest && nearestDistance <= nearestSeconds) speaker = nearest.speaker
    return speaker === null ? cue : { ...cue, speaker }
  })
}

/**
 * Group consecutive cues from the same anonymous speaker into readable
 * dialogue paragraphs. A change of speaker, a long pause, or the character
 * cap starts a new paragraph.
 */
export function buildDialogueParagraphs(cues, { maxChars = 420, maxGapSeconds = 3 } = {}) {
  const ordered = [...(Array.isArray(cues) ? cues : [])]
    .filter(cue => cue && String(cue.text || '').trim())
    .map(cue => ({
      ...cue,
      start: Number(cue.start) || 0,
      end: Math.max((Number(cue.start) || 0) + 0.05, Number(cue.end) || 0),
      text: String(cue.text).trim(),
    }))
    .sort((a, b) => a.start - b.start || a.end - b.end)
  const paragraphs = []
  let current = null
  for (const cue of ordered) {
    const speaker = speakerNumber(cue.speaker)
    if (current && (speakerNumber(current.speaker) === speaker)
      && cue.start - current.end <= maxGapSeconds
      && current.text.length + cue.text.length + 1 <= maxChars) {
      current.text = joinFragments(current.text, cue.text)
      current.end = Math.max(current.end, cue.end)
      continue
    }
    current = {
      start: cue.start,
      end: cue.end,
      text: cue.text,
      ...(speaker !== null ? { speaker } : {}),
    }
    paragraphs.push(current)
  }
  return paragraphs
}
