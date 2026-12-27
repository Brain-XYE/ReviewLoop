import {createHash,randomUUID} from 'node:crypto'
import {key,questionSchema,questionSetSchema,installQuestionSets,latestGrade,optionsFor,isAnswered,sum,now,sameRecord} from '../.runtime/local.js'
import {requireOk} from './store.mjs'
import {keyOf,publicQuestion,signature,describe} from './learning.mjs'

function automatic(q,a,ref){
  if(q.parts.length || a?.images.length)return
  const rubric=ref.rubric.trim()
  if(isAnswered(a) && rubric && rubric!=='全对得分' &&
    !(q.type==='multiple' && rubric==='漏选按比例得分'))return
  const raw=ref.answer.trim()
  let score=0,rule
  if(!isAnswered(a))rule='未作答'
  else if(q.type==='blank' && raw && !a.selected.length){
    const normalize=s=>s.trim().normalize('NFC')
    const keys=raw.split('||').map(normalize)
    if(keys.includes(''))return
    rule='填空按等价答案逐项匹配'
    if(keys.includes(normalize(a.text)))score=q.points
  }else if(['single','multiple','trueFalse'].includes(q.type) && !a.text.trim()){
    const ids=optionsFor(q).map(o=>o.id)
    const value=q.type==='trueFalse' && !q.options.length?
      (new Map([['正确','A'],['错误','B'],['true','A'],['false','B']]).get(raw.toLowerCase())??raw):raw
    const expected=[...value.replace(/[\s,，、]/g,'')]
    if(!expected.length || (q.type!=='multiple' && expected.length!==1) ||
       new Set(expected).size!==expected.length || expected.some(x=>!ids.includes(x)))return
    if(new Set(a.selected).size!==a.selected.length || (q.type!=='multiple' && a.selected.length>1))return
    rule='选项集合完全一致得满分'
    if(a.selected.every(x=>expected.includes(x))){
      if(a.selected.length===expected.length)score=q.points
      else if(q.type==='multiple' && ref.rubric.trim()==='漏选按比例得分'){
        score=Math.round(100*q.points*a.selected.length/expected.length)/100
        rule='漏选按比例得分，错选零分'
      }
    }
    if(q.type==='multiple' && ref.rubric.trim() && !['漏选按比例得分','全对得分'].includes(ref.rubric.trim()))return
  }else return
  const miss=score<q.points
  return {questionId:q.id,score,correctAnswer:raw,explanation:rule,deductions:miss?rule:'',
    errorTypes:miss?[isAnswered(a)?'暂时无法判断':'未作答']:[],weakTags:miss?q.tags.slice(0,30):[]}
}

const actions=new Map([
  ['概念不理解','从反例重新讲解概念'],['前置知识缺失','补一个最小前置例子'],
  ['公式遗忘','回忆公式并代入'],['方法选择错误','比较题型与适用条件'],
  ['计算错误','拆分运算逐步验算'],['代码语法问题','用最短代码演示语法'],
  ['边界条件遗漏','检查空输入与临界值'],['审题错误','提取题设条件和所求'],
  ['时间不足','示范限时解法'],['未作答','先询问未答原因，不推断掌握']
])
export function plan(state,a){
  const issued=state.issuedExams?.find(e=>e.id===a.examId)
  const source=a.retryOf && state.issuedExams?.find(e=>e.id===a.retryOf)
  const auto=[],review=[],references=[]
  for(const [i,q] of a.snapshot.exam.questions.entries()){
    const index=source && state.papers.find(p=>p.id===source.id)?.questions.findIndex(item=>sameRecord(item,q))
    const ref=issued?.keys?.[i]??source?.keys?.[index]??keyOf(q)
    references.push({questionId:q.id,...ref})
    const r=automatic(q,a.answers[q.id],ref)
    if(r)auto.push(r)
    else review.push(q.id)
  }
  const previous=latestGrade(state,a.id)
  const reteach=previous?.results.filter(r=>r.score<a.snapshot.exam.questions.find(q=>q.id===r.questionId).points)
    .map(r=>({questionId:r.questionId,action:actions.get(r.errorTypes[0])??'询问思路，确认首处错误',tags:r.weakTags}))
  return {auto,review,references,previous,reteach,notes:state.gradingNotes?.filter(n=>n.attemptId===a.id),
    corrections:state.corrections.filter(c=>c.attemptId===a.id).map(({questionId,text,reflection,state})=>({questionId,text,reflection,state}))}
}

// The merge protocol still records skipped, unpartitioned questions as zero.
// Only objective papers may be finalized without an explicit grading action.
export function provisional(state,a){
  const {auto}=plan(state,a)
  const questions=a.snapshot.exam.questions
  const items=auto.filter(r=>['single','multiple','trueFalse','blank'].includes(questions.find(q=>q.id===r.questionId).type))
  return {items,pending:questions.length-items.length,
    score:sum(items.map(r=>r.score)),max:sum(items.map(r=>questions.find(q=>q.id===r.questionId).points))}
}

