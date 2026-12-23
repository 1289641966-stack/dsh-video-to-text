/**
 * Transcript and subtitle cleaning:
 *   glossary parsing / literal term correction, whitespace and caption noise
 *   cleanup, rolling-caption reconstruction, duplicate removal, and sentence
 *   coalescing. Pure functions so the Host pipeline and tests share behaviour.
 */
import { joinFragments, roundTime } from './transcript.js'

export const GLOSSARY_LIMITS = Object.freeze({ maxChars: 20000, maxItems: 500 })

function comparisonKey(text) {
  return String(text || '').toLowerCase().replace(/[\s\p{P}\p{S}]+/gu, '')
}

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function countLiteral(haystack, needle) {
  if (!needle) return 0
  return haystack.split(needle).length - 1
}

/**
 * Glossary syntax:
 *   - "wrong=>right" — a literal replacement applied in listed order
 *   - every other non-empty line — a person/domain term, with Latin casing
 *     canonicalized during cleaning and CJK terms used as preferred spellings
 * Lines may be comma/、/；-separated; blank lines and # comments are ignored.
 */
export function parseGlossary(raw) {
  const source = String(raw ?? '').trim()
  const rules = []
  const terms = []
  const seenRules = new Set()
  const seenTerms = new Set()
  if (!source) return { terms, rules, count: 0 }

  for (const rawLine of source.split(/\r?\n/)) {
    const line = rawLine.trim()
    if (!line || line.startsWith('#')) continue
    if (line.includes('=>')) {
      const pieces = line.split('=>')
      const from = pieces.shift().trim()
      const to = pieces.join('=>').trim()
      if (!from || !to || from === to) continue
      const key = `${from}\u0000${to}`
      if (seenRules.has(key)) continue
      seenRules.add(key)
      rules.push({ from, to })
      continue
    }
    for (const rawTerm of line.split(/[，,、;；]+/)) {
      const term = rawTerm.trim()
      if (!term || term.length > 80) continue
      const key = term.toLowerCase()
      if (seenTerms.has(key)) continue
      seenTerms.add(key)
      terms.push(term)
    }
  }
  return { terms, rules, count: terms.length + rules.length }
}

/** Apply literal correction rules, then canonicalize Latin glossary casing. */
export function applyGlossary(text, glossary) {
  const value = String(text || '')
  const terms = glossary && Array.isArray(glossary.terms) ? glossary.terms : []
  const rules = glossary && Array.isArray(glossary.rules) ? glossary.rules : []
  let output = value
  let replacements = 0
  let matchedTerms = 0

  for (const rule of rules) {
    if (!rule || !rule.from) continue
    const occurrences = countLiteral(output, rule.from)
    if (occurrences > 0) {
      output = output.split(rule.from).join(rule.to)
      replacements += occurrences
    }
  }

  // Longer terms first so "OpenAI" is not partially rewritten by "Open".
  const longestFirst = [...terms].sort((a, b) => b.length - a.length)
  for (const term of longestFirst) {
    if (term.length < 2) continue
    if (/[A-Za-z]/.test(term)) {
      const expression = new RegExp(`(?<![A-Za-z0-9_])${escapeRegExp(term)}(?![A-Za-z0-9_])`, 'giu')
      output = output.replace(expression, match => {
        matchedTerms += 1
        if (match === term) return match
        replacements += 1
        return term
      })
    } else {
      matchedTerms += countLiteral(output, term)
    }
  }
  return { text: output, replacements, matchedTerms }
}

function isNoiseCaption(text) {
  const remainder = String(text || '')
    .replace(/\[[^\]]*\]|\([^)]*\)|（[^）]*）|\{[^}]*\}/gu, ' ')
    .replace(/[♪♫♬🎵🎶]/gu, ' ')
    .replace(/[\s\p{P}\p{S}]+/gu, '')
  if (!remainder) return true
  return /^(?:music|applause|laughter|cheering|silence|inaudible|musicplaying|backgroundmusic|音乐|背景音乐|掌声|笑声|鼓掌|静音|无声音)$/iu.test(remainder)
}

/** Normalize caption whitespace, punctuation spacing and stray line repetition. */
export function normalizeCueText(raw) {
  let value = String(raw ?? '')
    .replace(/[\u200b-\u200d\ufeff]/gu, '')
    .replace(/[\u00a0\u3000]/gu, ' ')
    .replace(/<[^>]*>/g, ' ')
    .replace(/\r/g, '\n')

  const lines = []
  for (const rawLine of value.split('\n')) {
    const line = rawLine.replace(/[ \t]+/g, ' ').trim()
    if (!line) continue
    const key = comparisonKey(line)
    if (lines.length > 0 && comparisonKey(lines[lines.length - 1]) === key) continue
    lines.push(line)
  }
  value = lines.join(' ')
  value = value.replace(/^(?:>>|»|›)+\s*/u, '')
  value = value.replace(/\s+([,.;:!?，。；：！？、])/g, '$1')
  value = value.replace(/([，。；：！？、])\s+/g, '$1')
  value = value.replace(/([\u3400-\u9fff])\s+(?=[\u3400-\u9fff])/g, '$1')
  value = value.replace(/[ \t]{2,}/g, ' ').replace(/^[\s,.;:!?，。；：！？、]+/u, '').trim()
  return value
}

