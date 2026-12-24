import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, writeFile, readFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { download, sha } from '../lib/bootstrap.js'
import { assets } from '../lib/uv-assets.js'
import { prepareRuntime } from '../lib/runtime.js'
import { apply } from '../index.js'

async function temporary(t) {
  const root = await mkdtemp(join(tmpdir(), 'dsh video-'))
  t.after(() => rm(root,{recursive:true,force:true}))
  return root
}
const signal = new AbortController().signal
const asset = {url:'https://example.invalid/',size:6,hash:sha('abcdef')}
const report = () => {}

test('pinned installer and offline check are included for supported targets',async () => {
  assert.deepEqual(Object.keys(assets).sort(),['darwin-arm64','darwin-x64','linux-arm64','linux-x64','win32-x64'])
  for (const entry of Object.values(assets)) {
    assert.match(entry.hash,/^[a-f0-9]{64}$/)
    assert.equal(new URL(entry.url).origin,'https://files.pythonhosted.org')
    assert.ok(entry.size > 0)
  }
  const pkg = JSON.parse(await readFile(new URL('../package.json',import.meta.url)))
  for (const file of ['requirements-runtime.txt','python/selfcheck.mp4']) {
    assert.ok(pkg.files.includes(file))
    assert.ok((await readFile(new URL('../'+file,import.meta.url))).length)
  }
})

test('interrupted download resumes from verified offset and reuses complete file',async t => {
  const path = join(await temporary(t),'file')
  let requests = 0
  const request = async (_,options) => {
    if (++requests === 1) return new Response('abc')
    assert.equal(options.headers.Range,'bytes=3-')
    return new Response('def',{status:206,headers:{'content-range':'bytes 3-5/6'}})
  }
  for (let i=0;i<2;i++) assert.equal((await download(asset,path,signal,report,request)).toString(),'abcdef')
  assert.equal(requests,2)
})

test('invalid digest never reaches extraction and abort prevents further requests',async t => {
  const path = join(await temporary(t),'file')
  let calls = 0
  const request = async () => { calls++; return new Response('ABCDEF') }
  await assert.rejects(download(asset,path,signal,report,request),/SHA-256/)
  await assert.rejects(readFile(path),{code:'ENOENT'})
  await assert.rejects(download(asset,path,AbortSignal.abort(),report,request),{name:'AbortError'})
  assert.equal(calls,3)
})

test('failed replacement leaves current manifest intact',async t => {
  const stateDir = await temporary(t)
  const dir = join(stateDir,'runtime')
  await mkdir(dir)
  const file = join(dir,'current.json')
  const old = JSON.stringify({name:'env-12345678-1234-1234-1234-123456789abc'})
  await writeFile(file,old)
  await assert.rejects(prepareRuntime({stateDir,signal,report,rebuild:true,detect:async()=>{throw Error('offline')}}),/offline/)
  assert.equal(await readFile(file,'utf8'),old)
})

test('disable preserves private runtime and native uninstall removes only plugin state',async t => {
  const root = await temporary(t)
  const stateDir = join(root,'video-to-text')
  const marker = join(stateDir,'runtime','marker')
  await mkdir(join(stateDir,'runtime'),{recursive:true})
  await writeFile(marker,'installed')
  await writeFile(join(root,'other'),'unrelated')
  for (const reason of ['disable','remove']) {
    const hooks = {}
    const effects = []
    apply({on:(name,fn)=>{hooks[name]=fn},webServer:{register:()=>()=>{}},effect:fn=>effects.push(fn())},{stateDir})
    hooks['plugin-manager/operation']({phase:'started',reason,stage:'remove',target:'@local/dsh-video-to-text'})
    for (const dispose of effects.reverse()) await dispose()
    if (reason==='disable') assert.equal(await readFile(marker,'utf8'),'installed')
    else await assert.rejects(readFile(marker),{code:'ENOENT'})
  }
  assert.equal(await readFile(join(root,'other'),'utf8'),'unrelated')
})
