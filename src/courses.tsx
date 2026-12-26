import {useEffect,useState} from 'react'
import {BookOpen, Plus, Check, ArrowRight} from 'lucide-react'
import {local} from './storage'
import {Notice} from './ui'
import './courses.css'

type Catalog={active:string;courses:{id:string;name:string;writable:number}[]}
type Practice={choiceCount?:number;applicationCount?:number;difficulty?:string}
type Overrides={speed?:string;notes?:string;practice?:Practice;chapterExam?:{choiceCount:number;applicationCount:number}}
type Context={
  courseId:string;name:string;writable:boolean;speed:string;source:string;status:string
  state:null|{activeUnit:string;section:string;nextAction:string;revision:number}
  preferences:{revision:number;overrides:Overrides}
  unitPreview?:string;routeDigest:string|null;sizes:Record<string,number>;practiceHints:string[]
}
const modes:Record<string,string>={low:'低档',medium:'中档',high:'高档',express:'极速',auto:'自动档'}
const api=<T,>(action:string,params:object={})=>local<T>('courses',{action,...params})
export function CoursesPage(){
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
  const [add,setAdd]=useState(false)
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
    setCtx(c);setPrefs(c.preferences.overrides)
    setRoute(routeText);setSavedRoute(routeText);setLegacy(old)
  }
  useEffect(()=>{void run(refresh)},[])
  async function select(courseId:string){
    await api('select',{courseId})
    location.reload()
  }
  function setPractice(update:Practice){
    setPrefs({...prefs,practice:{...prefs.practice,...update}})
  }
  return <>
    <div className="page-title"><div><h1>我的课程</h1><p>按课程接续教学。切换课程时，题库与答卷也会切换。</p></div>
      <button className="btn primary" onClick={()=>setAdd(!add)}><Plus size={16}/>注册课程</button></div>
    <Notice kind="error" message={error}/><Notice message={notice}/>
    {add && <form className="card flow" onSubmit={e=>{
      e.preventDefault()
      const fields=new FormData(e.currentTarget)
      void run(async()=>{
        const {id}=await api<{id:string}>('register',{name:fields.get('name'),path:fields.get('path'),writable})
        await select(id)
      })
    }}>
      <div className="fields"><label className="field">课程名称<input name="name" required maxLength={80}/></label>
        <label className="field">课程目录<input name="path" placeholder="已有课程文件夹的绝对路径" required/></label></div>
      <p className="muted">只注册你信任的本机目录。工作台和 MCP 可读取当前课程规则、交接、进度和旧练习标题。原课件保持只读。</p>
      <label><input type="checkbox" checked={writable} onChange={e=>setWritable(e.target.checked)}/> 允许工作台和 MCP 写入本课程 .review/ 教学记录</label>
      <div><button className="btn primary" disabled={busy}>注册并切换</button></div>
    </form>}
    <div className="course-layout">
      <section className="card flow"><h2>课程列表</h2>
        {catalog && [...catalog.courses,{id:'',name:'原工作台',writable:0}].map(c=>
          <button key={c.id} className={'btn course-row '+(c.id===catalog.active?'primary':'')} disabled={busy || c.id===catalog.active} onClick={()=>void run(()=>select(c.id))}>
            <BookOpen size={16}/><span>{c.name}</span>{c.id===catalog.active?<Check size={16}/>:<ArrowRight size={16}/>}
          </button>)}
        <p className="meta">原工作台保留 v0.1.0 的本机记录。</p>
      </section>
      {ctx?<div className="flow">
        <section className="card flow">
          <div className="section-head"><h2>{ctx.name}</h2><span>{ctx.status} · {ctx.writable?'可保存':'只读'}</span></div>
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
          {editing?<><label className="field">确认后的路线<span className="meta">每行一个单元或知识点，例如「ch-01 基础」「@知识点 ch-01 循环队列 | 讲义第 8 页 | 取模」。章节记录用 @已讲 循环队列 和 @完成单元。</span><textarea rows={6} value={route} onChange={e=>setRoute(e.target.value)}/></label>
            <div><button className="btn primary" disabled={!route.trim()||busy} onClick={()=>void run(async()=>{
              await api('confirm_route',{courseId:ctx.courseId,requestId:crypto.randomUUID(),confirmed:true,route,expectedDigest:ctx.routeDigest})
              setEditing(false);await refresh();setNotice('已确认并保存路线。')
            })}>确认并保存路线</button></div></>:<pre className="course-text">{route||'未单独保存路线。已有停点仍可接续。'}</pre>}
        </section>
        <section className="card flow"><h2>课程偏好</h2>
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
            <label className="field">教学要求<textarea rows={2} value={prefs.notes??''} onChange={e=>setPrefs({...prefs,notes:e.target.value||undefined})}/></label>
            <div><button className="btn primary" onClick={()=>void run(async()=>{
              await api('set_preferences',{courseId:ctx.courseId,requestId:crypto.randomUUID(),expectedRevision:ctx.preferences.revision,overrides:prefs})
              await refresh();setNotice('已保存课程偏好。')
            })}>保存课程偏好</button></div>
          </fieldset>
        </section>
      </div>:<section className="card flow"><h2>选择一门课程</h2><p>注册已有项目后，这里会显示路线、教学停点和课程偏好。</p></section>}
    </div>
  </>
}