function sentenceEnded(text) {
  return /[.!?。！？…]+["'”’」』）)\]]*\s*$/u.test(String(text || '').trim())
}

function overlapTokens(text) {
  const source = String(text || '').trim()
  if (!source) return []
  return /\s/.test(source) ? source.split(/\s+/) : Array.from(source)
}

function tokenKey(token) {
  return String(token || '').toLowerCase().replace(/[\s\p{P}\p{S}]+/gu, '')
}

function longestOverlap(previousText, nextText) {
  const previousTokens = overlapTokens(previousText)
  const nextTokens = overlapTokens(nextText)
  const maximum = Math.min(previousTokens.length, nextTokens.length, 80)
  for (let length = maximum; length >= 1; length -= 1) {
    let match = true
    for (let index = 0; index < length; index += 1) {
      const a = tokenKey(previousTokens[previousTokens.length - length + index])
      const b = tokenKey(nextTokens[index])
      if (a !== b || (!a && !b)) { match = false; break }
    }
    if (match) return length
  }
  return 0
}

function joinOverlapRemainder(previousText, nextText, overlap) {
  const nextTokens = overlapTokens(nextText)
  const remainder = nextTokens.slice(overlap)
  if (remainder.length === 0) return previousText
  const spaced = /\s/.test(nextText)
  return previousText + (spaced ? ' ' : '') + remainder.join(spaced ? ' ' : '')
}

/**
 * Reconstruct incremental text from rolling automatic captions. The caller
 * should drop sub-100ms bridge cues first (dropTiny) so only real caption
 * lines are merged.
 */
function collapseRolling(segments) {
  const collapsed = []
  let current = null
  for (const segment of segments) {
    const text = normalizeCueText(segment.text)
    if (!text) continue
    if (!current) {
      current = { start: segment.start, end: segment.end, text }
      continue
    }
    const overlap = longestOverlap(current.text, text)
    if (overlap > 0) {
      current.text = joinOverlapRemainder(current.text, text, overlap)
      current.end = Math.max(current.end, segment.end)
      current.start = Math.min(current.start, segment.start)
    } else {
      collapsed.push(current)
      current = { start: segment.start, end: segment.end, text }
    }
  }
  if (current) collapsed.push(current)
  return collapsed
}

/**
 * Clean raw timed segments from platform subtitles or local ASR.
 * Options: { glossary, glossaryParsed?, rolling?, dropTiny?, coalesce? }.
 */
export function cleanTranscriptSegments(rawSegments, options = {}) {
  const glossary = options.glossaryParsed || parseGlossary(options.glossary ?? '')
  const stats = {
    inputSegments: 0, outputSegments: 0, removedNoise: 0, droppedCues: 0,
    deduped: 0, coalesced: 0, replacements: 0, matchedTerms: 0,
    termCount: glossary.count || 0,
  }
  const raw = []
  for (const segment of Array.isArray(rawSegments) ? rawSegments : []) {
    if (!segment || typeof segment.text !== 'string') continue
    const start = Number(segment.start)
    const end = Number(segment.end)
    if (!Number.isFinite(start)) continue
    raw.push({
      start: Math.max(0, start),
      end: Math.max(Math.max(0, start) + 0.05, Number.isFinite(end) ? end : start + 0.05),
      text: segment.text,
    })
  }
  raw.sort((a, b) => a.start - b.start || a.end - b.end)
  stats.inputSegments = raw.length

  let working = raw
  if (options.dropTiny) {
    const threshold = 0.15
    const kept = raw.filter(segment => segment.end - segment.start >= threshold)
    stats.droppedCues += raw.length - kept.length
    working = kept
  }
  if (options.rolling) working = collapseRolling(working)

  const cleaned = []
  for (const segment of working) {
    let text = normalizeCueText(segment.text)
    if (!text) continue
    if (isNoiseCaption(text)) {
      stats.removedNoise += 1
      continue
    }
    const corrected = applyGlossary(text, glossary)
    text = normalizeCueText(corrected.text)
    stats.replacements += corrected.replacements
    stats.matchedTerms += corrected.matchedTerms
    if (!text) continue

    const start = roundTime(segment.start)
    const end = roundTime(Math.max(segment.start + 0.05, segment.end))
    const previous = cleaned[cleaned.length - 1]
    if (previous) {
      const previousKey = comparisonKey(previous.text)
      const currentKey = comparisonKey(text)
      const gap = start - previous.end
      if (previousKey && previousKey === currentKey && gap <= 2.0) {
        previous.end = Math.max(previous.end, end)
        stats.deduped += 1
        continue
      }
    }
    cleaned.push({ start, end, text })
  }

  let finalSegments = cleaned
  if (options.coalesce) {
    finalSegments = []
    let buffer = null
    const flush = () => {
      if (!buffer) return
      finalSegments.push(buffer)
      buffer = null
    }
    for (const segment of cleaned) {
      if (buffer) {
        const gap = segment.start - buffer.end
        if (gap > 2.5 || buffer.text.length >= 480 || sentenceEnded(buffer.text)) flush()
      }
      if (!buffer) {
        buffer = { ...segment }
      } else {
        buffer.text = joinFragments(buffer.text, segment.text)
        buffer.end = Math.max(buffer.end, segment.end)
        stats.coalesced += 1
      }
      if (buffer && sentenceEnded(buffer.text)) flush()
    }
    flush()
  }

  finalSegments.sort((a, b) => a.start - b.start || a.end - b.end)
  stats.outputSegments = finalSegments.length
  return { segments: finalSegments, stats, glossary }
}
