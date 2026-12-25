import {test} from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {chunks,lengthOf,readSamples} from '../lib/pcm.js'
test('bounded reads, final window, speaker limit and truncation',t=>{
  const root=fs.mkdtempSync(join(tmpdir(),'pcm-'))
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}))
  const file=join(root,'test')
  fs.writeFileSync(file,Buffer.alloc(131076))
  assert.deepEqual([...chunks(file,lengthOf(file))].map(b=>b.length),[131072,4])
  assert.equal(readSamples(file,65538).length,65538)
  assert.throws(()=>readSamples(file,65538,0))
  assert.throws(()=>[...chunks(file,65539)])
  fs.truncateSync(file,3)
  assert.throws(()=>lengthOf(file))
})

import {separateLong} from '../lib/long-diarization.js'
test('long interviews reuse reference ranges despite swapped labels and strip reference time',t=>{
  const root=fs.mkdtempSync(join(tmpdir(),'long-test-'))
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}))
  const file=join(root,'test'), rate=16000
  const data=Buffer.alloc(120*rate*2)
  for(let i=0;i<120*rate;i++)data.writeInt16LE(i%(40*rate)<20*rate?16384:-16384,2*i)
  fs.writeFileSync(file,data)
  let n=0
  const result=separateLong(file,120*rate,4,samples=>{
    const i=n++,prefix=i?12:0
    assert.ok(samples.byteLength<=4*1048576)
    assert.equal(samples.length,(40+prefix)*rate)
    if(i){
      assert.equal(samples[0],.5)
      assert.equal(samples[6*rate],-.5)
    }
    const a=i%2,b=1-a
    return [...(i?[{start:0,end:5,speaker:a},{start:6,end:11,speaker:b}]:[]),
      {start:prefix,end:prefix+20,speaker:a},{start:prefix+20,end:prefix+40,speaker:b}]
  })
  assert.deepEqual(result.map(x=>x.start),[0,20,40,60,80,100])
  assert.deepEqual(result.map(x=>x.speaker),[0,1,0,1,0,1])
  assert.equal(result.at(-1).end,120)
  assert.throws(()=>separateLong(file,121*rate,4,()=>[]),/截断/)
})

import {clusterPair,fastPair} from '../lib/fast-pair.js'
test('fast interview clustering keeps short replies and reuses labels across distant turns',()=>{
 const spans=[0,1,0,1,1,0].map((id,i)=>({start:i*5,end:i*5+(i===4 ? .7 : 3),v:Float32Array.from(id?[1,0]:[0,1])}))
 const result=clusterPair(spans)
 assert.equal(result.length,6)
 assert.deepEqual(result.map(r=>+(r.speaker!==result[0].speaker)),[0,1,0,1,1,0])
 assert.equal(result[4].end,20.7)
 assert.ok(result.every(r=>!('v' in r)))
 assert.equal(clusterPair(spans.slice(0,2)),null)
 assert.equal(clusterPair(spans.map(r=>({...r,v:spans[0].v}))),null)
})
test('fast interview audio is bounded, time-aligned and falls back on missing capability',t=>{
 const root=fs.mkdtempSync(join(tmpdir(),'pair-'))
 t.after(()=>fs.rmSync(root,{recursive:true,force:true}))
 const file=join(root,'test')
 fs.writeFileSync(file,Buffer.alloc(32000*24))
 const config={pcmPath:file,intervals:[[0,9],[10,14],[15,19],[20,24]]}
 assert.equal(fastPair(config,24*16000,{},()=>{}),null)
 let count=0
 class SpeakerEmbeddingExtractor{
   createStream(){return {acceptWaveform({samples}){assert.ok(samples.length<=64000)},inputFinished(){}}}
   isReady(){return true}
   compute(){return Float32Array.from(count++%2?[1,0]:[0,1])}
 }
 const result=fastPair(config,24*16000,{SpeakerEmbeddingExtractor},()=>{})
 assert.equal(result.length,5)
 assert.equal(result.at(-1).end,24)
 assert.equal(result[1].start,4.5)
 assert.equal(fastPair({...config,intervals:[[0,101],...config.intervals]},24*16000,{SpeakerEmbeddingExtractor},()=>{}),null)
})
