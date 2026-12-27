import { backupSchema, blankState, imageRefs, mergeBackup, sameRecord, type Backup, type State } from './model'
import { seed } from './seed'

type ImageData = Backup['images'][number]
type Snapshot = {state: State; revision:number; uuid:string;courseName?:string}
type Change = {id:string; uuid:string; revision:number; state:State; images:ImageData[]}
export const account = ''
export let pendingWarning = ''
export let courseName = ''
let current:Snapshot
let database:IDBDatabase
let token=''
let uncertain=false
let queue=Promise.resolve()
function serial<T>(task:()=>Promise<T>) {
  const next=queue.then(task)
  queue=next.then(()=>{},()=>{})
  return next
}
class Rejected extends Error {
  constructor(message:string,readonly status:number){super(message)}
}
export async function local<T>(name:string, body:unknown={}):Promise<T>{
  let response:Response
  try{
    response=await fetch('/api/'+name,{method:'POST',redirect:'error',headers:{'content-type':'application/json',authorization:'Bearer '+token,'x-reviewloop-library':current?.uuid??''},body:JSON.stringify(body),signal:AbortSignal.timeout(30000)})
  }catch{throw Error('无法连接 ReviewLoop。请启动服务后重新打开工作台。')}
  const result=await response.json()
  if(!response.ok){
    if(response.status===403 || response.status>=500)throw Error(result.error)
    throw new Rejected(result.error,response.status)
  }
  return result
}
function pending(action:'put'|'delete'|'all',item?:Change) {
  return new Promise<Change[]>((resolve,reject)=>{
    const tx=database.transaction('pending','readwrite',{durability:'strict'})
    const store=tx.objectStore('pending')
    const req=action==='all'?store.getAll():action==='put'?store.put(item):store.delete(item!.id)
    tx.oncomplete=()=>resolve(action==='all'?req.result as Change[]:[])
    tx.onabort=()=>reject(Error('无法保存待同步副本，请检查浏览器空间。'))
  })
}
export async function selectLibrary() {
  const pair=/^#pair=([a-f0-9]{64})$/.exec(location.hash)
  if(pair){
    history.replaceState(null,'','/')
    sessionStorage.setItem('reviewloop-web',pair[1])
  }
  token=sessionStorage.getItem('reviewloop-web')??''
  // Only a paired tab on this origin can authorize a newly opened exam link.
  const target=new URLSearchParams(location.search).get('library')
  if(target && !token && typeof BroadcastChannel!=='undefined'){
    const channel=new BroadcastChannel('reviewloop-tab-'+target)
    token=await new Promise<string>(resolve=>{
      const timer=setTimeout(()=>resolve(''),2400)
      channel.onmessage=({data})=>{
        if(typeof data?.session==='string'){
          clearTimeout(timer)
          resolve(data.session)
        }
      }
      channel.postMessage('request')
    })
    channel.close()
  }
  if(!token)throw Error('请先通过 Start-ReviewLoop.cmd 打开工作台，选中课程，再在同一浏览器打开链接。')
  current=await local<Snapshot>('state')
  if(target && target!==current.uuid)throw Error('链接属于另一资料库，请在工作台切换课程后重新打开。')
  if(target){
    sessionStorage.setItem('reviewloop-web',token)
    history.replaceState(null,'','/'+location.hash)
  }
  if(typeof BroadcastChannel!=='undefined'){
    const channel=new BroadcastChannel('reviewloop-tab-'+current.uuid)
    channel.onmessage=async({data})=>{
      if(data!=='request')return
      try{await local('revision');channel.postMessage({session:token})}catch{/* expired or switched */}
    }
  }
  courseName=current.courseName??''
  database=await new Promise<IDBDatabase>((resolve,reject)=>{
    const req=indexedDB.open('ReviewLoop-'+current.uuid,1)
    req.onupgradeneeded=()=>req.result.createObjectStore('pending',{keyPath:'id'})
    req.onsuccess=()=>resolve(req.result)
    req.onerror=()=>reject(Error('请允许浏览器保存待同步草稿。'))
  })
  for(const item of await pending('all')){
    try {current=await local<Snapshot>('commit',item);await pending('delete',item)}
    catch(e){
      if(!(e instanceof Rejected))throw e
      pendingWarning='有未合并的本机副本。已保留服务器版本，请到设置与备份导出副本核对。'
    }
  }
}
export async function conflicts(){return pending('all')}
export function subscribe(fn:()=>void){
  let busy=false
  async function poll(){
    if(busy || !current || document.hidden)return
    busy=true
    try{
      const {revision}=await local<{revision:number}>('revision')
      if(revision!==current.revision)fn()
    }catch{/* Writes and explicit health checks report connectivity errors. */}
    finally{busy=false}
  }
  const timer=setInterval(poll,2500)
  window.addEventListener('focus',poll)
  return ()=>{clearInterval(timer);window.removeEventListener('focus',poll)}
}
export function loadState(initial=true){
  return serial(async()=>{
    if(!initial)current=await local<Snapshot>('state')
    return current.state
  })
}
export function updateState(transform:(state:State)=>State,images:ImageData[]=[],_remove:string[]=[]){
  return serial(async()=>{
    if(uncertain)throw Error('有写入未确认。请重新打开工作台核对，暂时不能继续写入或交卷。')
    const state=transform(structuredClone(current.state))
    if(!images.length && sameRecord(current.state,state))return current.state
    const item:Change={uuid:current.uuid,id:crypto.randomUUID(),revision:current.revision,state,images}
    await pending('put',item)
    try{
      current=await local<Snapshot>('commit',item)
    }catch(e){
      if(e instanceof Rejected && e.status!==409)await pending('delete',item)
      else uncertain=true
      throw Error((e as Error).message+' 请在设置与备份检查待同步副本。')
    }
    await pending('delete',item)
    return current.state
  })
}
export async function getImages(ids:string[]):Promise<Map<string,string>>{
  const rows=await local<ImageData[]>('images',{ids})
  return new Map(rows.map(x=>[x.id,x.dataUrl]))
}
export const saveBackup=()=>serial(()=>local<Backup>('backup'))
export const restoreBackup=(backup:Backup)=>serial(async()=>{
  if(uncertain)throw Error('请先重新打开工作台核对待同步记录。')
  current=await local<Snapshot>('restore',{backup,uuid:current.uuid,revision:current.revision,id:crypto.randomUUID()})
  return current.state
})

