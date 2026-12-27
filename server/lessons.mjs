import {createHash,randomUUID} from 'node:crypto'
import {z} from 'zod'
import {key,unitSchema,now,questionSetSchema,installQuestionSets,snapshotOf,sameRecord} from '../.runtime/local.js'
import {requireOk} from './store.mjs'
import {keyOf,publicQuestion} from './learning.mjs'

const hash=x=>createHash('sha256').update(JSON.stringify(x,(_,v)=>v && typeof v==='object' && !Array.isArray(v)
  ?Object.fromEntries(Object.keys(v).sort().map(k=>[k,v[k]])):v)).digest('hex')
const validId=id=>key.safeParse(id).success
const check=(arg,message='课堂参数无效。')=>requireOk(arg,message)
const positive=n=>Number.isSafeInteger(n)&&n>0
function snapshot(record,revision=record.versions.length){
  check(positive(revision)&&revision<=record.versions.length,'讲义版本不存在。')
  const blocks=new Map()
  for(const v of record.versions.slice(0,revision)){
    for(const block of v.blocks)blocks.set(block.id,{...block,version:v.revision})
  }
  return {version:record.versions[revision-1],blocks}
}
function summary(data,address){
  const v=data.versions.at(-1)
  const completed=new Set(data.versions.map(v=>v.helpId))
  const pending=data.requests.filter(q=>!completed.has(q.id))
  return {lessonId:data.lessonId,unit:data.unit,revision:v.revision,title:v.title,preferencesRevision:v.preferencesRevision,
    position:data.position,updatedAt:data.updatedAt,pending:pending.length,
    requests:pending.slice(0,5).map(({id,blockId,revision})=>({helpId:id,blockId,revision})),
    url:address+'#lesson/'+data.lessonId}
}
function project(block){
  if(block.type!=='practice')return block
  const {questions,...rest}=block
  return {...rest,count:questions.length}
}
function lessonContext(store,args,address){
  const {unit,offset=0,lessonId,blockId,helpId}=args
  check((unit===undefined||unitSchema.safeParse(unit).success) && Number.isSafeInteger(offset)&&offset>=0)
  if(lessonId===undefined){
    check(!blockId&&!helpId&&!args.revision)
    const ids=store.lessonList(unit,offset)
    return {lessons:ids.slice(0,10).map(id=>summary(store.lesson(id).data,address)),next:ids.length>10?offset+10:null}
  }
  check(validId(lessonId))
  const data=store.lesson(lessonId)?.data
  requireOk(data && (!unit||unit===data.unit),'本课没有这节讲义。',404)
  const info=summary(data,address)
  const request=helpId && data.requests.find(r=>r.id===helpId)
  if(helpId)check(request && !blockId && !args.revision,'补讲请求无效。')
  const {blocks,version}=snapshot(data,request?.revision??args.revision)
  const target=request?.blockId??blockId
  if(target){
    const b=blocks.get(target)
    check(b,'内容块不存在。')
    return {...info,request:request||undefined,sourceRefs:version.sourceRefs,contentRevision:version.revision,
      block:project(b),questions:b.type==='practice'?b.questions.map(q=>({...publicQuestion(q),media:q.media.map(({alt})=>({alt}))})):undefined}
  }
  const index=[...blocks.values()].map(({id,title,type,version})=>({id,title,type,version}))
  return {...info,sourceRefs:version.sourceRefs,contentRevision:version.revision,
    blocks:index.slice(offset,offset+20),next:index.length>offset+20?offset+20:null}
}
function resolveBlock(b,state){
  if(b?.type!=='practice'||!b.refs)return b
  const {refs,...rest}=b
  check(!b.questions && Array.isArray(refs) && refs.length>0 && refs.length<=30)
  return {...rest,questions:refs.map((ref,i)=>{
    const paper=state.papers.find(p=>p.id===ref?.paperId)
    const q=paper?.questions.find(q=>q.id===ref.questionId)
    check(q && !state.issuedExams?.some(e=>e.id===paper.id),'仅能引用当前课程普通题库中存在的题目。')
    return {...q,id:'q'+(i+1)}
  })}
}
export function lessonTool(store,registry,address,name,args){
  requireOk(args.courseId && args.courseId===registry.active(),'请先选择对应的教学课程。',403)
  if(name==='get_lesson_context')return lessonContext(store,args,address)
  const {lessonId,unit,requestId,expectedRevision,preferencesRevision,helpId}=args
  check(validId(lessonId)&&validId(requestId)&&unitSchema.safeParse(unit).success &&
    Array.isArray(args.blocks)&&args.blocks.length>0&&args.blocks.length<=80)
  const row=store.lesson(lessonId),stamp=now()
  const data=row?.data??{schemaVersion:1,lessonId,unit,versions:[],requests:[],views:[]}
  const fingerprint=hash(args)
  const prior=data.versions.find(v=>v.requestId===requestId)
  if(prior){
    requireOk(prior.fingerprint===fingerprint,'讲义请求编号冲突。',409)
    return {...summary(data,address),duplicate:true,writtenRevision:prior.revision}
  }
  requireOk(data.unit===unit && data.versions.length===expectedRevision,'讲义版本或章节已变化，请重读摘要。',409)
  const ctx=registry.run('get_course_context',{courseId:args.courseId,unit})
  requireOk(ctx.writable,'只读课程不可发布或修改讲义。',403)
  requireOk(ctx.state||ctx.routePreview?.trim(),'新课请先确认路线。',409)
  requireOk(ctx.preferences.revision===preferencesRevision,'课程偏好已变化，请核对后生成。',409)
  const last=data.versions.at(-1),revision=data.versions.length+1
  const sourceRefs=args.sourceRefs??last?.sourceRefs
  check(Array.isArray(sourceRefs)&&sourceRefs.every(s=>typeof s==='string'&&!/(?:[a-z]:[\\/]|^[/\\]|https?:\/\/)/i.test(s)),'请提供资料名和页码，不传绝对路径或外链。')
  const state=args.blocks.some(b=>b?.refs)?store.load().state:null
  data.versions.push({revision,requestId,fingerprint,title:args.title??last?.title,sourceRefs,
    preferencesRevision,createdAt:stamp,blocks:args.blocks.map(b=>resolveBlock(b,state)),helpId})
  data.updatedAt=stamp
  store.saveLesson(data,row?.seq)
  return {...summary(data,address),duplicate:false,writtenRevision:revision}
}

