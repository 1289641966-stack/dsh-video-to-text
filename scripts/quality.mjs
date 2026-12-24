// Maintained in dsh-plugins/shared. Each repository also works on its own.
import { readFileSync, readdirSync, statSync, mkdtempSync, rmSync, copyFileSync, mkdirSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { pathToFileURL } from 'node:url'
import { tmpdir } from 'node:os'
import { execFileSync } from 'node:child_process'
import assert from 'node:assert/strict'

const dir = join(import.meta.dirname, '..')
const read = file => readFileSync(join(dir, file), 'utf8')
const pkg = JSON.parse(read('package.json'))
assert.match(pkg.name, /^@local\/dsh-[a-z-]+$/)
assert.match(pkg.version, /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/)
assert.ok(pkg.engines?.dsh)
assert.equal(pkg.dsh.bundle.patch, './cordis.patch.yml')
assert.equal(pkg.dsh.client.platform, 'web')
assert.ok(read('cordis.patch.yml').includes(pkg.name))
for (const [key, value] of Object.entries({ '.': './index.js', './client': './client.js', './icon': './icon.svg', './locale/*.json': './locale/*.json' })) {
  assert.equal(pkg.exports[key], value)
}
function leaves(value, key = '') {
  if (typeof value === 'string') {
    assert.ok(value.trim(), 'Empty translation ' + key)
    return [key]
  }
  assert.ok(value && typeof value === 'object' && !Array.isArray(value), key)
  return Object.keys(value).sort().flatMap(k => leaves(value[k], key + '/' + k))
}
const zh = leaves(JSON.parse(read('locale/zh.json')))
assert.deepEqual(zh, leaves(JSON.parse(read('locale/en.json'))))
assert.ok(zh.includes('/meta/title') && zh.includes('/meta/description'))

// Use the actual npm file list and import from a clean directory to detect missing runtime modules.
const command = process.env.npm_execpath
assert.ok(command, 'Use npm run quality')
const [pack] = JSON.parse(execFileSync(process.execPath, [command, 'pack', '--dry-run', '--ignore-scripts', '--json'], { cwd: dir, encoding: 'utf8' }))
const files = new Set(pack.files.map(f => f.path.replaceAll('\\', '/')))
const required = ['package.json','index.js','client.js','cordis.patch.yml','icon.svg','README.md','locale/zh.json','locale/en.json']
for (const sub of ['lib','workers','python','assets']) {
  if (!statSync(join(dir, sub), { throwIfNoEntry: false })?.isDirectory()) continue
  for (const name of readdirSync(join(dir, sub))) {
    if (/\.(js|mjs|py|xlsx)$/.test(name)) required.push(sub + '/' + name)
  }
}
for (const f of required) assert.ok(files.has(f), 'Missing in npm pack: ' + f)
const staging = mkdtempSync(join(tmpdir(), 'dsh-pack-'))
try {
  for (const f of files) {
    const target = join(staging, f)
    mkdirSync(dirname(target), { recursive: true })
    copyFileSync(join(dir, f), target)
  }
  const host = await import(pathToFileURL(join(staging, 'index.js')).href)
  assert.equal(typeof host.apply, 'function')
  execFileSync(process.execPath, ['--check', join(staging, 'client.js')])
} finally { rmSync(staging, { recursive: true, force: true }) }
console.log(pkg.name, pkg.version, 'OK', files.size, 'packaged files')
assert.equal((read('client.js').match(/function EnvironmentCheck\(/g) || []).length,1)
assert.ok(files.has('lib/environment.js'))
assert.ok(read('client.js').includes('/api/plugin-check/'+pkg.name.split('/').pop()))
if (pkg.name === '@local/dsh-project-memory') {
  for (const file of ['client.memory.js','client.locales.js','vendor/dsh-ai-for-memory/index.js','vendor/dsh-ai-for-memory/lib/scopes.js','vendor/schemastery/index.mjs','vendor/cosmokit/index.js']) assert.ok(files.has(file),file)
}
