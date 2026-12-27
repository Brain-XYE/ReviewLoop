import {useEffect,useState} from 'react'
import {BookOpen, Plus, Check, ArrowRight} from 'lucide-react'
import {local} from './storage'
import {Notice} from './ui'
import {contexts,types,fields,languages,preview,englishPaper,type Teaching} from './preferences'
import './courses.css'

type Catalog={active:string;courses:{id:string;name:string;writable:number}[]}
type Practice={choiceCount?:number;applicationCount?:number;difficulty?:string}
type Overrides={teaching?:Teaching;speed?:string;notes?:string;practice?:Practice;chapterExam?:{choiceCount:number;applicationCount:number}}
export type Context={
  agent:{provider:null|"codex"|"dsh"};courseId:string;name:string;writable:boolean;speed:string;source:string;status:string
  state:null|{activeUnit:string;section:string;nextAction:string;revision:number}
  preferences:{revision:number;overrides:Overrides}
  routePreview?:string;unitPreview?:string;routeDigest:string|null;sizes:Record<string,number>;practiceHints:string[]
}
const modes:Record<string,string>={low:'低档',medium:'中档',high:'高档',express:'极速',auto:'自动档'}
const api=<T,>(action:string,params:object={})=>local<T>('courses',{action,...params})
export async function savePreferences(c:Context,overrides:Overrides){
  const args={courseId:c.courseId,requestId:crypto.randomUUID(),expectedRevision:c.preferences.revision,overrides}
  type Receipt={saved:boolean;confirmation:string;differences:{rule:string;proposed:string}[]}
  let r=await api<Receipt>('set_preferences',args)
  if(!r.saved){
    const text=r.differences.map(x=>'课程规则：'+x.rule+'\n新偏好：'+x.proposed).join('\n\n')
    if(!window.confirm(text+'\n\n仅对今后的教学采用新偏好？课程规则原文保持不变。'))return false
    r=await api<Receipt>('set_preferences',{...args,confirmedRulesDigest:r.confirmation})
  }
  if(!r.saved)throw Error('课程规则有变，请刷新后核对。')
  const current=await api<Context>('get_course_context',{courseId:c.courseId})
  if(current.preferences.revision!==c.preferences.revision+1)throw Error('偏好又有更新，请刷新后核对。')
  return true
}

function TeachingFields({value,change}:{value:Teaching;change:(value:Teaching)=>void}){
  function scope<K extends 'contexts'|'types'>(key:K,labels:Record<string,string>){
    const choices=Object.keys(labels)
    const selected:string[]=value[key]??choices
    return <div className="scope"><strong>{key==='contexts'?'适用场景':'适用题型'}</strong>
      <div className="actions wrap">{choices.map(k=><label key={k}><input type="checkbox" checked={selected.includes(k)}
        disabled={selected.length===1 && selected.includes(k)} onChange={e=>{
          const next=e.target.checked?[...selected,k]:selected.filter(x=>x!==k)
          change({...value,[key]:next.length===choices.length?undefined:next})
        }}/>{labels[k]}</label>)}</div></div>
  }
  return <>
    <div className="section-head wrap"><strong>语言与出题</strong>
      <button className="btn small" onClick={()=>change({...value,...englishPaper})}>中文讲解 · 英文试题</button></div>
    <div className="fields language-fields">{(Object.keys(fields) as (keyof typeof fields)[]).map(k=><label className="field" key={k}>{fields[k]}
      <select aria-label={fields[k]} value={value[k]??''} onChange={e=>change({...value,[k]:e.target.value||undefined})}>
      <option value="">沿用课程规则</option>{Object.entries(languages).map(([v,n])=><option value={v} key={v}>{n}</option>)}</select></label>)}</div>
    <label><input type="checkbox" checked={!!value.englishCues} onChange={e=>change({...value,englishCues:e.target.checked})}/> 穿插英文问法与关键词</label>
    <details className="scope-picker"><summary>适用范围 · {value.contexts?value.contexts.length+' 个场景':'全部场景'} / {value.types?value.types.length+' 种题型':'全部题型'}</summary>
      {scope('contexts',contexts)}
      {scope('types',types)}
    </details>
    <label className="field">资料优先级<input maxLength={300} placeholder="例如：老师课件 > 往年卷 > 教材" value={value.sources??''} onChange={e=>change({...value,sources:e.target.value||undefined})}/></label>
  </>
}

