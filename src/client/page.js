// DSH_LINKS_BEGIN
const linkId='video-to-text'
const linkNames={'data-space':'资料空间','translate-excel':'翻译与词汇','code-atlas':'代码全貌解读','side-chat':'侧边聊天','video-to-text':'视频转文字','school-mail':'同济邮箱','github-workbench':'GitHub 工作台','project-memory':'记忆与隐私'}
const linkActions={'data-space':'选择空间保存资料','translate-excel':'翻译正文、字幕与复习生词','code-atlas':'本地阅读代码与调用关系','side-chat':'在当前对话打开讨论草稿','video-to-text':'转写、字幕与课程笔记','school-mail':'收件箱、待办与日程','github-workbench':'仓库、分支与文件','project-memory':'检查共享范围与恢复状态'}
let linkHub
function makeLinkHub(){
  const plugins=new Map(),listeners=new Set()
  let packet,timer,dialog
  function broadcast(){for(const fn of listeners)fn()}
  function clear(){clearTimeout(timer);packet=null;broadcast()}
  function navigate(id){
    const go=plugins.get(id)
    if(!go)throw Error('请先安装并启用'+linkNames[id])
    go()
  }
  function send(source,target,item){
    if(packet?.busy)throw Error('正在接收上一份资料，请稍后再试')
    if(!plugins.has(target))throw Error('请先安装并启用'+linkNames[target])
    if(!item||!item.name||(!item.file&&!item.text?.trim()&&!item.files?.length))throw Error('没有可转交的内容')
    const bytes=item.file?.size??new Blob([item.text||JSON.stringify(item.files)]).size
    if(bytes>12*1024*1024)throw Error('一次最多转交 12 MB，请缩小范围')
    if(!window.confirm([linkNames[source]+' → '+linkNames[target],item.name+' · '+Math.ceil(bytes/1024)+' KB',item.text?.slice(0,180)||'',packet?'将替换尚未接收的内容。':'','仅在当前窗口暂存 2 分钟，目标页确认后才会使用。继续？'].filter(Boolean).join('\n')))return false
    clear()
    packet={source,target,item,until:Date.now()+120000}
    timer=setTimeout(clear,120000)
    broadcast()
    try{navigate(target)}catch(e){clear();throw e}
    return true
  }
  function palette(){
    if(dialog?.open){dialog.close();return}
    const node=(tag,text,css)=>{const el=document.createElement(tag);if(text)el.textContent=text;el.style.cssText=css||'';return el}
    dialog=node('dialog','','margin:auto;width:min(440px,92vw);max-height:80vh;border:1px solid var(--dsw-alias-border-l1,#8885);border-radius:17px;padding:18px;background:var(--dsw-alias-bg-base,Canvas);color:var(--dsw-alias-label-primary,CanvasText);box-shadow:0 18px 64px #0003;font:14px/1.5 system-ui')
    dialog.setAttribute('aria-label','插件工作台')
    const box=dialog
    const pending=node('div')
    function renderPending(){
      pending.replaceChildren()
      const p=packet
      if(!p)return
      const line=node('div','待接收 · '+linkNames[p.target]+' · '+p.item.name.slice(0,72),'margin:8px 0;font-size:13px;overflow-wrap:anywhere')
      const resume=node('button','打开目标页','background:transparent;border:0;cursor:pointer;color:inherit')
      resume.onclick=()=>{box.close();if(packet===p)navigate(p.target)}
      const discard=node('button','丢弃','background:transparent;border:0;cursor:pointer;color:inherit')
      discard.onclick=()=>{if(packet===p&&!p.busy)clear()}
      line.append(resume,discard);pending.append(line)
    }
    listeners.add(renderPending)
    renderPending()
    box.onclose=()=>{listeners.delete(renderPending);box.remove()}
    const header=node('div','','display:flex;align-items:center;justify-content:space-between;margin-bottom:12px')
    const close=node('button','关闭','cursor:pointer;color:inherit;background:transparent;border:0')
    close.onclick=()=>box.close()
    header.append(node('strong','插件工作台','font-size:17px'),close)
    const input=node('input','','box-sizing:border-box;width:100%;padding:10px;border:1px solid var(--dsw-alias-border-l1,#8886);border-radius:9px;background:transparent;color:inherit')
    input.placeholder='搜索插件或操作'
    const list=node('div','','margin-top:8px;max-height:52vh;overflow:auto')
    function render(){
      list.replaceChildren()
      for(const [id,name] of Object.entries(linkNames)){
        const active=plugins.has(id)
        if(!(id+name+linkActions[id]).toLowerCase().includes(input.value.trim().toLowerCase()))continue
        const b=node('button','','display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:4px;width:100%;padding:10px;border:0;border-radius:9px;background:transparent;color:inherit;cursor:pointer;font:inherit')
        b.append(node('span',name),node('span',active?linkActions[id]:'未启用','font-size:12px;opacity:.68'))
        b.disabled=!active
        if(!active)b.style.opacity='.45'
        b.onmouseenter=()=>b.style.background='var(--dsw-alias-bg-layer-2,#8882)'
        b.onmouseleave=()=>b.style.background='transparent'
        b.onclick=()=>{box.close();try{navigate(id)}catch(e){window.alert(e.message)}}
        list.append(b)
      }
      if(!list.childElementCount)list.append(node('p','没有匹配的操作'))
    }
    input.oninput=render
    input.onkeydown=e=>{if(e.key==='Enter'&&!e.isComposing)list.querySelector('button:enabled')?.click()}
    render()
    box.append(header,input,pending,list,node('small','⌘ / Ctrl + Shift + K　打开工作台　·　Esc 关闭','display:block;opacity:.68;margin-top:12px'))
    const host=document.querySelector('[data-dsh-workbench]')
    if(!host){listeners.delete(renderPending);return}
    host.append(box);box.showModal();input.focus()
  }
  const keyboard=e=>{
    if(e.defaultPrevented||e.repeat||e.isComposing||!(e.metaKey||e.ctrlKey)||!e.shiftKey||e.altKey||e.code!=='KeyK')return
    e.preventDefault();palette()
  }
  return {plugins,listeners,palette,send,clear,peek(id){return packet?.target===id&&packet.until>Date.now()?packet:null},
    register(id,go){
      if(!plugins.size)window.addEventListener('keydown',keyboard)
      plugins.set(id,go);broadcast()
      return ()=>{
        if(plugins.get(id)!==go)return
        plugins.delete(id)
        if(packet?.target===id||packet?.source===id)clear()
        if(!plugins.size){window.removeEventListener('keydown',keyboard);dialog?.close()}
        broadcast()
      }
    }}
}
function registerLinks(ctx){
  if(typeof window==='undefined'||typeof window.addEventListener!=='function'||typeof document==='undefined')return
  linkHub=window[Symbol.for('dsh.local.link.v1')]??=makeLinkHub()
  ctx.slots.inject('shell.overlay',()=>ctx.slots.register({name:'shell.overlay',id:'workbench-'+linkId,order:190},()=>h('div',{'data-dsh-workbench':linkId,style:{display:'contents'}})))
  ctx.effect(()=>linkHub.register(linkId,()=>{
    const layout=ctx.get?.('layout')||ctx.layout
    if(!layout?.selectPanel)throw Error('当前 DSH 不支持切换面板，请通过左栏打开')
    layout.selectPanel(linkId==='side-chat'?null:linkId==='code-atlas'?'code-atlas-0b9e4e01':linkId)
    if(linkId==='side-chat'){
      const right=ctx.get?.('sidebarRight')
      if(right?.openTab)setTimeout(()=>right.openTab('side-chat'),160)
      else window.alert('请在当前主对话的右侧边栏打开「侧边聊天」。')
    }
  }),'插件工作台')
}
const linkStyle={border:'1px solid var(--dsw-alias-border-l1,#8885)',background:'transparent',borderRadius:7,padding:'5px 9px',color:'inherit',font:'inherit',fontSize:12,cursor:'pointer',margin:2}
function linkOut(target,label,read){
  if(!linkHub?.plugins.has(target))return null
  return h('button',{type:'button',style:linkStyle,onClick:async e=>{
    const b=e.currentTarget;b.disabled=true
    try{linkHub.send(linkId,target,await read())}catch(err){window.alert(err.message)}finally{b.disabled=false}
  }},label)
}
function LinkInbox({accept,caption,disabled}){
  const [,tick]=React.useState(0)
  const refresh=()=>tick(x=>x+1)
  const [error,note]=React.useState(''),[busy,setBusy]=React.useState(false)
  React.useEffect(()=>{if(!linkHub)return;linkHub.listeners.add(refresh);refresh();return ()=>linkHub.listeners.delete(refresh)},[])
  const p=linkHub?.peek(linkId)
  React.useEffect(()=>{note('')},[p])
  if(!p)return null
  return h('section',{'aria-label':'待接收资料',style:{flexShrink:0,padding:'8px 12px',fontSize:13,overflowWrap:'anywhere',borderBottom:'1px solid var(--dsw-alias-border-l1,#8885)'}},
    h('strong',null,'来自'+linkNames[p.source]+' · '),p.item.name.slice(0,96),
    h('button',{type:'button',style:linkStyle,disabled:disabled||busy,onClick:async()=>{
      if(linkHub.peek(linkId)!==p||p.busy)return
      p.busy=true;setBusy(true);note('')
      try{await accept(p.item);if(linkHub.peek(linkId)===p)linkHub.clear()}
      catch(e){note(e.message)}finally{setBusy(false);p.busy=false}
    }},caption),h('button',{type:'button',disabled:busy,style:linkStyle,onClick:()=>{if(linkHub.peek(linkId)===p)linkHub.clear()}},'丢弃'),
    error?h('div',{role:'alert'},error):null)
}
// DSH_LINKS_END
function ResourcePanel(){
  const [data,show]=React.useState(null),[note,tell]=React.useState(''),[busy,wait]=React.useState(false)
  const [options,edit]=React.useState({})
  async function request(body){
    wait(true)
    try{
      const result=await (await fetch('/api/plugin-check/dsh-video-to-text?manage=1',{cache:'no-store',...(body?{method:'POST',headers:{'content-type':'application/json','x-dsh-local':'1'},body:JSON.stringify(body)}:{})})).json()
      if(!result.ok)throw Error(result.message)
      show(result);edit(result.settings);tell(result.message||'')
    }catch(e){tell(e.message)}finally{wait(false)}
  }
  const button=(text,body)=>h('button',{type:'button',disabled:busy,style:{cursor:'pointer',border:'1px solid var(--dsw-alias-border-l1)',background:'transparent',color:'inherit',borderRadius:7,padding:'5px 9px',margin:3},onClick:()=>request(body)},text)
  const line=(title,r)=>h('p',null,title+' · 输入 '+r.input+' / 输出 '+r.output+' / 估算 '+r.estimated+' · 缓存 '+r.hits+' 次')
  const numeric=(k,label)=>h('label',{key:k,style:{display:'flex',justifyContent:'space-between',marginBlock:6}},label,h('input',{style:{width:100},type:'number',min:0,value:options[k]??0,onChange:e=>edit({...options,[k]:Number(e.target.value)})}))
  const toggle=(k,label)=>h('label',{style:{display:'block'}},h('input',{type:'checkbox',checked:!!options[k],onChange:e=>edit({...options,[k]:e.target.checked})}),label)
  const model=['dsh-code-atlas','dsh-school-mail','dsh-translate-excel','dsh-video-to-text'].includes('dsh-video-to-text')
  return h('details',{onToggle:e=>{if(e.target.open&&!data)request()},style:{fontSize:13,marginBlock:12}},
    h('summary',{style:{cursor:'pointer',fontWeight:600}},'用量与本机备份'),
    h('div',{role:'status'},busy?'处理中…':note),
    data?h('div',null,
      h('p',null,'DSH 进程内存 '+data.rss+' MB'+(model||'dsh-video-to-text'==='dsh-data-space'?' · 软上限 '+data.memory.mb+' MB':'')),
      model?h('div',null,h('strong',null,'AI 用量 · tokens / UTC'),
        data.broken?h('div',{role:'alert'},'用量记录损坏，已暂停新调用'):null,
        line('今日',data.today),line('本月',data.month),
        data.last?h('p',null,'上次预计输入 '+data.last.input+' · 输出上限 '+data.last.max+(data.last.blocked?' · 预算不足':' · 合计 '+data.last.spent)):null,
        h('small',null,'预算按预计输入和最大输出预留。未报告用量时按字符估算。0 表示不限。'),
        numeric('task','单次任务'),numeric('day','每天'),numeric('month','每月'),
        toggle('economy','低成本模式 · 每次输出最多 2048'),
        toggle('cache','本机内存复用相同请求 · 最长 5 分钟')):null,
      model||'dsh-video-to-text'==='dsh-data-space'?numeric('memory','内存软上限 MB · 0 自动'):null,
      'dsh-video-to-text'==='dsh-video-to-text'?h('small',null,'设为 1024 MB 或更低启用单任务、单线程模式。'):null,
      model||'dsh-video-to-text'==='dsh-data-space'?button('保存设置',{action:'settings',settings:options}):null,button('刷新'),
      data.backups?h('div',null,h('p',null,'每天自动备份 · 保留最近 7 份'),button('立即备份',{action:'backup'}),
        data.backups.map(id=>h('div',{key:id},new Date(Number(id.slice(0,13))).toLocaleString(),button('校验',{action:'verify',id})))):h('small',null,'不备份 GitHub 账号凭据或仓库源码。')):null)
}
function EnvironmentCheck() {
  const dialog = React.useRef(null)
  const [report,setReport] = React.useState(null)
  const [busy,setBusy] = React.useState(false)
  const zh = typeof document === 'undefined' || (document.documentElement.lang || navigator.language || 'zh').startsWith('zh')
  const tr = (a,b) => zh ? a : b
  const title = tr('环境检查','Environment check')
  const labels = {
    storage:tr('DSH 数据目录可写','Writable DSH home'), model:tr('模型服务接口','Model service'),
    sessions:tr('对话服务','Session service'),credentials:tr('凭据服务','Credential service'),
    platform:tr('自动安装平台支持','Runtime platform support'),engine:tr('记忆引擎','Memory engine'),
    video:tr('解码和 OCR','Video decoding and OCR'),speech:tr('语音模块路径','Speech module path'),
    template:tr('Excel 模板','Excel template'),
  }
  const fixes = {
    storage:tr('检查 DSH 数据目录的写入权限。','Check write access to DSH home.'),
    model:tr('在 DSH 设置中启用模型服务。','Enable model services in DSH.'),
    sessions:tr('重新打开主对话。','Reopen the main conversation.'),
    credentials:tr('请在桌面版启用凭据服务。','Enable the desktop credential service.'),
    reveal:tr('请使用系统文件管理器手动打开路径。','Open the path in a file manager.'),
    git:tr('安装 Git 并重启 DSH。没有 Git 时可用 tar 下载源码快照。','Install Git and restart DSH. With tar, a source snapshot is still available.'),
    tar:tr('安装 tar 以使用归档下载。Git 克隆仍可单独使用。','Install tar for archive downloads. Git can clone independently.'),
    platform:tr('请使用支持的系统和处理器。','Use a supported OS and processor.'),
    engine:tr('检查独立引擎是否已启用且为 0.8.9，或重新安装内置版。','Check standalone engine 0.8.9 or reinstall the bundled version.'),
    video:tr('等待自检结束。若失败，在视频页重试安装。','Wait for validation, then retry on the video page if needed.'),
    speech:tr('检查 DSH 安装包中的 sherpa-onnx-node。','Check sherpa-onnx-node in the DSH installation.'),
    template:tr('重新安装插件，已有词汇表请保留。','Reinstall the plugin and keep existing workbooks.'),
  }
  async function check(){
    setBusy(true)
    try {
      const r=await fetch('/api/plugin-check/dsh-video-to-text',{cache:'no-store',signal:AbortSignal.timeout(7000)})
      if (!r.ok) throw Error()
      const data=await r.json()
      if (!Array.isArray(data.checks)) throw Error()
      setReport(data)
    }catch{setReport(false)}finally{setBusy(false)}
  }
  const btn={display:'inline-flex',alignItems:'center',justifyContent:'center',gap:6,padding:'6px 10px',border:'1px solid var(--dsw-alias-border-l1)',borderRadius:8,background:'var(--dsw-alias-bg-base)',color:'var(--dsw-alias-label-primary)',font:'inherit',fontSize:13,cursor:'pointer'}
  const muted={color:'var(--dsw-alias-label-secondary)',fontSize:12,lineHeight:1.65,overflowWrap:'anywhere'}
  return h(React.Fragment,null,
        linkHub?h('button',{type:'button',title:'插件工作台','aria-label':'插件工作台',onClick:()=>linkHub.palette(),style:{...btn,padding:6,width:30,height:30,border:0,color:muted.color}},h('svg',{width:17,height:17,viewBox:'0 0 20 20',fill:'none',stroke:'currentColor',strokeWidth:1.5,'aria-hidden':true},...[2,11].flatMap(x=>[2,11].map(y=>h('rect',{key:x+'-'+y,x,y,width:6,height:6,rx:1.5}))))):null,
    h('button',{type:'button',title,'aria-label':title,'aria-haspopup':'dialog',style:{...btn,width:30,height:30,padding:0,flex:'none',border:0,color:muted.color},onClick:()=>{dialog.current.showModal();void check()}},
      h('svg',{width:17,height:17,viewBox:'0 0 24 24',fill:'none',stroke:'currentColor',strokeWidth:1.7,strokeLinecap:'round','aria-hidden':true},h('circle',{cx:12,cy:12,r:9}),h('path',{d:'M12 11v5M12 7.5v.2'}))),
    h('dialog',{ref:dialog,'aria-label':title,style:{background:'var(--dsw-alias-bg-base)',color:'var(--dsw-alias-label-primary)',margin:'auto',width:'min(390px,92vw)',maxHeight:'85vh',padding:22,borderRadius:16,border:'1px solid var(--dsw-alias-border-l1)',boxShadow:'0 12px 48px color-mix(in srgb,var(--dsw-alias-label-primary) 13%,transparent)',textAlign:'left',fontSize:14,lineHeight:1.6,overflow:'auto',whiteSpace:'normal'}},
      h('div',{style:{display:'flex',alignItems:'center',justifyContent:'space-between'}},h('strong',{style:{fontSize:17}},title),h('button',{type:'button',style:btn,onClick:()=>dialog.current.close()},tr('关闭','Close'))),
      h('div',{'aria-live':'polite',style:{margin:'12px 0'}},busy?tr('检查中…','Checking…'):report===false?tr('无法读取状态，请重启 DSH 后重试。','Restart DSH and try again.'):report?h(React.Fragment,null,
        h('p',{style:{...muted,marginBottom:14}},report.id+' '+report.version+' · '+report.system+' '+report.arch+' · Node '+report.node),
        report.checks.map(item=>h('div',{key:item.label,style:{borderTop:'1px solid var(--dsw-alias-border-l1)',padding:'10px 0'}},
          h('div',{style:{display:'flex',justifyContent:'space-between',gap:12}},labels[item.label]||item.label,h('span',{style:{color:item.ok?'var(--dsw-alias-state-success-primary)':'var(--dsw-alias-state-warn-primary)'}},item.ok?tr('通过','OK'):tr('待处理','Check'))),
          !item.ok?h('div',{style:muted},fixes[item.help]):null)),
        h('p',{style:muted},tr('仅检查本机组件与路径。账号、模型调用和网络连接未测试。','Local components and paths only. Accounts, inference and network access are untested.'))):null),
      h(ResourcePanel),h('button',{type:'button',disabled:busy,onClick:check,style:btn},tr('重新检查','Check again'))))
}

