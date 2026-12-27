import {lessonTool} from './lessons.mjs'
import {provisional,plan,combine,followUp} from './grading.mjs'
import { randomUUID } from 'node:crypto'
import { archivedPaper,latestGrade, questionSetSchema, snapshotOf, installQuestionSets, checkGrade, gradeSchema, sameRecord, imageRefs, sum } from '../.runtime/local.js'
import { requireOk, Fault } from './store.mjs'
import {describe,learning,learningNames} from './learning.mjs'

const output=(data,more=[])=>({content:[{type:'text',text:JSON.stringify(data)},...more],structuredContent:data})
function inbox(state,args,address){
  const {unit,offset=0,attemptId,questionId}=args
  requireOk(Number.isSafeInteger(offset) && offset>=0 && (!questionId||attemptId),'分页或题号无效。')
  const rows=[]
  const seen=new Set()
  for(const a of state.attempts){
    seen.add(a.examId)
    const paper={...a.snapshot.exam,chapterId:a.snapshot.chapter.id}
    if((attemptId && a.id!==attemptId)||(unit && unit!==(paper.unit??paper.chapterId)))continue
    const grade=latestGrade(state,a.id)
    rows.push({a,paper,grade,time:grade?.importedAt??a.submittedAt??a.updatedAt})
  }
  if(!attemptId)for(const paper of state.papers){
    if(!paper.demo && !seen.has(paper.id) && !archivedPaper(state,paper) &&
      (!unit||unit===(paper.unit??paper.chapterId)))rows.push({paper,time:''})
  }
  rows.sort((x,y)=>y.time.localeCompare(x.time))
  const records=rows.slice(offset,offset+10).map(({paper,a,grade,time})=>{
    const {examId,title,unit,url,status}=describe(state,paper,address,a)
    const row={examId,title,unit,url,attemptId:a?.id,status,updatedAt:time}
    if(!a?.submittedAt)return row
    const {items,pending}=grade?{items:grade.results,pending:0}:provisional(state,a)
    const marked=new Map(items.map(r=>[r.questionId,r.score]))
    const scored=paper.questions.filter(q=>marked.has(q.id))
    const wrong=scored.filter(q=>marked.get(q.id)<q.points)
    const topics=[...new Set(scored.flatMap(q=>q.tags))]
    return {...row,status:grade?'graded':pending?'pending':'ungraded',
      score:sum(items.map(r=>r.score)),max:sum(scored.map(q=>q.points)),pending,
      topics:topics.slice(0,20),wrongCount:wrong.length,
      wrong:wrong.slice(0,20).map(q=>({questionId:q.id,number:paper.questions.indexOf(q)+1,tags:q.tags.slice(0,5)}))}
  })
  if(questionId){
    const row=rows[0],q=row?.paper.questions.find(x=>x.id===questionId)
    const results=row?.grade?.results??(row?.a.submittedAt?provisional(state,row.a).items:[])
    requireOk(q && results.some(r=>r.questionId===q.id && r.score<q.points),'未找到可见的失分题。',404)
    return {attemptId,questionId,prompt:q.prompt,options:q.options,parts:q.parts.map(({id,prompt})=>({id,prompt}))}
  }
  return {total:rows.length,next:offset+10<rows.length?offset+10:null,records}
}

