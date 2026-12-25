return {
  inject: ['slots', 'locale'],
  apply(ctx) {
        registerLinks(ctx)
    ctx.effect(() => {
      const stopZh = ctx.locale.register(NS, 'zh', STRINGS.zh)
      const stopEn = ctx.locale.register(NS, 'en', STRINGS.en)
      return () => { stopZh(); stopEn() }
    }, 'video-to-text: UI dictionaries')
    const translate = ctx.locale.bind(NS)
    const getLang = () => String(ctx.locale.getLocale().active || '').toLowerCase().startsWith('zh') ? 'zh' : 'en'
    const queue = createUploadQueue()
    ctx.effect(() => queue.attach(), 'video-to-text: local file queue')
    const Page = makePage((key) => translate(key), getLang, queue)
    const picker = createTranscriptPickerStore()
    function PageWithLocale() {
      const [, force] = React.useReducer(value => value + 1, 0)
      useEffect(() => ctx.locale.subscribe(() => force()), [])
      return h(Page)
    }
    ctx.slots.inject('main', () => ctx.slots.register({
      name: 'main', key: PANEL_ID,
    }, PageWithLocale))
    ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
      name: 'sidebar.panellist', id: PANEL_ID, order: 6,
      label: () => translate('panel'),
    }, PanelIcon))
    ctx.slots.inject('shell.overlay', () => ctx.slots.register({
      name: 'shell.overlay', id: 'video-to-text-transcript-picker', order: 120,
    }, function VideoToTextTranscriptPickerOverlay() {
      return h(TranscriptPickerOverlay, { appCtx: ctx, store: picker })
    }))
    ctx.inject(['commandUi', 'sessions', 'conversation'], scope => {
      const commandUi = scope.get('commandUi')
      const sessions = scope.get('sessions')
      const conversation = scope.get('conversation')
      if (!commandUi || !sessions || !conversation) return
      const available = session => {
        try { return !pickerTargetBlocker(sessions, conversation, session && session.sessionId) } catch { return false }
      }
      scope.effect(() => commandUi.register({
        name: 'video-to-text',
        label: () => translate('commandLabel'),
        description: () => translate('commandDescription'),
        icon: PanelIcon,
        available,
        ui: { kind: 'action', run: session => { picker.open(session.sessionId) } },
      }), 'video-to-text: add transcript picker to the + menu')
    })
  },
}
