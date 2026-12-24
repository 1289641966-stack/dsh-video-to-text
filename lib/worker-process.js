import { spawn } from 'node:child_process'
import readline from 'node:readline'
import { fileURLToPath } from 'node:url'
import { PluginError, cancellationError, logWarning } from './errors.js'

const PLUGIN_DIR = fileURLToPath(new URL('../', import.meta.url))

/**
 * Spawn a worker that emits NDJSON. All worker errors are translated into
 * PluginError with a machine-readable code; cancellation kills and joins the
 * child before the promise rejects.
 */
export function runJsonLinesProcess(command, args, { signal, onEvent, env, cwd, missingCode, missingMessage } = {}) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(cancellationError())
      return
    }
    let child
    try {
      child = spawn(command, args, {
        cwd: cwd || PLUGIN_DIR,
        env: env || process.env,
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe'],
      })
    } catch (error) {
      reject(new PluginError(missingCode || 'WORKER_START_FAILED', error?.message || 'Worker could not start', 500))
      return
    }
    let settled = false
    let errorEvent = null
    let doneEvent = null
    let stderrTail = ''
    const stdout = readline.createInterface({ input: child.stdout, crlfDelay: Infinity })

    const settle = (error, value) => {
      if (settled) return
      settled = true
      cleanup()
      if (error) reject(error)
      else resolve(value)
    }
    const killChild = () => {
      if (settled) return
      try { child.kill() } catch { /* already gone */ }
    }
    const cleanup = () => {
      signal?.removeEventListener('abort', killChild)
      stdout.close()
      child.stdout?.destroy()
      child.stderr?.destroy()
    }
    signal?.addEventListener('abort', killChild, { once: true })

    stdout.on('line', line => {
      if (!line.trim()) return
      let event
      try { event = JSON.parse(line) } catch { return }
      if (event.type === 'error') errorEvent = event
      if (event.type === 'done') doneEvent = event
      try { onEvent?.(event) } catch (error) { logWarning('Worker event listener failed:', error?.message || error) }
    })
    child.stderr?.on('data', chunk => {
      stderrTail = (stderrTail + chunk.toString('utf8')).slice(-6000)
    })
    child.once('error', error => {
      if (error?.code === 'ENOENT') settle(new PluginError(missingCode || 'WORKER_MISSING', missingMessage || '找不到本机运行环境。', 503))
      else settle(new PluginError('WORKER_START_FAILED', error?.message || 'Worker could not start', 500))
    })
    child.once('close', code => {
      if (settled) return
      if (signal?.aborted) {
        settle(cancellationError())
        return
      }
      if (code === 0 && !errorEvent) {
        settle(null, doneEvent || {})
        return
      }
      const message = errorEvent?.message || stderrTail.trim().split('\n').slice(-4).join('\n') || `Worker exited with code ${code}`
      const workerCode = errorEvent?.code || 'WORKER_FAILED'
      settle(new PluginError(workerCode, message, 502))
    })
  })
}
