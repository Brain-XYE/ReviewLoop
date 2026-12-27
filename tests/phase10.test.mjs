import {test} from 'node:test'
import assert from 'node:assert/strict'
import {existsSync,readFileSync,writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {chromium} from 'playwright-core'
import {start,mcp,fresh,set} from './helpers.mjs'
import {blankAnswer,snapshotOf,now,learningRows,allFilters} from '../.runtime/local.js'

const objective={...set.exam.questions[0],answer:'B',tags:['加法'],source:'PRIVATE_SOURCE'}
const paper=(id,questions=[objective])=>({...set,exam:{...set.exam,id,unit:'ch-01',questions}})
async function course(s,name){
  const {id}=await s.api('courses',{action:'register',path:fresh(),name,writable:true})
  await s.api('courses',{action:'select',courseId:id})
  return id
}
function attempt(state,id,examId,selected='A'){
  const time=now()
  return {id,examId,snapshot:snapshotOf(state,state.papers.find(p=>p.id===examId)),mode:'practice',
    startedAt:time,updatedAt:time,submittedAt:time,independent:true,elapsedMs:0,
    answers:{q1:{...blankAnswer(),selected:[selected]}}}
}
async function browserPage(t,s){
  const executablePath=[process.env.REVIEWLOOP_CHROME,'C:/Program Files/Google/Chrome/Application/chrome.exe','C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'].find(f=>f&&existsSync(f))
  const browser=await chromium.launch({executablePath,headless:true})
  t.after(()=>browser.close())
  const page=await browser.newPage()
  page.setDefaultTimeout(10000)
  await page.goto(s.pair)
  await page.getByRole('heading',{name:'学习仪表盘'}).waitFor()
  return page
}
test('两轮浏览器交卷零取卷，跨客户端和重启一次读取，撤销与跨课同号隔离',async t=>{
  let s=await start(t)
  const courseId=await course(s,'合成甲')
  let client=mcp(t,s.env)
  const inbox=(args={})=>client.call('get_learning_inbox',{courseId,unit:'ch-01',...args})
  for(const id of ['one','two'])assert.ok((await client.call('import_question_set',{courseId,questionSet:paper(id)})).structuredContent)
  assert.ok((await inbox()).isError)
  const page=await browserPage(t,s)
  let grants=0
  page.on('request',r=>{if(r.url().endsWith('/api/grant'))grants++})
  const click=name=>page.getByRole('button',{name,exact:true}).click()
  await page.goto(s.origin+'/#results')
  await Promise.all([page.waitForResponse(r=>r.url().endsWith('/api/inbox-access') && r.request().postData().includes('true')),
    page.getByLabel(/允许已连接/).click()])
  await page.waitForFunction(()=>document.querySelector('input[type=checkbox]:checked'))
  assert.equal((await inbox()).structuredContent.records.length,2)
  for(const [i,id] of ['one','two'].entries()){
    await page.goto(s.origin+'/#library/math01?paper='+id)
    await click('进入答题')
    await page.locator('.choice').nth(i).click()
    await page.getByText('已自动保存',{exact:true}).waitFor()
    await click('交卷')
    await click('确认交卷')
    await page.getByText('已批改 · '+i*2+' 分',{exact:true}).waitFor()
    await page.reload()
    await page.getByText('已批改 · '+i*2+' 分',{exact:true}).waitFor()
  }
  assert.equal(grants,0)
  const data=await s.api('state')
  assert.equal(data.state.grades.length,2)
  assert.equal(learningRows(data.state,allFilters).filter(r=>r.wrong).length,1)
  assert.equal((await client.call('get_mastery_summary',{courseId})).structuredContent.overall.count,2)
  client.stop()
  await s.stop()
  s=await start(t,s.dir)
  client=mcp(t,s.env)
  const result=(await inbox()).structuredContent
  assert.deepEqual(result.records.map(r=>r.score),[2,0])
  assert.doesNotMatch(JSON.stringify(result),/PRIVATE|answers|correctAnswer|gradingId|images|rubric|prompt|selected|keys/)
  const {attemptId,wrong}=result.records[1]
  assert.deepEqual(wrong,[{number:1,questionId:'q1',tags:['加法']}])
  const detail=(await inbox({attemptId,questionId:'q1'})).structuredContent
  assert.equal(detail.prompt,objective.prompt)
  assert.doesNotMatch(JSON.stringify(detail),/PRIVATE|answer|rubric|dataUrl/)
  assert.ok((await inbox({attemptId:result.records[0].attemptId,questionId:'q1'})).isError)
  assert.ok((await client.call('get_studyloop_submission',{courseId,attemptId})).isError)
  assert.equal((await inbox({unit:'ch-99'})).structuredContent.total,0)
  await s.api('inbox-access',{enabled:false})
  assert.ok((await inbox()).isError)
  const other=await course(s,'合成乙')
  assert.ok((await inbox({courseId:other})).isError)
  await s.api('inbox-access',{enabled:true})
  await client.call('import_question_set',{courseId:other,questionSet:paper('one')})
  const copy=await s.api('state')
  copy.state.attempts.push(attempt(copy.state,attemptId,'one','B'))
  const saved=await s.api('commit',{...copy,id:'other'})
  assert.notEqual(saved.state.grades[0].gradingId,data.state.grades[0].gradingId)
  assert.ok((await inbox()).isError)
  assert.equal((await inbox({courseId:other})).structuredContent.records[0].score,2)
})

test('拒绝篡改和自报，重复交卷、到时交卷、混合卷与手动预填',async t=>{
  const s=await start(t),courseId=await course(s,'合成混合')
  const {call}=mcp(t,s.env)
  const unknown={...objective,id:'q3',rubric:'按步骤给分'}
  for(const q of [paper('original'),paper('mixed',[objective,set.exam.questions[1],unknown])])
    await call('import_question_set',{courseId,questionSet:q})
  const d=await s.api('state')
  const a=attempt(d.state,'first','original','B')
  d.state.attempts.push(a)
  a.snapshot.exam.questions[0].answer='A'
  assert.equal((await s.post('commit',{...d,id:'bad'})).status,409)
  a.snapshot.exam.questions[0].answer='B'
  d.state.grades.push({type:'GradingResult',schemaVersion:1,attemptId:a.id,examId:a.examId,subjectId:set.subject.id,gradingId:'fake',results:[{questionId:'q1',score:0}],importedAt:now()})
  assert.equal((await s.post('commit',{...d,id:'fake'})).status,409)
  d.state.grades=[]
  const change={...d,id:'same'}
  const results=await Promise.all([s.api('commit',change),s.api('commit',change)])
  assert.equal(results.filter(r=>r.duplicate).length,1)
  const next=await s.api('state')
  const draft={...attempt(next.state,'timeout','original'),mode:'exam',deadline:now(),submittedAt:undefined}
  const mixed=attempt(next.state,'partial','mixed','B')
  mixed.answers.q2={...blankAnswer(),text:'PRIVATE_RESPONSE'}
  mixed.answers.q3={...blankAnswer(),selected:['A']}
  next.state.attempts.push(draft,mixed)
  await s.api('commit',{...next,id:'second'})
  assert.ok(!(await s.post('provisional',{attemptId:'timeout'})).ok)
  const page=await browserPage(t,s)
  await page.goto(s.origin+'/#results/partial')
  await page.getByText('客观部分 2/2，另有 2 题待批',{exact:true}).waitFor()
  await page.getByRole('button',{name:'手动批改',exact:true}).click()
  await page.locator('input[type=number]').first().waitFor()
  assert.equal(await page.locator('input[type=number]').first().inputValue(),'2')
  await s.api('inbox-access',{enabled:true})
  const summary=(await call('get_learning_inbox',{courseId,attemptId:'partial'})).structuredContent
  assert.equal(summary.records[0].pending,2)
  assert.equal(summary.records[0].wrongCount,0)
  assert.ok(!JSON.stringify(summary).includes('PRIVATE'))
  const final=(await s.api('commit',change)).state
  assert.deepEqual(final.grades.map(g=>g.attemptId),['first','timeout'])
  assert.equal(final.grades[1].results[0].score,0)
})

test('恢复不补批，预览过期或未确认不写，先备份再补批且不重批',async t=>{
  const s=await start(t),{call}=mcp(t,s.env)
  for(const q of [paper('good'),paper('unknown',[{...objective,answer:''}])])await call('import_question_set',{questionSet:q})
  const backup=await s.api('backup'),state=backup.state
  for(const [id,examId] of [['old','good'],['human','good'],['unknown','unknown']])state.attempts.push(attempt(state,id,examId))
  state.grades.push({type:'GradingResult',schemaVersion:1,attemptId:'human',examId:'good',subjectId:set.subject.id,gradingId:'manual',
    gradedBy:'人工',results:[{questionId:'q1',score:2}],importedAt:now()})
  const clean=await start(t)
  const original=await clean.api('restore',{...await clean.api('state'),backup,id:'restore'})
  assert.equal(original.state.grades.length,1)
  const preview=()=>clean.api('backfill',{action:'preview'})
  const {rows,token}=await preview()
  assert.deepEqual(rows.map(r=>r.attemptId),['old'])
  assert.equal((await clean.post('backfill',{action:'apply',token})).status,409)
  await clean.api('commit',{...original,id:'invalidate'})
  assert.equal((await clean.post('backfill',{action:'apply',token,confirmed:true})).status,409)
  const blocked=await preview()
  writeFileSync(join(clean.dir,'before-grading-'+blocked.token+'.json'),'existing')
  assert.ok(!(await clean.post('backfill',{action:'apply',token:blocked.token,confirmed:true})).ok)
  assert.equal((await clean.api('state')).state.grades.length,1)
  const page=await browserPage(t,clean)
  await page.goto(clean.origin+'/#results')
  await page.getByText('预览历史客观卷补批',{exact:true}).click()
  await page.getByText('确认备份并补批',{exact:true}).click()
  const toast=await page.getByText(/已补批 1 份/).innerText()
  const file=toast.match(/before-grading-[a-f0-9-]+\.json/)[0]
  const before=JSON.parse(readFileSync(join(clean.dir,file)))
  assert.deepEqual(before.state,original.state)
  assert.equal((await preview()).rows.length,0)
  const after=await clean.api('backup')
  assert.equal(after.state.grades.length,2)
  assert.deepEqual(after.state.grades[0],original.state.grades[0])
  const restored=await start(t)
  const r=await restored.api('restore',{...await restored.api('state'),backup:after,id:'again'})
  assert.deepEqual(r.state.grades,after.state.grades)
})

test('文字整卷、多选部分分、分页、安全重放与旧客户端自动分去重',async t=>{
  let s=await start(t)
  const courseId=await course(s,'合成文字'),unit='ch-01'
  let client=mcp(t,s.env)
  const use=async(name,args={})=>{
    const r=await client.call(name,{courseId,...args})
    assert.ok(!r.isError,r.content[0].text.slice(0,80))
    return r.structuredContent
  }
  await s.api('courses',{action:'set_preferences',courseId,requestId:'p',expectedRevision:0,
    overrides:{chapterExam:{choiceCount:1,applicationCount:0}}})
  const question={...objective,type:'multiple',answer:'A,B',rubric:'漏选按比例得分'}
  const {examId}=await use('generate_chapter_exam',{unit,requestId:'make',questions:[question]})
  await s.api('inbox-access',{enabled:true})
  const args={examId,confirmed:true,requestId:'text',answers:{q1:{selected:['B']}}}
  const {attemptId}=await use('submit_text_exam',args)
  const summary=(await use('get_learning_inbox',{attemptId})).records[0]
  assert.deepEqual([summary.score,summary.max,summary.status],[1,2,'graded'])
  const auth=await s.api('grant',{attemptId})
  const grade=(await s.api('state')).state.grades[0]
  assert.ok((await use('save_studyloop_grade',{...auth,grade:{...grade,gradingId:auth.gradingId}})).duplicate)
  assert.ok((await use('grade_submission',{...auth,results:[],total:1})).duplicate)
  assert.equal((await s.api('state')).state.grades.length,1)
  await s.stop()
  s=await start(t,s.dir)
  client=mcp(t,s.env)
  assert.ok((await use('submit_text_exam',args)).duplicate)
  assert.equal((await s.api('state')).state.grades.length,1)
  assert.ok((await client.call('get_studyloop_submission',auth)).isError)
  for(let i=0;i<10;i++)await use('import_question_set',{questionSet:paper('more'+i)})
  const page=await use('get_learning_inbox',{unit})
  assert.equal(page.next,10)
  const last=await use('get_learning_inbox',{unit,offset:page.next})
  assert.equal(last.records.length,1)
  assert.equal(last.next,null)
  assert.equal(last.records[0].status,'ready')
  assert.equal((await use('list_pending_exams',{unit})).exams.length,0)
})
