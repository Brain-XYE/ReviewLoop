import assert from 'node:assert/strict'
import {readFileSync,writeFileSync,mkdirSync} from 'node:fs'
import {join} from 'node:path'
import {randomUUID} from 'node:crypto'
import {fresh,set} from './helpers.mjs'
import {openStore} from '../server/store.mjs'
import {openCourses} from '../server/courses.mjs'
import {createTools} from '../server/tools.mjs'
import {installQuestionSets,questionSetSchema,snapshotOf,blankAnswer} from '../.runtime/local.js'

const data=fresh(),course=fresh(),unit='ch-01'
const route='ch-01 计算基础与应用练习\n'.repeat(3000)
mkdirSync(join(course,'.review'))
writeFileSync(join(course,'.review/route.md'),route)
let registry=openCourses(data)
const id=registry.run('register',{name:'合成课程',path:course,writable:true}).id
registry.select(id)
const context=()=>registry.run('get_course_context',{courseId:id})
let chapter=''
for(let i=0;i<365;i++){
  const prior=context()
  chapter+='第'+(i+1)+'轮 已讲定义，尚未独立作答。\n'
  const input={courseId:id,unit,kind:'teaching',requestId:'step'+i,expectedRevision:i,expectedUnitDigest:prior.unitDigest,
    unitMarkdown:chapter,resume:{activeUnit:unit,section:'基础',nextAction:'练习'+i}}
  registry.run('save_checkpoint',input)
  assert.ok(registry.run('save_checkpoint',input).duplicate)
  if(i%30===29){registry.close();registry=openCourses(data)}
}
const summary=context()
assert.equal(summary.state.revision,365)
assert.equal(summary.state.nextAction,'练习364')
assert.ok(!JSON.stringify(summary).includes(course))
assert.equal(summary.unitPreview,chapter.slice(-1200))
const root=join(data,'libraries',id)
let store=openStore(root)
const init=store.load()
const sets=Array.from({length:250},(_,i)=>questionSetSchema.parse({...set,exam:{...set.exam,id:'exam'+i,unit,
  questions:Array.from({length:20},(_,n)=>({...set.exam.questions[0],id:'q'+n,prompt:'求 '+i+' + '+n+' 的值',answer:'B'}))}}))
const state=installQuestionSets(init.state,sets)
const imported=store.commit({...init,id:randomUUID(),state})
const snapshot=snapshotOf(state,state.papers.at(-1))
const png=readFileSync('tests/handwriting.png'),images=[]
for(let i=0;i<730;i++){
  const stamp=new Date(Date.UTC(2023,0,1+i)).toISOString()
  const answer={...blankAnswer(),selected:['B']}
  if(i<100){
    const id='img'+i
    images.push({id,dataUrl:'data:image/png;base64,'+Buffer.concat([png,Buffer.from([i])]).toString('base64')})
    answer.images=[{id,name:'test.png',rotation:0}]
  }
  state.attempts.push({id:'day'+i,examId:snapshot.exam.id,snapshot,mode:'practice',answers:{q0:answer},
    startedAt:stamp,updatedAt:stamp,submittedAt:stamp,elapsedMs:30000})
}
const elapsed=performance.now()
store.commit({...imported,id:randomUUID(),state,images})
store.close()
store=openStore(root)
const backup=store.backup()
assert.equal(backup.images.length,100)
assert.equal(backup.state.attempts.length,730)
const copy=openStore(fresh())
copy.commit({...copy.load(),id:randomUUID(),backup},true)
assert.deepEqual(copy.backup().state,backup.state)
assert.deepEqual(copy.backup().images,backup.images)
copy.close()
console.log('save, restart, backup and restore ms',Math.round(performance.now()-elapsed))
const tools=createTools(store,'http://127.0.0.1',registry)
const call=(name,args)=>tools.run({name,arguments:{courseId:id,unit,...args}}).structuredContent
const catalog=call('list_studyloop_catalog'),questions=call('list_topic_questions')
assert.equal(questions.total,5000)
assert.equal(questions.next,50)
assert.equal(call('list_topic_questions',{offset:4950}).next,null)
assert.throws(()=>call('list_topic_questions',{offset:-1}))
const ids=new Set()
for(let page=catalog;page;page=page.next===null?null:call('list_studyloop_catalog',{offset:page.next})){
  for(const paper of page.papers)ids.add(paper.id)
}
assert.equal(ids.size,state.papers.length)
const submission=call('get_studyloop_submission',tools.grant('day729'))
assert.equal(submission.attempt.id,'day729')
assert.equal(submission.grading.auto.find(q=>q.questionId==='q0').score,2)
assert.ok(!JSON.stringify(submission).includes('day728'))
const samples={skill:readFileSync('skills/review-loop/SKILL.md','utf8'),summary,routeAndChapter:route+chapter,
  catalog,questions,submission,fullState:backup.state}
writeFileSync('.test-data/beta-synthetic.json',JSON.stringify(samples))
console.log('365 checkpoints, 5000 questions, 730 submissions, 100 attachments OK')
store.close()
registry.close()
