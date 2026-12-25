// No audio, speaker profiles or literal cue text in the public model.
import { createHash } from 'node:crypto'
import { boundaryModel } from './boundary-model.js'

const hash = input => createHash('sha256').update(input).digest('hex')
const label = c => Number.isInteger(c?.speaker) && c.speaker > 0
const changed = (a,b) => a.speaker !== b.speaker
export function switchProbability(a,b) {
  const gap = b.start-a.end
  const features = [1,Math.max(-2,Math.min(2,gap)),Math.min(1,Math.max(0,-gap)),
    ...[-.25,-.06,.06,.25,.36,.6,1.2].map(x=>Number(gap<x))]
  for (const d of [a.end-a.start,b.end-b.start])
    features.push(Math.min(d,6)/6,Number(d<.4),Number(d<.9),Number(d<1.8),Number(d>4.5))
  const durations=[a.end-a.start,b.end-b.start]
  for(const d of durations)features.push(Number(d>=3.5),Number(d>=3.8),Number(d>=3.95))
  for(const band of [gap<.06,gap<.42,gap<1.2])
    for(const d of durations)features.push(Number(band&&d>=3.5),Number(band&&d<.9))
  const logit = boundaryModel.weights.reduce((s,w,i)=>s+w*features[i],0)
  return 1/(1+Math.exp(-logit))
}

// Only short, isolated A-B-A islands can be merged. A possible missed
// change is flagged for review; timing cannot identify a missing voice.
function island(rows,i) {
  const a=rows[i-1], b=rows[i], c=rows[i+1]
  if (![a,b,c].every(label) || a.speaker!==c.speaker || !changed(a,b) ||
      b.end-b.start>2.5 || b.start-a.end>1 || c.start-b.end>1 ||
      b.start<a.end-.05 || c.start<b.end-.05 || /[?？]/u.test(a.text+b.text)) return
  const score=Math.max(switchProbability(a,b),switchProbability(b,c))
  if (score>.65) return
  return (b.end-b.start<.8?'short':'normal') + (score<.35?'-low':'-mid')
}

// Learn only one short anchored replacement. Ignore rewrites, numbers,
// links, line breaks, large phrase substitutions.
export function textPair(a,b) {
  if (!a || !b || a===b || a.length>200 || b.length>200) return
  const x=Array.from(a), y=Array.from(b)
  let l=0,r=0
  while(l<Math.min(x.length,y.length)&&x[l]===y[l])l++
  while(r<Math.min(x.length,y.length)-l && x.at(-1-r)===y.at(-1-r))r++
  const src=x.slice(l,x.length-r).join(''), dst=y.slice(l,y.length-r).join('')
  if (l+r<3 || !(/^[\p{Script=Han}a-zA-Z]{1,6}$/u.test(src) && /^[\p{Script=Han}a-zA-Z]{1,6}$/u.test(dst)) &&
    !(/^[，。！？、；：,.?!]{1,2}$/.test(src)&&/^[，。！？、；：,.?!]{1,2}$/.test(dst))) return
  const left=x.slice(Math.max(0,l-2),l).join(''), right=x.slice(x.length-r,x.length-r+2).join('')
  const from=left+src+right, to=left+dst+right
  if (!/^[\p{Script=Han}a-zA-Z，。！？、；：,.?! ]+$/u.test(from+to) || from.trim().length<3) return
  return {from,to}
}

export function identity(job) {
  return hash((job.aiOriginal?.cues || job.cues || []).slice(0,2500)
    .map(c=>String(c.text).replace(/[\p{P}\s]/gu,'')).join(''))
}
export function sample(job) {
  const raw=job.aiOriginal?.cues, corrected=job.cues
  if (!job.aiCorrection?.applied || job.aiCorrection.status!=='completed' || !raw?.length ||
      raw.length!==corrected?.length || job.learning?.edits?.length) return
  const terms=new Map(), bins=new Map()
  let boundaries=0, switches=0
  for(let i=0;i<Math.min(raw.length,2500);i++){
    const a=raw[i], b=corrected[i]
    if(a.start!==b.start || a.end!==b.end) return
    const pair=textPair(a.text,b.text)
    if(pair && terms.size<100) {
      const prev=terms.get(pair.from)
      terms.set(pair.from,prev===undefined||prev===pair.to?pair.to:null)
    }
    if (!i || ![a,b,raw[i-1],corrected[i-1]].every(label)) continue
    boundaries++
    if(changed(a,raw[i-1])!==changed(b,corrected[i-1]))switches++
    const bin=island(raw,i)
    if (!bin || !label(corrected[i+1])) continue
    const merged=b.speaker===corrected[i-1].speaker && b.speaker===corrected[i+1].speaker
    const row=bins.get(bin)||[0,0]
    row[+merged]++;bins.set(bin,row)
  }
  if(boundaries>=15 && switches>boundaries*.45) return
  const unchanged=raw.slice(0,2500).filter((c,i)=>c.text===corrected[i].text).map(c=>c.text).join('\n')
  return {unchanged,id:job.id, key:identity(job), time:job.aiCorrection.correctedAt || job.updatedAt,
    terms,bins,boundaries,switches, errors:alignmentScores(raw,corrected,job.aiOriginal.diarization?.turns)}
}