export function parseBackup(value: unknown) {
  const backup = backupSchema.parse(value)
  const ids = new Set(backup.images.map(image => image.id))
  if (imageRefs(backup.state).some(img => !ids.has(img.id))) throw new Error('备份缺少答题或订正图片。')
  mergeBackup(blankState(), backup)
  return backup
}

export function previewRestore(current: State, backup: Backup) {
  const untouched = sameRecord(current, { ...seed(), theme: current.theme })
  // Pending issued exams omit keys in browser state. The server compares the
  // complete records again before accepting a restore.
  const issuedExams=current.issuedExams?.map(e=>e.keys ? e :
    {...e,keys:backup.state.issuedExams?.find(b=>b.id===e.id)?.keys})
  return mergeBackup(untouched ? blankState() : {...current,issuedExams}, backup)
}

export async function readPicture(file: File) {
  if (!/^image\/(?:png|jpeg|webp|gif|avif)$/.test(file.type)) throw new Error(`${file.name}：请选择 PNG、JPEG、WebP、GIF 或 AVIF 图片。`)
  if (file.size > 20 * 1024 * 1024) throw new Error(`${file.name}：单张图片不能超过 20 MB。`)
  const bitmap = await createImageBitmap(file)
  bitmap.close()
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result))
    reader.onerror = () => reject(reader.error)
    reader.readAsDataURL(file)
  })
}


