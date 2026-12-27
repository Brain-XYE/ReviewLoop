import {test} from 'node:test'
import assert from 'node:assert/strict'
import {fresh,start,mcp} from './helpers.mjs'
import {browserFlow,questions} from './flow.mjs'

async function select(server,name){
  const {id}=await server.api('courses',{action:'register',path:fresh(),name,writable:true})
  await server.api('courses',{action:'select',courseId:id})
  return id
}
test('实际练习到 10+5、跨客户端续考、整卷、文字重测和备份',{timeout:65000},async t=>{
  const server=await start(t),courseId=await select(server,'测试课程')
  let client=mcp(t,server.env)
  await browserFlow({pair:server.pair,courseId,run:(...args)=>client.call(...args),reconnect:async()=>{
    client.stop();client=mcp(t,server.env)
  }})
  const backup=await server.api('backup')
  assert.equal(backup.state.issuedExams.length,3)
  assert.equal(backup.state.gradingNotes.length,2)
  assert.equal(backup.state.practiceEvents.length,1)
  assert.equal(backup.state.attempts.length,3)
  assert.equal(backup.state.attempts[0].independent,true)
  assert.equal(backup.state.grades.length,2)
  const copy=await start(t)
  const original=await copy.api('state')
  await copy.api('restore',{...original,id:'restore',backup})
  assert.deepEqual((await copy.api('state')).state.practiceEvents,backup.state.practiceEvents)
  const restored=(await copy.api('state')).state
  for(const field of ['issuedExams','gradingNotes','grades','corrections'])assert.deepEqual(restored[field],backup.state[field])
})
test('课程题量优先、题量不足、旧聊天隔离、同号冲突、服务重启恢复',async t=>{
  const server=await start(t),courseId=await select(server,'课程甲')
  const {call}=mcp(t,server.env)
  const args={courseId,unit:'ch-02',requestId:'paper',questions:[questions()[0],questions()[10]]}
  await server.api('courses',{action:'set_preferences',courseId,requestId:'p',expectedRevision:0,overrides:{chapterExam:{choiceCount:1,applicationCount:1}}})
  const create=input=>call('generate_chapter_exam',input)
  assert.ok((await create({...args,totalPoints:10})).isError)
  assert.equal((await create({...args,questions:[questions()[0],questions()[0]]})).structuredContent.status,'needs_questions')
  const exam=(await create(args)).structuredContent
  assert.equal(exam.count,2)
  assert.equal((await server.api('state')).state.issuedExams[0].keys,undefined)
  assert.equal((await server.api('backup')).state.issuedExams[0].keys.length,2)
  assert.equal((await create({questions:args.questions,requestId:'paper',unit:'ch-02',courseId})).structuredContent.examId,exam.examId)
  assert.equal((await create({...args,requestId:'repeat'})).structuredContent.examId,exam.examId)
  assert.ok((await create({...args,unit:'ch-03'})).isError)
  const item=await server.api('state')
  item.state.papers.at(-1).title='tamper'
  assert.equal((await server.post('commit',{...item,id:'tamper'})).status,409)
  const b=await select(server,'课程乙')
  assert.ok((await create(args)).isError)
  assert.equal((await call('list_pending_exams',{courseId:b})).structuredContent.exams.length,0)
  await server.api('courses',{action:'select',courseId})
  await server.stop()
  const next=await start(t,server.dir)
  const pending=(await call('list_pending_exams',{courseId})).structuredContent.exams
  assert.equal(pending[0].examId,exam.examId)
  assert.ok(pending[0].url.startsWith(next.origin+'/'))
})
