// Keep only ranges into the current recording. Replaying a few clear turns
// lets the same acoustic model associate anonymous labels across windows.
import fs from 'node:fs'
const rate=16000
export function separateLong(file,total,mb,processWindow,progress=()=>{},limit=0){
  const capacity=Math.min(1800*rate,Math.floor(mb*1048576/4))
  const reserve=Math.min(80*rate,Math.floor(capacity/5))
  if(capacity<10*rate)throw Error('说话人分离内存不足')
  const count=Math.ceil(total/(capacity-reserve))
  const width=Math.ceil(total/count)
  const samples=new Float32Array(capacity), raw=Buffer.alloc(131072)
  const turns=[], refs=new Map()
  let next=0
  const fd=fs.openSync(file,'r')
  function copy(start,n,offset){
    for(let pos=0;pos<n;){
      const size=Math.min(n-pos,raw.length/2)
      let done=0
      while(done<size*2){
        const bytes=fs.readSync(fd,raw,done,size*2-done,(start+pos)*2+done)
        if(!bytes)throw Error('PCM 文件被截断')
        done+=bytes
      }
      for(let i=0;i<size;i++)samples[offset+pos+i]=raw.readInt16LE(i*2)/32768
      pos+=size
    }
  }
  try{
    for(let start=0;start<total;start+=width){
      const length=Math.min(total-start,width)
      const anchors=[]
      let prefix=0
      for(const [speaker,r] of [...refs].sort((a,b)=>b[1].duration-a[1].duration)){
        const n=Math.min(5*rate,Math.floor(r.duration*rate))
        if(prefix+n+rate>reserve)break
        copy(r.start,n,prefix)
        anchors.push({speaker,start:prefix/rate,end:(prefix+n)/rate})
        prefix+=n
        samples.fill(0,prefix,prefix+rate)
        prefix+=rate
      }
      copy(start,length,prefix)
      const rawTurns=processWindow(samples.subarray(0,prefix+length))||[]
      const scores=new Map()
      for(const a of anchors)for(const t of rawTurns){
        const overlap=Math.min(a.end,t.end)-Math.max(a.start,t.start)
        if(overlap<=0)continue
        const key=a.speaker+':'+t.speaker
        const pair=scores.get(key)||{id:a.speaker,local:t.speaker,seconds:0}
        pair.seconds+=overlap
        scores.set(key,pair)
      }
      const labels=new Map(),used=new Set()
      for(const p of [...scores.values()].sort((a,b)=>b.seconds-a.seconds)){
        if(p.seconds<.5||labels.has(p.local)||used.has(p.id))continue
        labels.set(p.local,p.id);used.add(p.id)
      }
      const body=[]
      for(const t of rawTurns){
        const a=Math.max(0,Math.round(t.start*rate)-prefix)
        const b=Math.min(length,Math.round(t.end*rate)-prefix)
        if(!(b>a)||!Number.isFinite(t.speaker))continue
        if(!labels.has(t.speaker)){
          let id=next++
          if(limit>0){
            id=0
            while(id<limit&&used.has(id))id++
            if(id>=limit)id=Number(t.speaker)%limit
          }
          labels.set(t.speaker,id);used.add(id)
        }
        const speaker=labels.get(t.speaker)
        body.push({a,b,speaker})
        turns.push({start:(start+a)/rate,end:(start+b)/rate,speaker})
      }
      for(const r of body){
        const duration=(r.b-r.a)/rate
        if(duration<1.5||duration<=(refs.get(r.speaker)?.duration||0))continue
        const center=Math.floor((r.a+r.b)/2),half=Math.min(2.5*rate,Math.floor((r.b-r.a)/2))
        if(body.some(t=>t.speaker!==r.speaker&&t.a<center+half&&t.b>center-half))continue
        refs.set(r.speaker,{start:start+center-half,duration:2*half/rate})
      }
      progress((start+length)/total)
    }
    if(fs.fstatSync(fd).size!==total*2)throw Error('PCM 文件长度变化')
    return turns
  }finally{fs.closeSync(fd)}
}