function activeJobIdsFromState(state) {
  if (Array.isArray(state?.activeJobIds)) {
    return state.activeJobIds.filter(id => typeof id === 'string' && id)
  }
  return state?.activeJobId ? [state.activeJobId] : []
}

function primaryActiveJobId(state) {
  return activeJobIdsFromState(state)[0] || null
}

function makePage(t, getLang) {
  return function VideoToTextPage() {
    const lang = getLang()
    const [server, setServer] = useState(null)
    const [init, setInit] = useState(true)
    const [initNonce, setInitNonce] = useState(0)
    const [loadError, setLoadError] = useState(null)
    const [currentId, setCurrentId] = useState(null)
    const [currentJob, setCurrentJob] = useState(null)
    const [compose, setCompose] = useState(false)
    const [queue,enqueue]=useState([])
    const [upload, setUpload] = useState(null)
    const [uploadError, setUploadError] = useState(null)
    const [jobError, setJobError] = useState(null)
    const [jobLoading, setJobLoading] = useState(false)
    const [bannerError, setBannerError] = useState(null)
    const [tab, setTab] = useState('all')
    const [copyState, setCopyState] = useState(null)
    const [cancelling, setCancelling] = useState(false)
    const [cancelError, setCancelError] = useState(null)
    const [confirmDeleteId, setConfirmDeleteId] = useState(null)
    const [deletingId, setDeletingId] = useState(null)
    const [initialPrefs] = useState(() => readStoredPrefs())
    const [prefs, setPrefs] = useState(() => initialPrefs || DEFAULT_PREFS)
    const [linkSubmitting, setLinkSubmitting] = useState(false)

    const aliveRef = useRef(true)
    const currentIdRef = useRef(null)
    currentIdRef.current = currentId
    const currentJobRef = useRef(null)
    currentJobRef.current = currentJob
    const composeRef = useRef(false)
    composeRef.current = compose
    const uploadRef = useRef(null)
    uploadRef.current = upload
    const xhrRef = useRef(null)
    const uploadSessionRef = useRef(null)
    const uploadControllerRef = useRef(null)
    const jobReqRef = useRef(0)
    const pollBusyRef = useRef(false)
    const scrollRef = useRef(null)
    const copyTimerRef = useRef(null)
    const tabRefs = useRef([])
    const prefsStoredRef = useRef(Boolean(initialPrefs))
    const mainRef = useRef(null)
    const lastViewRef = useRef(null)

    const loadJob = useCallback(async (id, quiet = false) => {
      const seq = ++jobReqRef.current
      if (!quiet && aliveRef.current) setJobLoading(true)
      try {
        const prev=currentJobRef.current
        const prefix=quiet&&prev?.id===id&&prev.stage==='speech'?prev.segments:[]
        const query=prefix.length?'?from='+prefix.length+'&last='+prefix.at(-1).end:''
        const payload = await requestJson(`${API}/jobs/${id}${query}`)
        if(payload.from)payload.job.segments=prefix.concat(payload.job.segments)
        if (!aliveRef.current || seq !== jobReqRef.current || currentIdRef.current !== id) return
        setCurrentJob(payload.job)
        setJobError(null)
      } catch (error) {
        if (!aliveRef.current || seq !== jobReqRef.current || currentIdRef.current !== id) return
        if (!quiet) setJobError(error)
      } finally {
        if (!quiet && aliveRef.current && currentIdRef.current === id) setJobLoading(false)
      }
    }, [])

    const applyServer = useCallback((state) => {
      if (aliveRef.current) setServer(state)
    }, [])

    const refreshServer = useCallback(async (silent = true) => {
      try {
        const state = await requestJson(`${API}/state`)
        applyServer(state)
        return state
      } catch (error) {
        if (!silent) throw error
        return null
      }
    }, [applyServer])

    const noteJobStarted = useCallback((newJob) => {
      setServer(previous => {
        if (!previous) return previous
        const previousIds = activeJobIdsFromState(previous)
        const alreadyActive = previousIds.includes(newJob.id)
        const activeIds = previousIds.filter(id => id !== newJob.id)
        const maxConcurrent = Number(previous.limits?.maxConcurrentJobs) || 1
        const activeTranscriptions = Math.min(
          maxConcurrent,
          (Number(previous.runtime?.activeTranscriptions) || 0) + (alreadyActive ? 0 : 1),
        )
        return {
          ...previous,
          activeJobId: activeIds[0] || newJob.id,
          activeJobIds: [...activeIds, newJob.id],
          runtime: { ...(previous.runtime || {}), processing: true, activeTranscriptions },
        }
      })
    }, [])

    const retryPythonRuntime = useCallback(async (rebuild = false) => {
      try {
        await requestJson(API + (rebuild ? '/runtime/rebuild' : '/runtime/install'), { method: 'POST' })
        await refreshServer(true)
      } catch (error) {
        if (aliveRef.current) setBannerError(error)
      }
    }, [refreshServer])

    useEffect(() => {
      aliveRef.current = true
      let cancelled = false
      setInit(true)
      setLoadError(null)
      ;(async () => {
        try {
          const state = await requestJson(`${API}/state`)
          if (cancelled || !aliveRef.current) return
          setServer(state)
          const first = primaryActiveJobId(state) || (state.jobs[0] && state.jobs[0].id) || null
          currentIdRef.current = first
          setCurrentId(first)
          setCompose(!first)
          if (!prefsStoredRef.current) {
            setPrefs(defaultPrefsFromState(state))
          }
          if (first) await loadJob(first, true)
          if (!cancelled && aliveRef.current) setInit(false)
        } catch (error) {
          if (!cancelled && aliveRef.current) {
            setLoadError(error)
            setInit(false)
          }
        }
      })()
      return () => { cancelled = true }
    }, [initNonce, loadJob])

    useEffect(() => () => {
      aliveRef.current = false
      if (xhrRef.current) { try { xhrRef.current.abort() } catch { /* ignore */ } }
      if (uploadControllerRef.current) { try { uploadControllerRef.current.abort() } catch { /* ignore */ } }
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current)
    }, [])

    useEffect(() => {
      if (init || !server) return
      transientPrefsJson = JSON.stringify(prefs)
    }, [prefs, init, server])

    const live = Boolean(upload) || activeJobIdsFromState(server).length > 0 || currentJob?.status === 'processing'
      || currentJob?.aiCorrection?.status === 'processing'
      || server?.runtime?.pythonRuntime?.status === 'installing'
    useEffect(() => {
      if (!live) return undefined
      let stopped = false
      const tick = async () => {
        if (pollBusyRef.current) return
        pollBusyRef.current = true
        try {
          const state = await requestJson(`${API}/state`)
          if (stopped || !aliveRef.current) return
          setServer(state)
          const activeIds = activeJobIdsFromState(state)
          const current = currentIdRef.current
          if (current) {
            const entry = state.jobs.find(item => item.id === current)
            const currentIsRunning = currentJobRef.current && currentJobRef.current.id === current && currentJobRef.current.status === 'processing'
            const currentAiPending = currentJobRef.current && currentJobRef.current.id === current && currentJobRef.current.aiCorrection?.status === 'processing'
            if (entry) {
              const shown = currentJobRef.current
              if (activeIds.includes(current) || entry.status === 'processing' || currentIsRunning || currentAiPending || !shown || entry.correctionStatus === 'processing') {
                if (!shown || shown.id !== current || !entry.detailVersion || entry.detailVersion !== shown.detailVersion ||
                    entry.status !== shown.status || entry.correctionStatus !== (shown.aiCorrection?.status || null)) {
                  await loadJob(current, true)
                } else if (entry.updatedAt !== shown.updatedAt) {
                  setCurrentJob(previous => previous === shown ? {
                    ...previous, progress: entry.progress, updatedAt: entry.updatedAt,
                    media: entry.media, stats: entry.stats, language: entry.language,
                  } : previous)
                }
              }
            }
            else if (!composeRef.current) {
              const next = primaryActiveJobId(state) || (state.jobs[0] && state.jobs[0].id) || null
              currentIdRef.current = next
              setCurrentId(next)
              setCompose(!next)
              if (next) await loadJob(next, true)
              else setCurrentJob(null)
            }
          }
        } catch { /* transient polling failure; the next tick retries */ } finally {
          pollBusyRef.current = false
        }
      }
      let timer,delay=750
      async function poll(){
        const version=currentJobRef.current?.detailVersion
        await tick()
        delay=version===currentJobRef.current?.detailVersion?Math.min(4500,delay*1.4):750
        if(!stopped)timer=setTimeout(poll,document.hidden?10000:delay)
      }
      poll()
      return ()=>{stopped=true;clearTimeout(timer)}
    }, [live, loadJob])

    useEffect(() => {
      const scroller = scrollRef.current
      if (scroller) scroller.scrollTo({ top: 0, behavior: 'auto' })
    }, [currentId, compose, Boolean(upload)])

    useEffect(() => {
      if (copyTimerRef.current) { clearTimeout(copyTimerRef.current); copyTimerRef.current = null }
      setCopyState(null)
      setCancelError(null)
      setCancelling(false)
      setTab('all')
      setConfirmDeleteId(null)
    }, [currentId])

    const selectJob = useCallback((id) => {
      if (!id) return
      currentIdRef.current = id
      setCurrentId(id)
      setCompose(false)
      setUploadError(null)
      setJobError(null)
      setBannerError(null)
      setConfirmDeleteId(null)
      setCurrentJob(previous => previous && previous.id === id ? previous : null)
      loadJob(id, false)
    }, [loadJob])

    const openCompose = useCallback(() => {
      if (xhrRef.current) return
      currentIdRef.current = null
      setCurrentId(null)
      setCurrentJob(null)
      setCompose(true)
      setUploadError(null)
      setJobError(null)
      setBannerError(null)
      jobReqRef.current += 1
    }, [])

    const updatePrefs = useCallback((patch) => {
      setPrefs(previous => {
        const next = { ...previous, ...patch }
        prefsStoredRef.current = true
        return next
      })
    }, [])

    const changeSourceMode = useCallback((mode) => {
      setUploadError(null)
      updatePrefs({ mode: mode === 'url' ? 'url' : 'file' })
    }, [updatePrefs])

    const startUrlJob = useCallback(async (rawUrl) => {
      if (!server) return
      if (linkSubmitting) return
      const value = String(rawUrl || '').trim()
      if (!value) { setUploadError({ code: 'URL_REQUIRED', message: '' }); return }
      if(prefs.urlAiProofread&&!window.confirm('转写后将分批发送字幕给所选模型校对，可能产生费用。继续？'))return
      setLinkSubmitting(true)
      setUploadError(null)
      setBannerError(null)
      setJobError(null)
      setConfirmDeleteId(null)
      const selectedAiModel = resolveSelectedAiModel(prefs, server)
      try {
        const payload = await requestJson(`${API}/url-jobs`, {
          method: 'POST', headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            url: value,
            options: {
              language: prefs.urlLanguage, ocr: Boolean(prefs.urlOcr),
              ocrIntervalSeconds: prefs.ocrIntervalSeconds, glossary: prefs.terms || '',
              diarize: Boolean(prefs.urlDiarize),
              diarizeSpeakers: Number(prefs.diarizeSpeakers) || 0,
              aiProofread: Boolean(prefs.urlAiProofread),
              aiInstructions: prefs.aiInstructions || '',
              aiProvider: selectedAiModel?.provider || '',
              aiModel: selectedAiModel?.model || '',
            },
          }),
        })
        if (!aliveRef.current) return
        const newJob = payload.job
        jobReqRef.current += 1
        currentIdRef.current = newJob.id
        setCurrentId(newJob.id)
        setCurrentJob(newJob)
        setCompose(false)
        setTab('all')
        noteJobStarted(newJob)
        refreshServer(true)
      } catch (error) {
        if (aliveRef.current) setUploadError(error)
      } finally {
        if (aliveRef.current) setLinkSubmitting(false)
      }
    }, [server, prefs, linkSubmitting, refreshServer, noteJobStarted])

    const startAiCorrection = useCallback(async (instructions) => {
      const job = currentJobRef.current
      if (!job || job.status !== 'completed') return
      if (job.aiCorrection?.status === 'processing' || job.aiCorrection?.applied) return
      const selectedAiModel = resolveSelectedAiModel(prefs, server)
      try {
        const payload = await requestJson(`${API}/jobs/${job.id}/ai-correct`, {
          method: 'POST', headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            instructions: String(instructions || ''),
            provider: selectedAiModel?.provider || '',
            model: selectedAiModel?.model || '',
          }),
        })
        if (!aliveRef.current || currentIdRef.current !== job.id) return
        setCurrentJob(payload.job)
        setBannerError(null)
        refreshServer(true)
      } catch (error) {
        if (aliveRef.current) setBannerError(error)
      }
    }, [prefs, server, refreshServer])

    const revertAiCorrection = useCallback(async () => {
      const job = currentJobRef.current
      if (!job) return
      try {
        const payload = await requestJson(`${API}/jobs/${job.id}/ai-revert`, { method: 'POST' })
        if (!aliveRef.current || currentIdRef.current !== job.id) return
        setCurrentJob(payload.job)
        setBannerError(null)
        refreshServer(true)
      } catch (error) {
        if (aliveRef.current) setBannerError(error)
      }
    }, [refreshServer])

    const discardUploadSession = useCallback((sessionId) => {
      if (!sessionId) return
      fetch(`${API}/upload-sessions/${sessionId}`, { method: 'DELETE' }).catch(() => {})
    }, [])

    const finishUploadFailure = useCallback((info) => {
      const sessionId = uploadSessionRef.current
      uploadSessionRef.current = null
      const controller = uploadControllerRef.current
      uploadControllerRef.current = null
      if (controller) { try { controller.abort() } catch { /* ignore */ } }
      xhrRef.current = null
      if (sessionId) discardUploadSession(String(sessionId))
      if (!aliveRef.current) return
      setUpload(null)
      setUploadError(info)
      setCompose(true)
      currentIdRef.current = null
      setCurrentId(null)
      setCurrentJob(null)
      jobReqRef.current += 1
      refreshServer(true)
    }, [discardUploadSession, refreshServer])

    const startUpload = useCallback((file) => {
      if (!file) return
      if (xhrRef.current || uploadControllerRef.current) return
      if (!server) return
      if(prefs.localAiProofread&&!window.confirm('转写后将分批发送字幕给所选模型校对，可能产生费用。继续？'))return
      const ext = fileExtension(file.name)
      const allowed = server.limits && Array.isArray(server.limits.allowedExtensions) ? server.limits.allowedExtensions : null
      if (!ext || (allowed && !allowed.includes(ext))) { setUploadError({ code: 'UNSUPPORTED_MEDIA', message: '' }); return }
      if (Number(file.size) > Number(server.limits?.maxUploadBytes || 0)) { setUploadError({ code: 'UPLOAD_TOO_LARGE', message: '' }); return }
      if (!(Number(file.size) > 0)) { setUploadError({ code: 'EMPTY_FILE', message: '' }); return }
      setUploadError(null)
      setBannerError(null)
      setJobError(null)
      setConfirmDeleteId(null)
      jobReqRef.current += 1
      currentIdRef.current = null
      setCurrentId(null)
      setCurrentJob(null)
      setCompose(false)
      setUpload({ fileName: file.name, fileSize: file.size, percent: 0 })
      const controller = new AbortController()
      uploadControllerRef.current = controller
      const selectedAiModel = resolveSelectedAiModel(prefs, server)
      const options = {
        language: prefs.localLanguage, ocr: Boolean(prefs.localOcr),
        ocrIntervalSeconds: prefs.ocrIntervalSeconds, glossary: prefs.terms || '',
        diarize: Boolean(prefs.localDiarize),
        diarizeSpeakers: Number(prefs.diarizeSpeakers) || 0,
        aiProofread: Boolean(prefs.localAiProofread),
        aiInstructions: prefs.aiInstructions || '',
        aiProvider: selectedAiModel?.provider || '',
        aiModel: selectedAiModel?.model || '',
      }
      ;(async () => {
        let session
        try {
          session = await requestJson(`${API}/upload-sessions`, {
            method: 'POST', headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ fileName: file.name, fileSize: file.size, options }),
            signal: controller.signal,
          })
        } catch (error) {
          if (!aliveRef.current) return
          if (controller.signal.aborted || uploadControllerRef.current !== controller) return
          finishUploadFailure(error && error.code ? error : { code: 'UPLOAD_FAILED', message: '' })
          return
        }
        if (!aliveRef.current) return
        if (controller.signal.aborted || uploadControllerRef.current !== controller) {
          const staleId = session.job?.id || session.upload?.jobId
          if (staleId) discardUploadSession(String(staleId))
          return
        }
        const sessionId = session.job?.id || session.upload?.jobId
        if (!sessionId || !session.uploadUrl) {
          finishUploadFailure({ code: 'UPLOAD_FAILED', message: '' })
          return
        }
        uploadSessionRef.current = String(sessionId)
        const xhr = new XMLHttpRequest()
        xhrRef.current = xhr
        xhr.open('POST', session.uploadUrl)
        xhr.setRequestHeader('Content-Type', 'application/octet-stream')
        xhr.upload.onprogress = event => {
          if (!aliveRef.current || xhrRef.current !== xhr) return
          const total = event.lengthComputable && event.total ? event.total : file.size
          const percent = total ? Math.min(100, event.loaded / total * 100) : 0
          setUpload(previous => previous ? { ...previous, percent } : previous)
        }
        xhr.onload = () => {
          if (xhrRef.current !== xhr) return
          let payload
          try { payload = JSON.parse(xhr.responseText) } catch { payload = null }
          if (xhr.status >= 200 && xhr.status < 300 && payload && payload.ok) {
            xhrRef.current = null
            uploadSessionRef.current = null
            uploadControllerRef.current = null
            const newJob = payload.job
            if (!aliveRef.current) return
            setUpload(null)
            setUploadError(null)
            currentIdRef.current = newJob.id
            setCurrentId(newJob.id)
            setCurrentJob(newJob)
            setCompose(false)
            setTab('all')
            noteJobStarted(newJob)
            jobReqRef.current += 1
            refreshServer(true)
          } else {
            const info = payload && payload.error ? payload.error : { code: 'UPLOAD_FAILED', message: '' }
            finishUploadFailure(info)
          }
        }
        xhr.onerror = () => {
          if (xhrRef.current === xhr) finishUploadFailure({ code: 'NETWORK_ERROR', message: '' })
        }
        xhr.onabort = () => {
          if (xhrRef.current === xhr) finishUploadFailure({ code: 'UPLOAD_CANCELLED', message: '' })
        }
        try { xhr.send(file) } catch {
          if (xhrRef.current === xhr) finishUploadFailure({ code: 'UPLOAD_FAILED', message: '' })
        }
      })()
    }, [server, prefs, finishUploadFailure, refreshServer, discardUploadSession, noteJobStarted])

    const cancelUpload = useCallback(() => {
      const xhr = xhrRef.current
      if (xhr) {
        xhrRef.current = null
        try { xhr.abort() } catch { /* ignore */ }
      }
      finishUploadFailure({ code: 'UPLOAD_CANCELLED', message: '' })
    }, [finishUploadFailure])

    const cancelJob = useCallback(async () => {
      const job = currentJob
      if (!job || cancelling) return
      setCancelling(true)
      setCancelError(null)
      try {
        const payload = await requestJson(`${API}/jobs/${job.id}/cancel`, { method: 'POST' })
        if (!aliveRef.current || currentIdRef.current !== job.id) return
        setCurrentJob(payload.job)
        await refreshServer(true)
      } catch (error) {
        if (aliveRef.current) setCancelError(error)
      } finally {
        if (aliveRef.current) setCancelling(false)
      }
    }, [currentJob, cancelling, refreshServer])

    const deleteJob = useCallback(async (id) => {
      if (!id || deletingId) return
      setDeletingId(id)
      try {
        await requestJson(`${API}/jobs/${id}`, { method: 'DELETE' })
        if (!aliveRef.current) return
        const state = await requestJson(`${API}/state`)
        if (!aliveRef.current) return
        setServer(state)
        setConfirmDeleteId(null)
        if (currentIdRef.current === id) {
          const next = primaryActiveJobId(state) || (state.jobs[0] && state.jobs[0].id) || null
          if (next) selectJob(next)
          else openCompose()
        }
      } catch (error) {
        if (aliveRef.current) setBannerError(error)
      } finally {
        if (aliveRef.current) setDeletingId(null)
      }
    }, [deletingId, selectJob, openCompose])

    const copy = useCallback(async (scope) => {
      if (!currentJob) return
      const text = clipboardText(currentJob, t, scope, lang)
      let ok = true
      try {
        if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
          await navigator.clipboard.writeText(text)
        } else {
          const area = document.createElement('textarea')
          area.value = text
          area.style.position = 'fixed'
          area.style.opacity = '0'
          document.body.appendChild(area)
          area.select()
          ok = document.execCommand('copy')
          document.body.removeChild(area)
          if (!ok) throw new Error('copy failed')
        }
      } catch {
        ok = false
      }
      if (!aliveRef.current) return
      setCopyState({ scope, status: ok ? 'ok' : 'failed' })
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current)
      copyTimerRef.current = setTimeout(() => {
        copyTimerRef.current = null
        if (aliveRef.current) setCopyState(previous => previous && previous.scope === scope ? null : previous)
      }, 1900)
    }, [currentJob, t, lang])

    const onTab = useCallback((next) => { setTab(next) }, [])
    const onTabKeyDown = useCallback((event, index) => {
      if (event.key !== 'ArrowRight' && event.key !== 'ArrowLeft' && event.key !== 'Home' && event.key !== 'End') return
      event.preventDefault()
      let nextIndex = index
      if (event.key === 'ArrowRight') nextIndex = (index + 1) % TABS.length
      else if (event.key === 'ArrowLeft') nextIndex = (index - 1 + TABS.length) % TABS.length
      else if (event.key === 'Home') nextIndex = 0
      else nextIndex = TABS.length - 1
      setTab(TABS[nextIndex])
      const element = tabRefs.current[nextIndex]
      if (element && typeof element.focus === 'function') element.focus()
    }, [])

    const jobs = server && Array.isArray(server.jobs) ? server.jobs : []
    const maxConcurrentJobs = Math.max(1, Number(server?.limits?.maxConcurrentJobs) || 1)
    const reportedActive = Number(server?.runtime?.activeTranscriptions)
    const activeTranscriptions = Number.isFinite(reportedActive)
      ? reportedActive
      : jobs.filter(job => job.status === 'processing').length
    const atCapacity = Boolean(server) && activeTranscriptions >= maxConcurrentJobs
    useEffect(()=>{
      if(!queue.length||!server||upload||atCapacity||uploadError||linkSubmitting)return
      const timer=setTimeout(()=>{startUpload(queue[0]);enqueue(q=>q.slice(1))},400)
      return ()=>clearTimeout(timer)
    },[queue,server,upload,atCapacity,uploadError,linkSubmitting,startUpload])
    const capacityMessage = fmt(t, 'uploadBusy', { max: maxConcurrentJobs })
    const activeIds = activeJobIdsFromState(server)
    const viewUpload = () => {
      if (!upload) return
      jobReqRef.current += 1
      currentIdRef.current = null
      setCurrentId(null)
      setCurrentJob(null)
      setJobLoading(false)
      setCompose(false)
      setJobError(null)
    }
    const viewActive = () => {
      const id = activeIds.find(candidate => jobs.some(job => job.id === candidate))
        || server?.activeJobId
      if (id) selectJob(id)
    }
    let mainContent
    if (init) {
      mainContent = h('div', { className: 'vt-center', role: 'status' },
        h('span', { className: 'vt-center-icon' }, h(Spinner, { size: 22 })),
        h('p', null, t('loadingState')))
    } else if (loadError && !server) {
      mainContent = h('div', { className: 'vt-card vt-center', role: 'alert' },
        h('span', { className: 'vt-center-icon is-error' }, h(AlertIcon, { size: 22 })),
        h('h2', null, t('loadFailed')),
        h('p', null, localizedError(loadError, t)),
        h('button', { type: 'button', className: 'vt-btn is-primary', onClick: () => setInitNonce(value => value + 1) }, h(RefreshIcon, { size: 14 }), t('retry')))
    } else if (upload && !currentId) {
      mainContent = h(UploadView, { upload, t, onCancel: cancelUpload })
    } else if (compose || !currentId) {
      mainContent = h(ComposeView, {
        server, prefs, onPrefChange: updatePrefs, busy: atCapacity,
        runningCount: activeTranscriptions, maxConcurrent: maxConcurrentJobs,
        onModeChange: changeSourceMode, uploadError, onFile: files=>{setUploadError(null);enqueue(q=>q.concat(files))},
        onUrlSubmit: startUrlJob, linkSubmitting,
        onViewActive: viewActive, t,
      })
    } else if (jobLoading && !currentJob) {
      mainContent = h('div', { className: 'vt-center', role: 'status' },
        h('span', { className: 'vt-center-icon' }, h(Spinner, { size: 22 })),
        h('p', null, t('loadingState')))
    } else if (jobError && !currentJob) {
      mainContent = h('div', { className: 'vt-card vt-center', role: 'alert' },
        h('span', { className: 'vt-center-icon is-error' }, h(AlertIcon, { size: 22 })),
        h('h2', null, localizedError(jobError, t)),
        h('button', { type: 'button', className: 'vt-btn is-primary', onClick: () => loadJob(currentId, false) }, h(RefreshIcon, { size: 14 }), t('retry')))
    } else if (!currentJob || currentJob.id !== currentId) {
      mainContent = h('div', { className: 'vt-center', role: 'status' },
        h('span', { className: 'vt-center-icon' }, h(Spinner, { size: 22 })),
        h('p', null, t('loadingState')))
    } else if (currentJob.status === 'completed') {
      mainContent = h(ResultView, {
        job: currentJob, t, lang, tab, onTab, tabRefs, onTabKeyDown, copyState, onCopy: copy,
        confirmDeleteId, onAskDelete: setConfirmDeleteId, onCancelDelete: () => setConfirmDeleteId(null),
        onConfirmDelete: deleteJob, deletingId, onNew: openCompose,
        onAiCorrect: startAiCorrection, onAiRevert: revertAiCorrection,
        aiModelCatalog: server?.aiModels, aiModel: prefs.aiModel,
        onAiModelChange: value => updatePrefs({ aiModel: value }), atCapacity, capacityMessage,
      })
    } else if (currentJob.status === 'failed' || currentJob.status === 'cancelled') {
      mainContent = h(FailureView, {
        job: currentJob, cancelled: currentJob.status === 'cancelled', t, onPickAgain: openCompose,
        atCapacity, capacityMessage,
      })
    } else {
      mainContent = h(RunningView, { job: currentJob, t, cancelling, cancelError, onCancel: cancelJob })
    }

    let viewKey = 'init'
    if (!init) {
      if (loadError && !server) viewKey = 'load-error'
      else if (upload && !currentId) viewKey = 'upload'
      else if (compose || !currentId) viewKey = 'compose'
      else if (currentJob && currentJob.id === currentId) viewKey = `${currentJob.id}:${currentJob.status}`
      else viewKey = `loading:${currentId || ''}`
    }
    useEffect(() => {
      const previous = lastViewRef.current
      lastViewRef.current = viewKey
      if (!previous || previous === 'init' || previous === viewKey || viewKey === 'init') return
      const element = mainRef.current
      if (element && typeof element.focus === 'function') element.focus({ preventScroll: true })
    }, [viewKey])

    let announcement = ''
    if (linkSubmitting) {
      announcement = t('announce.urlSubmitting')
    } else if (upload) {
      announcement = upload.percent >= 99.5
        ? t('announce.uploadPreparing')
        : fmt(t, 'announce.uploading', { name: upload.fileName })
    } else if (server && currentJob && currentJob.id === currentId) {
      if (currentJob.status === 'processing') {
        announcement = fmt(t, 'announce.progress', {
          name: currentJob.fileName, stage: stageLabel(currentJob, t) || t('status.processing'),
        })
      } else if (currentJob.status === 'completed') {
        announcement = fmt(t, 'announce.completed', { name: currentJob.fileName })
      } else if (currentJob.status === 'cancelled') {
        announcement = fmt(t, 'announce.cancelled', { name: currentJob.fileName })
      } else if (currentJob.status === 'failed') {
        announcement = fmt(t, 'announce.failed', { name: currentJob.fileName })
      }
    }

    const hasHistory = jobs.length > 0
    const historyBusy = Boolean(upload || linkSubmitting || atCapacity)
    const historyBusyMessage = atCapacity ? capacityMessage : t('newJobBusy')
    const pythonRuntime = server?.runtime?.pythonRuntime || null
    return h('section', { className: 'vt-root', 'aria-labelledby': 'vt-page-title' },
      h('style', null, CSS),
      queue.length?h('div',null,'排队 '+queue.length+' · '+queue[0].name,h('button',{onClick:()=>enqueue([])},'清空等待队列'),uploadError?h('button',{onClick:()=>setUploadError(null)},'继续'):null):null,
      h('div', { className: 'vt-sr', role: 'status', 'aria-live': 'polite', 'aria-atomic': 'true' }, announcement),
      h('header', { className: 'vt-header' },
        h('div', { className: 'vt-header-inner' },
          h('span', { className: 'vt-brand-tile' }, h(BrandGlyph, { size: 35 })),
          h('div', { className: 'vt-brand-copy' },
            h('h1', { id: 'vt-page-title' }, t('pageTitle')),
            h('p', null, t('subtitle'))),
          h('div', { className: 'vt-header-side' }, h(EnvironmentCheck),
            server ? h('span', { className: `vt-pill is-model ${server.runtime?.modelReady ? 'is-ready' : 'is-missing'}` },
              h('span', { className: 'vt-pill-dot' }), server.runtime?.modelReady ? t('modelReady') : t('modelMissing')) : null,
            pythonRuntime?.status === 'ready' ? h('button', {
            type: 'button', className: 'vt-btn is-sm vt-banner-action', disabled: historyBusy || activeJobIdsFromState(server).length > 0,
            title: 'Python ' + pythonRuntime.version, onClick: () => retryPythonRuntime(true),
          }, h(RefreshIcon, { size: 14 }), t('pythonRebuild')) : null,
          h('span', { className: 'vt-pill' }, h(LockIcon, { size: 13 }), t('privacy'))))),
      h('div', { className: 'vt-scroll', ref: scrollRef },
        h('div', { className: 'vt-body' },
          bannerError ? h('div', { className: 'vt-banner', role: 'alert', style: { marginBottom: 14 } },
            h('span', { className: 'vt-banner-icon' }, h(AlertIcon, { size: 15 })),
            h('span', { className: 'vt-banner-copy' }, localizedError(bannerError, t)),
            h('button', { type: 'button', className: 'vt-banner-close', 'aria-label': t('dismiss'), onClick: () => setBannerError(null) }, h(XIcon, { size: 14 }))) : null,
          pythonRuntime && pythonRuntime.status === 'installing' ? h('div', { className: 'vt-banner is-info vt-runtime-banner', role: 'status', style: { marginBottom: 14 } },
            h('span', { className: 'vt-banner-icon' }, h(Spinner, { size: 15 })),
            h('div', { className: 'vt-banner-copy' },
              h('strong', { style: { display: 'block', fontWeight: 600 } }, t('pythonRuntimeInstalling')),
              h('p', { className: 'vt-glossary-help', style: { marginTop: 2 } },
                `${t('runtime.' + (pythonRuntime.stage || 'detect')) + (pythonRuntime.detail ? ' ' + pythonRuntime.detail : '')} · ${t('pythonRuntimeInstallingHint')}`))) : null,
          pythonRuntime && pythonRuntime.status === 'failed' ? h('div', { className: 'vt-banner vt-runtime-banner', role: 'alert', style: { marginBottom: 14 } },
            h('span', { className: 'vt-banner-icon' }, h(AlertIcon, { size: 15 })),
            h('div', { className: 'vt-banner-copy' },
              h('strong', { style: { display: 'block', fontWeight: 600 } }, t('pythonRuntimeFailed')),
              h('p', { className: 'vt-glossary-help', style: { marginTop: 2 } }, localizedError(pythonRuntime.error, t)),
              pythonRuntime.error?.message ? h('p', { className: 'vt-glossary-help', style: { marginTop: 2, overflowWrap: 'anywhere' } }, pythonRuntime.error.message) : null,
              h('p', { className: 'vt-glossary-help', style: { marginTop: 2 } }, t('pythonRuntimeRetryHint'))),
            h('button', { type: 'button', className: 'vt-btn is-sm vt-banner-action', onClick: () => retryPythonRuntime(false) },
              h(RefreshIcon, { size: 13 }), t('pythonRuntimeRetry'))) : null,
          h('div', { className: `vt-layout ${hasHistory ? '' : 'no-history'}`.trim() },
            h('div', { className: 'vt-main', ref: mainRef, tabIndex: -1, 'aria-label': t('pageTitle') },
              upload && currentId ? h('div', { className: 'vt-banner is-info', style: { marginBottom: 14, alignItems: 'center' } },
                h('span', { className: 'vt-banner-icon' }, h(Spinner, { size: 15 })),
                h('span', { className: 'vt-banner-copy' }, `${fmt(t, 'announce.uploading', { name: upload.fileName })} · ${Math.round(Number(upload.percent) || 0)}%`),
                h('button', { type: 'button', className: 'vt-btn is-sm is-ghost', onClick: viewUpload }, t('viewUpload'))) : null,
              mainContent),
            hasHistory ? h(HistoryPanel, {
              jobs, currentId, t, confirmDeleteId,
              onSelect: selectJob, onNew: openCompose, onAskDelete: id => setConfirmDeleteId(previous => previous === id ? null : id),
              onCancelDelete: () => setConfirmDeleteId(null), onConfirmDelete: deleteJob, deletingId,
              busy: historyBusy, busyMessage: historyBusyMessage, locked: Boolean(upload),
            }) : null))))
  }
}
