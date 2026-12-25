function LearningPanel({job,onRestored}={}) {
  const [data,show]=useState(null),[busy,wait]=useState(false),[note,tell]=useState('')
  const review=job?.aiCorrection?.applied ? [] : job?.learning?.review || []
  const edits=job?.learning?.edits || []
  const id=job?.id
  async function request(action) {
    if (busy) return
    if (action==='reset'&&!window.confirm('停止使用目前所有历史样本，保留文稿，从下一次 AI 校对重新积累。继续？'))return
    if (action==='rollback'&&!window.confirm('排除最新一条有效学习样本并重新计算，已生成的文稿保持不变。继续？'))return
    wait(true);tell('')
    try{
      const r=await requestJson(API+'/learning'+(id?'?id='+id:''),action?{
        method:'POST',headers:{'content-type':'application/json','x-dsh-local':'1'},
        body:JSON.stringify({action,id,revision:data?.revision})
      }:undefined)
      show(r.learning)
      if(r.job)onRestored?.(r.job)
    }catch(e){tell(e.message)}finally{wait(false)}
  }
  const button=(text,action,disabled=false)=>h('button',{type:'button',className:'vt-btn is-sm',disabled:busy||disabled,onClick:()=>request(action)},text)
  return h('details',{className:'vt-card vt-illustrated',onToggle:e=>{if(e.currentTarget.open)request()}},
    h('summary',null,'本机纠错学习',edits.length?' · 已修正 '+edits.length+' 句':'',review.length?' · '+review.length+' 处待复核':''),
    h('div',{role:'status'},busy?'更新中…':note),
    data?h(React.Fragment,null,
      h('p',null,data.broken?'设置异常，学习已停用。请重置。':(data.enabled?'已启用':'已暂停')+' · '+data.videos+' 条独立样本 · '+data.boundaries+' 个说话人边界 · '+data.switches+' 个换人判断变化'),
      h('p',null,'文字规则 '+data.rules+' 条生效，候选 '+data.candidates+' 条 · 说话人合并规则 '+data.bins+' 条 · 最小重叠 '+data.overlap+' 秒'),
      h('small',null,'仅使用保留的校对记录。删除、撤销或历史清理会移除对应贡献。无需声纹或额外模型调用。'),
      h('div',{className:'vt-batch-row'},
        button(data.enabled?'暂停应用':'恢复应用',data.enabled?'pause':'resume',data.broken),
        button('回滚最近样本','rollback',!data.latest),button('重置学习','reset'),button('刷新')),
      data.eligible?h('div',{className:'vt-batch-row'},
        h('span',null,'本篇 · '+({auto:'自动',trust:'人工确认',ignore:'已排除'}[data.vote])),
        button('确认校对可靠','trust'),button('排除本篇','ignore'),button('恢复自动','auto')):null,
      edits.length&&!job.aiCorrection?.applied?button('撤销本篇自动修正','undo'):null,
      review.length?h('p',null,'以下仅提示复核，英文会议训练的时间模型不能确认人物身份。'):null,
      review.map(r=>h('p',{key:r.i},formatClock(job.cues[r.i]?.start)+' · '+(r.possibleSwitch?'可能换人':'可能是同一人')+'　'+String(job.cues[r.i]?.text||'').slice(0,65))),
      h('small',null,data.base+' · 本机版本 '+data.revision)):null)
}
