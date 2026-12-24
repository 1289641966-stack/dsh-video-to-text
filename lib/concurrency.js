/**
 * Per-job run tracking for concurrent transcription and proofreading.
 *
 * A job owns at most one current run. Starting automatic proofreading replaces
 * the completed pipeline run, so releasing the pipeline must not accidentally
 * clear the replacement.
 */
export class ActiveRunRegistry {
  constructor() {
    this.runs = new Map()
  }

  get size() {
    return this.runs.size
  }

  get(jobId) {
    return this.runs.get(jobId)
  }

  has(jobId) {
    return this.runs.has(jobId)
  }

  set(jobId, run) {
    this.runs.set(jobId, run)
    return run
  }

  /** Remove a run only when it is still the current run for that job. */
  release(jobId, run) {
    if (this.runs.get(jobId) !== run) return false
    this.runs.delete(jobId)
    return true
  }

  values() {
    return [...this.runs.values()]
  }

  clear() {
    this.runs.clear()
  }
}

/** Jobs visible as active in the API: uploading, transcribing or proofreading. */
export function listActiveJobIds(jobs, runs) {
  const ids = []
  for (const job of jobs) {
    if (job.status === 'processing' || runs.has(job.id)) ids.push(job.id)
  }
  return ids
}

/** Slots are held by unfinished transcription/upload jobs, not AI proofreading. */
export function countActiveTranscriptions(jobs) {
  let count = 0
  for (const job of jobs) {
    if (job.status === 'processing') count += 1
  }
  return count
}

/** Wait for a promise, but let a job stop waiting as soon as it is cancelled. */
export function waitForTurn(promise, signal) {
  if (signal?.aborted) return Promise.reject(signal.reason || new Error('Aborted'))
  return new Promise((resolve, reject) => {
    let done = false
    const settle = (callback, value) => {
      if (done) return
      done = true
      signal?.removeEventListener('abort', onAbort)
      callback(value)
    }
    const onAbort = () => settle(reject, signal.reason || new Error('Aborted'))
    signal?.addEventListener('abort', onAbort, { once: true })
    promise.then(
      value => settle(resolve, value),
      error => settle(reject, error),
    )
    if (signal?.aborted) onAbort()
  })
}

/**
 * Serialize access to a shared mutable resource (for example, model
 * downloads). Waiting is cancellable and an aborted waiter never releases the
 * active owner's turn.
 */
export async function withAbortableLock(locks, key, signal, task) {
  const previous = locks.get(key) || Promise.resolve()
  let release
  const gate = new Promise(resolve => { release = resolve })
  const own = previous.then(() => gate)
  locks.set(key, own)
  own.then(() => {
    if (locks.get(key) === own) locks.delete(key)
  })
  try {
    await waitForTurn(previous, signal)
    if (signal?.aborted) throw signal.reason || new Error('Aborted')
    return await task()
  } finally {
    release()
  }
}
