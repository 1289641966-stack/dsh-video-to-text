import {AsyncLocalStorage} from 'node:async_hooks'
import {createHash,randomUUID} from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import {join,dirname} from 'node:path'
import {home} from './backup.js'

export function estimate(text){
  const s=String(text)
  let ascii=0;for(let i=0;i<s.length;i++)if(s.charCodeAt(i)<128)ascii++
  return Math.ceil(ascii/3+(s.length-ascii)*1.3)
}
const defaults={task:0,day:0,month:0,economy:false,cache:false,memory:0}
const blank=()=>({input:0,output:0,estimated:0,calls:0,hits:0})
const sum=r=>r.input+r.output+r.estimated
const problem=message=>Object.assign(Error(message),{code:'BUDGET'})
export function createResources(file,now=()=>Date.now()){
  const scope=new AsyncLocalStorage(),cache=new Map(),groups=new Map()
  let held=0,bytes=0,broken=false,generation=0,previous
  let state={settings:{...defaults},days:{}}
  try{
    previous=fs.readFileSync(file,'utf8')
    const stored=JSON.parse(previous)
    if(!stored.settings||!stored.days)throw Error()
    for(const row of Object.values(stored.days))for(const k of Object.keys(blank()))if(!Number.isSafeInteger(row[k])||row[k]<0)throw Error()
    for(const [k,v] of Object.entries(defaults))if(typeof stored.settings[k]!==typeof v||typeof v==='number'&&(!Number.isSafeInteger(stored.settings[k])||stored.settings[k]<0))throw Error()
    state=stored
  }catch(e){if(e.code!=='ENOENT')broken=true}
  function persist(){
    if(broken)throw problem('用量账本损坏，已暂停模型调用')
    const tmp=file+'.'+randomUUID()+'.tmp'
    fs.mkdirSync(dirname(file),{recursive:true,mode:0o700})
    try{
      const next=JSON.stringify(state)
      fs.writeFileSync(tmp,next,{mode:0o600,flush:true})
      let current
      try{current=fs.readFileSync(file,'utf8')}catch(e){if(e.code!=='ENOENT')throw e}
      if(current!==previous){broken=true;throw problem('用量账本已被其他实例修改，请重启插件')}
      fs.renameSync(tmp,file)
      previous=next
    }finally{fs.rmSync(tmp,{force:true})}
  }
  function date(){return new Date(now()).toISOString().slice(0,10)}
  function status(){
    const today=date(),month=blank()
    for(const [key,value] of Object.entries(state.days))if(key.startsWith(today.slice(0,7)))for(const k of Object.keys(month))month[k]+=value[k]
    return {settings:{...state.settings},today:{...(state.days[today]||blank())},month,held,broken,last:state.last,rss:Math.round(process.memoryUsage().rss/1048576)}
  }
  function update(input){
    const settings={...state.settings}
    for(const [key,typ] of Object.entries(defaults)){
      if(!Object.hasOwn(input,key))continue
      const v=input[key]
      if(typeof v!==typeof typ||typeof v==='number'&&(!Number.isSafeInteger(v)||v<0||v>1e10))throw Error('设置值无效')
      settings[key]=v
    }
    const old=state.settings
    state.settings=settings
    try{persist()}catch(e){state.settings=old;throw e}
    if(!settings.cache)clear()
  }
  function task(fn,key){
    const time=now()
    for(const [id,row] of groups)if(time-row.at>3600000)groups.delete(id)
    const group=groups.get(key)||{used:0,at:time}
    group.at=time
    if(key&&!groups.has(key)&&groups.size>=256)throw problem('批次过多，请稍后再试')
    if(key)groups.set(key,group)
    return scope.run(group,fn)
  }
  function memory(){
    const mb=state.settings.memory||Math.max(512,Math.min(4096,Math.floor(os.totalmem()/4194304)))
    return {mb,high:process.memoryUsage().rss>mb*1048576}
  }
  async function* stream(options,invoke){
    const settings=state.settings
    if(broken)throw problem('用量账本异常，请先恢复备份')
    const body=JSON.stringify([options.system,options.messages])
    const group=scope.getStore()||{used:0}
    const input=estimate(body)
    const max=Math.min(options.maxTokens||4096,settings.economy?2048:Infinity)
    const epoch=generation
    const key=settings.cache?createHash('sha256').update(JSON.stringify([options.provider,options.model,options.temperature,options.reasoningEffort,max,body])).digest('hex'):null
    const time=now()
    for(const [k,v] of cache)if(time-v.at>300000||memory().high){clearTimeout(v.timer);bytes-=v.size;cache.delete(k)}
    const today=date()
    const row=state.days[today]??=blank()
    if(options.signal?.aborted)throw options.signal.reason
    if(key&&cache.has(key)){
      row.hits++;persist()
      yield {type:'text-delta',text:cache.get(key).text}
      yield {type:'finish',reason:{kind:'stop'}}
      return
    }
    const cost=input+max
    const exceeded=(limit,spent)=>limit>0&&spent+cost>limit
    state.last={input,max}
    if(exceeded(settings.task,group.used)||exceeded(settings.day,sum(row))||exceeded(settings.month,sum(status().month))){
      state.last.blocked=true
      persist()
      throw problem('预计用量超出预算，已暂停。请打开环境检查调整额度。')
    }
    // Persist a conservative estimate before the provider starts. On a crash
    // the reservation stays charged instead of being silently reused.
    row.estimated+=cost
    state.last={input,max,spent:cost,actual:false}
    try{persist()}catch{row.estimated-=cost;broken=true;throw problem('用量账本写入失败，已暂停调用')}
    held+=cost;group.used+=cost
    let text='',fallback='',usage,ok=false,complete=false
    try{
      for await(const chunk of invoke({...options,maxTokens:max})){
        if(chunk?.type==='usage')usage=chunk.usage
        if(chunk?.type==='text-delta')text+=chunk.text||''
        if(chunk?.type==='block-end'&&chunk.block?.type==='text')fallback+=chunk.block.text
        if(chunk?.type==='finish')ok=['stop','end','end-turn'].includes(chunk.reason?.kind||chunk.reason)
        yield chunk
      }
      complete=true
    }finally{
      const output=text||fallback
      held-=cost;row.estimated-=cost
      const actual=[usage?.inputTokens,usage?.outputTokens].every(n=>Number.isSafeInteger(n)&&n>=0)
      const spent=actual?usage.inputTokens+usage.outputTokens:input+estimate(output)
      group.used+=spent-cost
      if(actual){row.input+=usage.inputTokens;row.output+=usage.outputTokens}
      else row.estimated+=spent
      row.calls++
      state.last={input,max,spent,actual}
      for(const d of Object.keys(state.days).sort().slice(0,-93))delete state.days[d]
      try{persist()}catch{broken=true}
      if(epoch===generation&&complete&&ok&&output&&key&&state.settings.cache&&!memory().high&&!cache.has(key)){
        const size=Buffer.byteLength(output)
        if(size<=262144){
          const entry={at:now(),size,text:output}
          cache.set(key,entry);bytes+=size
          const timer=setTimeout(()=>{
            if(cache.get(key)?.timer===timer){cache.delete(key);bytes-=size}
          },300000)
          timer.unref?.()
          entry.timer=timer
          while(bytes>2097152||cache.size>32){const k=cache.keys().next().value;clearTimeout(cache.get(k).timer);bytes-=cache.get(k).size;cache.delete(k)}
        }
      }
    }
  }
  function clear(){generation++;for(const entry of cache.values())clearTimeout(entry.timer);cache.clear();bytes=0}
  return {status,update,task,memory,stream,clear}
}
let instance,location,id
export function resources(){
  id??=JSON.parse(fs.readFileSync(new URL('../package.json',import.meta.url))).name.split('/').pop()
  const file=join(home(),id.slice(4),'resources.json')
  if(location!==file){instance=createResources(file);location=file}
  return instance
}
export const measured=(options,invoke)=>resources().stream(options,invoke)
export const withTask=(request,fn)=>resources().task(fn,request.headers?.['x-dsh-batch']?.slice(0,80))
