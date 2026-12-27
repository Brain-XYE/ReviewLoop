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


import {exam,routeSteps} from '../server/study.mjs'
test('路线、默认章测和自定义题量严格校验',()=>{
  assert.equal(routeSteps('ch-01 前置 | 推导\nch-02 综合').length,3)
  assert.throws(()=>exam().parse('{"choice":[],"long":[]}'))
  assert.equal(exam({choiceCount:0,applicationCount:1}).parse('{"choice":[],"long":[["例题","答案","综合"]]}').length,1)
})
for(const provider of ['codex','dsh'])test(provider+' 节数、上下文、失效、主动、章末换窗与隔日恢复',async t=>{
  const s=await start(t),{courseId}=await register(s,fresh,'合成跨章',false)
  await s.api('courses',{action:'bind_agent',courseId,provider})
  await s.api('courses',{action:'confirm_route',courseId,requestId:'r',expectedDigest:null,confirmed:true,route:'ch-01 A | B | C\nch-02 D'})
  await s.api('courses',{action:'set_preferences',courseId,requestId:'p',expectedRevision:0,overrides:{notes:'每2节'}})
  await s.stop()
  let registry=openCourses(s.dir)
  const store=openStore(join(s.dir,'libraries',courseId))
  t.after(()=>{registry.close();store.close()})
  let mode='',calls=0
  const mock=async({home,thread,onThread,onUsage,prompt})=>{
    assert.equal(home,join(s.dir,provider,courseId))
    calls++
    if(mode==='lost'&&thread)throw Error('thread/resume')
    if(mode==='near')onUsage({totalTokens:85,window:100})
    onThread('t'+calls,'mock')
    if(calls>2)assert.ok(!prompt.includes('临时测试'))
    return {text:'示例\n正文'}
  }
  let teacher=teaching(registry,s.dir,mock)
  const call=x=>teacher.handle({courseId,...x},store)
  let props={}
  async function run(kind,extra={}){
    const id=randomUUID()
    call({action:'run',id,kind,...props,...extra})
    await wait(10)
    const r=call({action:'status',id})
    assert.equal(r.state,'done',r.error)
    props={lessonId:r.lessonId,blockId:r.blockId,revision:store.lesson(r.lessonId).data.versions.length}
    return r
  }
  assert.throws(()=>call({action:'run',kind:'grade',id:randomUUID()}))
  await run('start')
  await run('example',{once:'临时测试'})
  mode='lost'
  assert.equal((await run('simple')).rotated,'resume')
  mode=''
  assert.equal((await run('next')).rotated,'interval')
  mode='near'
  assert.equal((await run('example')).rotated,'context')
  mode=''
  await run('simple')
  call({action:'rotate'})
  assert.equal(registry.jobs.thread(courseId),null)
  assert.equal((await run('next')).rotated,'chapter')
  const final=await run('next')
  assert.equal(final.resumed,false)
  registry.close()
  const original=Date.now
  t.mock.method(Date,'now',()=>original()+86400000)
  registry=openCourses(s.dir)
  teacher=teaching(registry,s.dir,mock)
  props={}
  assert.equal((await run('start')).lessonId,final.lessonId)
  assert.equal(registry.run('get_course_context',{courseId}).state.activeUnit,'ch-02')
})

import {grading} from '../server/study.mjs'
import {createTools} from '../server/tools.mjs'
import {blankAnswer} from '../.runtime/local.js'
test('单卷授权、原答最小化、分数边界及重新授权失效',()=>{
  const q={id:'a',type:'short',prompt:'题目',answer:'参考',points:5,tags:['合成'],parts:[],options:[],rubric:''}
  const a={id:'x',submittedAt:'today',snapshot:{exam:{questions:[q,{...q,id:'b',type:'blank',answer:'不应发送'}]}},
    answers:{a:{...blankAnswer(),text:'本卷原答'},b:{...blankAnswer(),text:'客观原答'}}}
  const state={attempts:[a,{...a,id:'y',answers:{a:{...blankAnswer(),text:'另卷原答'}}}],grades:[],corrections:[]}
  const store={load:()=>({state})}
  const tools=createTools(store,()=>''),grant=tools.grant('x')
  assert.throws(()=>grading(store,tools,{...grant,attemptId:'y'}))
  const task=grading(store,tools,grant)
  assert.match(task.task,/本卷原答/)
  assert.doesNotMatch(task.task,/另卷原答|客观原答|不应发送/)
  assert.throws(()=>task.save('[{"id":"a","steps":[["证明",5,6,"正确"]],"reason":"全对"}]'))
  tools.grant('x')
  assert.throws(()=>grading(store,tools,grant))
  assert.throws(()=>task.save('[{"id":"a","steps":[["证明",5,5,"正确"]],"reason":"全对"}]'),/授权/)
})
