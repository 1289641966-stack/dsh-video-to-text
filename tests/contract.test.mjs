import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'))
const zh = JSON.parse(fs.readFileSync(path.join(root, 'locale', 'zh.json'), 'utf8'))
const en = JSON.parse(fs.readFileSync(path.join(root, 'locale', 'en.json'), 'utf8'))
const client = fs.readFileSync(path.join(root, 'client.js'), 'utf8')

test('manifest describes a left-sidebar client plugin with display resources', () => {
  assert.equal(pkg.name, '@local/dsh-video-to-text')
  assert.equal(pkg.type, 'module')
  assert.match(pkg.engines.dsh, /^\^0\.3\.0-rc\.4$/)
  assert.equal(pkg.dsh.bundle.patch, './cordis.patch.yml')
  assert.equal(pkg.dsh.client.platform, 'web')
  assert.equal(pkg.dsh.client.immediately, true)
  assert.ok(pkg.dsh.client.inject.includes('@deepseek-ai/dsh-client-ui-conversation'))
  assert.ok(pkg.dsh.client.inject.includes('@deepseek-ai/dsh-client-ui-commands'))
  for (const exported of ['./index.js', './client.js', './locale/*.json', './icon.svg', './cordis.patch.yml']) {
    assert.ok(pkg.exports[exported] || pkg.exports['./icon'] || exported.includes('locale'), exported)
  }
  for (const relative of ['index.js', 'client.js', 'cordis.patch.yml', 'icon.svg', 'locale/zh.json', 'locale/en.json', 'README.md']) {
    assert.ok(fs.existsSync(path.join(root, relative)), relative)
  }
  const icon = fs.readFileSync(path.join(root, 'icon.svg'), 'utf8')
  assert.match(icon, /width="36" height="36" viewBox="0 0 36 36"/)
  assert.doesNotMatch(icon, /<text|<script|<style|<image|foreignObject|onload=/i)
  assert.ok(Buffer.byteLength(icon) < 256 * 1024)
})

test('localized metadata has a clear title and description and no Preview fallback', () => {
  for (const locale of [zh, en]) {
    assert.ok(locale.meta.title.length > 2)
    assert.ok(locale.meta.description.length > 80)
    assert.equal(locale.meta.detail, undefined)
  }
  assert.equal(zh.meta.title, '视频转文字')
  assert.match(zh.meta.description, /左侧栏/)
  assert.match(zh.meta.description, /RapidOCR/)
  assert.match(zh.meta.description, /不会|不上传/)
})

