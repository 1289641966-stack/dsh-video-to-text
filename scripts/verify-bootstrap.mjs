// Network integration check. All files including the managed Python live under a temporary root.
import { mkdtemp, rm, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { prepareRuntime } from '../lib/runtime.js'

const stateDir = await mkdtemp(join(tmpdir(),'dsh test-'))
const settings = {
  stateDir, configured:'', signal:new AbortController().signal,
  detect: async () => null,
  report(stage, detail) { if (!detail) console.log(stage) },
}
try {
  const first = await prepareRuntime(settings)
  assert.equal(first.version,'3.12.13')
  const current = async () => JSON.parse(await readFile(join(stateDir,'runtime','current.json'),'utf8')).name
  const environment = await current()
  assert.equal((await prepareRuntime(settings)).exe,first.exe)
  const lib = process.platform === 'win32' ? 'Lib' : 'lib/python3.12'
  await rm(join(stateDir,'runtime',environment,lib,'site-packages','opencc'),{recursive:true})
  const repaired = await prepareRuntime(settings)
  assert.notEqual(repaired.exe,first.exe)
  const rebuilt = await prepareRuntime({...settings,rebuild:true})
  assert.notEqual(rebuilt.exe,repaired.exe)
} finally {
  await rm(stateDir,{recursive:true,force:true,maxRetries:3})
}
