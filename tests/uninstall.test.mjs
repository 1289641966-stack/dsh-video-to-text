import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { trackNativeUninstall, isNativeUninstallOperation, removeOwnedPath } from '../lib/uninstall.js'

const root = path.dirname(fileURLToPath(new URL('../package.json', import.meta.url)))
const packageName = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).name

function tracker() {
  const listeners = new Map()
  const ctx = { on(name, fn) { const list = listeners.get(name) || []; list.push(fn); listeners.set(name, list); return () => {} } }
  const emit = (name, value) => { for (const fn of listeners.get(name) || []) fn(value) }
  return { ctx, emit }
}

const started = { phase: 'started', reason: 'remove', stage: 'remove', target: packageName }

test('recognises only a real native remove for this exact package', () => {
  assert.equal(isNativeUninstallOperation(started, packageName), true)
  assert.equal(isNativeUninstallOperation({ ...started, target: '@local/other' }, packageName), false)
  assert.equal(isNativeUninstallOperation({ ...started, reason: 'disable' }, packageName), false)
  assert.equal(isNativeUninstallOperation({ ...started, phase: 'settled' }, packageName), false)
})

test('state manager removal requests cleanup, while update/disable/reload do not', () => {
  const direct = tracker()
  const cleanupDirect = trackNativeUninstall(direct.ctx, packageName)
  assert.equal(cleanupDirect(), false)
  direct.emit('plugin-manager/operation', { ...started, target: '@local/other' })
  assert.equal(cleanupDirect(), false)
  direct.emit('plugin-manager/operation', started)
  assert.equal(cleanupDirect(), true)

  const updated = tracker()
  const cleanupUpdated = trackNativeUninstall(updated.ctx, packageName)
  updated.emit('plugin-manager/operation', { ...started, reason: 'enable' })
  assert.equal(cleanupUpdated(), false)
  updated.emit('plugin-manager/update-state', { step: 'removing' })
  updated.emit('plugin-manager/operation', started)
  assert.equal(cleanupUpdated(), false, 'the old copy removed during an update keeps user data')
})

test('owned directory removal is recursive, idempotent and rejects filesystem roots', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-plugin-uninstall-'))
  const owned = path.join(tmp, 'plugin-state')
  fs.mkdirSync(path.join(owned, 'nested'), { recursive: true })
  fs.writeFileSync(path.join(owned, 'nested', 'data.json'), '{}')
  await removeOwnedPath(owned)
  assert.equal(fs.existsSync(owned), false)
  await removeOwnedPath(owned)
  await assert.rejects(() => removeOwnedPath(path.parse(tmp).root), /unsafe plugin data path/)
  fs.rmSync(tmp, { recursive: true, force: true })
})
