import { spawn } from 'node:child_process'
import { promises as fs, existsSync } from 'node:fs'
import { join, delimiter, resolve } from 'node:path'
import { homedir } from 'node:os'
import { randomUUID } from 'node:crypto'
import { atomicFile, bootstrap, sha } from './bootstrap.js'

const root = resolve(import.meta.dirname, '..')
const lock = join(root,'requirements-runtime.txt')
const check = join(root,'python','check_runtime.py')
const version = '3.12.13'
const win = process.platform === 'win32'
const interpreter = dir => join(dir, win ? 'Scripts/python.exe' : 'bin/python')
const active = new Map()

export function pythonEnv() {
  const env = { ...process.env, PYTHONIOENCODING:'utf-8', PYTHONUTF8:'1', PYTHONNOUSERSITE:'1' }
  for (const key of ['PYTHONHOME','PYTHONPATH','__PYVENV_LAUNCHER__','VIRTUAL_ENV','CONDA_PREFIX']) delete env[key]
  return env
}

export function run(command, args, signal, env = pythonEnv(), timeout = 120000) {
  signal.throwIfAborted()
  return new Promise((done, fail) => {
    const proc = spawn(command,args,{ env, cwd:root, windowsHide:true, stdio:['ignore','pipe','pipe'] })
    let stdout = '', stderr = '', error
    const stop = () => { try { proc.kill('SIGKILL') } catch {} }
    const timer = setTimeout(() => { error = Error('Setup timed out'); stop() },timeout)
    signal.addEventListener('abort',stop,{once:true})
    proc.stdout.on('data', b => { stdout = (stdout + b).slice(-4096) })
    proc.stderr.on('data', b => { stderr = (stderr + b).slice(-4096) })
    proc.once('error', err => { error = err })
    proc.once('close', code => {
      clearTimeout(timer)
      signal.removeEventListener('abort',stop)
      if (signal.aborted) return fail(signal.reason)
      if (error) return fail(error)
      if (code === 0) return done(stdout.trim())
      const detail = stderr.replace(/https?:\/\/\S+/gi, '[URL]').trim().slice(-450)
      fail(Error(detail || 'Process exit ' + code))
    })
  })
}

export async function selfTest(exe, signal) {
  const info = JSON.parse(await run(exe,['-I',check],signal))
  if (!info.ok) throw Error('Runtime validation failed')
  return info.python
}

async function candidates(configured, signal) {
  const home = homedir()
  const list = [configured]
  // Avoid triggering the Microsoft Store or macOS command-line tools installer.
  for (const entry of (process.env.PATH || '').split(delimiter)) {
    if (!entry || (win && /WindowsApps/i.test(entry))) continue
    for (const name of ['python3.12','python3','python']) {
      const file = resolve(entry, name + (win ? '.exe' : ''))
      if (file !== '/usr/bin/python3' && existsSync(file)) list.push(file)
    }
  }
  if (win) {
    if (process.env.LOCALAPPDATA) list.push(join(process.env.LOCALAPPDATA,'Programs','Python','Python312','python.exe'))
  } else {
    list.push(join(home,'.local','bin','python3.12'),'/opt/homebrew/bin/python3.12','/usr/local/bin/python3.12','/usr/bin/python3.12')
  }
  const script = 'import sys, json, importlib.util, platform; print(json.dumps([sys.executable,platform.python_implementation(),sys.version_info[:2],platform.machine(),bool(importlib.util.find_spec("pip"))]))'
  for (const cmd of new Set(list.filter(Boolean))) {
    if (cmd.includes('/') && !existsSync(cmd)) continue
    try {
      const [exe, impl, parts, arch, pip] = JSON.parse(await run(cmd,['-I','-c',script],signal,pythonEnv(),6000))
      if (impl !== 'CPython' || parts.join('.') !== '3.12') continue
      if (!(process.arch === 'arm64' ? /^(arm64|aarch64)$/i : /^(x86_64|amd64)$/i).test(arch)) continue
      // uv can populate an environment without pip. Never install into this interpreter.
      return {exe, pip}
    } catch { signal.throwIfAborted() }
  }
}

export async function prepareRuntime({ stateDir, configured, signal, report, rebuild = false, detect = candidates }) {
  const dir = join(stateDir,'runtime')
  // A single Host may hot-reload while a cancelled install is still unwinding.
  while (active.has(dir)) await active.get(dir).catch(() => {})
  signal.throwIfAborted()
  const task = prepare()
  active.set(dir,task)
  try { return await task } finally { active.delete(dir) }

  async function prepare() {
    await fs.mkdir(dir,{recursive:true, mode:0o700})
    const key = sha(await fs.readFile(lock)) + '-' + process.platform + '-' + process.arch
    const manifest = join(dir,'current.json')
    const previous = await fs.readFile(manifest,'utf8').then(JSON.parse).catch(() => null)
    const valid = /^env-[0-9a-f-]{36}$/.test(previous?.name || '')
    if (!rebuild && valid && previous.key === key && previous.configured === configured) {
      report('check','')
      const exe = interpreter(join(dir,previous.name))
      try { return { exe, version:await selfTest(exe,signal) } }
      catch { signal.throwIfAborted() }
    }
    report('detect','')
    const local = await detect(configured,signal)
    const uv = await bootstrap(dir,signal,report)
    const env = pythonEnv()
    for (const key of Object.keys(env)) if (key.startsWith('UV_')) delete env[key]
    Object.assign(env, {
      UV_CACHE_DIR:join(dir,'cache'), UV_PYTHON_INSTALL_DIR:join(dir,'python'),
      UV_NO_PROGRESS:'1', UV_HTTP_RETRIES:'3', UV_HTTP_TIMEOUT:'90',
      UV_LINK_MODE:'copy', UV_NO_MODIFY_PATH:'1',
    })
    const invoke = args => run(uv,['--no-config',...args],signal,env,900000)
    async function install(base) {
      const name = 'env-' + randomUUID()
      const location = join(dir,name)
      const exe = interpreter(location)
      try {
        report('venv','')
        await invoke(['venv','--no-python-downloads','--python',base,location])
        report('packages','')
        await invoke(['pip','install','--python',exe,'--require-hashes','--only-binary',':all:','-r',lock])
        report('check','')
        const verified = await selfTest(exe,signal)
        signal.throwIfAborted()
        await atomicFile(manifest,JSON.stringify({name,key,configured,version:verified}))
        if (valid && previous.name !== name) {
          await fs.rm(join(dir,previous.name),{recursive:true,force:true}).catch(() => {})
        }
        return {exe,version:verified}
      } catch (error) {
        await fs.rm(location,{recursive:true,force:true,maxRetries:2}).catch(() => {})
        throw error
      }
    }
    if (local) {
      try { return await install(local.exe) }
      catch (error) {
        signal.throwIfAborted()
        if (/network|timed out|HTTP |disk space|ENOSPC/i.test(error.message)) throw error
      }
    }
    report('python','')
    const managed = async () => {
      const exe = await invoke(['python','find','--managed-python','--no-python-downloads',version])
      if (!resolve(exe).startsWith(resolve(env.UV_PYTHON_INSTALL_DIR) + (win ? '\\' : '/'))) throw Error('Invalid managed Python path')
      await run(exe,['-I','-c','import ssl, sys; assert sys.version_info[:3] == (3,12,13)'],signal)
      return exe
    }
    let exe
    try { exe = await managed() } catch {
      signal.throwIfAborted()
      await invoke(['python','install',version,'--no-bin','--no-registry','--reinstall'])
      exe = await managed()
    }
    return install(exe)
  }
}
