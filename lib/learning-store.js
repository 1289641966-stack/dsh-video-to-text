import {readFileSync,writeFileSync,renameSync,rmSync,mkdirSync} from 'node:fs'
import {join} from 'node:path'
import {randomUUID} from 'node:crypto'
import {train,sample,predict} from './learning.js'
import {PluginError} from './errors.js'

export function createLearner(root,jobs) {
  const file=join(root,'learning-controls.json')
  const fresh=()=>({enabled:true,votes:{},since:''})
  let settings=fresh(), broken=false, cached, signature
  const memory=new WeakMap()
  try {
    const data=JSON.parse(readFileSync(file,'utf8'))
    if(typeof data.enabled!=='boolean'||typeof data.since!=='string'||!data.votes||
       !Object.values(data.votes).every(v=>['trust','ignore'].includes(v)))throw Error()
    settings=data
  }catch(e){if(e.code!=='ENOENT'){broken=true;settings.enabled=false}}
  function model(){
    const active=[...jobs.values()].filter(j=>j.aiCorrection?.applied)
    const key=JSON.stringify([settings,active.map(j=>[j.id,j.aiCorrection.correctedAt])])
    if(cached && key===signature)return cached
    const rows=[]
    for(const j of active){
      if(memory.get(j)?.correction!==j.aiCorrection){
        try {memory.set(j,{correction:j.aiCorrection,row:sample(j)})}
        catch {memory.set(j,{correction:j.aiCorrection,row:null})}
      }
      rows.push(memory.get(j).row)
    }
    cached=train(rows,settings)
    signature=key
    return cached
  }
  function voteKey(id){
    const job=jobs.get(id)
    return id+'@'+(job?.aiCorrection?.correctedAt||job?.updatedAt)
  }
  function status(id){
    const m=model()
    const job=jobs.get(id)
    return {...m.status,broken, vote:settings.votes[voteKey(id)]||'auto',
      eligible:Boolean(job && job.aiCorrection?.applied && memory.get(job)?.row?.time>settings.since)}
  }
  function update({action,id,revision}){
    if(broken && action!=='reset')throw new PluginError('INVALID_REQUEST','学习设置不可用，请先重置。',409)
    const next={...settings,votes:{...settings.votes}}
    if(action==='reset'){Object.assign(next,fresh(),{since:new Date().toISOString()})}
    else if(action==='pause'||action==='resume')next.enabled=action==='resume'
    else if(action==='rollback'){
      const m=model().status
      if(!m.latest||revision!==m.revision)throw new PluginError('INVALID_REQUEST','版本已变化，请刷新。',409)
      next.votes[voteKey(m.latest)]='ignore'
    }else if(['trust','ignore','auto'].includes(action)&&status(id).eligible){
      if(action==='auto')delete next.votes[voteKey(id)]
      else next.votes[voteKey(id)]=action
    }else throw new PluginError('INVALID_REQUEST','没有适用的学习样本。',400)
    for(const k of Object.keys(next.votes))if(!jobs.has(k.split('@')[0]))delete next.votes[k]
    mkdirSync(root,{recursive:true})
    const tmp=file+'.'+randomUUID()+'.tmp'
    try{
      writeFileSync(tmp,JSON.stringify(next),{mode:0o600,flush:true})
      renameSync(tmp,file)
    }finally{rmSync(tmp,{force:true})}
    settings=next
    broken=false
    return status(id)
  }
  return {status,update,model, predict:job=>predict(job,model())}
}