export function createTools(store,origin,registry) {
  const address=origin+'/?library='+store.uuid
  const grants=new Map()
  function grant(attemptId){
    requireOk(store.load().state.attempts.some(a=>a.id===attemptId && a.submittedAt),'仅能授权已交答卷。')
    for(const [code,g] of grants) if(g.attemptId===attemptId || g.until<Date.now()) grants.delete(code)
    const code=randomUUID(),gradingId=randomUUID()
    const base=store.load().state.grades.findLast(g=>g.attemptId===attemptId)?.gradingId
    grants.set(code,{attemptId,gradingId,base,until:Date.now()+15*60000})
    return {attemptId,gradingId,code}
  }
  function run({name,arguments:args={}}){
    if(name==='upsert_lesson'||name==='get_lesson_context')return output(lessonTool(store,registry,address,name,args))
    const current=store.load(), state=current.state
    const write=next=>store.commit({...current,state:next,id:randomUUID()})
    if(name==='get_learning_inbox'){
      requireOk(args.courseId && args.courseId===registry.active() && store.allowed(),'请在当前课程的成绩与批改页开启学习摘要。',403)
      return output(inbox(state,args,address))
    }
    if(name==='get_mastery_summary'||name==='get_weak_topics'){
      requireOk(args.courseId && args.courseId===registry.active(),'请先选择当前课程。',403)
      const offset=args.offset??0
      requireOk(Number.isSafeInteger(offset)&&offset>=0,'分页参数无效。')
      const {topics,trend,...summary}=registry.report(state)
      const rows=topics.filter(t=>(!args.unit||args.unit===t.unit) &&
        (name==='get_mastery_summary'||['薄弱','需巩固','待复测'].includes(t.status)))
      return output({...summary,trend:trend.slice(-10),matched:rows.length,next:rows.length>offset+20?offset+20:null,
        topics:rows.slice(offset,offset+20).map(t=>({...t,sources:t.sources.slice(0,5)}))})
    }
    if(learningNames.includes(name)){
      requireOk(args.courseId,'请先在我的课程选择教学课程。',403)
      const save=next=>store.commit({...current,state:next,id:randomUUID()},false,true)
      const context=unit=>registry.run('get_course_context',{courseId:args.courseId,unit})
      return output(learning(name,state,args,save,address,context))
    }
    if(name==='list_studyloop_catalog'){
      const offset=args.offset??0
      requireOk(Number.isSafeInteger(offset)&&offset>=0,'分页参数无效。')
      const papers=state.papers.slice(offset,offset+50)
      const related=(rows,key)=>rows.filter(row=>papers.some(p=>p[key]===row.id))
      return output({subjects:related(state.subjects,'subjectId'),chapters:related(state.chapters,'chapterId'),
        sections:related(state.sections,'sectionId'),total:state.papers.length,next:state.papers.length>offset+50?offset+50:null,
        papers:papers.map(({id,title,subjectId,sectionId})=>({id,title,subjectId,sectionId}))})
    }
    if(name==='import_question_set'){
      const parsed=questionSetSchema.safeParse(args.questionSet)
      requireOk(parsed.success,'QuestionSet v1 校验失败。')
      const set=parsed.data, paper=state.papers.find(p=>p.id===set.exam.id)
      if(paper) requireOk(sameRecord(snapshotOf(state,paper),set),'试卷 ID 已被不同内容占用。',409)
      else {
        let next
        try {next=installQuestionSets(state,[set])} catch {throw new Fault('科目或章节 ID 冲突。')}
        write(next)
      }
      return output({...describe(state,paper??{...set.exam,subjectId:set.subject.id,chapterId:set.chapter.id},address),duplicate:!!paper})
    }
    const scope=grants.get(args.code)
    requireOk(scope && scope.until>Date.now() && args.attemptId===scope.attemptId && args.gradingId===scope.gradingId,'请在成绩页重新授权该答卷。',403)
    const attempt=state.attempts.find(a=>a.id===scope.attemptId && a.submittedAt)
    requireOk(attempt,'找不到已交答卷。')
    if(name==='get_studyloop_submission'){
      const ids=[...new Set(imageRefs({attempts:[attempt],corrections:[]}).map(x=>x.id))]
      const page=args.page??1
      requireOk(Number.isInteger(page) && page>=1 && page<=Math.max(1,ids.length),'无效图片页。')
      const imageId=ids[page-1],content=[]
      if(imageId){
        const [head,data]=store.image(imageId).dataUrl.split(',')
        content.push({type:'image',mimeType:head.slice(5,-7),data})
      }
      return output({grading:page===1?plan(state,attempt):undefined,attempt:page===1?attempt:undefined,gradingId:scope.gradingId,imageId,nextPage:page<ids.length?page+1:null},content)
    }
    if(['flag_submission','issue_variant'].includes(name))
      return output(followUp(state,attempt,args,next=>store.commit({...current,state:next,id:randomUUID()},false,true),address,name))
    requireOk(name==='grade_submission'||name==='save_studyloop_grade','未知工具。')
    const result=gradeSchema.safeParse(name==='grade_submission'?combine(state,attempt,args):args.grade)
    requireOk(result.success && result.data.attemptId===attempt.id && result.data.gradingId===scope.gradingId,'评分格式或授权编号不匹配。')
    const grade=result.data
    const prior=state.grades.find(g=>g.gradingId===grade.gradingId)
    const latest=state.grades.findLast(g=>g.attemptId===attempt.id)
    if(!prior && latest?.gradingId===scope.base && latest?.gradingId.startsWith('local-v1-') &&
      grade.results.length===latest.results.length && grade.results.every(r=>latest.results.some(x=>x.questionId===r.questionId && x.score===r.score)) &&
      (name==='grade_submission'||grade.gradedBy==='本地规则')){
      return output({attemptId:attempt.id,gradingId:latest.gradingId,total:sum(latest.results.map(r=>r.score)),duplicate:true})
    }
    if(prior) requireOk(sameRecord(gradeSchema.parse(prior),grade),'评分编号冲突。',409)
    else {
      requireOk(scope.base===state.grades.findLast(g=>g.attemptId===attempt.id)?.gradingId,'评分版本已变化，请重新授权。',409)
      try {checkGrade(state,grade)}catch{throw new Fault('题号、得分或重复评分校验失败。')}
      write({...state,grades:[...state.grades,{...grade,importedAt:new Date().toISOString()}]})
    }
    return output({attemptId:attempt.id,gradingId:grade.gradingId,total:sum(grade.results.map(x=>x.score)),duplicate:!!prior})
  }
  function validate({code,attemptId,gradingId}){
    const g=grants.get(code)
    requireOk(g&&g.until>Date.now()&&g.attemptId===attemptId&&g.gradingId===gradingId,'请重新授权本卷。',403)
  }
  return {run,grant,validate}
}
