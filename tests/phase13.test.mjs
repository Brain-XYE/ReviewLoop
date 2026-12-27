import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {setTimeout as wait} from 'node:timers/promises'
import {join} from 'node:path'
import {renew} from '../server/codex.mjs'
import {teaching} from '../server/teaching.mjs'
import {openCourses} from '../server/courses.mjs'
import {openStore} from '../server/store.mjs'
import {fresh,start} from './helpers.mjs'
import {register} from './lesson-fixture.mjs'

test('外部订阅凭据轮换、旧凭据与账户变更',()=>{
  let auth={accessToken:'old',chatgptAccountId:'synthetic'}
  for(let n=0;n<100;n++)auth=renew(auth,()=>({...auth,accessToken:String(n)}))
  assert.throws(()=>renew(auth,()=>auth),/login/)
  assert.throws(()=>renew(auth,()=>({accessToken:'other',chatgptAccountId:'other'})),/login/)
})

for(const provider of ['codex','dsh'])test(provider+' 请求去重、限权、中断、取消、超时、崩溃、重连及复用',async t=>{
  const s=await start(t),{courseId}=await register(s,fresh)
  await s.api('courses',{action:'bind_agent',courseId,provider})
  await s.stop()
  const registry=openCourses(s.dir),store=openStore(join(s.dir,'libraries',courseId))
  t.after(()=>{registry.close();store.close()})
  const call=(input)=>agent.handle({courseId,...input},store)
  let count=0,mode='hang'
  const invoke=async ({signal,onThread,onText,prompt})=>{
    count++
    assert.ok(!prompt.includes(s.dir))
    if(mode==='exit')throw Error('exit')
    onThread('ref','simulated')
    onText('正文')
    if(mode==='hang')await new Promise(resolve=>signal.addEventListener('abort',resolve))
    return {text:mode==='quiz'?'{"prompt":"1+1","A":"2","B":"3","answer":"A"}':'标题\n测试讲义',streamed:true}
  }
  let agent=teaching(registry,s.dir,invoke,40)
  const run=()=>({action:'run',id:randomUUID(),kind:'start'})
  const a=run()
  assert.throws(()=>call({...a,command:'exec'}))
  assert.throws(()=>call({...a,courseId:randomUUID()}))
  call(a);call(a)
  assert.equal(count,1)
  assert.throws(()=>call({...a,kind:'next'}))
  assert.throws(()=>call(run()))
  assert.equal(call({action:'status'}).text,'正文')
  call({action:'stop',id:a.id})
  await wait(5)
  assert.equal(call(a).state,'stopped')
  call(run())
  await wait(70)
  assert.equal(call({action:'status'}).state,'timeout')
  mode='exit'
  call(run())
  await wait(5)
  assert.match(call({action:'status'}).error,provider==='dsh'?/DSH 未完成/:/意外退出/)
  const lost=run()
  registry.jobs.add(courseId,lost.id,'x',{id:lost.id,state:'running'})
  agent=teaching(registry,s.dir,invoke)
  assert.equal(call({action:'status'}).state,'unknown')
  mode='ok'
  call(run())
  await wait(10)
  const first=call({action:'status'})
  assert.equal(first.state,'done')
  assert.equal(call(run()).cached,true)
  const follow={lessonId:first.lessonId,blockId:first.blockId,revision:1}
  for(const kind of ['simple','again','example','practice']){
    mode=kind==='practice'?'quiz':'ok'
    call({...run(),...follow,kind})
    await wait(10)
    assert.equal(call({action:'status'}).state,'done')
    follow.revision++
  }
  const saved=count
  assert.equal(call({...run(),...follow,kind:'practice'}).cached,true)
  assert.equal(count,saved)
  registry.run('permission',{courseId,writable:false})
  assert.throws(()=>call(run()),/允许课程写入/)
})

test('App Server 模拟长连接 · 100 次刷新回调、旧轮用量与拒绝未知请求',async()=>{
  const {codex}=await import('../server/codex.mjs')
  const {EventEmitter}=await import('node:events')
  const {PassThrough}=await import('node:stream')
  const child=new EventEmitter()
  child.stdin=new PassThrough()
  child.stdout=new PassThrough()
  child.kill=()=>child.stdout.end()
  const respond=msg=>setImmediate(()=>child.stdout.write(JSON.stringify(msg)+'\n'))
  let reads=0,rotations=0,record
  const sendRefresh=()=>respond({id:1000+rotations,method:'account/chatgptAuthTokens/refresh',params:{reason:'unauthorized'}})
  child.stdin.on('data',bytes=>{
    const {method,id,params,result,error}=JSON.parse(bytes.toString())
    const reply=result=>respond({id,result})
    if(method==='initialize')return reply({})
    if(method==='initialized')return
    if(method==='account/login/start'){
      assert.equal(params.accessToken,'test-1')
      return reply({})
    }
    if(method==='account/read')return reply({account:{type:'chatgpt'}})
    if(method==='thread/resume'){
      reply({thread:{id:'ref'},model:'fake'})
      return respond({method:'thread/tokenUsage/updated',params:{threadId:'ref',turnId:'old',tokenUsage:{last:{totalTokens:888}}}})
    }
    if(method==='turn/start'){
      reply({turn:{id:'new'}})
      return sendRefresh()
    }
    if(id===5000){
      assert.equal(error.code,-32601)
      const p={threadId:'ref',turnId:'new'}
      respond({method:'item/agentMessage/delta',params:{...p,delta:'合成文本'}})
      respond({method:'thread/tokenUsage/updated',params:{...p,tokenUsage:{last:{totalTokens:10}}}})
      return respond({method:'turn/completed',params:{...p,turn:{id:'new',status:'completed'}}})
    }
    assert.equal(result.chatgptAccountId,'synthetic')
    assert.equal(result.accessToken,'test-'+(++rotations+1))
    if(rotations<100)return sendRefresh()
    respond({method:'item/commandExecution/requestApproval',id:5000})
  })
  const result=await codex({home:fresh(),thread:'ref',prompt:'合成课程',onThread:()=>{},onText:()=>{},
    onUsage:r=>{assert.equal(record,undefined);record=r},signal:AbortSignal.timeout(5000)},
    {launch:()=>child,read:()=>({chatgptAccountId:'synthetic',accessToken:'test-'+(++reads)})})
  assert.equal(record.totalTokens,10)
  assert.equal(result.text,'合成文本')
  assert.equal(rotations,100)
})

