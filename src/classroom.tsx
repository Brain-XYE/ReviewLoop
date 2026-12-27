import {Teacher} from './teacher'
import {useEffect,useState} from 'react'
import {useApp} from './context'
import {courseName,loadState,local} from './storage'
import {latestGrade,formatError,maxScore,sum,type LessonBlock,type LessonRecord,type Attempt} from './model'
import {Markdown,Graph} from './ui'
import './classroom.css'

type Entry={title:string;lessonId:string;revision:number;pending:number;unit:string}
type Page={courseId:string;agent:{provider:'codex'|'dsh'|null};lessons:Entry[];next:number|null}
type Block=(Exclude<LessonBlock,{type:'practice'}>|{type:'practice';id:string;title:string;count:number})&{version:number}
type Lesson=Pick<LessonRecord,'position'|'views'|'unit'|'lessonId'>&{
  courseId:string;agent:Page['agent'];seq:number;revision:number;latest:number;title:string;sourceRefs:string[];blocks:Block[]
  requests:(LessonRecord['requests'][number]&{reply?:string})[]
}
const room=<T,>(action:string,args:object={})=>local<T>('classroom',{action,...args})
export const listLessons=(offset=0)=>room<Page>('list',{offset})

export function LessonShelf(){
  const {go,toast}=useApp()
  const [offset,page]=useState(0)
  const [data,set]=useState<Page>()
  useEffect(()=>{
    let live=true
    function refresh(){void listLessons(offset).then(p=>{if(live)set(p)}).catch(e=>{if(live)toast(formatError(e),true)})}
    refresh()
    window.addEventListener('focus',refresh)
    return ()=>{live=false;window.removeEventListener('focus',refresh)}
  },[offset])
  return <section className="card flow">
    <div className="section-head"><h2>网页课堂</h2><span className="meta">按最近活动排序</span></div>
    {data?.agent.provider?<Teacher courseId={data.courseId}/>:data && <p className="meta">{data.agent.provider?'DSH 已绑定':<a href="#courses">到课程页绑定智能体</a>} · 网页直连未接通，仍可本地阅读和练习。</p>}
    {data && !data.agent.provider && !data.lessons.length && <p>确认路线后，向已连接的 AI 说「按本课偏好，把下一节讲解和练习写入网页课堂」。保存后可随时在这里重读。</p>}
    {data?.lessons.map(l=><button key={l.lessonId} className="lesson-entry" onClick={()=>go('lesson/'+l.lessonId)}>
      <strong>{l.title}</strong><span>{l.unit} · 第 {l.revision} 版{l.pending?' · 待补讲 '+l.pending:''} →</span></button>)}
    <div className="actions">{offset>0 && <button className="btn" onClick={()=>page(offset-10)}>上一页</button>}
      {data?.next && <button className="btn" onClick={()=>page(data.next!)}>下一页</button>}</div>
  </section>
}

export function BackToLesson({attempt}:{attempt:Attempt}){
  const {state,go}=useApp()
  const link=state.issuedExams?.find(e=>e.id===attempt.examId)?.lesson
  if(!link)return null
  return <button className="btn" onClick={()=>go('lesson/'+link.lessonId+'?block='+link.blockId+'&from='+link.revision)}>返回课堂</button>
}

function Content({block:b,reveal}:{block:Block;reveal:()=>void}){
  const [step,show]=useState(0)
  if(b.type==='practice')return null
  if(b.type==='reveal')return <details onToggle={e=>{if(e.currentTarget.open)reveal()}}>
    <summary>展开解析</summary><Markdown localOnly text={b.text}/></details>
  return <>
    {b.text && <Markdown localOnly text={b.text}/>}
    {b.type==='graph' && <Graph graph={b.graph}/>}
    {b.type==='example' && <>
      {b.steps.slice(0,step).map((text,i)=><div className="lesson-step" key={i}><strong>第 {i+1} 步</strong><Markdown localOnly text={text}/></div>)}
      <button className="btn" onClick={()=>{if(!step)reveal();show(step===b.steps.length?0:step+1)}}>
        {step===b.steps.length?'重新推演':'查看第 '+(step+1)+' 步'}</button>
    </>}
  </>
}

