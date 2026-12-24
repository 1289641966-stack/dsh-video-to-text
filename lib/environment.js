import {backups,backupRoot,home} from './backup.js'
import {resources} from './resources.js'
// Local capability checks only. Never read credentials, transcripts or project files.
import {accessSync, constants, readFileSync, statSync} from 'node:fs'
import {delimiter, isAbsolute, join} from 'node:path'
import {homedir} from 'node:os'

export function executable(name, env = process.env, platform = process.platform) {
  const win = platform === 'win32'
  const command = name + (win ? '.exe' : '')
  const hints = name === 'git' ? [env.DSH_GIT_EXE] : name === 'tar' ? [env.DSH_TAR_EXE] : []
  const folders = (env.PATH || '').split(delimiter).filter(isAbsolute)
  if (win) {
    if (name === 'git') for (const base of [env.ProgramFiles,env['ProgramFiles(x86)'],env.LOCALAPPDATA && join(env.LOCALAPPDATA,'Programs')]) {
      if (base) folders.push(join(base,'Git','cmd'),join(base,'Git','bin'))
    }
    if (env.SystemRoot) folders.push(env.SystemRoot,join(env.SystemRoot,'System32'))
  } else folders.push('/opt/homebrew/bin','/usr/local/bin','/usr/bin','/bin')
  for (const file of [...hints,...folders.map(dir=>join(dir,command))]) {
    if (!file || !isAbsolute(file)) continue
    try {
      if (!statSync(file).isFile()) continue
      accessSync(file,win ? constants.F_OK : constants.X_OK)
      return file
    } catch { /* check the next location */ }
  }
  return null
}

export function inspectEnvironment(ctx, extra) {
  const {name,version} = JSON.parse(readFileSync(new URL('../package.json',import.meta.url),'utf8'))
  const id = name.split('/').pop()
  const checks = []
  const add = (label,ok,help) => checks.push({label,ok:Boolean(ok),help})
  const service = key => {
    try { return ctx.get?.(key) || ctx[key] } catch { return null }
  }
  const home = process.env.DSH_HOME || join(homedir(),'.dsh')
  try { accessSync(home,constants.W_OK);add('storage',true) } catch { add('storage',false,'storage') }
  if (['dsh-code-atlas','dsh-translate-excel'].includes(id)) add('model',service('llm'),'model')
  if (['dsh-data-space','dsh-translate-excel'].includes(id)) {
    const cmd = process.platform === 'win32' ? 'explorer' : process.platform === 'darwin' ? 'open' : 'xdg-open'
    const gio = cmd === 'xdg-open' && !executable(cmd) && executable('gio')
    add(gio ? 'gio' : cmd,gio || executable(cmd),'reveal')
  }
  if (id === 'dsh-school-mail') add('credentials',service('credentials'),'credentials')
  if (id === 'dsh-side-chat') add('sessions',service('sessions') && service('sessionQuery'),'sessions')
  if (id === 'dsh-github-workbench') {
    add('Git',executable('git'),'git')
    add('tar',executable('tar'),'tar')
  }
  if (id === 'dsh-video-to-text') add('platform', ['darwin-arm64','darwin-x64','linux-arm64','linux-x64','win32-x64'].includes(process.platform+'-'+process.arch),'platform')
  if (extra) extra(add)
  return {id,version,system:process.platform,arch:process.arch,node:process.versions.node,checks}
}

export function registerEnvironment(ctx, extra,source) {
  const initial = inspectEnvironment(ctx,extra)
  const {id} = initial
  const service=source?backups(backupRoot(id),async()=>({...await source(),usage:join(home(),id.slice(4),'resources.json')})):null
  let warning=""
  if(service)ctx.effect(()=>{
    let stopped=false,timer
    const tick=async()=>{
      try{await service.save();warning=""}catch(e){warning="自动备份失败，请检查目录权限、文件变化和磁盘空间";ctx.logger?.warn?.(id+' · 自动备份未完成，请核对目录权限和剩余空间')}
      if(!stopped){timer=setTimeout(tick,3600000);timer.unref?.()}
    }
    timer=setTimeout(tick,30000);timer.unref?.()
    return ()=>{stopped=true;clearTimeout(timer);return service.idle()?.catch(()=>{})}
  },'Local verified snapshots')
  async function manage(req,res){
    try{
      const meter=resources()
      let message=''
      if(req.method==='POST'){
        if(req.headers?.['x-dsh-local']!=='1')throw Error()
        let raw=''
        for await(const chunk of req){raw+=chunk;if(raw.length>2048)throw Error()}
        const body=JSON.parse(raw)
        if(body.action==='settings')meter.update(body.settings)
        else if(body.action==='backup'&&service){
          const r=await service.save(true)
          warning=""
          message=r?.empty?'当前没有可备份文件':'备份已完成并校验'
        }else if(body.action==='verify'&&service)message='校验通过 · '+await service.check(body.id)+' 个文件'
        else throw Error()
      }else if(req.method!=='GET')throw Error()
      res.statusCode=200
      res.end(JSON.stringify({ok:true,message:message||warning,...meter.status(),memory:meter.memory(),backups:service?await service.list():null}))
    }catch{
      res.statusCode=409
      res.end(JSON.stringify({ok:false,message:'操作未完成，请检查设置、存储空间或备份完整性。'}))
    }
  }
  const missing = initial.checks.filter(c => !c.ok && c.label !== 'video')
  if (missing.length) ctx.logger?.warn?.(id+' · '+missing.map(c=>c.label).join(', ')+' · 请打开环境检查查看解决办法')
  ctx.effect(()=>ctx.webServer.register({
    kind:'exact',path:'/api/plugin-check/'+id,auth:'required',
    handler(req,res) {
      res.setHeader('cache-control','no-store')
      res.setHeader('content-type','application/json; charset=utf-8')
      if(source!==undefined&&new URL(req.url||'/','http://localhost').searchParams.get('manage')==='1')return manage(req,res)
      if (req.method !== 'GET') {
        res.statusCode=405
        res.setHeader('allow','GET')
        return res.end('{}')
      }
      res.statusCode=200
      res.end(JSON.stringify(inspectEnvironment(ctx,extra)))
    },
  }),'Local plugin environment check')
}
