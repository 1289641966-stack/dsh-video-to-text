import { prepareRuntime } from '../lib/runtime.js'
import { homedir } from 'node:os'
import { resolve } from 'node:path'

const controller = new AbortController()
process.once('SIGINT', () => controller.abort())
let last
const result = await prepareRuntime({
  stateDir: resolve(process.env.DSH_HOME || resolve(homedir(),'.dsh'), 'video-to-text'),
  configured: '', signal: controller.signal, rebuild: process.argv.includes('--rebuild'),
  report(stage, detail) {
    const line = [stage,detail].join(' ').trim()
    if (line !== last) console.log(line)
    last = line
  },
})
console.log('Ready',result.version,result.exe)