export function CoursesPage({register=false,editRoute=false}:{register?:boolean;editRoute?:boolean}){
  const [catalog,setCatalog]=useState<Catalog>()
  const [ctx,setCtx]=useState<Context>()
  const [editing,setEditing]=useState(false)
  const [prefs,setPrefs]=useState<Overrides>({})
  const [route,setRoute]=useState('')
  const [savedRoute,setSavedRoute]=useState('')
  const [legacy,setLegacy]=useState('')
  const [error,setError]=useState('')
  const [busy,setBusy]=useState(false)
  const [notice,setNotice]=useState('')
  const [add,setAdd]=useState(register)
  const [provider,setProvider]=useState('dsh')
  const choice=<div className="flow">
    <label className="field">课堂智能体<select value={provider} onChange={e=>setProvider(e.target.value)}>
      <option value="codex">Codex</option><option value="dsh">DSH（推荐）</option></select></label>
    <small>每门课只能绑定一次。Codex 使用 ChatGPT 订阅额度，DSH 按量扣除账户余额。按需连接，绑定不会发起调用或授权读取答卷、文件和账户。</small>
  </div>
  const [notes,setNotes]=useState('')
  const [rules,setRules]=useState('')
  const [version,setVersion]=useState('')
  const [writable,setWritable]=useState(false)
  async function run(task:()=>Promise<void>){
    setError('');setNotice('');setBusy(true)
    try{await task()}catch(e){setError((e as Error).message)}finally{setBusy(false)}
  }
  async function refresh(){
    const list=await api<Catalog>('list_courses')
    setCatalog(list)
    if(!list.active)return
    const c=await api<Context>('get_course_context',{courseId:list.active})
    async function read(document:string){
      let offset:number|null=0,text=''
      while(offset!==null && text.length<c.sizes[document]){
        const chunk:{text:string;next:number|null}=await api('get_course_context',{courseId:list.active,document,offset})
        text+=chunk.text;offset=chunk.next
      }
      return text
    }
    const [routeText,old]=await Promise.all([read('route'),!c.state && c.sizes.legacy?read('legacy'):Promise.resolve('')])
    setRules(await read('rules'))
    setCtx(c);setPrefs(c.preferences.overrides);setVersion(String(Math.max(0,c.preferences.revision-1)))
    setRoute(routeText);setSavedRoute(routeText);setLegacy(old)
  }
  useEffect(()=>{void run(refresh);setEditing(editRoute)},[])
  async function select(courseId:string){
    await api('select',{courseId})
    history.replaceState(null,'','/#courses')
    location.reload()
  }
  function setPractice(update:Practice){
    setPrefs({...prefs,practice:{...prefs.practice,...update}})
  }
  return <>
    <div className="page-title"><div><h1>我的课程</h1><p>按课程接续教学。切换课程时，题库与答卷也会切换。</p></div>
      <button className="btn primary" disabled={busy} onClick={()=>setAdd(!add)}><Plus size={16}/>{add?'取消注册':'注册课程'}</button></div>
    <div className="course-notice" aria-live="polite"><Notice kind="error" message={error}/><Notice message={notice}/></div>
    {add && <form className="card flow" onSubmit={e=>{
      e.preventDefault()
      const fields=new FormData(e.currentTarget)
      void run(async()=>{
        const {id}=await api<{id:string}>('register',{name:fields.get('name'),path:fields.get('path'),writable,provider})
        if(!notes.trim())return select(id)
        await api('select',{courseId:id})
        try{
          if(!writable)window.alert('已注册为只读课程。特殊要求未保存，可在对话中临时说明。')
          else{
            const c=await api<Context>('get_course_context',{courseId:id})
            const old=c.preferences.overrides
            const allow=!old.notes || old.notes===notes || window.confirm('已有教学要求：\n'+old.notes+'\n\n确认用注册时填写的要求替换？')
            if(!allow || !await savePreferences(c,{...old,notes}))window.alert('已注册课程，未修改原有偏好。')
          }
        }catch(e){window.alert('注册成功，偏好保存状态请在课程页核对。'+(e as Error).message)}
        history.replaceState(null,'','/#courses')
        location.reload()
      })
    }}>
      <div className="fields"><label className="field">课程名称<input name="name" required maxLength={80}/></label>
        <label className="field">课程目录<input name="path" placeholder="已有课程文件夹的绝对路径" required/></label></div>
      <label className="field">这门课有什么特殊要求？（选填）<textarea maxLength={2000} rows={3} value={notes} onChange={e=>setNotes(e.target.value)}
        placeholder="例如：用中文讲解，题干与选项用英文，重要术语给出中英对照。"/></label>
      <small>{notes.length}/2000 · {writable?'注册后保存到本课偏好，之后仍可修改。':'只读时不会保存要求。可在 AI 对话中临时说明。'}</small>
      <p className="muted">只注册你信任的本机目录。工作台和 MCP 可读取当前课程规则、交接、进度和旧练习标题。原课件保持只读。</p>
      <label><input type="checkbox" checked={writable} onChange={e=>setWritable(e.target.checked)}/> 允许工作台和 MCP 写入本课程 .review/ 教学记录</label>
      {choice}<div><button className="btn primary" disabled={busy}>注册并切换</button></div>
    </form>}
    <div className="course-layout">
      <section className="card flow"><h2>课程列表</h2>
        {catalog && [...catalog.courses,{id:'',name:'原工作台',writable:0}].map(c=>
          <button key={c.id} className={'btn course-row '+(c.id===catalog.active?'primary':'')} disabled={busy || c.id===catalog.active} onClick={()=>void run(()=>select(c.id))}>
            <BookOpen size={16}/><span>{c.name}</span>{c.id===catalog.active?<Check size={16}/>:<ArrowRight size={16}/>}
          </button>)}
        <p className="meta">原工作台保留未归入课程的本机记录。</p>
      </section>
      {ctx?<div className="flow">
        <section className="card flow">
          <div className="section-head"><h2>{ctx.name}</h2><span>{ctx.status} · {ctx.writable?'可保存':'只读'}</span></div>
          {ctx.agent.provider?<p>课堂智能体 · {ctx.agent.provider==='codex'?'Codex':'DSH'}（已固定，课堂按需连接）</p>:
            <details key={ctx.courseId}><summary>启用 AI 课堂 · 尚未绑定</summary>{choice}
              <button className="btn" disabled={busy} onClick={()=>run(async()=>{
                if(!window.confirm('确认将「'+ctx.name+'」永久绑定到 '+provider+'？'))return
                await api('bind_agent',{courseId:ctx.courseId,provider})
                await refresh()
              })}>确认绑定</button></details>}
          <p className="meta">{modes[ctx.speed]} · {ctx.source} · 教学版本 {ctx.state?.revision??0}</p>
          {ctx.state?<><strong>{ctx.state.activeUnit}　{ctx.state.section}</strong><p>下一步　{ctx.state.nextAction}</p></>:<p>暂无已确认的教学停点。{legacy?'请先核对旧交接。':'已有路线可直接沿用，新课请先确认路线。'}</p>}
          {ctx.unitPreview && <details><summary>本章记录节选</summary><pre className="course-text">{ctx.unitPreview}</pre></details>}
          {legacy && <details><summary>人工交接 · 待确认</summary><pre className="course-text">{legacy}</pre></details>}
          {ctx.practiceHints.length>0 && <p>旧练习线索（不代表已作答）　{ctx.practiceHints.join('、')}。请在对话中确认继续位置。</p>}
          <div className="actions wrap">
            <button className="btn" onClick={()=>void run(refresh)} disabled={busy}>刷新进度</button>
            <button className="btn" disabled={busy} onClick={()=>void run(async()=>{
              await api('permission',{courseId:ctx.courseId,writable:!ctx.writable})
              setEditing(false);await refresh()
            })}>{ctx.writable?'改为只读':'允许工作台和 MCP 保存进度'}</button>
            <button className="btn" onClick={()=>void run(async()=>{
              await navigator.clipboard.writeText('请用 ReviewLoop 接续课程「'+ctx.name+'」，courseId='+ctx.courseId+'。先核对当前课程、规则、偏好、路线与最新停点。')
              setNotice('已复制接续提示词。')
            })}>复制接续提示词</button>
          </div>
        </section>
        <section className="card flow">
          <div className="section-head"><h2>复习路线</h2>{ctx.writable && <button className="btn" onClick={()=>{setRoute(savedRoute);setEditing(!editing)}}>{editing?'取消编辑':'编辑路线'}</button>}</div>
          {!ctx.writable && <p className="meta">当前只读。需要保存路线时，请先在上方允许保存进度。</p>}{editing && ctx.writable?<><label className="field">确认后的路线<span className="meta">每行一个单元或知识点，例如「ch-01 基础」「@知识点 ch-01 循环队列 | 讲义第 8 页 | 取模」。章节记录用 @已讲 循环队列 和 @完成单元。</span><textarea rows={6} value={route} onChange={e=>setRoute(e.target.value)}/></label>
            <div><button className="btn primary" disabled={!route.trim()||busy} onClick={()=>void run(async()=>{
              await api('confirm_route',{courseId:ctx.courseId,requestId:crypto.randomUUID(),confirmed:true,route,expectedDigest:ctx.routeDigest})
              setEditing(false);await refresh();setNotice('已确认并保存路线。')
            })}>确认并保存路线</button></div></>:<pre className="course-text">{route||'未单独保存路线。已有停点仍可接续。'}</pre>}
        </section>
        <section className="card flow"><div className="section-head wrap"><h2>课程偏好</h2><small>版本 {ctx.preferences.revision}</small></div>
          <p className="meta">只影响今后生成的内容，已有试卷和草稿保持原样。{!ctx.writable && '当前只读，无法保存长期要求。'}</p>
          <details><summary>怎样通过 AI 修改？</summary><p>说「以后这门课都用英文出题」可更新长期偏好。说「这一次用英文」仅影响本轮。保存后可在这里刷新进度并核对版本。</p></details>
          {rules && <details><summary>核对课程规则原文</summary><pre className="course-text">{rules}</pre></details>}
          <fieldset className="course-fields flow" disabled={!ctx.writable||busy}>
            <div className="fields"><label className="field">教学速度<select value={prefs.speed??''} onChange={e=>setPrefs({...prefs,speed:e.target.value||undefined})}>
              <option value="">沿用课程规则</option>{Object.entries(modes).map(([v,n])=><option value={v} key={v}>{n}</option>)}</select></label>
              <label className="field">练习难度<select value={prefs.practice?.difficulty??''} onChange={e=>setPractice({difficulty:e.target.value||undefined})}>
                <option value="">沿用课程规则</option><option value="easy">基础</option><option value="normal">常规</option><option value="hard">提高</option></select></label></div>
            <div className="fields">{(['choiceCount','applicationCount'] as const).map(k=><label key={k} className="field">{k==='choiceCount'?'选择题数':'大题数'}
              <input type="number" min={0} max={100} placeholder="沿用课程规则" value={prefs.practice?.[k]??''} onChange={e=>setPractice({[k]:e.target.value===''?undefined:Number(e.target.value)})}/></label>)}</div>
            <label><input type="checkbox" checked={!!prefs.chapterExam} onChange={e=>setPrefs({...prefs,chapterExam:e.target.checked?{choiceCount:10,applicationCount:5}:undefined})}/> 自定义章测题量（默认 10 道选择、5 道大题）</label>
            {prefs.chapterExam && <div className="fields">{(['choiceCount','applicationCount'] as const).map(k=>
              <label key={k} className="field">{k==='choiceCount'?'章测选择题数':'章测大题数'}
                <input type="number" min={0} max={100} value={prefs.chapterExam![k]} onChange={e=>setPrefs({...prefs,chapterExam:{...prefs.chapterExam!,[k]:Number(e.target.value)}})}/>
              </label>)}</div>}
            <TeachingFields value={prefs.teaching??{}} change={teaching=>setPrefs({...prefs,teaching})}/>
            <label className="field">教学要求<textarea aria-label="教学要求" maxLength={2000} rows={3} value={prefs.notes??''} onChange={e=>setPrefs({...prefs,notes:e.target.value||undefined})}/></label>
            <div className="pref-preview"><strong>生效预览</strong>
              <ul>{preview(prefs.teaching).map((line,i)=><li key={i}>{line}</li>)}</ul>
              <p>{prefs.speed?modes[prefs.speed]:'沿用课程速度'} · 章测 {prefs.chapterExam?.choiceCount??10} 道选择、{prefs.chapterExam?.applicationCount??5} 道大题</p>
              {prefs.notes && <pre className="course-text">{prefs.notes}</pre>}</div>
            {ctx.preferences.revision>0 && <div className="actions wrap">
              <label>历史版本（0 – {ctx.preferences.revision-1}）<input type="number" min={0} max={ctx.preferences.revision-1}
                value={version} onChange={e=>setVersion(e.target.value)}/></label>
              <button className="btn" disabled={!version} onClick={()=>void run(async()=>{
                const old=await api<{overrides:Overrides}>('get_course_context',{courseId:ctx.courseId,preferenceRevision:Number(version)})
                setPrefs({teaching:{},...old.overrides});setNotice('已载入历史偏好，核对后保存才生效。')
              })}>载入历史偏好</button></div>}
            <div className="actions wrap"><button className="btn primary" onClick={()=>void run(async()=>{
              if(!await savePreferences(ctx,prefs))return
              await refresh();setNotice('已保存课程偏好。')
            })}>保存课程偏好</button><button className="btn" onClick={()=>setPrefs(ctx.preferences.overrides)}>放弃修改</button></div>
          </fieldset>
        </section>
      </div>:<section className="card flow"><h2>选择一门课程</h2><p>注册已有项目后，这里会显示路线、教学停点和课程偏好。</p></section>}
    </div>
  </>
}

