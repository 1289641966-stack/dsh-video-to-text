// Bootstrap without relying on pip, Python, a shell or system archive tools.
import { promises as fs } from 'node:fs'
import { createHash, randomUUID } from 'node:crypto'
import { inflateRawSync } from 'node:zlib'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { assets } from './uv-assets.js'

export const sha = bytes => createHash('sha256').update(bytes).digest('hex')
export async function atomicFile(target, data, mode = 0o600) {
  const tmp = target + '.' + randomUUID() + '.tmp'
  try {
    await fs.writeFile(tmp, data, { mode, flag: 'wx' })
    await fs.rename(tmp, target)
  } finally { await fs.rm(tmp, { force:true }).catch(() => {}) }
}

// Input must be an exact hash match for the pinned PyPI wheel. Read one entry
// from the central directory and never use archive paths as filesystem names.
export function uvBinary(bytes, windows) {
  const end = bytes.lastIndexOf(Buffer.from([80,75,5,6]))
  if (end < 0) throw Error('Invalid uv wheel')
  let offset = bytes.readUInt32LE(end + 16)
  const target = 'uv-0.12.3.data/scripts/' + (windows ? 'uv.exe' : 'uv')
  for (let n = bytes.readUInt16LE(end + 10); n > 0; n--) {
    if (bytes.readUInt32LE(offset) !== 0x02014b50) throw Error('Invalid wheel directory')
    const nameLen = bytes.readUInt16LE(offset+28)
    if (bytes.toString('utf8',offset+46,offset+46+nameLen) === target) {
      const method = bytes.readUInt16LE(offset+10)
      const local = bytes.readUInt32LE(offset+42)
      const begin = local + 30 + bytes.readUInt16LE(local+26) + bytes.readUInt16LE(local+28)
      const compressed = bytes.subarray(begin, begin + bytes.readUInt32LE(offset+20))
      const data = method === 8 ? inflateRawSync(compressed,{maxOutputLength:128*1024*1024}) : compressed
      if (![0,8].includes(method) || data.length !== bytes.readUInt32LE(offset+24)) throw Error('Invalid uv executable')
      return data
    }
    offset += 46 + nameLen + bytes.readUInt16LE(offset+30) + bytes.readUInt16LE(offset+32)
  }
  throw Error('Missing uv executable')
}

export async function download(asset, file, signal, report, request = fetch) {
  for (let attempt = 0; attempt < 3; attempt++) {
    signal.throwIfAborted()
    try {
      let size = (await fs.stat(file).catch(() => null))?.size || 0
      if (size > asset.size) { await fs.rm(file); size = 0 }
      if (size < asset.size) {
        const response = await request(asset.url, {
          headers: size ? { Range: 'bytes=' + size + '-' } : {},
          signal: AbortSignal.any([signal, AbortSignal.timeout(300000)]),
        })
        if (response.status === 200) size = 0
        else if (response.status !== 206 || !response.headers.get('content-range')?.startsWith('bytes ' + size + '-')) {
          await response.body?.cancel()
          throw Error('PyPI HTTP ' + response.status)
        }
        const handle = await fs.open(file, size ? 'a' : 'w', 0o600)
        try {
          for await (const chunk of response.body) {
            size += chunk.length
            if (size > asset.size) throw Error('Unexpected download size')
            await handle.writeFile(chunk)
            report('bootstrap', Math.floor(100 * size / asset.size) + '%')
          }
        } finally { await handle.close() }
      }
      const bytes = await fs.readFile(file)
      if (bytes.length < asset.size) throw Error('Incomplete download')
      if (sha(bytes) === asset.hash) return bytes
      await fs.rm(file, {force:true})
      throw Error('uv SHA-256 mismatch')
    } catch (error) {
      signal.throwIfAborted()
      if (attempt === 2) throw error
      await delay(350 * 2 ** attempt,undefined,{signal})
    }
  }
}

export async function bootstrap(dir, signal, report) {
  const platform = process.platform + '-' + process.arch
  const asset = assets[platform]
  if (!asset) throw Error('暂不支持自动安装的平台 ' + platform)
  await fs.mkdir(dir, {recursive:true, mode:0o700})
  const file = join(dir, asset.hash + '.whl')
  const exe = join(dir, process.platform === 'win32' ? 'uv.exe' : 'uv')
  report('bootstrap','')
  const binary = uvBinary(await download(asset,file,signal,report), process.platform === 'win32')
  const old = await fs.readFile(exe).catch(() => null)
  if (!old?.equals(binary)) await atomicFile(exe,binary,0o700)
  return exe
}