// A lesson exercise uses the regular immutable issued-paper and attempt protocol.
// Create both lazily, in one transaction, so lesson edits never bump a draft's revision.
function practice(store,data,block){
  check(block.type==='practice')
  const current=store.load(),state=current.state
  const lesson={lessonId:data.lessonId,blockId:block.id,revision:block.version}
  const old=state.issuedExams?.find(e=>sameRecord(e.lesson,lesson))
  if(old){
    const a=state.attempts.find(a=>a.examId===old.id)
    check(a,'原练习记录不完整。')
    return {attemptId:a.id,submitted:!!a.submittedAt}
  }
  const unit=data.unit,examId='lesson-'+randomUUID(),stamp=now(),id=randomUUID()
  const set=questionSetSchema.parse({type:'QuestionSet',schemaVersion:1,
    subject:{id:'rl-lessons',name:'随堂练习'},chapter:{id:'lesson-'+unit,name:unit},
    section:{id:'lesson-section-'+unit,name:'课堂实答'},
    exam:{id:examId,title:block.title,unit,kind:'课后练习',questions:block.questions.map(publicQuestion)}})
  const next=installQuestionSets(state,[set])
  next.issuedExams=[...(state.issuedExams??[]),{id:examId,lesson,unit,requestId:randomUUID(),
    fingerprint:hash(block),issuedAt:stamp,keys:block.questions.map(keyOf),
    origins:block.questions.map(q=>({kind:'new',id:data.lessonId,questionId:q.id}))}]
  next.attempts.push({id,examId,snapshot:snapshotOf(next,next.papers.at(-1)),mode:'practice',
    answers:{},elapsedMs:0,startedAt:stamp,updatedAt:stamp})
  store.commit({...current,id:randomUUID(),state:next},false,true)
  return {attemptId:id,submitted:false}
}

export function classroom(store,courseId,input){
  requireOk(courseId,'请先选择教学课程。',403)
  const {action,lessonId,revision,blockId,requestId}=input
  requireOk(input.courseId===undefined||input.courseId===courseId,'当前课程已切换。',403)
  if(action==='list')return lessonContext(store,{offset:input.offset},'')
  check(validId(lessonId))
  if(action==='read' && positive(input.known) && input.known===store.lessonSeq(lessonId))return {unchanged:true}
  const row=store.lesson(lessonId)
  requireOk(row,'未找到讲义，请确认当前课程。',404)
  const {data,seq}=row
  const {version,blocks}=snapshot(data,revision)
  if(action==='read'){
    return {seq,lessonId,unit:data.unit,latest:data.versions.length,revision:version.revision,title:version.title,
      sourceRefs:version.sourceRefs,position:data.position,preferencesRevision:version.preferencesRevision,
      blocks:[...blocks.values()].map(project),views:data.views,requests:data.requests.filter(q=>q.revision<=version.revision).map(q=>{
        const answer=data.versions.find(v=>v.revision<=version.revision && v.helpId===q.id)
        return {...q,reply:answer?.blocks[0].id}
      })}
  }
  const b=blocks.get(blockId)
  check(b && positive(revision),'请指定讲义版本及内容块。')
  if(action==='practice')return practice(store,data,b)
  const at=now(),cursor={revision,blockId}
  if(action==='request'){
    check(validId(requestId)&&typeof input.question==='string'&&input.question.trim()&&input.question.length<=600)
    const old=data.requests.find(r=>r.id===requestId)
    if(old){
      requireOk(sameRecord(old,{...cursor,id:requestId,question:input.question.trim(),at:old.at}),'请求编号冲突。',409)
      return {duplicate:true}
    }
    data.requests.push({...cursor,id:requestId,question:input.question.trim(),at})
  }else{
    check(action==='view' && (!input.revealed||['example','reveal'].includes(b.type)))
    const view=data.views.find(v=>v.revision===revision && v.blockId===blockId)
    if(sameRecord(data.position,cursor) && view && (!input.revealed||view.revealed))return {duplicate:true}
    data.position=cursor
    if(view){view.at=at;view.revealed||=!!input.revealed}
    else data.views.push({...cursor,revealed:!!input.revealed,at})
  }
  data.updatedAt=at
  store.saveLesson(data,seq)
  return {duplicate:false}
}
