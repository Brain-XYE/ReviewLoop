import {useEffect,useState} from 'react'
import {local} from './storage'
import './planner.css'

type Course={id:string,date:string,priority:number,goal:number,history:string,scope:string}
type Plan={today:string,revision:number,left:number,config:{spent:number,day:string,minutes:number,sprint:boolean,courses:Course[]},
  groups:{id:string,name:string,notes:string[],days?:number,sprint?:boolean,recent?:number,pace?:number,timed?:number,
    stats:{name:string,count:number,total:number,points:number}[]}[],
  rows:{id:string,title:string,why:string,time:number,take:number,whole:boolean}[]}

export function Planner(){
  const [plan,set]=useState<Plan>(),[error,fail]=useState(''),[busy,wait]=useState(false)
  async function load(body={}){
    wait(true)
    try{set(await local<Plan>('planner',body));fail('')}
    catch(e){fail((e as Error).message)}
    finally{wait(false)}
  }
  useEffect(()=>{void load()},[])
  if(!plan)return <section className="rlplan">{error?<div role="alert">{error} <button className="btn" disabled={busy} onClick={()=>void load()}>重新读取</button></div>:<p role="status">正在计算计划…</p>}</section>
  const {config,rows,groups}=plan
  const active=rows.filter(t=>t.take),later=rows.filter(t=>!t.take)
  function render(t:Plan['rows'][number],i:number){
    return <article key={i}>
      <strong>{t.take?t.take+' 分钟':'暂缓'}</strong>
      <div><b>{groups.find(g=>g.id===t.id)?.name} · {t.title}</b>
      <small>{t.why}</small>
      {t.take<t.time&&<small>{t.take?'压缩，剩余 '+(t.time-t.take)+' 分钟另排':(t.whole?'整段时间不足':'今日余量不足')+'，需 '+t.time+' 分钟'}</small>}</div>
    </article>
  }
  return <div className="rlplan">
    <header><div><small>{plan.today} · 本地日期</small><h2>今日复习计划</h2></div>
    <b>已用 {config.spent} · 待学 {Math.max(0,config.minutes-config.spent)-plan.left} · 余量 {plan.left} 分钟</b></header>
    {!groups.length?<p>请先到 <a href="#courses">我的课程</a> 登记课程。设置考试日期和每日可用时间后，这里会显示各科的复习顺序与用时。</p>:
    <form key={plan.today+plan.revision+':'+groups.length} onSubmit={e=>{
      e.preventDefault()
      const data=new FormData(e.currentTarget)
      const read=(name:string)=>String(data.get(name)??'')
      void load({revision:plan.revision,config:{spent:+read('spent'),day:plan.today,minutes:+read('minutes'),sprint:data.has('sprint'),
        courses:config.courses.map(({id})=>({id,date:read(id+'date'),goal:+read(id+'goal'),
          priority:+read(id+'priority'),history:read(id+'history'),scope:read(id+'scope')}))}})
    }}>
      <header><label>每日可用分钟 <input name="minutes" type="number" required min={0} max={1440} defaultValue={config.minutes}/></label>
      <label>今日已用分钟 <input name="spent" type="number" required min={0} max={1440} defaultValue={config.spent}/></label>
      <label><input type="checkbox" name="sprint" defaultChecked={config.sprint}/> 全部提前冲刺</label>
      <button className="btn primary" disabled={busy}>{busy?'正在重排…':'保存并重排'}</button></header>
      <small>考前 3 天自动冲刺。答题、改分或时间变化后重新排程。今日已用手动填写，次日重排自动清零。</small>
      {error&&<p role="alert">{error}</p>}
      {config.courses.map((c,i)=>{
        const g=groups[i]
        return <details key={c.id} open={!c.date||undefined}>
          <summary>{g.name} · {g.days===undefined?'设置考试':g.days<0?'已过期':(g.days?'距考试 '+g.days+' 天':'今天考试')+(g.sprint?' · 冲刺':'')} · {rows.filter(t=>t.id===c.id).reduce((s,t)=>s+t.take,0)} 分钟</summary>
          <header>
            <label>考试日期 <input type="date" name={c.id+'date'} defaultValue={c.date}/></label>
            <label>目标 % <input type="number" required name={c.id+'goal'} min={1} max={100} defaultValue={c.goal}/></label>
            <label>优先级 1–5 <input type="number" required name={c.id+'priority'} min={1} max={5} defaultValue={c.priority}/></label>
          </header>
          <label>新增考点或教师指定重点，每行一个<textarea name={c.id+'scope'} defaultValue={c.scope}/></label>
          <label>历年试卷，每行填 年份|考点|分值，同年合计，名称与课程标签一致<textarea name={c.id+'history'} placeholder="2025|二叉树|12" defaultValue={c.history}/></label>
          <small>最近实答得分率 {g.recent==null?'暂无':g.recent+'%'} · {g.timed?'近 '+g.timed+' 卷估时 '+g.pace+' 分钟':'无计时，模拟默认 45 分钟'}</small>
          {g.stats.map(h=><div key={h.name}>{h.name} · 出现 {h.count}/{h.total} 年 · 年均 {h.points} 分</div>)}
        </details>
      })}
    </form>}
    {groups.map(g=>g.notes.map((note,i)=><small key={g.id+i}>{g.name} · {note}</small>))}
    <h3>建议顺序</h3>
    {active.length?active.map(render):<p>暂无可安排任务</p>}
    {!!later.length&&<details><summary>暂缓 {later.length} 项 · 查看原因</summary>{later.map(render)}</details>}
  </div>
}
