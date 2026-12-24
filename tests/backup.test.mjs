import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import path from 'node:path'
import os from 'node:os'
import {backups,extract} from '../lib/backup.js'
test('verified backups rotate, reject damaged copies and never replace existing recovery targets',async t=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'dsh-test-'))
 t.after(()=>fs.rm(root,{recursive:true,force:true}))
 const file=path.join(root,'source'),dir=path.join(root,'versions')
 const service=backups(dir,()=>({file}),2)
 for(let n=0;n<3;n++){
   await fs.writeFile(file,String(n))
   await service.save(true)
 }
 const rows=await service.list()
 assert.equal(rows.length,2)
 assert.equal(await service.save(),undefined)
 const folder=path.join(dir,rows[0])
 await extract(folder,path.join(root,'out'))
 assert.equal(await fs.readFile(path.join(root,'out','file'),'utf8'),'2')
 await assert.rejects(extract(folder,path.join(root,'out')))
 await fs.writeFile(path.join(folder,'data','file'),'x')
 await assert.rejects(service.check(rows[0]))
})
test('source changes during copying do not publish a partial backup',async t=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'unstable-'))
 t.after(()=>fs.rm(root,{recursive:true,force:true}))
 const file=path.join(root,'record')
 await fs.writeFile(file,'1')
 let count=0
 const service=backups(path.join(root,'backups'),async()=>{
   if(++count===2)await fs.writeFile(file,'changed')
   return {file}
 })
 await assert.rejects(service.save(true))
 assert.deepEqual(await service.list(),[])
})
