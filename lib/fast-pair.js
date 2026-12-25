// Two-person interview mode. Audio and normalized vectors live only in this worker.
import fs from 'node:fs'
const RATE=16000
function normalize(x){
  const length=Math.sqrt(x.reduce((sum,v)=>sum+v*v,0))
  if(!Number.isFinite(length)||length<1e-8)throw Error('Invalid audio embedding')
  return x.map(v=>v/length)
}
function dot(a,b){
  let sum=0
  for(let i=0;i<a.length;i++)sum+=a[i]*b[i]
  return sum
}
export function clusterPair(rows){
  const strong=rows.filter(r=>r.end-r.start>=1.2)
  if(strong.length<4)return null
  // Spherical two-means. Prefer representative centers over extreme outliers.
  const center=group=>{
    const sum=new Float64Array(group[0].v.length)
    for(const r of group)for(let k=0;k<sum.length;k++)sum[k]+=r.v[k]
    return normalize(sum)
  }
  const mean=center(strong)
  const sorted=[...strong].sort((a,b)=>dot(a.v,mean)-dot(b.v,mean))
  let a=sorted.at(-1).v,b=sorted[Math.floor(sorted.length*.15)].v
  for(let pass=0;pass<12;pass++){
    const groups=[[],[]]
    for(const r of strong)groups[Number(dot(r.v,b)>dot(r.v,a))].push(r)
    if(groups.some(g=>g.length<2))return null
    const [x,y]=groups.map(center)
    const stable=dot(x,a)>.99999&&dot(y,b)>.99999
    a=x;b=y
    if(stable)break
  }
  if(dot(a,b)>.83)return null
  return rows.map(({start,end,v})=>({start,end,speaker:Number(dot(v,b)>dot(v,a))}))
}
export function fastPair(config,total,sherpa,progress){
  const spans=config.intervals
  if(!Array.isArray(spans)||spans.length<4||spans.length>50000||!sherpa.SpeakerEmbeddingExtractor)return null
  const extractor=new sherpa.SpeakerEmbeddingExtractor({
    model:config.embeddingModel,numThreads:Math.min(4,Math.max(1,config.threads||2)),provider:'cpu',debug:0
  })
  const rows=[], fd=fs.openSync(config.pcmPath,'r')
  const raw=Buffer.alloc(4*RATE*2)
  try{
    let last=0
    for(let i=0;i<spans.length;i++){
      const [start,end]=spans[i]
      if(!Number.isFinite(start)||!Number.isFinite(end)||end<=start||start<0||end>total/RATE+.5||start<last-.3||end-start>90)return null
      last=end
      const count=Math.max(1,Math.ceil((end-start)/5))
      for(let part=0;part<count;part++){
        const from=start+(end-start)*part/count,to=start+(end-start)*(part+1)/count
        const size=Math.min(total,Math.max(RATE,Math.round(Math.min(4,to-from)*RATE)))
        const offset=Math.max(0,Math.min(total-size,Math.round((from+to)*RATE/2-size/2)))
        let done=0
        while(done<size*2){
          const n=fs.readSync(fd,raw,done,size*2-done,offset*2+done)
          if(!n)throw Error('PCM 文件被截断')
          done+=n
        }
        const samples=new Float32Array(size)
        for(let k=0;k<size;k++)samples[k]=raw.readInt16LE(2*k)/32768
        const stream=extractor.createStream()
        stream.acceptWaveform({sampleRate:RATE,samples})
        stream.inputFinished()
        if(!extractor.isReady(stream))return null
        const v=normalize(extractor.compute(stream,false))
        rows.push({start:from,end:Math.min(total/RATE,to),v})
        if(rows.length>30000)return null
      }
      if(i%20===0)progress(i/spans.length)
    }
    return clusterPair(rows)
  }finally{fs.closeSync(fd)}
}