function Exercise({lessonId,b,revision}:{lessonId:string;b:Extract<Block,{type:'practice'}>;revision:number}){
  const {state,setState,toast,go}=useApp()
  const [busy,set]=useState(false)
  const exam=state.issuedExams?.find(e=>e.lesson?.lessonId===lessonId && e.lesson.blockId===b.id && e.lesson.revision===b.version)
  const a=state.attempts.find(x=>x.examId===exam?.id)
  const grade=a && latestGrade(state,a.id)
  async function open(){
    set(true)
    try{
      const r=await room<{attemptId:string;submitted:boolean}>('practice',{lessonId,blockId:b.id,revision})
      setState(await loadState(false))
      go((r.submitted?'results/':'attempt/')+r.attemptId)
    }catch(e){toast(formatError(e),true);set(false)}
  }
  return <div className="flow">
    <p className="meta">{b.count} 题 · 题目来自第 {b.version} 版 · 整组交卷后批改</p>
    {a && grade?<><h3>本次实答 · {sum(grade.results.map(r=>r.score))} / {maxScore(a.snapshot)} 分</h3>
      {grade.results.map(r=>{
        const q=a.snapshot.exam.questions.find(x=>x.id===r.questionId)!
        return <div key={q.id} className="lesson-step">
          <Markdown localOnly text={q.prompt}/><strong>{r.score} / {q.points} 分</strong>
          {r.correctAnswer && <Markdown localOnly text={'参考答案 '+r.correctAnswer}/>}
          {r.explanation && <Markdown localOnly text={r.explanation}/>}
          {r.score<q.points && <button className="btn" onClick={()=>go('review/'+a.id+'/'+q.id)}>去订正</button>}
        </div>
      })}</>:a?.submittedAt && <p>已交卷。请到答卷查看批改进度，主观题需授权后由 AI 批改。</p>}
    <button className="btn primary" disabled={busy} onClick={open}>{a?.submittedAt?'查看成绩与答卷':a?'继续作答':'开始作答'}</button>
  </div>
}

