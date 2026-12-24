function CopyButton({ label, copiedLabel, state, onClick, disabled, className }) {
  const active = state === 'ok' || state === 'failed'
  return h('button', {
    type: 'button', className: className || 'vt-btn is-sm', onClick, disabled: Boolean(disabled),
  },
  active && state === 'ok' ? h(CheckIcon, { size: 13 }) : h(CopyIcon, { size: 13 }),
  h('span', null, active ? copiedLabel : label))
}

function ComposeView({
  server, prefs, onPrefChange, onModeChange, busy, uploadError, onFile,
  onUrlSubmit, linkSubmitting, onViewActive, runningCount, maxConcurrent, t,
}) {
  const inputRef = useRef(null)
  const dragDepth = useRef(0)
  const [dragging, setDragging] = useState(false)
  const [urlValue, setUrlValue] = useState('')
  const [intervalText, setIntervalText] = useState(() => String(prefs.ocrIntervalSeconds ?? 8))
  const mode = prefs.mode === 'url' ? 'url' : 'file'
  const isUrl = mode === 'url'
  const blocked = !server?.runtime?.pythonReady || Boolean(busy) || Boolean(linkSubmitting)
  const capacityMessage = fmt(t, 'uploadBusy', { max: maxConcurrent })
  const runningMessage = fmt(t, 'uploadConcurrent', { running: runningCount, max: maxConcurrent })
  const canConfigure = !blocked
  const canUpload = !blocked && !isUrl
  const maxSize = server?.limits?.maxUploadBytes || 4 * 1024 ** 3
  const maxGlossary = server?.limits?.glossaryMaxChars || 20000
  const maxLabel = formatBytes(maxSize)
  const currentLanguage = isUrl ? prefs.urlLanguage : prefs.localLanguage
  const currentOcr = isUrl ? Boolean(prefs.urlOcr) : Boolean(prefs.localOcr)
  const currentDiarize = isUrl ? Boolean(prefs.urlDiarize) : Boolean(prefs.localDiarize)
  const currentAiProofread = isUrl ? Boolean(prefs.urlAiProofread) : Boolean(prefs.localAiProofread)
  const chosenAiModel = resolveSelectedAiModel(prefs, server)
  const currentAiModelValue = chosenAiModel ? aiModelValue(chosenAiModel.provider, chosenAiModel.model) : ''
  useEffect(() => {
    setIntervalText(String(prefs.ocrIntervalSeconds ?? 8))
  }, [prefs.ocrIntervalSeconds])
  const detectedPlatform = detectLinkPlatform(urlValue)
  const glossaryCount = countGlossaryEntries(prefs.terms)

  const openPicker = () => {
    if (canUpload) inputRef.current?.click()
  }
  const onDrop = (event) => {
    event.preventDefault()
    dragDepth.current = 0
    setDragging(false)
    if (!canUpload) return
    const file = Array.from(event.dataTransfer?.files||[])
    if (file) onFile(file)
  }
  const onKeyDown = (event) => {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault()
      openPicker()
    }
  }
  const onUrlFormSubmit = (event) => {
    event.preventDefault()
    if (blocked) return
    onUrlSubmit(urlValue)
  }
  const onIntervalInput = (value) => {
    setIntervalText(value)
    const number = Number(value)
    if (value.trim() !== '' && Number.isFinite(number) && number >= OCR_INTERVAL_MIN && number <= OCR_INTERVAL_MAX) {
      onPrefChange({ ocrIntervalSeconds: number })
    }
  }
  const onIntervalBlur = () => {
    const number = Number(intervalText)
    if (intervalText.trim() === '' || !Number.isFinite(number) || number < OCR_INTERVAL_MIN || number > OCR_INTERVAL_MAX) {
      setIntervalText(String(prefs.ocrIntervalSeconds ?? 8))
    }
  }
  const localError = uploadError ? localizedUploadError(uploadError, t, maxSize) : null
  const features = [
    ['local', h(LockIcon, { size: 18 }), t('feature.localTitle'), t('feature.localDesc')],
    ['speech', h(WaveIcon, { size: 18 }), t('feature.speechTitle'), t('feature.speechDesc')],
    ['ocr', h(ScanIcon, { size: 18 }), t('feature.ocrTitle'), t('feature.ocrDesc')],
    ['export', h(DocIcon, { size: 18 }), t('feature.exportTitle'), t('feature.exportDesc')],
  ]
  const sourceSwitch = h('div', { className: 'vt-source-switch', role: 'group', 'aria-label': t('sourceModeLabel') },
    h('button', {
      type: 'button', className: `vt-source-tab ${!isUrl ? 'is-active' : ''}`.trim(),
      'aria-pressed': !isUrl, disabled: Boolean(linkSubmitting),
      onClick: () => onModeChange('file'),
    }, h(UploadIcon, { size: 16 }), t('sourceLocal')),
    h('button', {
      type: 'button', className: `vt-source-tab ${isUrl ? 'is-active' : ''}`.trim(),
      'aria-pressed': isUrl, disabled: Boolean(linkSubmitting),
      onClick: () => onModeChange('url'),
    }, h(LinkIcon, { size: 16 }), t('sourceUrl')))

  const fileSource = h(React.Fragment, null,
    h('input', {
      ref: inputRef, type: 'file',multiple:true, className: 'vt-sr', accept: ACCEPT, tabIndex: -1,
      'aria-hidden': true, onChange: event => {
        const file = Array.from(event.target.files||[])
        event.target.value = ''
        if (file) onFile(file)
      },
    }),
    h('div', {
      className: `vt-dropzone ${dragging ? 'is-drag' : ''} ${!canUpload ? 'is-busy' : ''}`.trim(),
      role: 'button', tabIndex: canUpload ? 0 : -1, 'aria-disabled': !canUpload,
      'aria-label': canUpload ? t('uploadCta') : capacityMessage,
      onClick: openPicker, onKeyDown,
      onDragEnter: event => {
        event.preventDefault(); event.stopPropagation()
        if (!canUpload) return
        dragDepth.current += 1; setDragging(true)
      },
      onDragOver: event => { event.preventDefault(); event.stopPropagation() },
      onDragLeave: event => {
        event.preventDefault(); event.stopPropagation()
        dragDepth.current = Math.max(0, dragDepth.current - 1)
        if (dragDepth.current === 0) setDragging(false)
      },
      onDrop,
    },
    h('span', { className: 'vt-drop-icon' }, h(UploadIcon, { size: 27 })),
    h('span', { className: 'vt-drop-copy' },
      h('span', { className: 'vt-drop-title' }, dragging && canUpload ? t('uploadDropActive') : t('uploadCta')),
      h('span', { className: 'vt-drop-sub' }, dragging && canUpload ? t('uploadDropActive') : t('uploadDrop')),
      h('span', { className: 'vt-drop-sub' }, fmt(t, 'uploadFormats', { size: maxLabel }))),
    h('span', { className: 'vt-drop-cta', 'aria-hidden': true }, h(PlusIcon, { size: 14 }), t('uploadCta'))))

  const urlSource = h(React.Fragment, null,
    h('form', { className: 'vt-link-form', onSubmit: onUrlFormSubmit },
      h('label', { className: 'vt-sr', htmlFor: 'vt-url-input' }, t('urlInputLabel')),
      h('div', { className: 'vt-url-row' },
        h('span', { className: 'vt-url-icon', 'aria-hidden': true }, h(LinkIcon, { size: 20 })),
        h('input', {
          id: 'vt-url-input', className: 'vt-url-input', type: 'text', value: urlValue,
          onChange: event => setUrlValue(event.target.value),
          placeholder: t('urlPlaceholder'), disabled: blocked,
          autoComplete: 'off', autoCapitalize: 'off', spellCheck: false,
        }),
        h('button', {
          type: 'submit', className: 'vt-btn is-primary vt-url-submit', disabled: blocked,
        }, linkSubmitting ? h(Spinner, { size: 15 }) : h(LinkIcon, { size: 15 }),
        linkSubmitting ? t('urlSubmitting') : t('urlSubmit'))),
      h('div', { className: 'vt-url-platforms' },
        h('span', { className: 'vt-url-platforms-label' }, t('urlPlatformsLabel')),
        ['douyin', 'bilibili', 'youtube'].map(platform => h('span', {
          key: platform, className: `vt-platform-chip ${detectedPlatform === platform ? 'is-active' : ''}`.trim(),
        }, platformLabel(platform, t))),
        detectedPlatform ? h('span', { className: 'vt-url-detected' },
          h(CheckCircleIcon, { size: 12 }), fmt(t, 'urlDetected', { platform: platformLabel(detectedPlatform, t) })) : null),
      h('ul', { className: 'vt-url-notes' },
        h('li', null, h(InfoIcon, { size: 13 }), h('span', null, t('urlHint'))),
        h('li', null, h(LockIcon, { size: 13 }), h('span', null, t('urlPrivacy'))))))

  return h(React.Fragment, null,
    h('section', { className: 'vt-card vt-source-panel', 'aria-labelledby': 'vt-hero-title' },
      h('div', { className: 'vt-intro' },
        
        h('h2', { id: 'vt-hero-title' }, t('heroTitle')),
        h('p', { className: 'vt-hero-copy' }, t('heroCopy'))),
      sourceSwitch,
      isUrl ? urlSource : fileSource,
      busy ? h('div', { className: 'vt-banner is-warn', role: 'status', style: { marginTop: 14 } },
        h('span', { className: 'vt-banner-icon' }, h(InfoIcon, { size: 15 })),
        h('span', { className: 'vt-banner-copy' }, capacityMessage),
        h('button', { type: 'button', className: 'vt-btn is-sm vt-banner-action', onClick: onViewActive }, t('viewActive')))
        : runningCount > 0 ? h('div', { className: 'vt-banner is-info', role: 'status', style: { marginTop: 14 } },
          h('span', { className: 'vt-banner-icon' }, h(InfoIcon, { size: 15 })),
          h('span', { className: 'vt-banner-copy' }, runningMessage),
          h('button', { type: 'button', className: 'vt-btn is-sm vt-banner-action', onClick: onViewActive }, t('viewActive'))) : null,
      localError ? h('div', { className: 'vt-banner', role: 'alert', style: { marginTop: 12 } },
        h('span', { className: 'vt-banner-icon' }, h(AlertIcon, { size: 15 })),
        h('span', { className: 'vt-banner-copy' }, localError)) : null),
    h('section', { className: 'vt-card vt-options-panel', 'aria-labelledby': 'vt-options-title' },
      h('div', { className: 'vt-panel-head' },
        h('h3', { id: 'vt-options-title', className: 'vt-panel-title' }, t('optionsTitle'))),
      h('div', { className: 'vt-options', role: 'group', 'aria-label': t('optionsTitle') },
        h('div', { className: 'vt-field-grid' },
          h('label', { className: 'vt-field' },
            h('span', { className: 'vt-field-label' }, isUrl ? t('optionsUrlLanguage') : t('optionsLanguage')),
            h('span', { className: 'vt-select-wrap' },
              h('select', {
                className: 'vt-select', value: currentLanguage, disabled: !canConfigure,
                onChange: event => onPrefChange(isUrl ? { urlLanguage: event.target.value } : { localLanguage: event.target.value }),
              }, LANGUAGE_OPTIONS.map(code => h('option', { key: code, value: code }, languageLabel(code, t)))),
              h('span', { className: 'vt-select-chev', 'aria-hidden': true }, h(ChevronIcon, { size: 13 })))),
          h('label', { className: 'vt-field' },
            h('span', { className: 'vt-field-label' }, t('optionsOcrInterval')),
            h('input', {
              type: 'text', inputMode: 'decimal', className: 'vt-input-number',
              value: intervalText, disabled: !canConfigure, spellCheck: false, autoComplete: 'off',
              'aria-label': t('optionsOcrInterval'), 'aria-describedby': 'vt-interval-hint',
              onChange: event => onIntervalInput(event.target.value), onBlur: onIntervalBlur,
            }),
            h('p', { id: 'vt-interval-hint', className: 'vt-field-help' }, t('optionsOcrIntervalHint')))),
        h('div', { className: 'vt-toggle-list' },
          h('div', { className: 'vt-switch-field' },
            h('span', { className: 'vt-field-label' }, isUrl ? t('urlOcrTitle') : t('optionsOcr')),
            h('div', { className: 'vt-switch-row' },
              h('button', {
                type: 'button', role: 'switch', className: `vt-switch ${currentOcr ? 'is-on' : ''}`.trim(),
                'aria-checked': currentOcr, 'aria-label': isUrl ? t('urlOcrTitle') : t('optionsOcr'), disabled: !canConfigure,
                onClick: () => onPrefChange(isUrl ? { urlOcr: !currentOcr } : { localOcr: !currentOcr }),
              }, h('span', { className: 'vt-switch-thumb' })),
              h('span', { className: 'vt-switch-desc' }, isUrl ? t('urlOcrDesc') : t('optionsOcrDesc')))),
          h('div', { className: 'vt-switch-field' },
            h('span', { className: 'vt-field-label' }, t('diarizeTitle')),
            h('div', { className: 'vt-switch-row' },
              h('button', {
                type: 'button', role: 'switch', className: `vt-switch ${currentDiarize ? 'is-on' : ''}`.trim(),
                'aria-checked': currentDiarize, 'aria-label': t('diarizeTitle'), disabled: !canConfigure,
                onClick: () => onPrefChange(isUrl ? { urlDiarize: !currentDiarize } : { localDiarize: !currentDiarize }),
              }, h('span', { className: 'vt-switch-thumb' })),
              h('span', { className: 'vt-switch-desc' }, isUrl ? t('diarizeDescUrl') : t('diarizeDescLocal')))),
          currentDiarize ? h('label', { className: 'vt-field vt-subfield' },
            h('span', { className: 'vt-field-label' }, t('diarizeSpeakers')),
            h('span', { className: 'vt-select-wrap' },
              h('select', {
                className: 'vt-select', value: String(prefs.diarizeSpeakers || 0),
                disabled: !canConfigure || !currentDiarize,
                onChange: event => onPrefChange({ diarizeSpeakers: Number(event.target.value) }),
              }, [
                h('option', { key: 'auto', value: '0' }, t('diarizeSpeakersAuto')),
                ...[1, 2, 3, 4, 5, 6, 8].map(n => h('option', { key: n, value: String(n) }, fmt(t, 'diarizeSpeakersN', { n }))),
              ]),
              h('span', { className: 'vt-select-chev', 'aria-hidden': true }, h(ChevronIcon, { size: 13 })))) : null,
          h('div', { className: 'vt-switch-field' },
            h('span', { className: 'vt-field-label' }, t('aiOptionTitle')),
            h('div', { className: 'vt-switch-row' },
              h('button', {
                type: 'button', role: 'switch', className: `vt-switch ${currentAiProofread ? 'is-on' : ''}`.trim(),
                'aria-checked': currentAiProofread, 'aria-label': t('aiOptionTitle'), disabled: !canConfigure,
                onClick: () => onPrefChange(isUrl ? { urlAiProofread: !currentAiProofread } : { localAiProofread: !currentAiProofread }),
              }, h('span', { className: 'vt-switch-thumb' })),
              h('span', { className: 'vt-switch-desc' }, t('aiOptionDesc')))),
          currentAiProofread ? h('div', { className: 'vt-ai-config' },
            h('label', { className: 'vt-field vt-ai-field' },
              h('span', { className: 'vt-field-label', htmlFor: 'vt-ai-model-select' }, t('aiModelLabel')),
              h('span', { className: 'vt-select-wrap' },
                h('select', {
                  id: 'vt-ai-model-select', className: 'vt-select', value: currentAiModelValue, disabled: !canConfigure,
                  'aria-label': t('aiModelLabel'),
                  onChange: event => onPrefChange({ aiModel: event.target.value }),
                }, aiModelSelectOptions(server?.aiModels, t)),
                h('span', { className: 'vt-select-chev', 'aria-hidden': true }, h(ChevronIcon, { size: 13 }))),
              h('p', { className: 'vt-field-help' }, server?.aiModels?.available === false ? t('aiModelUnavailable') : t('aiModelHint'))),
            h('label', { className: 'vt-field vt-ai-field' },
              h('span', { className: 'vt-field-label', htmlFor: 'vt-ai-instructions-input' }, t('aiInstructionsLabel')),
              h('textarea', {
                id: 'vt-ai-instructions-input', className: 'vt-ai-input', rows: 2,
                value: prefs.aiInstructions || '', maxLength: 1200, disabled: !canConfigure,
                placeholder: t('aiInstructionsPlaceholder'), spellCheck: false,
                onChange: event => onPrefChange({ aiInstructions: event.target.value }),
              }))) : null),
        h('details', { className: 'vt-glossary' },
          h('summary', { className: 'vt-glossary-head' },
            h('span', { className: 'vt-field-label' }, t('termsLabel')),
            h('span', { className: 'vt-glossary-count' }, glossaryCount > 0 ? fmt(t, 'termsCount', { n: glossaryCount }) : t('termsEmpty'))),
          h('textarea', {
            id: 'vt-glossary-input', 'aria-label': t('termsLabel'), className: 'vt-glossary-input', rows: 3,
            value: prefs.terms || '', maxLength: maxGlossary, disabled: !canConfigure, spellCheck: false,
            placeholder: t('termsPlaceholder'),
            onChange: event => onPrefChange({ terms: event.target.value }),
          }),
          h('p', { className: 'vt-glossary-help' }, t('termsHelp'))),
        h('p', { className: 'vt-options-note' }, t('optionsNote')))),
    !server || !server.runtime?.modelReady
      ? h('p', { className: 'vt-first-run' }, h(InfoIcon, { size: 13 }), t('uploadFirstRun'))
      : h('p', { className: 'vt-first-run is-ready' }, h(CheckCircleIcon, { size: 14 }), t('uploadModelReady')),
    h('div', { className: 'vt-feature-grid' },
      features.map(([key, icon, title, desc]) => h('article', { key, className: 'vt-feature' },
        h('span', { className: 'vt-feature-icon' }, icon),
        h('div', null, h('h3', null, title), h('p', null, desc))))))
}

