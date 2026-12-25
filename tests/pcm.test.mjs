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
