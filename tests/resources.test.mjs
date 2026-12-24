import test from 'node:test'
import assert from 'node:assert/strict'
import {createResources} from '../lib/resources.js'
import {mkdtempSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
test('actual and estimated usage, cache, task, daily and monthly limits survive restart',async t=>{
 const dir=mkdtempSync(join(tmpdir(),'meter-'))
 t.after(()=>rmSync(dir,{recursive:true,force:true}))
 const file=join(dir,'meter.json')
 let now=Date.UTC(2026,1,1)
 const m=createResources(file,()=>now)
 let calls=0
 const run=(msg='abc')=>Array.fromAsync(m.stream({messages:[msg],maxTokens:10},async function*(){
   calls++;yield {type:'text-delta',text:'ok'}
   if(msg==='abc')yield {type:'usage',usage:{inputTokens:5,outputTokens:3}}
   yield {type:'finish',reason:{kind:'stop'}}
 }))
 m.update({cache:true,task:18})
 await m.task(async()=>{await run();await assert.rejects(run('other'),{code:'BUDGET'})})
 await run()
 assert.equal(calls,1)
 m.update({cache:false,day:9,task:0})
 await assert.rejects(run(),{code:'BUDGET'})
 now+=86400000;m.update({day:0})
 await run('other')
 assert.ok(m.status().today.estimated>0)
 m.update({month:20})
 await assert.rejects(run(),{code:'BUDGET'})
 assert.equal(createResources(file,()=>now).status().month.output,3)
 assert.equal(m.status().held,0)
})
test('concurrent calls reserve capacity before awaiting the provider',async t=>{
 const root=mkdtempSync(join(tmpdir(),'budget-'))
 t.after(()=>rmSync(root,{recursive:true,force:true}))
 const m=createResources(join(root,'meter'))
 m.update({day:20})
 const call=()=>m.stream({maxTokens:10},async function*(){yield {type:'text-delta',text:'ok'}})
 const first=call();await first.next()
 await assert.rejects(call().next(),{code:'BUDGET'})
 await first.return()
 assert.equal(m.status().held,0)
})
test('interrupted requests retain a reservation across restart',async t=>{
 const root=mkdtempSync(join(tmpdir(),'interrupted-'))
 t.after(()=>rmSync(root,{recursive:true,force:true}))
 const file=join(root,'meter')
 const m=createResources(file)
 m.update({day:20})
 const call=instance=>instance.stream({maxTokens:10},async function*(){yield {type:'text-delta',text:'ok'}})
 const first=call(m);await first.next()
 await assert.rejects(call(createResources(file)).next(),{code:'BUDGET'})
 await first.return()
})
test('a stale instance cannot replace newer budget settings',async t=>{
 const root=mkdtempSync(join(tmpdir(),'stale-'))
 t.after(()=>rmSync(root,{recursive:true,force:true}))
 const file=join(root,'meter')
 const first=createResources(file),other=createResources(file)
 first.update({month:123})
 assert.throws(()=>other.update({month:321}))
 assert.equal(createResources(file).status().settings.month,123)
})
