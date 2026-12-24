import fs from 'node:fs/promises'
import path from 'node:path'
import {createReadStream} from 'node:fs'
import {randomUUID,createHash} from 'node:crypto'
import {homedir} from 'node:os'

export const home=()=>process.env.DSH_HOME||path.join(homedir(),'.dsh')
export const backupRoot=id=>path.join(home(),'backups','plugins',id)
const stat=async p=>fs.lstat(p).catch(e=>{if(e.code!=='ENOENT')throw e})
const valid=/^\d{13}-[a-f0-9-]{36}$/
async function hash(file){
  const h=createHash('sha256')
  for await(const chunk of createReadStream(file))h.update(chunk)
  return h.digest('hex')
}
async function inventory(inputs){
  const rows=[]
  async function walk(file,name){
    const info=await fs.lstat(file)
    if(info.isDirectory()){
      for(const item of (await fs.readdir(file)).sort())await walk(path.join(file,item),name+'/'+item)
    }else if(info.isFile())rows.push({name,file,size:info.size,time:info.mtimeMs})
    else throw Error('备份中遇到链接或特殊文件')
  }
  for(const [name,file] of Object.entries(inputs))if(file&&await stat(file))await walk(file,name)
  return rows
}
async function checkedPath(root,name){
  if(!name||path.isAbsolute(name)||name.split(/[\\/]/).some(x=>!x||x==='.'||x==='..'))throw Error('备份路径不合法')
  let file=root
  for(const part of name.split('/')){
    file=path.join(file,part)
    if((await stat(file))?.isSymbolicLink())throw Error('不允许链接')
  }
  return file
}
export async function verify(folder){
  for(const p of [folder,path.join(folder,'data')])if(!(await fs.lstat(p)).isDirectory())throw Error('备份目录无效')
  if(!(await fs.lstat(path.join(folder,'manifest.json'))).isFile())throw Error('备份清单无效')
  const manifest=JSON.parse(await fs.readFile(path.join(folder,'manifest.json'),'utf8'))
  if(manifest.version!==1||!manifest.files?.length)throw Error('备份清单不可用')
  const names=new Set()
  for(const row of manifest.files){
    if(names.has(row.name))throw Error('备份路径重复')
    names.add(row.name)
    const file=await checkedPath(path.join(folder,'data'),row.name)
    if((await fs.lstat(file)).size!==row.size||await hash(file)!==row.hash)throw Error('备份校验失败')
  }
  return manifest
}
export async function extract(folder,target){
  const manifest=await verify(folder)
  await fs.mkdir(target,{mode:0o700})
  for(const row of manifest.files){
    const file=await checkedPath(target,row.name)
    await fs.mkdir(path.dirname(file),{recursive:true,mode:0o700})
    await fs.copyFile(await checkedPath(path.join(folder,'data'),row.name),file,1)
    if(await hash(file)!==row.hash)throw Error('恢复文件校验失败')
  }
}
export function backups(root,source,keep=7){
  let running
  const list=async()=> (await fs.readdir(root).catch(e=>{if(e.code==='ENOENT')return [];throw e})).filter(n=>valid.test(n)).sort().reverse()
  async function run(manual){
    const previous=await list()
    if(!manual&&previous.length&&Date.now()-Number(previous[0].slice(0,13))<86400000)return
    const inputs=await source()
    const files=await inventory(inputs)
    if(!files.length)return {empty:true}
    const id=Date.now()+'-'+randomUUID(),folder=path.join(root,'.'+id)
    await fs.mkdir(folder,{recursive:true,mode:0o700})
    try{
      const manifest={version:1,files:[]}
      for(const row of files){
        const dst=await checkedPath(path.join(folder,'data'),row.name)
        await fs.mkdir(path.dirname(dst),{recursive:true,mode:0o700})
        await fs.copyFile(row.file,dst,1)
        manifest.files.push({name:row.name,size:row.size,hash:await hash(row.file)})
      }
      await fs.writeFile(path.join(folder,'manifest.json'),JSON.stringify(manifest),{mode:0o600,flush:true})
      await verify(folder)
      if(JSON.stringify(files)!==JSON.stringify(await inventory(await source())))throw Error('源文件变化，请稍后重试')
      await fs.rename(folder,path.join(root,id))
      for(const old of previous.slice(keep-1))await fs.rm(path.join(root,old),{recursive:true,force:true})
      return {id,count:files.length}
    }finally{await fs.rm(folder,{force:true,recursive:true})}
  }
  return {list,save(manual=false){return running??=run(manual).finally(()=>{running=null})},async check(id){
    if(!valid.test(id))throw Error('无效备份')
    return (await verify(path.join(root,id))).files.length
  },idle:()=>running}
}
export async function childFiles(root,pattern,child){
  const out={}
  if(await stat(root))for(const name of await fs.readdir(root))if(pattern.test(name))out[name]=path.join(root,name,child||'')
  return out
}