function localizedUploadError(error, t, maxSize) {
  const code = error && error.code
  if (code === 'UPLOAD_TOO_LARGE') return fmt(t, 'upload.errorTooLarge', { size: formatBytes(maxSize) })
  if (code === 'UNSUPPORTED_MEDIA') return t('upload.errorUnsupported')
  if (code === 'EMPTY_FILE') return t('upload.errorEmpty')
  return localizedError(error, t)
}

function UploadView({ upload, t, onCancel }) {
  const percent = Math.max(0, Math.min(100, Number(upload.percent) || 0))
  return h(React.Fragment, null,
    h('section', { className: 'vt-card vt-card-pad', 'aria-labelledby': 'vt-upload-title' },
      h('div', { className: 'vt-job-top' },
        h('span', { className: 'vt-file-tile' }, fileIcon(upload.fileName)),
        h('div', { className: 'vt-job-heading' },
          h('h2', { id: 'vt-upload-title' }, upload.fileName),
          h('div', { className: 'vt-meta-row' },
            h('span', { className: 'vt-chip' }, fmt(t, 'jobMetaSize', { value: formatBytes(upload.fileSize) })),
            h('span', { className: 'vt-chip' }, t('status.uploading'))
          )
        )
      ),
      h('div', { style: { marginTop: 20 } },
        h('div', { className: 'vt-progress-title' },
          h('div', null,
            h('h2', { style: { fontSize: 15 } }, t('runningUploadTitle')),
            h('p', { className: 'vt-progress-sub' }, percent >= 99.5 ? t('uploadProcessing') : t('uploadStarting'))
          ),
          h('span', { className: 'vt-progress-num' }, `${Math.round(percent)}%`)
        ),
        h('div', {
          className: 'vt-progress-track', role: 'progressbar', 'aria-label': t('runningUploadTitle'),
          'aria-valuemin': 0, 'aria-valuemax': 100, 'aria-valuenow': Math.round(percent),
        }, h('div', { className: 'vt-progress-fill', style: { width: `${percent}%` } })),
        h('div', { className: 'vt-upload-actions' },
          h('p', { className: 'vt-history-note' }, t('stage.uploading')),
          h('button', { type: 'button', className: 'vt-btn is-danger', onClick: onCancel },
            h(XIcon, { size: 14 }), t('runningUploadCancel'))
        )
      )
    )
  )
}

