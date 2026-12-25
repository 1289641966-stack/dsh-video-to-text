import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,readFileSync,writeFileSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {sample,train,predict,switchProbability,textPair} from '../lib/learning.js'
import {createLearner} from '../lib/learning-store.js'
import {boundaryModel} from '../lib/boundary-model.js'

function pair(n){
  const id=String(n).padStart(16,'0')
  const cues=Array.from({length:30},(_,i)=>({start:i,end:i+1,text:i?'一般内容':'课程'+n+'讨论线性代树问题',speaker:1}))
  const fixed=structuredClone(cues)
  fixed[0].text=fixed[0].text.replace('代树','代数')
  return {id,aiOriginal:{cues},cues:fixed,aiCorrection:{applied:true,status:'completed',correctedAt:'2025-01-'+String(n).padStart(2,'0')+'T00:00:00.000Z'}}
}
function fixture(t){
  const root=mkdtempSync(join(tmpdir(),'DSH 纠错 '))
  t.after(()=>rmSync(root,{recursive:true,force:true}))
  const jobs=new Map([1,2,3,4].map(n=>{const j=pair(n);return [j.id,j]}))
  return {jobs,root,learner:createLearner(root,jobs)}
}
test('AMI weights are finite and outperform a constant probability on both annotation sets',()=>{
  for(const key of ['validation','test','asr_validation','asr_test']){
    const m=boundaryModel.metrics[key]
    assert.ok(m.brier<m.baselineBrier && m.meetings>=20)
  }
  assert.ok(Math.abs(switchProbability({start:0,end:2},{start:2,end:3})-.12907615)<1e-6)
})
test('only repeated anchored terms apply, not numbers, glossary overrides or duplicated videos',()=>{
  const rows=[1,2,3,4].map(n=>sample(pair(n)))
  assert.equal(train([rows[0],rows[0],rows[0],rows[0]]).rules.length,0)
  assert.equal(train(rows.slice(0,3)).rules.length,0)
  const model=train(rows), job=pair(5).aiOriginal
  assert.ok(predict(job,model).edits[0].replacement.includes('线性代数'))
  assert.equal(predict(pair(1).aiOriginal,model).edits.length,0)
  assert.equal(predict({...job,options:{glossary:'user'}},model).edits.length,0)
  assert.equal(textPair('数据为123','数据为125'),undefined)
  const bad=pair(6)
  bad.cues[0].text=bad.cues[0].text.replace('代数','代述')
  assert.equal(train([...rows,sample(bad)]).rules.length,0)
})
test('speaker permutations do not change switch labels; unaligned, failed and self-corrected data are excluded',()=>{
  const j=pair(2)
  for(const c of j.cues)c.speaker=5
  assert.equal(sample(j).switches,0)
  j.learning={edits:[{}]}
  assert.equal(sample(j),undefined)
  delete j.learning
  j.aiCorrection.status='failed'
  assert.equal(sample(j),undefined)
  j.aiCorrection.status='completed'
  j.cues[0].end++
  assert.equal(sample(j),undefined)
})
test('two later videos must confirm a learned speaker merge; exact speaker count takes precedence',()=>{
  const rows=[1,2,3,4,5].map(n=>{
    const j=pair(n)
    for(let i=1;i<29;i+=5)j.aiOriginal.cues[i].speaker=2
    return sample(j)
  })
  assert.equal(train(rows.slice(0,-1)).enabledBins.size,0)
  const model=train(rows)
  assert.equal(model.enabledBins.size,1)
  const j=pair(8).aiOriginal
  j.cues[4].speaker=j.cues[8].speaker=2
  assert.equal(predict(j,model).edits.filter(e=>e.speakerChanged).length,1)
  j.options={diarizeSpeakers:2}
  assert.equal(predict(j,model).edits.filter(e=>e.speakerChanged).length,0)
  rows.at(-1).bins.forEach(x=>x[0]++)
  assert.equal(train(rows).enabledBins.size,0)
})
test('alignment must improve in training and both independent checks',()=>{
  const rows=[1,2,3,4,5].map(n=>({...sample(pair(n)),errors:[4,1,8]}))
  assert.equal(train(rows).status.overlap,.05)
  rows.at(-1).errors=[1,2,3]
  assert.equal(train(rows).status.overlap,.15)
})
test('rollback, exclusion, higher manual weight, restart, pause and reset never serialize text',t=>{
  const {root,jobs,learner:l}=fixture(t)
  const {revision,latest}=l.status()
  assert.equal(l.status().rules,1)
  assert.equal(l.update({action:'rollback',revision}).rules,0)
  assert.throws(()=>l.update({action:'rollback',revision}))
  assert.equal(l.update({action:'trust',id:pair(1).id}).rules,1)
  assert.equal(createLearner(root,jobs).status().videos,3)
  assert.equal(l.update({action:'auto',id:latest}).videos,4)
  l.update({action:'pause'})
  assert.equal(l.predict(pair(5).aiOriginal).edits.length,0)
  l.update({action:'resume'})
  assert.equal(l.update({action:'reset'}).videos,0)
  assert.equal(createLearner(root,jobs).status().videos,0)
  assert.doesNotMatch(readFileSync(join(root,'learning-controls.json'),'utf8'),/线性|课程/)
})
test('reverting or deleting job removes its contribution and broken controls fail closed',t=>{
  const {root,jobs,learner:l}=fixture(t)
  assert.equal(l.status().videos,4)
  jobs.get(pair(1).id).aiCorrection=null
  assert.equal(l.status().rules,0)
  jobs.delete(pair(2).id)
  assert.equal(l.status().videos,2)
  writeFileSync(join(root,'learning-controls.json'),'{')
  const fresh=createLearner(root,jobs)
  assert.equal(fresh.status().enabled,false)
  assert.equal(fresh.update({action:'reset'}).broken,false)
})

test('unchanged contextual counterexample prevents a frequent term replacement',()=>{
  const counter=pair(8)
  counter.cues=structuredClone(counter.aiOriginal.cues)
  assert.equal(train([1,2,3,4].map(n=>sample(pair(n))).concat(sample(counter))).rules.length,0)
})
test('same sample with a later AI correction does not inherit a prior approval',t=>{
  const {jobs,learner}=fixture(t)
  const j=jobs.get(pair(1).id)
  assert.equal(learner.update({action:'trust',id:j.id}).vote,'trust')
  j.aiCorrection={...j.aiCorrection,correctedAt:'2026-02-01T00:00:00.000Z'}
  assert.equal(learner.status(j.id).vote,'auto')
})
