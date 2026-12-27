import {section} from './lesson-fixture.mjs'
// Optional Windows integration test. Only uses a disposable CODEX_HOME.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { createInterface } from 'node:readline'
import { once } from 'node:events'
import { writeFileSync, readFileSync, mkdirSync, cpSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fresh,set } from './helpers.mjs'
import {browserFlow} from './flow.mjs'

const dir=fresh(),home=join(dir,'cli')
mkdirSync(home)
cpSync(resolve('skills/review-loop'),join(home,'skills','review-loop'),{recursive:true})
const env={...process.env,CODEX_HOME:home,REVIEWLOOP_DATA:dir,REVIEWLOOP_PORT:'0'}
const launcher=spawn('cmd.exe',['/d','/c','Start-ReviewLoop.cmd','--no-open'],{env,windowsHide:true,stdio:['ignore','pipe','inherit']})
let pid,client
try {
  await once(launcher.stdout,'data',{signal:AbortSignal.timeout(20000)})
  const session=JSON.parse(readFileSync(join(dir,'session.json')))
  pid=session.pid
  const api=async(path,input={})=>{
    const res=await fetch(session.origin+'/api/'+path,{method:'POST',headers:{authorization:'Bearer '+session.web,'content-type':'application/json'},body:JSON.stringify(input)})
    assert.equal(res.status,200)
    return res.json()
  }
  assert.equal((await api('health')).version,'2.0.0')
  console.log('Windows launcher OK')
  writeFileSync(join(home,'config.toml'),"[mcp_servers.reviewloop]\ncommand = '"+process.execPath+"'\nargs = ['"+resolve('server/mcp.mjs')+"']\nenv = { REVIEWLOOP_DATA = '"+dir+"' }\n")
  let n=0,incoming
  async function send(method,params){
    client.stdin.write(JSON.stringify({method,id:++n,params})+'\n')
    for(;;){
      const msg=JSON.parse((await incoming.next()).value)
      if(msg.id===n){
        if(msg.error)throw Error(msg.error.message.slice(0,120))
        return msg.result
      }
    }
  }
  const limit=setTimeout(()=>client.kill(),90000)
  limit.unref()
  async function connect(){
  client=spawn('codex.exe',['app-server'],{env,windowsHide:true,stdio:['pipe','pipe','ignore']})
  incoming=createInterface({input:client.stdout})[Symbol.asyncIterator]()
  await send('initialize',{clientInfo:{name:'reviewloop_test',version:'2.0.0'},capabilities:{experimentalApi:true}})
  client.stdin.write('{"method":"initialized"}\n')
  }
  await connect()
  const thread=async()=>(await send('thread/start',{ephemeral:true,cwd:dir,approvalPolicy:'never',sandbox:'read-only'})).thread.id
  let threadId=await thread()
  const run=(tool,args={})=>send('mcpServer/tool/call',{threadId,server:'reviewloop',tool,arguments:args})
  assert.equal((await run('list_studyloop_catalog')).structuredContent.papers.length,1)
  assert.equal((await run('import_question_set',{questionSet:set})).structuredContent.duplicate,false)
  const item=await api('state'), stamp=new Date().toISOString()
  const attemptId='codex-test', image='i1'
  const png=readFileSync('tests/handwriting.png').toString('base64')
  item.state.attempts.push({id:attemptId,examId:set.exam.id,snapshot:set,mode:'practice',answers:{q2:{text:'',selected:[],marked:false,parts:{},images:[{id:image,name:'answer.png',rotation:0}]}},startedAt:stamp,updatedAt:stamp,submittedAt:stamp,elapsedMs:0})
  await api('commit',{...item,id:'submit',images:[{id:image,dataUrl:'data:image/png;base64,'+png}]})
  const auth=await api('grant',{attemptId})
  const result=await run('get_studyloop_submission',auth)
  assert.ok(result.content.some(c=>c.type==='image' && c.data===png))
  const grade={type:'GradingResult',schemaVersion:1,attemptId,gradingId:auth.gradingId,examId:set.exam.id,subjectId:set.subject.id,results:[{questionId:'q1',score:0},{questionId:'q2',score:3}]}
  for(const duplicate of [false,true])assert.equal((await run('save_studyloop_grade',{...auth,grade})).structuredContent.duplicate,duplicate)
  const reviewAuth=await api('grant',{attemptId})
  const evaluated={questionId:'q2',score:3,explanation:'手写算式 2×3+6=12，结果正确。',steps:[
    {label:'列式',points:1,score:1,feedback:'正确列出乘加式'},
    {label:'计算',points:2,score:2,feedback:'2×3+6=12'}]}
  assert.equal((await run('grade_submission',{...reviewAuth,total:3,results:[evaluated]})).structuredContent.total,3)
  threadId=await thread()
  assert.equal((await run('get_studyloop_submission',{attemptId,gradingId:auth.gradingId})).isError,true)
  console.log('Codex app-server OK: catalog, import, image, grade, retry, missing grant rejected')
  const skills=await send('skills/list',{cwds:[dir],forceReload:true})
  assert.ok(skills.data.some(entry=>entry.skills.some(s=>s.name==='review-loop' && s.enabled!==false)))
  const {id:courseId}=await api('courses',{action:'register',name:'合成课程',path:fresh(),writable:true})
  await api('courses',{action:'select',courseId})
  await api('courses',{action:'confirm_route',courseId,confirmed:true,expectedDigest:null,route:'ch-01 基础\nch-02 进阶\n@知识点 ch-01 四则运算 | 讲义 p.2 | 取模\n@知识点 ch-01 只看解析 | 讲义 p.4',requestId:'confirm1'})
  assert.equal((await run('list_courses')).structuredContent.active,courseId)
  const ctx=(await run('get_course_context',{courseId})).structuredContent
  assert.equal(ctx.status,'已有路线')
  assert.ok((await run('set_preferences',{courseId,requestId:'pref1',expectedRevision:0,overrides:{speed:'high'}})).structuredContent.saved)
  const before=(await run('get_course_context',{courseId})).structuredContent.preferences
  const overrides={...before.overrides,notes:'按讲义顺序',teaching:{explanation:'zh',stem:'en',options:'en',terminology:'both',englishCues:true,contexts:['practice']}}
  const pref={courseId,requestId:'pref2',expectedRevision:before.revision,overrides}
  assert.equal((await run('set_preferences',pref)).structuredContent.saved,true)
  assert.equal((await run('set_preferences',pref)).structuredContent.duplicate,true)
  const args={courseId,requestId:'save1',kind:'teaching',unit:'ch-01',expectedUnitDigest:null,expectedRevision:0,
    unitMarkdown:'## 覆盖\n已讲概念，尚未实答\n@已讲 只看解析\n@完成单元',resume:{activeUnit:'ch-01',section:'1.2',nextAction:'讲例题'}}
  assert.ok((await run('save_checkpoint',args)).structuredContent.saved)
  threadId=await thread()
  const resumed=(await run('get_course_context',{courseId})).structuredContent
  assert.equal(resumed.state.nextAction,'讲例题')
  assert.equal(resumed.speed,'high')
  assert.deepEqual(resumed.preferences.overrides,overrides)
  assert.deepEqual((await run('get_course_context',{courseId,preferenceRevision:1})).structuredContent.overrides,{speed:'high'})
  assert.equal(resumed.state.revision,1)
  console.log('ReviewLoop skill discovered, preferences and checkpoint recovered in new thread')
  await browserFlow({pair:session.origin+'/#pair='+session.web,run,courseId,reconnect:async()=>{
    const closed=once(client,'exit')
    client.stdin.destroy();client.stdout.destroy()
    client.kill()
    await closed
    await connect()
    threadId=await thread()
  }})
  assert.deepEqual((await run('get_course_context',{courseId})).structuredContent.preferences.overrides,overrides)
  assert.ok((await run('get_learning_inbox',{courseId})).isError)
  await api('inbox-access',{enabled:true})
  threadId=await thread()
  const inbox=(await run('get_learning_inbox',{courseId})).structuredContent
  assert.ok(inbox.records.some(r=>r.status==='graded' && r.score===2 && r.max===2))
  assert.ok(inbox.records.some(r=>r.status==='graded' && r.score===4 && r.wrongCount>0))
  assert.ok(!JSON.stringify(inbox).includes('HIDDEN_'))
  console.log('New Codex thread recovered mixed and objective grades without grants')
  const report=(await run('get_mastery_summary',{courseId})).structuredContent
  assert.equal(report.teaching,50)
  assert.equal(report.topics.find(t=>t.name==='只看解析').status,'已讲未验证')
  assert.deepEqual((await run('get_course_context',{courseId})).structuredContent.state,resumed.state)
  console.log('Codex restart, browser resume, whole submission, text retest, mixed grading, correction, reteaching action, variant and teaching position OK')
  const base={courseId,unit:section.unit,lessonId:section.lessonId,preferencesRevision:2}
  const initial=await run('upsert_lesson',{...section,...base})
  assert.equal(initial.structuredContent?.revision,1,JSON.stringify(initial.content).slice(0,200))
  await api('classroom',{action:'request',lessonId:'sum',revision:1,blockId:'idea',requestId:'ask1',question:'再讲简单点'})
  threadId=await thread()
  const [{requests}]=(await run('get_lesson_context',{courseId})).structuredContent.lessons
  const {helpId}=requests[0]
  const excerpt=(await run('get_lesson_context',{courseId,lessonId:'sum',helpId})).structuredContent
  assert.equal(excerpt.block.id,'idea')
  assert.equal(excerpt.request.question,'再讲简单点')
  const reply=await run('upsert_lesson',{...base,expectedRevision:1,requestId:'reply1',helpId,
    blocks:[{id:'extra',type:'markdown',title:'换种说法',text:'想象每次向前走三格。'}]})
  assert.equal(reply.structuredContent.pending,0)
  assert.equal((await run('get_lesson_context',{courseId,lessonId:'sum',blockId:'extra'})).structuredContent.block.version,2)
  console.log('New thread recovered one classroom request and saved revision 2')
} finally {
  client?.stdin.destroy()
  client?.stdout.destroy()
  client?.kill()
  launcher.stdout.destroy()
  if(pid)process.kill(pid)
  else launcher.kill()
}
