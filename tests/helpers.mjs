import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { createInterface } from 'node:readline'
import { mkdirSync, mkdtempSync, readFileSync } from 'node:fs'
import { join,resolve } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import assert from 'node:assert/strict'

export function fresh(){
  mkdirSync('.test-data',{recursive:true})
  return mkdtempSync(resolve('.test-data','run-'))
}
export const set={
  type:'QuestionSet',schemaVersion:1,subject:{id:'math01',name:'数学验收'},
  chapter:{id:'ch01',name:'基础'},section:{id:'sec01',name:'计算'},
  exam:{id:'paper01',title:'本地闭环测试',minutes:5,questions:[
    {id:'q1',type:'single',points:2,prompt:'$1+1=?$',options:[{id:'A',text:'1'},{id:'B',text:'2'}]},
    {id:'q2',type:'calculation',points:3,prompt:'写出 $2×3+6$ 的计算过程。'}
  ]}
}
export async function start(t,dir=fresh(),port=0){
  const env={...process.env,REVIEWLOOP_DATA:dir,REVIEWLOOP_PORT:String(port)}
  const child=spawn(process.execPath,['server/start.mjs','--no-open'],{env,windowsHide:true})
  const stop=async()=>{if(child.exitCode===null&&!child.signalCode){const done=once(child,'exit');child.kill();await done}}
  t.after(stop)
  let session
  for(let i=0;i<160;i++){
    if(child.exitCode!==null)throw Error('server failed: '+child.stderr.read())
    try{
      session=JSON.parse(readFileSync(join(dir,'session.json')))
      if(session.pid===child.pid)break
    }catch{}
    await wait(50)
  }
  assert.equal(session?.pid,child.pid)
  const {web,origin}=session
  const post=(path,input={},token=web,source=origin)=>fetch(origin+'/api/'+path,{method:'POST',headers:{authorization:'Bearer '+token,'content-type':'application/json',origin:source},body:JSON.stringify(input)})
  const api=async(path,input)=>{
    const r=await post(path,input)
    const body=await r.json()
    if(!r.ok)throw Error(body.error)
    return body
  }
  return {origin,env,dir,api,post,stop,pair:origin+'/#pair='+web}
}
export function mcp(t,env){
  const p=spawn(process.execPath,['server/mcp.mjs'],{env,windowsHide:true})
  t.after(()=>p.kill())
  const read=createInterface({input:p.stdout})[Symbol.asyncIterator]()
  let id=0
  const rpc=async(method,params={})=>{
    p.stdin.write(JSON.stringify({jsonrpc:'2.0',id:++id,method,params})+'\n')
    const res=JSON.parse((await read.next()).value)
    assert.equal(res.id,id)
    return res.result
  }
  return {stop:()=>p.kill(),rpc,call:(name,args={})=>rpc('tools/call',{name,arguments:args})}
}

