export class PluginError extends Error {
  constructor(code, message, status = 400) {
    super(message)
    this.name = 'PluginError'
    this.code = code
    this.status = status
  }
}

export function publicError(error) {
  if (error instanceof PluginError) return { code: error.code, message: error.message }
  return { code: 'INTERNAL', message: '插件内部错误，请重试。' }
}

export function logWarning(...parts) {
  try { console.warn('[video-to-text]', ...parts) } catch { /* logging must not break a request */ }
}

export function cancellationError() {
  return new PluginError('CANCELLED', '任务已取消。', 499)
}

export function throwIfAborted(signal) {
  if (signal?.aborted) throw cancellationError()
}
