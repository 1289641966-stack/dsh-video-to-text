function ResultView({
  job, t, lang, tab, onTab, tabRefs, onTabKeyDown, copyState, onCopy,
  confirmDeleteId, onAskDelete, onCancelDelete, onConfirmDelete, deletingId, onNew, onRetranscribe,
  onAiCorrect, onAiRevert, aiModelCatalog, aiModel, onAiModelChange,
}) {
  const [query,find]=useState('')
  const [first,scroll]=useState(0),[active,highlight]=useState(-1),[media,select]=useState(''),[study,show]=useState({})
  const player=useRef(null),list=useRef(null),version=useRef(0)
  useEffect(()=>()=>{if(media)URL.revokeObjectURL(media)},[media])
  useEffect(()=>{version.current++;find('');show({});scroll(0);select('');highlight(-1)},[job.id,job.text])
  useEffect(()=>{scroll(0);if(list.current)list.current.scrollTop=0},[tab])
  async function generate(kind){
    const dual=kind==='bilingual'
    if(!window.confirm('将本任务 '+cues.length+' 条语音字幕和时间分批发送至 DSH 默认模型，可能产生费用，继续？'))return
    const seq=++version.current,batchId=crypto.randomUUID()
    let offset=0,text='',translations=[]
    try{
      while(offset<cues.length){
        show(prev=>({...prev,busy:true,note:'处理中 '+offset+' / '+cues.length}))
        const r=await requestJson(API+'/jobs/'+job.id+'/study',{method:'POST',headers:{'content-type':'application/json','x-dsh-batch':batchId},body:JSON.stringify({kind,offset,confirmed:true})})
        if(version.current!==seq)return
        if(r.next<=offset)throw Error('字幕进度无效')
        offset=r.next
        if(dual)translations.push(...r.translations)
        else text+=r.result+'\n'
      }
      show(prev=>({...prev,busy:false,note:dual?'请在时间轴查看双语字幕':text,...(dual?{translations}:{})}))
    }catch(e){if(version.current===seq)show(prev=>({...prev,busy:false,note:e.message}))}
  }
  function subtitleText(dual){
    const stamp=s=>{
      const ms=Math.round(s*1000)
      return String(Math.floor(ms/3600000)).padStart(2,'0')+new Date(ms).toISOString().slice(13,23).replace('.',',')
    }
    const text=cues.map((c,i)=>[i+1,stamp(c.start)+' --> '+stamp(c.end),c.text,...(dual?[study.translations[i]]:[])].join('\n')).join('\n\n')
    return text
  }
  function downloadDual(){
    const text=subtitleText(true)
    const a=document.createElement('a')
    a.href=URL.createObjectURL(new Blob([text],{type:'text/plain'}));a.download='双语字幕.srt';a.click()
    setTimeout(()=>URL.revokeObjectURL(a.href),30000)
  }
  const [aiInstructions, setAiInstructions] = useState('')
  const blocks = Array.isArray(job.ocr?.blocks) ? job.ocr.blocks : []
  const cues = Array.isArray(job.cues) ? job.cues : []
  const paragraphs = Array.isArray(job.paragraphs) ? job.paragraphs : []
  const stats = job.stats || {}
  const tabs = [
    { id: 'all', label: t('tab.all') },
    { id: 'timeline', label: t('tab.timeline'), count: cues.length },
    { id: 'ocr', label: t('tab.ocr'), count: blocks.length },
  ]
  const copyButtonState = copyState && copyState.scope === 'all' ? copyState.status : null
  const exportBase = `${API}/jobs/${job.id}/export?format=`
  const exportLang = lang === 'en' ? 'en' : 'zh'
  const exportSuffix = lang === 'zh' ? '-转写' : '-transcript'
  const warnings = Array.isArray(job.warnings) ? job.warnings : []
  const sourceInfo = sourceDisplay(job, t)
  const cleaningInfo = cleaningSummary(job, t)
  const speakerCount = visibleSpeakerCount(job)
  const dialogue = speakerCount > 1
  const speechTitle = dialogue ? t('resultDialogueTitle') : t('resultSpeechTitle')
  const speechHint = dialogue ? t('resultDialogueHint') : t('resultSpeechHint')
  const copySpeechLabel = dialogue ? t('resultCopyDialogue') : t('resultCopySpeech')
  const speakerPrefix = number => !dialogue || number === undefined || number === null
    ? null
    : h('span', { className: `vt-speaker-label${speakerToneClass(number)}` }, `${fmt(t, 'speakerLabel', { n: number })}: `)
  const ai = job.aiCorrection || null
  const aiBusy = ai?.status === 'processing'
  const aiApplied = Boolean(ai?.applied)
  const aiFailure = ai && (ai.status === 'failed' || ai.status === 'cancelled')
  const currentAiModelValue = resolveSelectedAiModel({ aiModel }, { aiModels: aiModelCatalog }) ? (aiModel || '') : ''
  const aiPanel = cues.length === 0 ? null : h('section', { className: 'vt-ai-card', 'aria-labelledby': 'vt-ai-title' },
    h('div', { className: 'vt-ai-head' },
      h('span', { className: 'vt-doc-heading-icon' }, h(DocIcon, { size: 16 })),
      h('h3', { id: 'vt-ai-title' }, t('aiTitle')),
      ai?.model ? h('span', { className: 'vt-ai-model' }, String(ai.model)) : null),
    aiBusy ? h('div', { className: 'vt-ai-working', role: 'status' },
      h(Spinner, { size: 16 }), h('span', null, t('aiWorking'))) : null,
    aiApplied ? h(React.Fragment, null,
      h('p', { className: 'vt-ai-status' }, h(CheckCircleIcon, { size: 14 }), h('span', null, fmt(t, 'aiApplied', {
        model: ai.model || '', changed: Number(ai.changedCues) || 0, speakers: Number(ai.changedSpeakers) || 0,
      }))),
      ai.usage ? h('p', { className: 'vt-ai-usage' }, fmt(t, 'aiUsage', {
        input: Number(ai.usage.inputTokens) || 0, output: Number(ai.usage.outputTokens) || 0,
      })) : null,
      h('p', { className: 'vt-ai-warning' }, h(InfoIcon, { size: 13 }), h('span', null, t('aiReview'))),
      Array.isArray(ai.notes) && ai.notes.length > 0 ? h('div', { className: 'vt-ai-notes' },
        h('strong', null, t('aiNotes')),
        h('ul', null, ai.notes.map((note, index) => h('li', { key: index }, note)))) : null,
      h('div', { className: 'vt-ai-actions' },
        h('button', { type: 'button', className: 'vt-btn is-ghost is-sm', onClick: onAiRevert }, t('aiRevert')))) : null,
    !aiBusy && !aiApplied ? h(React.Fragment, null,
      h('p', { className: 'vt-ai-description' }, t('aiDescription')),
      aiFailure ? h('p', { className: 'vt-ai-error', role: 'alert' },
        ai.status === 'cancelled' ? t('aiCancelled') : localizedError(ai.error, t)) : null,
      h('label', { className: 'vt-field vt-ai-field vt-opt-wide' },
        h('span', { className: 'vt-field-label', htmlFor: 'vt-ai-result-model' }, t('aiModelLabel')),
        h('span', { className: 'vt-select-wrap' },
          h('select', {
            id: 'vt-ai-result-model', className: 'vt-select', value: currentAiModelValue,
            disabled: !onAiModelChange, 'aria-label': t('aiModelLabel'),
            onChange: event => onAiModelChange && onAiModelChange(event.target.value),
          }, aiModelSelectOptions(aiModelCatalog, t)),
          h('span', { className: 'vt-select-chev', 'aria-hidden': true }, h(ChevronIcon, { size: 13 }))),
        h('p', { className: 'vt-glossary-help' }, aiModelCatalog?.available === false ? t('aiModelUnavailable') : t('aiModelHint'))),
      h('label', { className: 'vt-ai-field' },
        h('span', { className: 'vt-field-label' }, t('aiInstructionsLabel')),
        h('textarea', {
          className: 'vt-ai-input', rows: 2, value: aiInstructions, maxLength: 1200,
          placeholder: t('aiInstructionsPlaceholder'), spellCheck: false,
          onChange: event => setAiInstructions(event.target.value),
        })),
      h('div', { className: 'vt-ai-actions' },
        h('button', { type: 'button', className: 'vt-btn is-sm', onClick: () => onAiCorrect(aiInstructions) },
          h(DocIcon, { size: 14 }), aiFailure ? t('aiRetry') : t('aiButton')))) : null)
  return h(React.Fragment, null,
    h('section', { className: 'vt-card vt-result-head', 'aria-labelledby': 'vt-result-title' },
      h('span', { className: 'vt-result-done' }, h(CheckCircleIcon, { size: 15 }), t('resultDone')),
      h('h2', { id: 'vt-result-title' }, job.fileName),
      h('div', { className: 'vt-meta-row', style: { marginTop: 10 } },
        h('span', { className: 'vt-chip is-source' }, fmt(t, 'resultSourceChip', { value: sourceInfo })),
        job.source?.kind === 'url' && job.source.author ? h('span', { className: 'vt-chip' }, fmt(t, 'resultAuthorChip', { value: job.source.author })) : null,
        job.media?.duration ? h('span', { className: 'vt-chip' }, fmt(t, 'resultMetaDuration', { value: formatClock(job.media.duration) })) : null,
        job.media?.width && job.media?.height ? h('span', { className: 'vt-chip' }, `${job.media.width} × ${job.media.height}`) : null,
        job.language ? h('span', { className: 'vt-chip' }, fmt(t, 'resultMetaLanguage', { value: languageLabel(job.language, t) })) : null,
        stats.totalChars ? h('span', { className: 'vt-chip' }, fmt(t, 'resultMetaWords', { n: stats.totalChars })) : null,
        cues.length ? h('span', { className: 'vt-chip' }, fmt(t, 'resultMetaSpeech', { n: cues.length })) : null,
        job.options?.fastPair && job.diarization?.applied ? h('span',{className:'vt-chip'},t(job.diarization.engine==='CAM++ fast pair'?'fastPair':'fastFallback')) : null,
        dialogue ? h('span', { className: 'vt-chip' }, fmt(t, 'diarizeCount', { n: speakerCount })) : null,
        blocks.length ? h('span', { className: 'vt-chip' }, fmt(t, 'resultMetaOcr', { n: blocks.length })) : null,
        cleaningInfo ? h('span', { className: 'vt-chip' }, fmt(t, 'resultCleaningSummary', { details: cleaningInfo })) : null),
      job.source?.kind === 'url' && job.source.url
        ? h('p', { className: 'vt-source-url' }, h(LinkIcon, { size: 12 }), h('span', null, job.source.url))
        : null,
      dialogue && job.options?.diarize && !Number(job.options?.diarizeSpeakers || 0)
        ? h('p', { className: 'vt-hint', style: { marginTop: 10 } }, t('diarizationAutoHint'))
        : null,
      h('div', { className: 'vt-result-actions' },
        h(CopyButton, {
          label: t('resultCopyAll'), copiedLabel: copyButtonState === 'failed' ? t('resultCopyFailed') : t('resultCopied'),
          state: copyButtonState, onClick: () => onCopy('all'),
        }),
        h('a', { className: 'vt-btn is-primary', href: `${exportBase}markdown&lang=${exportLang}`, download: `${fileStem(job.fileName)}${exportSuffix}.md` },
          h(DownloadIcon, { size: 14 }), t('resultExportMd')),
        h('a', { className: 'vt-btn', href: `${exportBase}srt&lang=${exportLang}`, download: `${fileStem(job.fileName)}${exportSuffix}.srt` },
          h(DownloadIcon, { size: 14 }), t('resultExportSrt')),
        h('a', { className: 'vt-btn', href: `${exportBase}txt&lang=${exportLang}`, download: `${fileStem(job.fileName)}${exportSuffix}.txt` },
          h(DownloadIcon, { size: 14 }), t('resultExportTxt')),
        h('a', { className: 'vt-btn is-ghost', href: `${exportBase}json&lang=${exportLang}`, download: `${fileStem(job.fileName)}${exportSuffix}.json` },
          t('resultExportJson')),
        h('span', { className: 'vt-spacer' }),
        onRetranscribe ? h('button', { type: 'button', className: 'vt-btn', onClick: onRetranscribe },
          h(RefreshIcon, { size: 14 }), t('resultRetranscribe')) : null,
        h('button', { type: 'button', className: 'vt-btn is-ghost', onClick: onNew }, h(PlusIcon, { size: 14 }), t('resultNew')))),
    job.options?.illustrated ? h(IllustratedReport, { key:job.id, job, catalog:aiModelCatalog }) : null,
    h('details',{className:'vt-card vt-study'},h('summary',null,(job.cached?'复用已完成结果 · ':job.resumed?'已续跑 '+job.resumed+' 段 · ':'')+'学习工具与双语字幕'),
      linkOut('translate-excel',cues.length?'翻译字幕并整理生词':'翻译画面文字',()=>({name:cues.length?'字幕.srt':'画面文字.txt',text:cues.length?subtitleText(false):blocks.map(b=>b.text).join('\n')})),
      linkOut('data-space','保存学习资料',()=>({name:'课程摘录.md',text:['# '+job.fileName,study.note||'',...cues.map(c=>c.text),...blocks.map(b=>b.text)].join('\n\n')})),
      study.translations?.length===cues.length&&cues.length?linkOut('data-space','保存双语字幕',()=>({name:'双语字幕.srt',text:subtitleText(true)})):null,
      h('div',{style:{marginTop:8}},h('input',{type:'search',placeholder:'查找字幕或画面文字',value:query,onChange:e=>find(e.target.value),style:linkStyle}),
        query.trim()?h('div',{style:{maxHeight:180,overflow:'auto'}},...[...cues,...blocks].filter(x=>x.text?.toLowerCase().includes(query.trim().toLowerCase())).sort((a,b)=>a.start-b.start).slice(0,60).map((c,i)=>h('div',{key:i},
          h('button',{style:linkStyle,disabled:!media,title:'加载本地视频后可跳转',onClick:()=>{if(player.current)player.current.currentTime=c.start}},Math.floor(c.start/60)+':'+String(Math.floor(c.start%60)).padStart(2,'0')),
          c.text,linkOut('translate-excel','只译此段',()=>({name:'片段.txt',text:c.text}))))):null),
      ...['章节','课程笔记','提取重点','中英字幕'].map((label,i)=>h('button',{key:i,className:'vt-btn',disabled:study.busy||!cues.length,onClick:()=>generate(['chapters','notes','points','bilingual'][i])},label)),
      h('pre',{style:{whiteSpace:'pre-wrap',maxHeight:320,overflow:'auto'}},study.note),
      study.translations?.length===cues.length&&cues.length?h('button',{onClick:downloadDual},'下载双语 SRT'):null),
    warnings.length > 0 ? h('div', { className: 'vt-banner is-warn', role: 'status' },
      h('span', { className: 'vt-banner-icon' }, h(InfoIcon, { size: 15 })),
      h('div', { className: 'vt-banner-copy' },
        h('strong', { style: { fontWeight: 600 } }, `${t('resultWarnings')}${lang === 'zh' ? '：' : ': '}`),
        h('ul', { className: 'vt-warning-list' },
           warnings.map((warning, index) => h('li', { key: index }, localizedWarning(warning, t)))))) : null,
    !aiPanel || aiBusy || aiFailure ? aiPanel :
      h('details',{className:'vt-card vt-ai-fold',key:job.id+String(aiApplied)},
        h('summary',null,t('aiTitle'),h('span',null,aiApplied
          ? fmt(t,'aiApplied',{model:ai.model||'',changed:Number(ai.changedCues)||0,speakers:Number(ai.changedSpeakers)||0})
          : t('aiFoldHint'))),aiPanel),
    h('div', { className: 'vt-tabs', role: 'tablist', 'aria-label': t('pageTitle') },
      tabs.map((item, index) => h('button', {
        key: item.id, ref: element => { tabRefs.current[index] = element }, type: 'button', role: 'tab',
        'aria-selected': tab === item.id,
        tabIndex: tab === item.id ? 0 : -1, className: `vt-tab ${tab === item.id ? 'is-active' : ''}`.trim(),
        onClick: () => onTab(item.id), onKeyDown: event => onTabKeyDown(event, index),
      }, h('span', null, item.label), item.count !== undefined ? h('span', { className: 'vt-tab-count' }, String(item.count)) : null))),
    h('section', {
      className: 'vt-card vt-doc-card', role: 'tabpanel',
      'aria-label': (tabs.find(item => item.id === tab) || tabs[0]).label, tabIndex: 0,
    },
    tab === 'all' ? h(React.Fragment, null,
      h('div', { className: 'vt-doc-section' },
        h('div', { className: 'vt-doc-heading' },
          h('span', { className: 'vt-doc-heading-icon' }, h(WaveIcon, { size: 16 })),
          h('h3', null, `${speechTitle} · ${cues.length}`),
          paragraphs.length > 0 ? h(CopyButton, {
            label: copySpeechLabel, copiedLabel: copyState?.scope === 'speech' && copyState.status === 'failed' ? t('resultCopyFailed') : t('resultCopiedLabel'),
            state: copyState?.scope === 'speech' ? copyState.status : null, onClick: () => onCopy('speech'),
          }) : null),
        paragraphs.length > 0 ? h('p', { className: 'vt-hint' }, speechHint) : null,
        paragraphs.length > 0
          ? paragraphs.map((paragraph, index) => h('div', {
            key: index, className: `vt-paragraph${dialogue ? ' has-speaker' : ''}`,
          },
          dialogue
            ? h('span', { className: `vt-paragraph-speaker${speakerToneClass(paragraph.speaker)}` },
              paragraph.speaker === undefined || paragraph.speaker === null || paragraph.speaker === ''
                ? '\u00a0'
                : fmt(t, 'speakerLabel', { n: paragraph.speaker }))
            : null,
          h('p', { className: 'vt-paragraph-text' }, paragraph.text)))
          : h('p', { className: 'vt-empty' }, t('resultSpeechEmpty'))),
      h('div', { className: 'vt-doc-section' },
        h('div', { className: 'vt-doc-heading' },
          h('span', { className: 'vt-doc-heading-icon' }, h(ScanIcon, { size: 16 })),
          h('h3', null, `${t('resultScreenTitle')} · ${blocks.length}`),
          blocks.length > 0 ? h(CopyButton, {
            label: t('resultCopyOcr'), copiedLabel: copyState?.scope === 'ocr' && copyState.status === 'failed' ? t('resultCopyFailed') : t('resultCopiedLabel'),
            state: copyState?.scope === 'ocr' ? copyState.status : null, onClick: () => onCopy('ocr'),
          }) : null),
        renderOcrContent(job, blocks, t)))
    : null,
    tab === 'timeline' ? h(React.Fragment, null,
      h('div', { className: 'vt-doc-heading' },
        h('span', { className: 'vt-doc-heading-icon' }, h(ClockIcon, { size: 16 })),
        h('h3', null, `${speechTitle} · ${cues.length}`)),
      h('p', { className: 'vt-hint' }, t('resultTimelineHint')),
      cues.length > 0 ? h('div',null,
        h('label',null,'选择本机原视频同步播放 ',h('input',{type:'file',accept:'video/*,audio/*',onChange:e=>{if(e.target.files[0])select(URL.createObjectURL(e.target.files[0]))}})),
        media?h('video',{src:media,controls:true,ref:player,style:{width:'100%',maxHeight:220},onTimeUpdate:e=>{
          const t=e.currentTarget.currentTime
          let low=0,high=cues.length
          while(low<high){const m=(low+high)>>1;if(cues[m].start<=t)low=m+1;else high=m}
          if(low&&active!==low-1){highlight(low-1);if(list.current)list.current.scrollTop=Math.max(0,(low-2)*92)}
        }}):null,
        h('div',{ref:list,style:{overflow:'auto',height:368},onScroll:e=>scroll(Math.floor(e.currentTarget.scrollTop/92))},
          h('div',{style:{height:cues.length*92,position:'relative'}},cues.slice(first,first+7).map((cue,i)=>h('div',{key:first+i,className:'vt-cue',style:{position:'absolute',insetInline:0,top:(first+i)*92,height:90,overflow:'auto',background:active===first+i?'var(--dsw-alias-bg-layer-2)':''}},
            h('button',{className:'vt-cue-time',onClick:()=>{if(player.current)player.current.currentTime=cue.start}},formatClock(cue.start)+' – '+formatClock(cue.end)),
            h('p',{className:'vt-cue-text'},speakerPrefix(cue.speaker),cue.text,h('br'),study.translations?.[first+i]))))))
        : h('p', { className: 'vt-empty' }, t('resultSpeechEmpty')))
    : null,
    tab === 'ocr' ? h(React.Fragment, null,
      h('div', { className: 'vt-doc-heading' },
        h('span', { className: 'vt-doc-heading-icon' }, h(ScanIcon, { size: 16 })),
        h('h3', null, `${t('resultScreenTitle')} · ${blocks.length}`),
        blocks.length > 0 ? h(CopyButton, {
          label: t('resultCopyOcr'), copiedLabel: copyState?.scope === 'ocr' && copyState.status === 'failed' ? t('resultCopyFailed') : t('resultCopiedLabel'),
          state: copyState?.scope === 'ocr' ? copyState.status : null, onClick: () => onCopy('ocr'),
        }) : null),
      renderOcrContent(job, blocks, t)) : null))
}

function renderOcrContent(job, blocks, t) {
  if (job.ocr && job.ocr.hasVideo === false) return h('p', { className: 'vt-empty' }, t('resultOcrNoVideo'))
  if (!job.ocr || job.ocr.enabled === false) return h('p', { className: 'vt-empty' }, t('resultOcrDisabled'))
  if (job.ocr.error) {
    return h('div', { className: 'vt-banner is-warn', role: 'status' },
      h('span', { className: 'vt-banner-icon' }, h(InfoIcon, { size: 15 })),
      h('span', { className: 'vt-banner-copy' }, `${t('resultOcrFailed')} ${localizedError(job.ocr.error, t)}`))
  }
  if (blocks.length === 0) return h('p', { className: 'vt-empty' }, t('resultOcrEmpty'))
  return h(React.Fragment, null,
    h('p', { className: 'vt-hint' }, t('resultOcrHint')),
    h('div', { className: 'vt-ocr-list' },
      blocks.map((block, index) => h('div', { key: index, className: 'vt-ocr-item' },
        h('p', { className: 'vt-ocr-time' }, h(ClockIcon, { size: 11 }), `${formatClock(block.start)} – ${formatClock(block.end)}`),
        h('p', { className: 'vt-ocr-text' }, block.text)))))
}
