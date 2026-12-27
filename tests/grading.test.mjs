import {test} from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {openStore} from '../server/store.mjs'
import {createTools} from '../server/tools.mjs'
import {plan} from '../server/grading.mjs'
import {blankAnswer,learningRows,allFilters,snapshotOf,now} from '../.runtime/local.js'
import {set,fresh} from './helpers.mjs'

test('判断、多选、等价填空、手写及无标准答案的分流',()=>{
  const options=['A','B','C'].map(id=>({id,text:id}))
  const questions=[
    {type:'trueFalse',answer:'错误',options:[]},
    {type:'multiple',answer:'A,C',rubric:'漏选按比例得分'},
    {type:'multiple',answer:'AC'},
    {type:'blank',answer:'0.5 || 1/2'},
    {type:'single',answer:''},
    {type:'blank',answer:'1'},
    {type:'multiple',answer:'A,C',rubric:'漏选得一分'},
    {type:'multiple',answer:'A,C',rubric:'漏选按比例得分'}
  ].map((q,i)=>({id:String(i),points:4,parts:[],options,rubric:'',tags:[],...q}))
  const answers=[['B'],['A'],['C','A'],[],['B'],[],['A'],['A','B']].map(selected=>({...blankAnswer(),selected}))
  answers[3].text=' 1/2 '
  answers[5].images.push({id:'image'})
  const result=plan({grades:[],corrections:[]},{snapshot:{exam:{questions}},answers})
  assert.deepEqual(result.auto.map(x=>x.score),[4,2,4,4,0])
  assert.deepEqual(result.review,['4','5','6'])
})

test('评分中断、重新授权、延迟复测和重批后的错题状态',t=>{
  const dir=fresh()
  let db=openStore(dir),tools=createTools(db,'http://localhost')
  t.after(()=>db.close())
  const run=(name,args)=>tools.run({name,arguments:args}).structuredContent
  const question={...set.exam.questions[0],tags:['加法'],answer:'B'}
  run('import_question_set',{questionSet:{...set,exam:{...set.exam,unit:'ch-01',questions:[question]}}})
  const submit=(id,examId,selected)=>{
    const data=db.load(),snapshot=snapshotOf(data.state,data.state.papers.find(p=>p.id===examId))
    const time=now()
    data.state.attempts.push({id,examId,snapshot,startedAt:time,submittedAt:time,updatedAt:time,mode:'practice',
      answers:{q1:{...blankAnswer(),selected:[selected]}},elapsedMs:0})
    db.commit({...data,id:randomUUID()})
    return tools.grant(id)
  }
  const first=submit('original',set.exam.id,'A')
  run('flag_submission',{...first,questionId:'q1',requestId:'pending',kind:'pending',reason:'核对图片'})
  db.close()
  db=openStore(dir);tools=createTools(db,'http://localhost')
  assert.throws(()=>run('get_studyloop_submission',first))
  const auth=tools.grant('original')
  assert.equal(run('get_studyloop_submission',auth).grading.notes.length,1)
  run('grade_submission',{...auth,total:0,results:[]})
  const row=()=>learningRows(db.load().state,allFilters).find(r=>r.attempt.id==='original')
  assert.ok(row().wrong)
  const variant={...auth,courseId:'course',stage:'practice',requestId:'v1',questionId:'q1',question:{...question,prompt:'0+2=?'}}
  const practice=run('issue_variant',variant)
  run('grade_submission',{...submit('practice',practice.examId,'B'),total:2,results:[]})
  assert.equal(row().status,'待复习')
  const retest={...variant,stage:'retest',requestId:'v2',question:{...question,prompt:'2+0=?'}}
  assert.throws(()=>run('issue_variant',retest),/24/)
  const clock=Date.now
  let delayed
  try{
    Date.now=()=>clock()+86401000
    assert.throws(()=>run('get_studyloop_submission',auth),/授权/)
    const renewed=tools.grant('original')
    delayed=run('issue_variant',{...retest,...renewed})
  }finally{Date.now=clock}
  run('grade_submission',{...submit('delayed',delayed.examId,'B'),total:2,results:[]})
  assert.equal(row().status,'已掌握')
  const regrade=tools.grant('delayed')
  run('save_studyloop_grade',{...regrade,grade:{type:'GradingResult',schemaVersion:1,examId:delayed.examId,
    subjectId:set.subject.id,attemptId:'delayed',gradingId:regrade.gradingId,results:[{questionId:'q1',score:0,deductions:'复核'}]}})
  assert.equal(row().status,'多次出错')
  assert.equal(db.load().state.grades.filter(g=>g.attemptId==='delayed').length,2)
})