import {randomUUID,createHash} from 'node:crypto'
import {z} from 'zod'
import {key,unitSchema,questionSchema,practiceEventSchema,installQuestionSets,questionSetSchema,
  snapshotOf,sameRecord,archivedPaper,blankAnswer,maxScore,now,optionsFor} from '../.runtime/local.js'
import {requireOk,Fault} from './store.mjs'

const choice=q=>q.type==='single'||q.type==='multiple'
const large=q=>['short','calculation','proof','programming','composite'].includes(q.type)
const unitOf=p=>p.unit??p.chapterId
export const keyOf=({answer,rubric,parts})=>({answer,rubric,parts:parts.map(({id,answer,rubric})=>({id,answer,rubric}))})
export const signature=q=>q.prompt.normalize('NFKC').replace(/\s+/g,'').toLowerCase()
function valid(schema,value,message){
  const parsed=schema.safeParse(value)
  requireOk(parsed.success,message)
  return parsed.data
}
export function publicQuestion(q){
  const {answer,rubric,source,...out}=q
  return {...out,parts:q.parts.map(({answer,rubric,...part})=>part)}
}
function pool(state,unit){
  const rows=[]
  const issued=new Set(state.issuedExams?.map(x=>x.id))
  for(const p of state.papers){
    if(p.demo || issued.has(p.id) || unitOf(p)!==unit || archivedPaper(state,p))continue
    for(const q of p.questions)rows.push({q,origin:{kind:'bank',id:p.id,questionId:q.id}})
  }
  for(const e of state.practiceEvents??[])if(e.unit===unit)
    rows.push({q:e.question,origin:{kind:'practice',id:e.id,questionId:e.question.id}})
  return rows
}
export function describe(state,paper,origin,attempt=state.attempts.findLast(a=>a.examId===paper.id)){
  const route=attempt?(attempt.submittedAt?'#results/':'#attempt/')+attempt.id:
    '#library/'+paper.subjectId+'?paper='+paper.id
  return {examId:paper.id,unit:unitOf(paper),title:paper.title,attemptId:attempt?.id,
    status:attempt?.submittedAt?'submitted':attempt?'in_progress':'ready',
    count:paper.questions.length,points:maxScore({exam:paper}),route,url:origin+route}
}
export function pending(state,origin,unit){
  const result=[]
  for(const a of state.attempts){
    if(a.submittedAt)continue
    const paper={...a.snapshot.exam,subjectId:a.snapshot.subject.id,chapterId:a.snapshot.chapter.id}
    if(!unit||unitOf(paper)===unit)result.push(describe(state,paper,origin,a))
  }
  for(const row of state.issuedExams??[]){
    if(row.lesson)continue
    if((!unit||unit===row.unit) && !state.attempts.some(a=>a.examId===row.id))
      result.push(describe(state,state.papers.find(p=>p.id===row.id),origin))
  }
  return result
}
function record(state,args,save){
  const unit=valid(unitSchema,args.unit,'请使用 ch-01 格式的教学章节。')
  const id=valid(key,args.requestId,'需要稳定请求编号。')
  const topic=valid(z.string().trim().min(1).max(160),args.topic,'需要知识点。')
  const response=valid(z.string().trim().min(1).max(300000),args.response,'只记录实际提交的作答。')
  requireOk(args.submitted===true && !args.attemptId,'只接受独立的聊天练习实答。')
  const existing=state.practiceEvents?.find(x=>x.id===id)
  let question=args.question
  if(args.paperId){
    requireOk(!question,'请只选择一种题目来源。')
    const paper=state.papers.find(p=>p.id===args.paperId)
    requireOk(paper && unitOf(paper)===unit && !state.issuedExams?.some(x=>x.id===paper.id),'原题必须属于本章普通题库。')
    question=paper.questions.find(q=>q.id===args.questionId)
  }
  const q=valid(questionSchema,question,'请提供有效的结构化题目或原卷题号。')
  q.tags=[...new Set([topic,...q.tags])]
  const entry=valid(practiceEventSchema,{id,unit,topic,question:q,response,paperId:args.paperId,recordedAt:existing?.recordedAt??now()},'练习数据校验失败。')
  if(existing)requireOk(sameRecord(existing,entry),'同编号练习与原始作答不一致。',409)
  else save({...state,practiceEvents:[...(state.practiceEvents??[]),entry]})
  return {eventId:id,unit,topic,duplicate:!!existing}
}
function issue(state,args,save,origin,getContext){
  const unit=valid(unitSchema,args.unit,'需要教学章节。')
  const requestId=valid(key,args.requestId,'需要稳定请求编号。')
  const canonical=JSON.stringify(args,(_,v)=>v && typeof v==='object' && !Array.isArray(v)
    ?Object.fromEntries(Object.entries(v).sort(([a],[b])=>a<b?-1:a>b?1:0)):v)
  const fingerprint=createHash('sha256').update(canonical).digest('hex')
  const all=state.issuedExams??[],history=all.filter(e=>!e.sourceWrong && !e.lesson)
  const prior=all.find(e=>e.requestId===requestId)
  if(prior)requireOk(prior.fingerprint===fingerprint,'组卷请求编号冲突。',409)
  const latest=history.findLast(e=>e.unit===unit && state.attempts.some(a=>a.examId===e.id&&!a.submittedAt))
    ??history.findLast(e=>e.unit===unit && !state.attempts.some(a=>a.examId===e.id))
    ??history.findLast(e=>e.unit===unit)
  const resume=prior??(args.retest===true?null:latest)
  if(resume)return {...describe(state,state.papers.find(p=>p.id===resume.id),origin),duplicate:true}
  const ctx=getContext(unit)
  const rule=ctx.preferences.overrides.chapterExam??{choiceCount:10,applicationCount:5}
  const topics=valid(z.array(z.string().trim().min(1).max(160)).max(30),args.topics??[],'知识点列表无效。')
  const supplied=valid(z.array(questionSchema).max(200),args.questions??[],'补充题必须为合法题目数组。')
  const candidates=supplied.map(q=>({q,origin:{kind:'new',id:requestId,questionId:q.id}}))
  // Bank entries predate language preferences. For affected types the client
  // supplies checked questions instead of silently reusing an older language.
  const teaching=ctx.preferences.overrides.teaching
  const scoped=(teaching?.stem||teaching?.options) && (!teaching.contexts||teaching.contexts.includes('chapter'))
  candidates.push(...pool(state,unit).filter(({q})=>!scoped ||
    (teaching.types && !teaching.types.includes(q.type)) || (!teaching.stem && !choice(q))))
  const used=new Set(),seen=new Set()
  const earlier=new Set(state.papers.filter(p=>history.some(e=>e.unit===unit&&e.id===p.id)).flatMap(p=>p.questions.map(signature)))
  const rows=candidates.filter(({q})=>q.tags.length && (!topics.length||q.tags.some(t=>topics.includes(t))))
    .sort((a,b)=>Number(earlier.has(signature(a.q)))-Number(earlier.has(signature(b.q))))
  function pick(filter,n){
    const picked=[]
    function take(row){
      const sig=signature(row.q)
      if(!filter(row.q)||seen.has(sig))return
      seen.add(sig);picked.push(row)
      for(const tag of row.q.tags)used.add(tag)
    }
    // Reserve slots for required topics before filling from the ranked pool.
    for(const topic of topics){
      if(picked.length>=n)break
      if(used.has(topic))continue
      const row=rows.find(({q})=>filter(q)&&q.tags.includes(topic)&&!seen.has(signature(q)))
      if(row)take(row)
    }
    for(const row of rows){
      if(picked.length>=n)break
      take(row)
    }
    return picked
  }
  const first=pick(choice,rule.choiceCount),last=pick(large,rule.applicationCount)
  const missing={choices:rule.choiceCount-first.length,applications:rule.applicationCount-last.length,topics:topics.filter(t=>!used.has(t))}
  if(missing.choices||missing.applications||missing.topics.length)
    return {status:'needs_questions',unit,rule,missing,message:scoped?'按课程语言要求补充带 tags 的题目后重试，尚未发卷。':'按本章资料补充带 tags 的题目后重试，尚未发卷。'}
  const selected=[...first,...last]
  const id='exam-'+randomUUID()
  const set=valid(questionSetSchema,{type:'QuestionSet',schemaVersion:1,
    subject:{id:'rl-chapters',name:'章末大测'},chapter:{id:'rl-'+unit,name:unit},
    section:{id:'rl-'+unit+'-tests',name:'整卷测试'},
    exam:{id,unit,title:args.title??unit+' 章末大测 · 第 '+(history.filter(e=>e.unit===unit).length+1)+' 次',
      minutes:args.minutes,kind:'综合考试',questions:selected.map(({q},i)=>({...publicQuestion(q),id:'q'+(i+1)}))}
  },'组卷格式无效。请检查名称、时长和题目。')
  if(args.totalPoints!==undefined)requireOk(maxScore(set)===args.totalPoints,'试卷总分与要求不一致。')
  let next
  try{next=installQuestionSets(state,[set])}catch{throw new Fault('章测目录与现有题库冲突。',409)}
  next.issuedExams=[...all,{id,unit,requestId,fingerprint,keys:selected.map(r=>keyOf(r.q)),issuedAt:now(),origins:selected.map(r=>r.origin)}]
  save(next)
  return {...describe(next,next.papers.at(-1),origin),rule,duplicate:false}
}
function textSubmission(state,paper,args,save,origin){
  requireOk(args.confirmed===true,'必须确认整卷交卷。')
  const requestId=valid(key,args.requestId,'需要提交编号。')
  const answers=valid(z.record(key,z.object({text:z.string().max(300000).optional(),selected:z.array(z.string()).optional(),
    parts:z.record(key,z.string().max(300000)).optional()}).strict()),args.answers,'文字答卷格式无效。')
  const parsed={}
  for(const [id,value] of Object.entries(answers)){
    const q=paper.questions.find(x=>x.id===id)
    requireOk(q,'题号不存在。')
    const answer={...blankAnswer(),text:value.text??'',selected:value.selected??[]}
    requireOk(new Set(answer.selected).size===answer.selected.length && (q.type==='multiple'||answer.selected.length<=1) &&
      answer.selected.every(s=>optionsFor(q).some(o=>o.id===s)),'选项无效。')
    for(const [part,text] of Object.entries(value.parts??{})){
      requireOk(q.parts.some(p=>p.id===part),'小问编号无效。')
      answer.parts[part]={text,images:[]}
    }
    parsed[id]=answer
  }
  requireOk(args.independent===undefined || typeof args.independent==="boolean","独立声明无效。")
  const id='text-'+createHash('sha256').update(requestId).digest('hex')
  const old=state.attempts.find(a=>a.id===id||a.examId===paper.id)
  if(old){
    requireOk(old.id===id && old.examId===paper.id && old.submittedAt && old.independent===args.independent && sameRecord(old.answers,parsed),'该卷已有答卷，请回原入口查看或续考。',409)
    return {...describe(state,paper,origin,old),duplicate:true}
  }
  const stamp=now(),attempt={id,examId:paper.id,snapshot:snapshotOf(state,paper),answers:parsed,independent:args.independent,mode:'practice',startedAt:stamp,updatedAt:stamp,submittedAt:stamp,elapsedMs:0}
  save({...state,attempts:[...state.attempts,attempt]})
  return {...describe(state,paper,origin,attempt),duplicate:false}
}
export const learningNames=['record_practice','generate_chapter_exam','list_pending_exams','get_exam_paper','submit_text_exam','list_topic_questions']
export function learning(name,state,args,save,origin,getContext){
  if(name==='record_practice')return record(state,args,save)
  if(name==='generate_chapter_exam')return issue(state,args,save,origin,getContext)
  if(name==='list_pending_exams')return {exams:pending(state,origin,args.unit)}
  if(name==='list_topic_questions'){
    const unit=valid(unitSchema,args.unit,'需要教学章节。')
    const found=pool(state,unit).filter(({q})=>!args.topic||q.tags.includes(args.topic))
    const offset=args.offset??0
    requireOk(Number.isSafeInteger(offset)&&offset>=0,'分页参数无效。')
    return {total:found.length,next:found.length>offset+50?offset+50:null,questions:found.slice(offset,offset+50).map(({origin,q})=>({...origin,tags:q.tags,type:q.type,prompt:q.prompt.slice(0,120)}))}
  }
  const paper=state.papers.find(p=>p.id===args.examId)
  requireOk(paper && state.issuedExams?.some(e=>e.id===paper.id),'没有找到本章测验。',404)
  if(name==='get_exam_paper')return {...describe(state,paper,origin),questions:paper.questions.map(publicQuestion)}
  return textSubmission(state,paper,args,save,origin)
}
