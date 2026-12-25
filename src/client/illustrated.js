function illustratedHtml(job, frames, report) {
  const escape = text => String(text ?? '').replaceAll('&','&amp;').replaceAll('<','&lt;')
    .replaceAll('>','&gt;').replaceAll('"','&quot;').replaceAll("'",'&#39;')
  const title = escape(job.fileName)
  const mode = report ? (report.vision ? '模型读图' : '依据字幕与 OCR 选图') + ' · ' + escape(report.model) : '本地抽帧 · 未使用模型'
  const entries = report?.items || frames.map((f,i) => ({ id:i+1, title:'画面 ' + (i+1), caption:'' }))
  const events = entries.map(item => {
    const frame = frames[item.id-1]
    if (!frame || !/^[A-Za-z0-9+/]+=*$/.test(frame.jpeg)) throw Error('截图无效，请重新转写。')
    return { time: frame.time, html: '<figure><h2><time>' + formatClock(frame.time) + '</time> ' + escape(item.title) +
      '</h2><img alt="' + escape(item.title) + '" src="data:image/jpeg;base64,' + frame.jpeg +
      '"><figcaption>' + escape(item.caption) + '</figcaption></figure>' }
  })
  const speech = job.cues?.length ? job.cues : job.ocr?.blocks || []
  for (const c of speech) events.push({ time:Number(c.start)||0, html:'<p><time>' + formatClock(c.start) +
    '</time> ' + escape(c.speaker != null ? '说话人 ' + c.speaker + '　' : '') + escape(c.text) + '</p>' })
  if (!speech.length && job.text) events.push({ time:0, html:'<p>'+escape(job.text)+'</p>' })
  return '<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">' +
    '<title>'+title+'</title><style>body{max-width:760px;margin:4vh auto;padding:0 5%;color:#222d39;font:17px/1.85 system-ui;overflow-wrap:anywhere}h1{font-size:1.7em;line-height:1.35}small,time{color:#546783}time{font:14px monospace;margin-right:10px}figure{margin:2em 0;break-inside:avoid}h2{font-size:1.15em}img{display:block;max-width:100%;max-height:72vh;margin:auto;border-radius:10px}figcaption{background:#eff4fa;padding:12px;margin:8px 0;border-radius:8px}figcaption:empty{display:none}p{white-space:pre-wrap;margin:.5em 0}</style><body><small>视频转文字　/　图文稿</small><h1>'+
    title+'</h1><small>'+mode+' · '+entries.length+' 张截图</small>'+events.sort((a,b)=>a.time-b.time).map(x=>x.html).join('')+'</body></html>'
}

function IllustratedReport({ job, catalog }) {
  const endpoint = API + '/jobs/' + job.id + '/illustrated'
  const [frames, setFrames] = useState([])
  const [report, setReport] = useState(job.illustration)
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)
  const [selection, choose] = useState('')
  const [opened, setOpened] = useState(false)
  const controller = useRef(null)
  const models = catalog?.models || []
  const choices = models.flatMap(m => m.vision ? [{...m, read:true},{...m, read:false}] : [{...m, read:false}])
    .sort((a,b)=>Number(b.read)-Number(a.read))
  const key = x => JSON.stringify([x.provider,x.model,x.read])
  const selected = selection ? choices.find(m=>key(m)===selection) : choices[0]
  useEffect(() => () => controller.current?.abort(), [])
  async function load() {
    if (frames.length || busy) return
    setMessage('')
    setBusy(true)
    const c = controller.current = new AbortController()
    try {
      const payload = await requestJson(endpoint, {signal:c.signal})
      setFrames(payload.frames)
      setReport(payload.report)
    } catch(e) { setMessage(e.message) }
    finally { setBusy(false) }
  }
  async function generate() {
    if (!selected || busy) return
    const { provider, model, read } = selected
    const scope = read ? frames.length+' 张截图及相邻字幕、OCR 文字。截图会存入 DSH 附件库，删除转写记录后附件可能仍保留。' :
      '截图附近的字幕和 OCR 文字，不发送图片。此模式无法直接识别画面。'
    if (!window.confirm('将向 '+provider+' / '+model+' 发送'+scope+'可能产生费用，生成后替换旧版图文说明。继续？')) return
    const c = controller.current = new AbortController()
    setMessage(''); setBusy(true)
    try {
      const data = await requestJson(endpoint, { method:'POST', signal:c.signal, headers:{'content-type':'application/json'},
        body:JSON.stringify({ provider, model, vision:read, confirmed:true }) })
      setReport(data.report)
    } catch(e) { setMessage(c.signal.aborted ? '已停止等待，已发出的请求可能计费。' : e.message) }
    finally { setBusy(false) }
  }
  function download() {
    try {
      const blob = new Blob([illustratedHtml(job,frames,report)], {type:'text/html;charset=utf-8'})
      const a = document.createElement('a')
      a.href = URL.createObjectURL(blob)
      a.download = fileStem(job.fileName)+'-图文稿.html'
      a.click()
      setTimeout(()=>URL.revokeObjectURL(a.href),30000)
    } catch(e) { setMessage(e.message) }
  }
  if (!job.frameCount) return h('p',{className:'vt-hint'},'未提取到可用截图。请检查视频是否包含可解码的画面。')
  return h('details',{ className:'vt-card vt-illustrated', onToggle:e=>{
    setOpened(e.currentTarget.open)
    if(e.currentTarget.open) load()
  }},
    h('summary',null,'图文稿 · '+job.frameCount+' 张候选截图'+(report?' · 已生成':'')),
    opened && h(React.Fragment,null,
      h('div',{className:'vt-shots'}, frames.map((f,i)=>h('figure',{key:i},
        h('img',{src:'data:image/jpeg;base64,'+f.jpeg,alt:'画面 '+(i+1)}),
        h('figcaption',null,(i+1)+' · '+formatClock(f.time))))),
      frames.length > 0 && h(React.Fragment,null,
        h('p',null,choices.some(m=>m.read)?'读图模式会分析截图。文字模式仅根据附近字幕和 OCR 选图。':'未发现声明支持图片的模型。可根据字幕和 OCR 选图，或直接下载本地图文稿。'),
        h('div',{className:'vt-batch-row'},
          choices.length > 0 && h('select',{className:'vt-select','aria-label':'图文稿模型',value:selected?key(selected):'',disabled:busy,onChange:e=>choose(e.target.value)},
            choices.map(m=>h('option',{key:key(m),value:key(m)},(m.read?'读图':'文字')+' · '+m.providerName+' / '+m.name))),
          selected && h('button',{className:'vt-btn is-primary',disabled:busy,onClick:generate},report?'重新生成':'模型生成图文稿'),
          h('button',{className:'vt-btn',disabled:busy,onClick:download},'下载图文稿 HTML')),
        report && h('div',null,h('p',null,(report.vision?'模型读图':'文字选图')+' · '+report.model),
          report.items.map(item=>h('article',{key:item.id},
            h('strong',null,formatClock(frames[item.id-1].time)+'　'+item.title),h('p',null,item.caption))))),
      busy && h('div',{role:'status'},frames.length?'正在生成图文稿…':'正在读取截图…',
        h('button',{className:'vt-btn is-sm',onClick:()=>controller.current?.abort()},'取消')),
      message && h('p',{role:'alert'},message)))
}