export function localGrade(state,a,uuid){
  if(!a.submittedAt || latestGrade(state,a.id))return
  const {items,pending}=provisional(state,a)
  if(pending)return
  const gradingId='local-v1-'+createHash('sha256').update(JSON.stringify([uuid,a.id])).digest('hex')
  return {type:'GradingResult',schemaVersion:1,subjectId:a.snapshot.subject.id,examId:a.examId,
    attemptId:a.id,gradingId,gradedBy:'本地规则',results:items}
}

export function combine(state,a,args){
  const {auto,review}=plan(state,a)
  requireOk(Array.isArray(args.results) && args.results.length===review.length,'须一次提交所有待批题。')
  for(const r of args.results){
    const q=a.snapshot.exam.questions.find(q=>q.id===r?.questionId)
    requireOk(q && review.includes(q.id) && typeof r.explanation==='string' && r.explanation.trim() &&
      (r.score===q.points || (r.errorTypes?.length && r.deductions?.trim())),'缺少题号、依据、扣分说明或错因。')
    if(q.parts.length)requireOk(r.parts?.every(p=>p.feedback?.trim()),'请逐小问反馈。')
    else if(isAnswered(a.answers[q.id]))requireOk(r.steps?.length,'需要分步评分。')
  }
  const results=[...auto,...args.results]
  requireOk(sum(results.map(r=>r.score))===args.total,'整卷合计不符。')
  return {type:'GradingResult',schemaVersion:1,subjectId:a.snapshot.subject.id,examId:a.examId,
    attemptId:a.id,gradingId:args.gradingId,gradedBy:review.length?'AI 与本地规则':'本地规则',advice:args.advice,results}
}

export function followUp(state,a,args,save,address,name){
  const q=a.snapshot.exam.questions.find(x=>x.id===args.questionId)
  const g=latestGrade(state,a.id)
  requireOk(q && key.safeParse(args.requestId).success,'无效题号或请求编号。')
  if(name==='flag_submission'){
    const note={id:args.requestId,attemptId:a.id,questionId:q.id,kind:args.kind,reason:args.reason,base:g?.gradingId??null}
    requireOk(args.kind==='pending'||(args.kind==='appeal' && g),'申诉需要已有成绩。')
    const notes=state.gradingNotes??[],old=notes.find(n=>n.id===note.id)
    if(old)requireOk(sameRecord(old,{...note,createdAt:old.createdAt}),'复核编号冲突。',409)
    else save({...state,gradingNotes:[...notes,{...note,createdAt:now()}]})
    return {status:args.kind,duplicate:!!old}
  }
  const {requestId,stage}=args
  const result=g?.results.find(r=>r.questionId===q.id)
  requireOk(args.courseId && result?.score<q.points && ['practice','retest'].includes(stage),'仅为当前课程失分题发卷。')
  const parsed=questionSchema.safeParse(args.question)
  requireOk(parsed.success,'变式题格式错误。')
  const item=parsed.data
  const sourceWrong={attemptId:a.id,questionId:q.id,gradingId:g.gradingId,stage}
  const fingerprint=createHash('sha256').update(JSON.stringify({sourceWrong,item})).digest('hex')
  const history=state.issuedExams??[],prior=history.find(e=>e.requestId===requestId)
  const related=history.filter(e=>e.sourceWrong?.attemptId===a.id && e.sourceWrong.questionId===q.id && e.sourceWrong.gradingId===g.gradingId)
  const last=related.at(-1),attempt=last && state.attempts.findLast(x=>x.examId===last.id)
  if(prior)requireOk(prior.fingerprint===fingerprint,'发卷编号冲突。',409)
  const previous=attempt && latestGrade(state,attempt.id)
  if(prior || (last && !previous)){
    const paper=state.papers.find(p=>p.id===(prior??last).id)
    return {...describe(state,paper,address),duplicate:true}
  }
  if(stage==='retest')requireOk(last?.sourceWrong.stage==='practice' && previous?.results[0].score===attempt.snapshot.exam.questions[0].points &&
    Date.now()-Date.parse(previous.importedAt)>=86400000,'先独立答对变式，评分满 24 小时后再复测。')
  const tags=[...q.tags,...result.weakTags]
  requireOk((!tags.length||item.tags.some(t=>tags.includes(t))) && signature(item)!==signature(q) &&
    !related.some(e=>signature(state.papers.find(p=>p.id===e.id).questions[0])===signature(item)) &&
    (item.answer.trim()||item.rubric.trim()),'需要不同题干、相同知识点及评分依据。')
  const id='variant-'+randomUUID(),unit=a.snapshot.exam.unit??'ch-00'
  const set=questionSetSchema.parse({type:'QuestionSet',schemaVersion:1,subject:a.snapshot.subject,chapter:a.snapshot.chapter,section:a.snapshot.section,
    exam:{id,unit,title:(stage==='practice'?'错题变式':'延迟复测')+' · '+q.id,kind:'专项强化',questions:[{...publicQuestion(item),id:'q1'}]}})
  const next=installQuestionSets(state,[set])
  next.issuedExams=[...history,{id,unit,requestId,fingerprint,sourceWrong,keys:[keyOf(item)],issuedAt:now(),origins:[{kind:'new',id:requestId,questionId:item.id}]}]
  save(next)
  return {...describe(next,next.papers.at(-1),address),duplicate:false}
}