function RunningView({ job, t, cancelling, cancelError, onCancel }) {
  const progress = job.progress || {}
  const percent = Math.max(0, Math.min(100, Number(progress.percent) || 0))
  const detail = stageDetail(job, t)
  const label = stageLabel(job, t) || t('runningTitle')
  const segments = Array.isArray(job.segments) ? job.segments.slice(-5) : []
  const top = h('div', { className: 'vt-job-top' },
    h('span', { className: 'vt-file-tile' }, fileIcon(job.fileName)),
    h('div', { className: 'vt-job-heading' },
      h('h2', { id: 'vt-running-title' }, job.fileName),
      h(MetaChips, { job, t })),
    h('div', { className: 'vt-job-actions' },
      h('button', {
        type: 'button', className: 'vt-btn is-danger', disabled: cancelling || progress.stage === 'uploading',
        onClick: onCancel,
      },
      cancelling ? h(Spinner, { size: 14 }) : h(XIcon, { size: 14 }),
      cancelling ? t('runningCancelling') : t('runningCancel'))))

  const progressTitle = h('div', { className: 'vt-progress-title' },
    h('div', null,
      h('h2', null, label),
      detail ? h('p', { className: 'vt-progress-sub' }, detail) : null),
    h('span', { className: 'vt-progress-num' }, `${Math.round(percent)}%`))

  const progressTrack = h('div', {
    className: 'vt-progress-track', role: 'progressbar', 'aria-label': label,
    'aria-valuemin': 0, 'aria-valuemax': 100, 'aria-valuenow': Math.round(percent),
  }, h('div', { className: 'vt-progress-fill', style: { width: `${percent}%` } }))

  const partial = segments.length > 0 ? h('div', { className: 'vt-partial' },
    h('h3', null, `${t('runningSegments')} · ${(job.segments || []).length}`),
    h('div', { className: 'vt-partial-list', 'aria-live': 'polite' },
      segments.map((segment, index) => h('div', { key: segment.index ?? `${index}-${segment.start}`, className: 'vt-partial-row' },
        h('span', { className: 'vt-partial-time' }, formatClock(segment.start)),
        h('span', { className: 'vt-partial-text' }, segment.text))))) : null

  const cancelBanner = cancelError ? h('div', { className: 'vt-banner', role: 'alert', style: { marginTop: 14 } },
    h('span', { className: 'vt-banner-icon' }, h(AlertIcon, { size: 15 })),
    h('span', { className: 'vt-banner-copy' }, localizedError(cancelError, t))) : null

  const note = h('p', { className: 'vt-running-note', style: { marginTop: 17 } },
    h(InfoIcon, { size: 13 }), t('runningKeepOpen'))

  return h('section', { className: 'vt-card vt-card-pad', 'aria-labelledby': 'vt-running-title' },
    top,
    h('div', { style: { marginTop: 22 } },
      progressTitle,
      progressTrack,
      h(StageSteps, { job, t }),
      partial,
      cancelBanner,
      note))
}