export function LessonPage({lessonId,params}:{lessonId:string;params:URLSearchParams}){
  const {go,toast}=useApp()
  const [data,set]=useState<Lesson>()
  const [active,select]=useState(params.get('block')||'')
  const [error,fail]=useState('')
  const [drafts,edit]=useState<Record<string,string>>({})
  const [sending,send]=useState(false)
  const pinned=Number(params.get('revision'))||undefined
  const path='lesson/'+lessonId
  useEffect(()=>{
    let live=true,busy=false,known:number|undefined,revision=pinned
    async function sync(){
      if(busy||document.hidden && known)return
      busy=true
      try{
        const d=await room<Lesson & {unchanged?:boolean}>('read',{lessonId,revision,known})
        if(!live)return
        fail('')
        if(d.unchanged)return
        const from=Number(params.get('from'))
        if(!revision && from && d.blocks.find(b=>b.id===params.get('block'))?.version!==from){
          revision=from
          busy=false
          return sync()
        }
        known=d.seq
        set(d)
        select(id=>[id,d.position?.blockId].find(x=>d.blocks.some(b=>b.id===x))||d.blocks[0].id)
      }catch(e){if(live)fail(formatError(e))}
      finally{busy=false}
    }
    void sync()
    const timer=setInterval(sync,2000)
    window.addEventListener('focus',sync)
    return ()=>{live=false;clearInterval(timer);window.removeEventListener('focus',sync)}
  },[lessonId,pinned])
  const index=data?.blocks.findIndex(x=>x.id===active)??-1
  const b=data?.blocks[index]
  const target={lessonId,blockId:active,revision:data?.revision}
  function view(revealed=false){
    void room('view',{...target,revealed}).catch(e=>toast(formatError(e),true))
  }
  useEffect(()=>{if(b)view()},[active,data?.revision])
  async function ask(question:string){
    send(true)
    try{
      await room('request',{...target,requestId:crypto.randomUUID(),question})
      if(question===drafts[active])edit(prev=>({...prev,[active]:''}))
      toast('请求已保存。请在 AI 对话中说「处理课堂请求」。')
    }catch(e){toast(formatError(e),true)}
    finally{send(false)}
  }
  if(!data||!b)return <section className="card">{error||'正在打开讲义…'} <button className="btn" onClick={()=>go('learning')}>返回课堂列表</button></section>
  const seen=(x:Block)=>data.views.some(v=>v.blockId===x.id && v.revision>=x.version && v.revision<=data.revision)
  const move=(id:string)=>{select(id);window.scrollTo(0,0)}
  return <div className="lesson flow">
    <div className="section-head"><button className="text-button" onClick={()=>go('learning')}>← {courseName} · 网页课堂</button>
      <select aria-label="讲义版本" value={data.revision} onChange={e=>go(path+'?block='+active+(+e.target.value===data.latest?'':'&revision='+e.target.value))}>
        {Array.from({length:data.latest},(_,i)=><option key={i} value={data.latest-i}>第 {data.latest-i} 版{i===0?' · 最新':''}</option>)}</select></div>
    {error && <p role="alert">{error}</p>}
    <h1>{data.title}</h1><p className="meta">{data.unit} · {data.sourceRefs.join(' / ')}</p>
    <div className="lesson-layout">
      <aside className="card flow"><strong>已浏览 {data.blocks.filter(seen).length} / {data.blocks.length}</strong>
        <div className="lesson-index">{data.blocks.map((x,i)=><button key={x.id} aria-current={active===x.id?'step':undefined} onClick={()=>move(x.id)}>
          {seen(x)?'✓':i+1}　{x.title}</button>)}</div><small>浏览与展开解析不计入掌握。</small></aside>
      <div className="flow">
        <article className="card flow">
          <span className="meta">第 {index+1} 段 · {({markdown:'讲解',graph:'图示',example:'分步例题',reveal:'解析',practice:'随堂练习'})[b.type]}</span>
          <h2>{b.title}</h2>
          {b.type==='practice'?<Exercise lessonId={lessonId} b={b} revision={data.revision}/>:<Content key={b.id+b.version} block={b} reveal={()=>view(true)}/>}
          <div className="section-head"><button className="btn" disabled={!index} onClick={()=>move(data.blocks[index-1].id)}>上一段</button>
            {index<data.blocks.length-1?<button className="btn" onClick={()=>move(data.blocks[index+1].id)}>下一段 →</button>:<button className="btn" onClick={()=>go('learning')}>回到课堂列表</button>}</div>
        </article>
        {data.agent.provider&&data.latest===data.revision&&<div className="card"><Teacher courseId={data.courseId} {...target}/></div>}
        <section className="card flow"><h3>手动交接问题</h3>
          <p className="meta">保存后，在已连接的 AI 对话中说「处理课堂请求」。此处仅保存问题，补讲完成后会在这里显示。</p>
          {data.requests.filter(r=>r.blockId===active).map(r=><div className="lesson-step" key={r.id}>第 {r.revision} 版 · {r.question}　
            {r.reply?<button className="btn" onClick={()=>move(r.reply!)}>查看补讲</button>:data.latest>data.revision?'请到最新版查看进度':'待处理'}</div>)}
          <div className="actions wrap">{['再讲简单点','补例题'].map(q=><button className="btn" key={q} disabled={sending} onClick={()=>ask(q)}>{q}</button>)}</div>
          <textarea rows={2} maxLength={600} aria-label="我的问题" placeholder="也可以写下具体卡住的地方…" value={drafts[active]||''} onChange={e=>edit({...drafts,[active]:e.target.value})}/>
          <button className="btn" disabled={sending||!drafts[active]?.trim()} onClick={()=>ask(drafts[active])}>保存问题</button>
        </section>
      </div>
    </div>
  </div>
}
