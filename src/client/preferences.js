function aiModelValue(provider, model) {
  return provider && model ? JSON.stringify([String(provider), String(model)]) : ''
}

function parseAiModelValue(value) {
  if (typeof value !== 'string' || !value) return null
  try {
    const parsed = JSON.parse(value)
    if (Array.isArray(parsed) && parsed.length === 2 && typeof parsed[0] === 'string' && typeof parsed[1] === 'string' && parsed[0] && parsed[1]) {
      return { provider: parsed[0], model: parsed[1] }
    }
  } catch { /* treat as the DSH default */ }
  return null
}

function resolveSelectedAiModel(prefs, server) {
  const parsed = parseAiModelValue(prefs?.aiModel)
  if (!parsed) return null
  const models = server?.aiModels?.models
  if (!Array.isArray(models) || !models.some(item => item.provider === parsed.provider && item.model === parsed.model)) return null
  return parsed
}

function aiModelSelectOptions(aiModels, t) {
  const catalog = aiModels && typeof aiModels === 'object' ? aiModels : {}
  const models = Array.isArray(catalog.models) ? catalog.models : []
  const fallback = catalog.default && catalog.default.provider && catalog.default.model ? catalog.default : null
  const defaultModel = fallback ? models.find(item => item.provider === fallback.provider && item.model === fallback.model) : null
  const defaultName = defaultModel?.name || fallback?.model || ''
  const result = [h('option', { key: 'dsh-default', value: '' },
    defaultName ? fmt(t, 'aiModelDefault', { name: defaultName }) : t('aiModelDefaultPlain'))]
  const groups = new Map()
  for (const item of models) {
    if (!item || !item.provider || !item.model) continue
    const label = item.providerName || item.provider
    if (!groups.has(label)) groups.set(label, [])
    groups.get(label).push(item)
  }
  for (const [label, items] of groups.entries()) {
    result.push(h('optgroup', { key: label, label },
      items.map(item => h('option', { key: `${item.provider}:${item.model}`, value: aiModelValue(item.provider, item.model) },
        item.name || item.model))))
  }
  return result
}

function countGlossaryEntries(raw) {
  let count = 0
  for (const rawLine of String(raw || '').split(/\r?\n/)) {
    const line = rawLine.trim()
    if (!line || line.startsWith('#')) continue
    if (line.includes('=>')) count += 1
    else count += line.split(/[，,、;；]+/).filter(part => part.trim()).length
  }
  return count
}

function defaultPrefsFromState(state) {
  const defaults = state && state.defaults ? state.defaults : {}
  const language = LANGUAGE_OPTIONS.includes(defaults.language) ? defaults.language : 'auto'
  return {
    mode: 'file',
    localLanguage: language,
    localOcr: defaults.ocr !== false,
    localDiarize: defaults.localDiarize === true,
    urlLanguage: language,
    urlOcr: defaults.urlOcr === true,
    urlDiarize: defaults.urlDiarize === true,
    diarizeSpeakers: 0,
    localAiProofread: false,
    urlAiProofread: false,
    aiInstructions: '',
    aiModel: '',
    ocrIntervalSeconds: Number(defaults.ocrIntervalSeconds) || 8,
    terms: '',
  }
}

function readStoredPrefs() {
  try {
    const raw = transientPrefsJson
    if (!raw) return null
    const value = JSON.parse(raw)
    if (!value || typeof value !== 'object') return null
    const fallbackLanguage = LANGUAGE_OPTIONS.includes(value.language) ? value.language : 'auto'
    const localLanguage = LANGUAGE_OPTIONS.includes(value.localLanguage) ? value.localLanguage : fallbackLanguage
    const urlLanguage = LANGUAGE_OPTIONS.includes(value.urlLanguage) ? value.urlLanguage : fallbackLanguage
    const localOcr = value.localOcr !== undefined ? value.localOcr !== false : value.ocr !== false
    const localDiarize = value.localDiarize === true
    const urlOcr = value.urlOcr === true
    const urlDiarize = value.urlDiarize === true
    const localAiProofread = value.localAiProofread === true
    const urlAiProofread = value.urlAiProofread === true
    const diarizeSpeakers = Number.isInteger(Number(value.diarizeSpeakers))
      ? Math.min(8, Math.max(0, Number(value.diarizeSpeakers))) : 0
    const interval = Number(value.ocrIntervalSeconds)
    return {
      illustrated: value.illustrated === true,
      mode: value.mode === 'url' ? 'url' : 'file',
      localLanguage,
      localOcr,
      localDiarize,
      urlLanguage,
      urlOcr,
      urlDiarize,
      diarizeSpeakers,
      fastPair: value.fastPair === true && diarizeSpeakers === 2,
      localAiProofread,
      urlAiProofread,
      aiInstructions: typeof value.aiInstructions === 'string' ? value.aiInstructions.slice(0, 1200) : '',
      aiModel: typeof value.aiModel === 'string' ? value.aiModel.slice(0, 500) : '',
      ocrIntervalSeconds: Number.isFinite(interval) ? Math.min(OCR_INTERVAL_MAX, Math.max(OCR_INTERVAL_MIN, interval)) : 8,
      terms: typeof value.terms === 'string' ? value.terms.slice(0, 20000) : '',
    }
  } catch {
    return null
  }
}

async function requestJson(path, options) {
  let response
  try {
    response = await fetch(path, {
      credentials: 'same-origin',
      cache: 'no-store',
      ...(options || {}),
      headers: {
        accept: 'application/json',
        ...(options && options.headers ? options.headers : {}),
      },
    })
  } catch (cause) {
    const error = new Error('Network request failed')
    error.code = 'NETWORK_ERROR'
    error.cause = cause
    throw error
  }
  let payload
  try { payload = await response.json() } catch { payload = undefined }
  if (!response.ok || !payload || payload.ok === false) {
    const info = payload && payload.error ? payload.error : {}
    const error = new Error(info.message || `HTTP ${response.status}`)
    error.code = info.code || `HTTP_${response.status}`
    error.status = response.status
    throw error
  }
  return payload
}