test('client registers the sidebar entry and main panel using package-private surfaces', () => {
  assert.match(client, /id: '@local\/dsh-video-to-text'/)
  assert.match(client, /ctx\.slots\.inject\('main'/)
  assert.match(client, /name: 'main', key: PANEL_ID/)
  assert.match(client, /ctx\.slots\.inject\('sidebar\.panellist'/)
  assert.match(client, /name: 'sidebar\.panellist', id: PANEL_ID, order: 6/)
  assert.match(client, /label: \(\) => translate\('panel'\)/)
  assert.doesNotMatch(client, /require\(['"]@deepseek-ai\//)
  assert.doesNotMatch(client, /document\.body\.appendChild\((?!area)/)
  assert.match(client, /code === 'AI_OUTPUT_INVALID' && detail/)
})

test('client distinguishes an AI proofreading timeout from a user cancellation', () => {
  const host = fs.readFileSync(path.join(root, 'index.js'), 'utf8')
  assert.match(host, /code: 'AI_PROOFREAD_TIMEOUT'/)
  assert.match(client, /'error\.AI_PROOFREAD_TIMEOUT': '[^']*等待超时[^']*原文没有被修改/)
  assert.match(client, /'error\.AI_PROOFREAD_TIMEOUT': '[^']*timed out[^']*original text was not changed/)
})

test('client CSS uses theme tokens outside the speaker color palette', () => {
  const start = client.indexOf('const CSS = `')
  const end = client.indexOf('`\n\n    function iconBase', start)
  assert.ok(start > 0 && end > start)
  const css = client.slice(start + 'const CSS = `'.length, end)
  const palette = /\.vt-root \.vt-speaker-tone-\d+ \{ --vt-speaker-bg:#[0-9a-f]{6}; --vt-speaker-fg:#[0-9a-f]{6}; \}\n/g
  assert.equal((css.match(palette) || []).length, 8)
  const cssWithoutPalette = css.replace(palette, '')
  assert.doesNotMatch(cssWithoutPalette, /#[0-9a-fA-F]{3,8}\b/)
  assert.doesNotMatch(cssWithoutPalette, /\b(?:rgb|rgba|hsl|hsla)\(/)
  assert.match(css, /--dsw-alias-bg-base/)
  assert.match(css, /--dsw-alias-brand-primary/)
  assert.match(css, /--dsw-alias-state-error-primary/)
  assert.match(css, /prefers-reduced-motion/)
})

test('Chinese and English UI dictionaries contain identical keys', () => {
  // The client factory only runs in a browser via the DSH module loader; for
  // this structural check we parse the two literal dictionary blocks with a
  // balanced slice and evaluate the plain object literals in this test only.
  const zhStart = client.indexOf('      zh: {', client.indexOf('const STRINGS = {'))
  const enStart = client.indexOf('      en: {', zhStart)
  const stringsEnd = client.indexOf('\n    }\n\n    const CSS', enStart)
  assert.ok(zhStart > 0 && enStart > zhStart && stringsEnd > enStart)
  const zhSource = client.slice(client.indexOf('{', zhStart) + 1, client.lastIndexOf('},', enStart))
  const enSource = client.slice(client.indexOf('{', enStart) + 1, client.lastIndexOf('},', stringsEnd))
  const toObject = source => Function('"use strict"; return ({' + source + '})')()
  const zhDict = toObject(zhSource)
  const enDict = toObject(enSource)
  assert.deepEqual(Object.keys(zhDict).sort(), Object.keys(enDict).sort())
  for (const value of Object.values(zhDict)) assert.equal(typeof value, 'string')
  for (const value of Object.values(enDict)) assert.equal(typeof value, 'string')
  // Literal translation calls must resolve in both dictionaries.
  const keys = new Set()
  for (const regex of [/\bt\('([^']+)'\)/g, /\bfmt\(t, '([^']+)'/g]) {
    for (const match of client.matchAll(regex)) keys.add(match[1])
  }
  for (const key of keys) {
    assert.ok(Object.hasOwn(zhDict, key), `missing zh key: ${key}`)
    assert.ok(Object.hasOwn(enDict, key), `missing en key: ${key}`)
  }
})

test('required runtime files and Python/Node worker paths exist', () => {
  for (const relative of [
    'index.js', 'workers/asr_worker.mjs', 'python/media_worker.py', 'python/url_worker.py',
    'lib/transcript.js', 'lib/cleaning.js', 'lib/diarization.js', 'lib/ai_proofread.js', 'lib/concurrency.js',
    'workers/diarize_worker.mjs', 'scripts/setup-runtime.ps1',
    'requirements-ocr.txt', 'requirements-url.txt', 'THIRD_PARTY_NOTICES.md',
    'licenses/pyannote-segmentation-3.0-LICENSE.txt', 'licenses/3D-Speaker-LICENSE.txt',
  ]) assert.ok(fs.existsSync(path.join(root, relative)), relative)
  const patch = fs.readFileSync(path.join(root, 'cordis.patch.yml'), 'utf8')
  assert.match(patch, /id: video-to-text/)
  assert.match(patch, /name: '@local\/dsh-video-to-text'/)
})

test('manifest exposes the URL intake runtime and cleaning modules', () => {
  assert.match(pkg.version, /^\d+\.\d+\.\d+$/)
  assert.match(pkg.description, /subtitles/i)
  assert.match(pkg.description, /glossary/i)
  assert.ok(pkg.files.includes('requirements-url.txt'))
  assert.ok(pkg.files.includes('THIRD_PARTY_NOTICES.md'))
  assert.ok(pkg.files.includes('licenses'))
  assert.match(pkg.scripts.test, /tests\/cleaning\.test\.mjs/)
  assert.match(pkg.scripts.test, /tests\/diarization\.test\.mjs/)
  assert.match(pkg.scripts.test, /tests\/ai-proofread\.test\.mjs/)
  assert.match(pkg.scripts.test, /tests\/transcript-picker\.test\.mjs/)
})
