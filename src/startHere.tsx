import {listLessons} from './classroom'
import {useEffect,useState} from 'react'
import {ArrowRight,Check,CalendarDays,ChevronRight,CircleHelp} from 'lucide-react'
import {useApp} from './context'
import {local,courseName} from './storage'
import {latestGrade,correctionsFor,isAnswered,formatError} from './model'
import type {Context} from './courses'

type Schedule={rows:{id:string;take:number;title:string}[];groups:{id:string;name:string}[]}
function guideVisible(){
  try{
    if(location.hash.includes('guide=1'))return true
    if(localStorage.getItem('rl-welcome')==='done'){
      localStorage.removeItem('rl-welcome')
      sessionStorage.setItem('rl-guide','closed')
    }
    return localStorage.getItem('rl-guide')!=='never' && sessionStorage.getItem('rl-guide')!=='closed'
  }catch{return true}
}

export function StartHere(){
  const {state,go,toast}=useApp()
  const [guide,show]=useState(guideVisible)
  const [ctx,setCtx]=useState<Context>()
  const [registered,setRegistered]=useState(false)
  const [plan,setPlan]=useState<Schedule>()
  const [error,fail]=useState('')
  const [lesson,resume]=useState<{lessonId:string;title:string}>()
  const [ready,setReady]=useState(false)
  function toggle(open:boolean,permanent=false){
    show(open)
    if(location.hash.includes('guide=1'))history.replaceState(null,'','#home')
    try{
      if(open){
        localStorage.removeItem('rl-guide')
        localStorage.removeItem('rl-welcome')
        sessionStorage.removeItem('rl-guide')
      }else if(permanent)localStorage.setItem('rl-guide','never')
      else sessionStorage.setItem('rl-guide','closed')
    }catch{toast('浏览器未允许保存引导设置。',true)}
  }
  useEffect(()=>{
    if(location.hash.includes('guide=1'))toggle(true)
    let live=true
    async function load(){
      try{
        const list=await local<{active:string;courses:unknown[]}>('courses',{action:'list_courses'})
        const c=list.active?await local<Context>('courses',{action:'get_course_context',courseId:list.active}):undefined
        const last=c?(await listLessons()).lessons[0]:undefined
        if(live){resume(last);setCtx(c);setRegistered(!!list.courses.length);fail('')}
      }catch(e){if(live)fail(formatError(e))}
      finally{if(live)setReady(true)}
    }
    void load()
    window.addEventListener('focus',load)
    void local<Schedule>('planner').then(p=>{if(live)setPlan(p)}).catch(()=>{})
    return ()=>{live=false;window.removeEventListener('focus',load)}
  },[state])
  const draft=state.attempts.filter(a=>!a.submittedAt).sort((a,b)=>b.updatedAt.localeCompare(a.updatedAt))[0]
  const pending=state.attempts.findLast(a=>a.submittedAt && !latestGrade(state,a.id))
  const wrong=state.attempts.findLast(a=>latestGrade(state,a.id)?.results.some(r=>{
    const q=a.snapshot.exam.questions.find(x=>x.id===r.questionId)
    return q && r.score<q.points && !correctionsFor(state,a.id,q.id).length
  }))
  const route=!!ctx && (!!ctx.state||ctx.status==='已有路线'||!!ctx.routePreview?.trim())
  const started=!!ctx?.state
  const next=plan?.rows.filter(r=>r.take>0)
  const first=next?.[0]
  const action=draft?['继续作答','attempt/'+draft.id,draft.snapshot.exam.title+' · 已答 '+draft.snapshot.exam.questions.filter(q=>isAnswered(draft.answers[q.id])).length+'/'+draft.snapshot.exam.questions.length]:
    wrong?['查看错题','wrongs','有未订正的失分题 · '+wrong.snapshot.exam.title]:
    pending?['查看待批答卷','results/'+pending.id,pending.snapshot.exam.title]:
    error?['检查课程','courses',error]:
    !ctx?(registered?['选择课程','courses','选择要继续学习的课程，也可以使用原工作台。']:['登记课程','courses?register','从本机选择课程文件夹，按课程保存路线、偏好和进度。']):
    !route?(ctx.status.startsWith('待核对')?['核对旧记录','courses',ctx.status]:ctx.agent?.provider?['进入课堂分析资料','learning','在课堂分析资料并确认路线，分析会调用所选智能体。']:['确认复习路线','courses?route','先请 AI 根据课程资料拟定路线，再在课程页核对保存。']):
    lesson?['继续课堂','lesson/'+lesson.lessonId,lesson.title]:
    ctx.agent?.provider?[started?'继续学习':'开始学习','learning',ctx.state?ctx.state.section+' · '+ctx.state.nextAction:'路线已确认。打开课堂后可主动发起教学请求。']:
    [started?'继续学习':'开始学习','',ctx.state?ctx.state.section+' · '+ctx.state.nextAction:'路线已确认。复制提示词后，发给已连接的 AI 开始第一节。']
  const demo=state.papers.find(p=>p.demo && !p.archived)
  const [copied,setCopied]=useState('')
  async function proceed(copyOnly=false){
    if(!copyOnly&&action[1])return go(action[1])
    const prompt='请用 ReviewLoop '+(started?'接续':'开始')+'课程「'+ctx?.name+'」，courseId='+ctx?.courseId+'。先核对当前课程、教学偏好、路线、停点和待办，再按课程资料先讲后练。'
    setCopied(prompt)
    try{await navigator.clipboard.writeText(prompt);toast('已复制，请发到已连接的 AI 对话。')}
    catch{toast('请复制下方提示词，发到已连接的 AI 对话。')}
  }
  return <>
    <section className="welcome rl-next">
      <div className="welcome-copy">
        <h2>{courseName||'原工作台'}</h2>
        <p>{ready?action[2]:'正在读取学习进度…'}</p>
        <div className="actions"><button className="btn primary" disabled={!ready} onClick={()=>void proceed()}>{ready?action[0]:'读取中'}<ArrowRight size={17}/></button></div>
      </div>
      {action[0]==='进入课堂分析资料'&&<button className="text-button" onClick={()=>go('courses?route')}>确认复习路线</button>}
      {ctx?.agent?.provider&&route&&!lesson&&<button className="text-button" onClick={()=>void proceed(true)}>复制聊天提示词</button>}
      {copied && <textarea aria-label="学习提示词" readOnly value={copied} onFocus={e=>e.target.select()}/>}
    </section>
    <div className="rl-today">
      <a href="#planner"><CalendarDays size={17}/>今日计划 · {first?plan?.groups.find(g=>g.id===first.id)?.name+' · '+first.title+' '+first.take+' 分钟':'安排复习时间'}<ChevronRight size={15}/></a>
      {!guide && <button className="text-button" onClick={()=>toggle(true)}><CircleHelp size={15}/>重新查看引导</button>}
    </div>
    {guide && <section className="rl-welcome">
      <header><h2>新手引导</h2><div className="actions wrap"><button className="text-button" onClick={()=>toggle(false)}>本次收起</button>
        <button className="text-button" onClick={()=>toggle(false,true)}>不再显示</button></div></header>
      <ol>{[
        ['登记课程',ctx?'已选择 '+ctx.name:'在课程页选择本机文件夹，按需允许保存。',registered?'courses':'courses?register'],
        ['确认路线',route?'已有路线或教学停点。':'让 AI 参考课件和往年卷排出复习顺序。','courses?route'],
        ['开始学习',started?'已有教学记录，可以接续。':ctx?.agent?.provider?'在课堂开始第一节。费用提醒可在设置中配置。':'将首页提示词发给 AI，保存首个教学停点。','learning']
      ].map(([name,desc,path],i)=>{
        const done=[!!ctx,route,started][i]
        return <li key={name} className={done?'complete':''}><a href={'#'+(!ctx?(registered?'courses':'courses?register'):i===2 && !route?'courses?route':path)}
          onClick={e=>{if(i===2 && route && !action[1]){e.preventDefault();void proceed()}}}>
          <span aria-label={done?'已完成':'待完成'}>{done?<Check size={15}/>:i+1}</span>{name}</a><small>{desc}</small></li>
      })}</ol>
      <div>{demo && <button className="text-button" onClick={()=>go('library/'+demo.subjectId)}>打开图论示例</button>}
        <a href="#library">打开题库</a><a href="#import">导入试卷</a><a href="#settings">连接 AI</a></div>
    </section>}
  </>
}