function FailureView({ job, cancelled, t, onPickAgain, atCapacity, capacityMessage }) {
  const errorText = job.error ? localizedError(job.error, t) : ''
  return h('section', { className: 'vt-card vt-card-pad', role: 'alert' },
    h('div', { className: 'vt-job-top' },
      h('span', { className: 'vt-file-tile' }, fileIcon(job.fileName)),
      h('div', { className: 'vt-job-heading' },
        h('h2', null, job.fileName),
        h(MetaChips, { job, t }))),
    h('div', { className: 'vt-center', style: { minHeight: 0, padding: '28px 8px 16px' } },
      h('span', { className: 'vt-center-icon is-error' }, cancelled ? h(XIcon, { size: 22 }) : h(AlertIcon, { size: 22 })),
      h('h2', null, cancelled ? t('cancelledTitle') : t('failedTitle')),
      h('p', null, cancelled ? t('cancelledDesc') : (errorText || t('error.UNKNOWN'))),
      !cancelled && errorText ? h('p', { style: { opacity: .9 } }, t('failedHint')) : null,
      atCapacity
        ? h('p', { className: 'vt-hint', role: 'status', style: { marginTop: 5 } }, capacityMessage)
        : h('button', { type: 'button', className: 'vt-btn is-primary', onClick: onPickAgain, style: { marginTop: 5 } }, h(PlusIcon, { size: 14 }), t('pickAgain'))))
}

function fileIcon(name) {
  return isAudioName(name) ? h(WaveIcon, { size: 21 }) : h(FilmIcon, { size: 21 })
}
