import test from 'node:test'
import assert from 'node:assert/strict'
import {executable, inspectEnvironment, registerEnvironment} from '../lib/environment.js'
test('environment report exposes local capabilities without workspace, user or credential data',()=>{
  const data=inspectEnvironment({get(key){if(key==='credentials')return {privateValue:'not-for-report'}}})
  assert.match(data.id,/^dsh-/)
  assert.ok(data.checks.length)
  assert.doesNotMatch(JSON.stringify(data),/not-for-report|node_modules|Users\/|home\//)
  assert.equal(executable('nonexistent-dsh-test-command',{PATH:''}),null)
})
test('diagnostics are authenticated and read-only',()=>{
  let route
  registerEnvironment({effect:fn=>fn(),webServer:{register:r=>{route=r}}})
  assert.equal(route.auth,'required')
  assert.equal(route.kind,'exact')
  const res={setHeader(){},end(data){this.body=data}}
  route.handler({method:'POST'},res)
  assert.equal(res.statusCode,405)
  route.handler({method:'GET'},res)
  assert.equal(res.statusCode,200)
  assert.ok(route.path.endsWith(JSON.parse(res.body).id))
})
