function HistoryPanel({
  jobs, currentId, t, confirmDeleteId, onSelect, onNew, onAskDelete, onCancelDelete,
  onConfirmDelete, deletingId, busy, busyMessage, locked,
}) {
  const trashRefs = useRef(new Map())
  const mainRefs = useRef(new Map())
  const newRef = useRef(null)
  const previousConfirmRef = useRef(null)

  useEffect(() => {
    const previous = previousConfirmRef.current
    if (confirmDeleteId) {
      previousConfirmRef.current = confirmDeleteId
      return
    }
    if (!previous) return
    previousConfirmRef.current = null
    const trash = trashRefs.current.get(previous)
    if (trash && trash.isConnected && !trash.disabled) {
      trash.focus()
      return
    }
    for (const job of jobs) {
      const button = mainRefs.current.get(job.id)
      if (button && button.isConnected && !button.disabled) {
        button.focus()
        return
      }
    }
    if (newRef.current && newRef.current.isConnected && !newRef.current.disabled) newRef.current.focus()
  }, [confirmDeleteId, jobs])

  return h('aside', { className: 'vt-history', 'aria-label': t('recent') },
    h('div', { className: 'vt-history-head' },
      h('h2', null, t('recent')),
      h('span', { className: 'vt-history-count' }, fmt(t, 'recentCount', { n: jobs.length })),
      h('button', {
        ref: newRef, type: 'button', className: 'vt-btn is-sm', onClick: onNew, disabled: Boolean(busy),
        title: busy ? busyMessage : t('newJob'), 'aria-describedby': busy ? 'vt-history-busy-message' : undefined,
      }, h(PlusIcon, { size: 13 }), t('newJob'))),
    busy ? h('span', { id: 'vt-history-busy-message', className: 'vt-sr' }, busyMessage) : null,
    h('div', { className: 'vt-history-list' },
      jobs.length === 0 ? h('div', { className: 'vt-history-empty' }, t('recent'))
        : jobs.map(entry => h('div', { key: entry.id, className: `vt-history-item ${entry.id === currentId ? 'is-active' : ''}`.trim() },
          h('div', { className: 'vt-history-row' },
            h('button', {
              ref: element => {
                if (element) mainRefs.current.set(entry.id, element)
                else mainRefs.current.delete(entry.id)
              },
              type: 'button', className: 'vt-history-main', onClick: () => onSelect(entry.id),
              'aria-current': entry.id === currentId ? 'true' : undefined,
            },
            h('span', { className: 'vt-history-icon' }, fileIcon(entry.fileName)),
            h('span', { className: 'vt-history-copy' },
              h('span', { className: 'vt-history-name', title: entry.fileName }, entry.fileName),
              h('span', { className: 'vt-history-meta' },
                h('span', { className: `vt-state-dot is-${entry.status === 'processing' ? 'processing' : entry.status}` }),
                h('span', null, historyStatus(entry, t))),
              entry.excerpt ? h('span', { className: 'vt-history-meta', style: { display: 'block', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, entry.excerpt) : null)),
            entry.status === 'processing' || locked ? null : h('button', {
              ref: element => {
                if (element) trashRefs.current.set(entry.id, element)
                else trashRefs.current.delete(entry.id)
              },
              type: 'button', className: 'vt-history-delete', title: t('delete'), 'aria-label': `${t('delete')} ${entry.fileName}`,
              onClick: event => { event.stopPropagation(); onAskDelete(entry.id) },
            }, h(TrashIcon, { size: 14 }))),
          confirmDeleteId === entry.id && !locked ? h('div', { className: 'vt-history-confirm', role: 'group', 'aria-label': t('confirmDelete') },
            h('span', null, t('confirmDelete')),
            h('button', { type: 'button', className: 'vt-btn is-sm is-danger', onClick: () => onConfirmDelete(entry.id), disabled: deletingId === entry.id }, deletingId === entry.id ? t('deleting') : t('delete')),
            h('button', { type: 'button', className: 'vt-btn is-sm is-ghost', onClick: onCancelDelete, disabled: deletingId === entry.id }, t('cancel'))) : null))))
}

function historyStatus(entry, t) {
  const key = 'status.' + entry.status
  const value = t(key)
  const named = value === key ? entry.status : value
  if (entry.status === 'processing') {
    const stage = stageLabel(entry, t)
    const percent = Math.round(Number(entry.progress?.percent) || 0)
    return `${stage || named} ${percent}%`
  }
  if (entry.status === 'completed') {
    const stats = entry.stats || {}
    return `${fmt(t, 'resultMetaSpeech', { n: stats.speechCues || 0 })} · ${fmt(t, 'resultMetaOcr', { n: stats.ocrBlocks || 0 })}`
  }
  return named
}
