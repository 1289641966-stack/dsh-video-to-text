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