export function train(samples, settings={}) {
  const unique=new Map()
  for(const s of [...samples].filter(Boolean).sort((a,b)=>String(a.time).localeCompare(String(b.time)))){
    if(settings.since && !(s.time>settings.since))continue
    const vote=settings.votes?.[s.id+'@'+s.time]
    if(vote==='ignore')continue
    if(!unique.has(s.key)||vote==='trust')unique.set(s.key,{...s,weight:vote==='trust'?2:1})
  }
  const rows=[...unique.values()].sort((a,b)=>String(a.time).localeCompare(String(b.time)))
  const terms=new Map(), bins=new Map()
  let boundaries=0,switches=0
  for(const row of rows){
    boundaries+=row.boundaries;switches+=row.switches
    for(const [from,to] of row.terms){
      const rule=terms.get(from)||{to,n:0,weight:0}
      if(rule.to!==to)rule.to=null
      rule.n++;rule.weight+=row.weight
      terms.set(from,rule)
    }
    for(const [bin,[no,yes]] of row.bins){
      const values=bins.get(bin)||[]
      values.push({no,yes,weight:row.weight})
      bins.set(bin,values)
    }
  }
  const rules=[]
  for(const [from,rule] of terms){
    if(rule.to && rule.n>=3 && rule.weight>=4 && !terms.has(rule.to) &&
        !rows.some(r=>r.unchanged.includes(from)))rules.push([from,rule.to])
    if(rules.length>=200)break
  }
  // Per-bin beta-binomial update. Two later, independent videos must
  // corroborate the direction before a decision can affect future cues.
  const enabledBins=new Set()
  for(const [bin,values] of bins){
    if(values.length<5)continue
    let yes=1,no=3
    for(const v of values.slice(0,-2)){
      const weight=v.weight*Math.min(1,10/(v.no+v.yes))
      yes+=weight*v.yes;no+=weight*v.no
    }
    if(yes/(yes+no)>=.8 && values.slice(-2).every(v=>v.yes>=2 && !v.no)) enabledBins.add(bin)
  }
  const revision=hash(JSON.stringify(rows.map(r=>[r.id,r.time,r.weight]))).slice(0,10)
  return { rules:rules.slice(0,200), enabledBins, keys:new Set(unique.keys()),
    status:{overlap:alignment(rows), base:boundaryModel.version, revision, videos:rows.length,boundaries,switches,
      candidates:terms.size, rules:Math.min(200,rules.length), bins:enabledBins.size,
      latest:rows.at(-1)?.id, enabled:settings.enabled!==false} }
}

export function predict(job, model) {
  const rows=job.cues
  const result={revision:model.status.revision, edits:[], review:[]}
  if(!model.status.enabled || !rows?.length || model.keys.has(identity(job)))return result
  const allowed=!job.options?.glossary && !job.options?.aiProofread
  const counts=new Map()
  for(const c of rows)counts.set(c.speaker,(counts.get(c.speaker)||0)+1)
  for(let i=0;i<Math.min(2500,rows.length);i++){
    const a=rows[i-1],b=rows[i]
    const bin=island(rows,i)
    const merge=allowed && !job.options?.diarizeSpeakers && model.enabledBins.has(bin) &&
      counts.get(b.speaker)>1 && !(result.edits.at(-1)?.speakerChanged && result.edits.at(-1).i===i-1)
    const rule=allowed && model.rules.find(([from])=>b.text.includes(from))
    if((rule||merge)&&result.edits.length<50){
      result.edits.push({i,text:b.text,speaker:b.speaker,speakerChanged:Boolean(merge),
        replacement:rule?b.text.replace(rule[0],rule[1]):b.text, label:merge?a.speaker:b.speaker})
      if(merge)counts.set(b.speaker,counts.get(b.speaker)-1)
    } else if(label(a)&&label(b)&&result.review.length<12){
      const p=switchProbability(a,b)
      if((changed(a,b)&&p<.15)||(!changed(a,b)&&p>.85))
        result.review.push({i,possibleSwitch:!changed(a,b)})
    }
  }
  return result
}

// Compare three cue-to-turn alignment radii against corrected adjacent
// transitions, independent of speaker numbers. Do not tune CAM++ itself.
export function alignmentScores(cues, corrected, turns) {
  if (!turns?.length || turns.length>10000) return null
  const errors=[0,0,0]
  let cursor=0, n=0, previous=null
  for(let i=0;i<Math.min(2500,cues.length);i++){
    const c=cues[i], mid=(c.start+c.end)/2
    while(cursor<turns.length && turns[cursor].end<c.start-2.5)cursor++
    let best=0, nearest=Infinity, nearestId, id
    const overlaps=new Map()
    for(let k=cursor;k<turns.length && turns[k].start<=c.end+2.5;k++){
      const turn=turns[k]
      const distance=Math.max(0,turn.start-mid,mid-turn.end)
      if(distance<nearest){nearest=distance;nearestId=turn.speaker}
      const amount=Math.min(c.end,turn.end)-Math.max(c.start,turn.start)
      if(amount>0)overlaps.set(turn.speaker,(overlaps.get(turn.speaker)||0)+amount)
    }
    for(const [speaker,total] of overlaps)if(total>best){best=total;id=speaker}
    const labels=[.15,.05,.30].map(limit=>best>=limit?id:nearest<=2.5?nearestId:null)
    if(previous && label(corrected[i-1]) && label(corrected[i]) && labels.every(Boolean) && previous.every(Boolean)){
      const truth=changed(corrected[i-1],corrected[i])
      labels.forEach((v,j)=>{if((previous[j]!==v)!==truth)errors[j]++})
      n++
    }
    previous=labels
  }
  return n>=20 ? errors : null
}

function alignment(rows) {
  const usable=rows.filter(x=>x.errors)
  if(usable.length<5)return .15
  const scores=[0,0,0]
  for(const r of usable.slice(0,-2))r.errors.forEach((e,k)=>{scores[k]+=e*r.weight})
  const best=scores.indexOf(Math.min(...scores))
  if(!best || scores[0]-scores[best]<3 || !usable.slice(-2).every(r=>r.errors[best]<r.errors[0]))return .15
  return [.15,.05,.30][best]
}
