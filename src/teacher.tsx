import {useEffect,useState,useRef} from 'react'
import {savePreferences,type Context} from './courses'
import {local,loadState} from './storage'
import {useApp} from './context'

type Job={reminder?:string;path?:string;proposal?:string;rotated?:string;kind:string;id:string;state:string;text?:string;error?:string;lessonId?:string;blockId?:string;ms?:number;cached?:boolean}
type Props={attemptId?:string;courseId:string;lessonId?:string;revision?:number;blockId?:string}
const buttons=[['next','下一节'],['simple','没听懂'],['again','重新讲解'],['example','补一个例题'],['practice','随堂练习'],['remedy','错题补讲'],['exam','章末大测'],['retest','另出补测'],['summary','本章总结']]
export function Teacher(props:Props){
  const {go,setState,toast}=useApp()
  const [ctx,update]=useState<Context>(),[material,fill]=useState(''),[draft,revise]=useState(''),[once,note]=useState('')
  const prefs=(extra={})=>local<Context>('courses',{action:'get_course_context',courseId:props.courseId,...extra})
  useEffect(()=>{void prefs().then(update).catch(e=>warn(e.message))},[props.courseId,props.lessonId])

  async function persist(undo=false){
    if(!ctx)return
    lock(true)
    try{
      const v=ctx.preferences
      const changes=undo?(await local<Pick<Context['preferences'],'overrides'>>('courses',{action:'get_course_context',courseId,preferenceRevision:v.revision-1})).overrides:{...v.overrides,notes:[v.overrides.notes,once.trim()].filter(Boolean).join('\n')}
      if(await savePreferences(ctx,changes)){
        update(await prefs());note('');toast(undo?'已恢复上一版':'已保存并回读课程偏好')
      }
    }catch(e){warn((e as Error).message)}finally{lock(false)}
  }
  const [q,edit]=useState(''),[job,set]=useState<Job|null>(null),[error,warn]=useState('')
  const [busy,lock]=useState(true)
  const sending=useRef(false)
  const {courseId}=props
  const key='rl-job-'+courseId
  const api=(action:string,id?:string,extra={})=>local<Job|null>('teach',{courseId,action,id,...extra})
  function open(r:Job){
    if(r.proposal){revise(r.proposal);return}
    if(r.path){void loadState(false).then(state=>{setState(state);go(r.path!)}).catch(e=>warn(e.message));return}
    if(!r.lessonId)return
    go('lesson/'+r.lessonId+(r.blockId?'?block='+r.blockId:''))
  }
  useEffect(()=>{
    let live=true,timer:number
    async function poll(){
      if(!live)return
      try{
        const id=sessionStorage.getItem(key)||undefined
        const r=await api('status',id)
        if(!live||sending.current||id!==(sessionStorage.getItem(key)||undefined))return
        set(r)
        warn('')
        if(r?.state==='running'){timer=window.setTimeout(poll,350);return}
        if(id&&r?.reminder)toast(r.reminder)
        if(id)sessionStorage.removeItem(key)
        lock(false)
        if(id&&r?.state==='done')open(r)
      }catch(e){
        if(!live)return
        if((e as Error).message==='找不到请求。'){
          sessionStorage.removeItem(key)
          set(null);lock(false);warn('服务未收到此请求，请确认后重新发送。')
          return
        }
        warn((e as Error).message+' 正在核对状态，不会自动重发。')
        timer=window.setTimeout(poll,1500)
      }
    }
    void poll()
    return ()=>{live=false;clearTimeout(timer)}
  },[courseId,job?.id,job?.state])
  async function run(kind:string){
    if(busy||sending.current)return
    sending.current=true
    const id=crypto.randomUUID()
    sessionStorage.setItem(key,id)
    lock(true);warn('')
    try{
      const {attemptId,...target}=props
      const grant=attemptId?await local('grant',{attemptId}):undefined
      const r=await api('run',id,{...target,kind,grant,material:kind==='analyze'?material:undefined,once:once.trim()||undefined,question:kind==='ask'?q:undefined})
      set(r);note('')
      if(kind==='ask')edit('')
    }catch(e){
      if((e as Error).message.startsWith('无法连接')){
        set({id,kind,state:'running'})
      }else{
        sessionStorage.removeItem(key)
        warn((e as Error).message)
        lock(false)
      }
    }finally{sending.current=false}
  }
  const name=ctx?.agent.provider==='dsh'?'DSH':'Codex'
  if(!ctx)return <small>{error||'正在核对课程绑定…'}</small>
  if(props.attemptId)return <div className="flow">
    <small>确认后仅将本卷待批文字题、参考标准与原答交给独立 {name} 会话，客观题本地判分。图片及分小问沿用原授权流程。</small>
    <button className="btn primary" disabled={busy} onClick={()=>void run('grade')}>{busy?'核对批改状态…':'授权 '+name+' 批改本卷'}</button>
    {job?.reminder&&<p role="status">{job.reminder} <a href="#settings">查看用量</a></p>}
    {(error||job?.kind==='grade'&&job.error)&&<p role="alert">{error||job?.error}</p>}
  </div>
  return <section className="flow codex-box" aria-label={name+' 课堂'}>
    <div className="section-head wrap"><strong>{name} 课堂</strong>
      {job?.state==='running'?<button className="btn" onClick={()=>void api('stop',job.id).then(set).catch(e=>warn(e.message))}>停止</button>:
        job?.state==='done'&&job.kind!=='grade'&&<button className="text-button" onClick={()=>open(job)}>{job.cached?'已复用讲义':'已保存 · '+((job.ms??0)/1000).toFixed(1)+' 秒'} · 查看</button>}</div>
    <small>按需连接，{name==='DSH'?'DSH 按量付费。':'使用 ChatGPT 订阅额度。'}发送本课路线、偏好、当前段、所选资料或错题题干。</small>
    {job?.rotated&&<small>已核验停点，下次自动使用新会话。</small>}
    {!props.lessonId&&<details open={!!ctx&&!ctx.state&&!ctx.routePreview}><summary>资料分析与路线确认</summary>
      <div className="flow"><label className="field">课件、前置要求和往年题摘录<textarea value={material} maxLength={6000} onChange={e=>fill(e.target.value)}/></label>
      <button className="btn" disabled={busy||!material.trim()} onClick={()=>void run('analyze')}>分析资料</button>
      <label className="field">确认前可编辑，每章一行，节间用 | 分隔<textarea maxLength={1200} placeholder="ch-01 加法 | 减法" value={draft} onChange={e=>revise(e.target.value)}/></label>
      <button className="btn" disabled={busy||!ctx||!!ctx.state||!draft.trim()} onClick={async()=>{
        try{
          if(draft.length>1200||draft.trim().split('\n').some(x=>!/^ch-\d{2,5}\s+\S/.test(x.trim())))throw Error('请按示例填写每章，限 1200 字。')
          await local('courses',{action:'confirm_route',courseId,requestId:crypto.randomUUID(),expectedDigest:ctx?.routeDigest,confirmed:true,route:draft.trim()})
          update(await prefs());toast('路线已确认')
        }catch(e){warn((e as Error).message)}
      }}>确认教学路线</button></div></details>}
    {ctx&&<details><summary>本轮要求与长期偏好 · 版本 {ctx.preferences.revision}</summary>
      <p>{ctx.preferences.overrides.notes||'暂无补充要求'}</p>
      <label className="field">默认仅下一次生成使用，长期换会话可填“每2节”<input maxLength={500} value={once} onChange={e=>note(e.target.value)}/></label>
      <div className="actions wrap"><button className="btn" disabled={busy||!once.trim()} onClick={()=>void persist()}>保存为长期偏好</button>
      <button className="btn" disabled={busy||!ctx.preferences.revision} onClick={()=>void persist(true)}>撤销上次偏好</button>
      <button className="btn" disabled={busy||!ctx.state} onClick={()=>void api('rotate').then(()=>toast('已核验停点，下次开启新会话')).catch(e=>warn(e.message))}>保存并换会话</button></div></details>}
    {ctx?.state&&<small>{ctx.state.activeUnit} · {ctx.state.nextAction}</small>}
    <div className="actions wrap">{(props.lessonId?buttons:[['start',ctx?.state?'恢复学习':'开始学习']]).map(([kind,label],i)=>
      <button className={i?'btn':'btn primary'} key={kind} disabled={busy} onClick={()=>void run(kind)}>{label}</button>)}</div>
    {props.lessonId&&<form className="actions wrap" onSubmit={e=>{e.preventDefault();void run('ask')}}>
      <input aria-label={'向 '+name+' 提问'} style={{flex:1,minWidth:140}} maxLength={600} placeholder="针对当前段提问…" value={q} onChange={e=>edit(e.target.value)}/>
      <button className="btn" disabled={busy||!q.trim()}>发送问题</button></form>}
    {job?.state==='running'&&<div data-streaming={!!job.text} className="lesson-step" style={{whiteSpace:'pre-wrap'}}>{job.text||'正在连接或生成…'}</div>}
    {(error||job?.error)&&<p role="alert">{error||job?.error}</p>}
  </section>
}
