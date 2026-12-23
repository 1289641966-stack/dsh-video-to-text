/**
 * Native plugin-detail uninstall support.
 *
 * DSH announces a removal before it unloads the plugin, but does not call a
 * plugin-specific "uninstall" callback afterwards. We remember that the
 * current unload was a real removal (not a disable, Host reload or update) and
 * let the plugin's own awaited disposal hook remove its private state.
 */
import { promises as fs } from 'node:fs'
import path from 'node:path'

const RETRYABLE = new Set(['EBUSY', 'ENOTEMPTY', 'EPERM', 'EACCES'])

export function isNativeUninstallOperation(operation, packageName) {
  return Boolean(operation)
    && operation.phase === 'started'
    && operation.reason === 'remove'
    && operation.stage === 'remove'
    && operation.target === packageName
}

/**
 * Return a synchronous predicate for the cleanup registered by this plugin
 * instance. Updates also remove the old bundle internally, so their update
 * progress events suppress the cleanup and the new version keeps its data.
 */
export function trackNativeUninstall(ctx, packageName) {
  let requested = false
  let updating = false
  if (ctx && typeof ctx.on === 'function') {
    ctx.on('plugin-manager/update-state', (progress) => {
      if (progress?.step === 'removing' || progress?.step === 'restoring') updating = true
      else if (progress?.step === 'installing') updating = false
    })
    ctx.on('plugin-manager/operation', (operation) => {
      if (operation?.reason !== 'remove') return
      if (operation.phase === 'settled') {
        updating = false
        return
      }
      if (!updating && isNativeUninstallOperation(operation, packageName)) requested = true
    })
  }
  return () => requested
}

/** Remove one plugin-owned path, retrying the usual short Windows file locks. */
export async function removeOwnedPath(target, { attempts = 12, delayMs = 100 } = {}) {
  const resolved = path.resolve(target)
  if (!target || resolved === path.parse(resolved).root) {
    throw new Error(`refusing to remove unsafe plugin data path: ${target}`)
  }
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    try {
      await fs.rm(resolved, { recursive: true, force: true })
      return
    } catch (error) {
      if (error?.code === 'ENOENT') return
      if (!RETRYABLE.has(error?.code) || attempt === attempts) throw error
      await new Promise(resolve => setTimeout(resolve, delayMs * attempt))
    }
  }
}
