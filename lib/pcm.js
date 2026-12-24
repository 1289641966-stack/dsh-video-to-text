import fs from 'node:fs'

export function lengthOf(file){
  const {size}=fs.statSync(file)
  if(size%2)throw Error('PCM 文件被截断')
  return size/2
}
export function* chunks(file,total){
  const fd=fs.openSync(file,'r')
  try{
    const raw=Buffer.allocUnsafe(128*1024)
    for(let start=0;start<total;start+=raw.length/2){
      const bytes=Math.min(raw.length,(total-start)*2)
      for(let done=0;done<bytes;){
        const n=fs.readSync(fd,raw,done,bytes-done,null)
        if(!n)throw Error('PCM 文件被截断')
        done+=n
      }
      yield raw.subarray(0,bytes)
    }
    if(fs.fstatSync(fd).size!==total*2)throw Error('PCM 文件长度变化')
  }finally{fs.closeSync(fd)}
}
export function readSamples(file,total,limit=256){
  if(total*4>limit*1048576)throw Error('说话人分离所需内存超过上限，请拆分文件或提高内存设置')
  const samples=new Float32Array(total)
  let n=0
  for(const raw of chunks(file,total))for(let i=0;i<raw.length;i+=2)samples[n++]=raw.readInt16LE(i)/32768
  return samples
}
