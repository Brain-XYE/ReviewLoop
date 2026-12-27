import {useEffect,useState} from 'react'
import {local} from './storage'

type Row={id:string;time:string;kind:string;state:string;ms?:number;model?:string;input?:number;cache?:number;output?:number;total?:number;cost?:number;peak?:boolean}
type Report={provider:string;rows:Row[];reused:number;limits:{single:number;daily:number}}
const actions:Record<string,string>={analyze:'资料分析',start:'开始学习',ask:'提问',next:'下一节',practice:'随堂练习',grade:'批改',exam:'章测',retest:'补测',summary:'总结',simple:'简化',again:'重讲',example:'例题',remedy:'补讲'}
const states:Record<string,string>={running:'进行中',failed:'失败',done:'完成',unknown:'中断',timeout:'超时',stopped:'停止'}
const money=(n?:number)=>n===undefined?'未知':'¥'+(n/1e8).toFixed(8)
const seconds=(n?:number)=>n===undefined?'未知':(n/1000).toFixed(2)+' 秒'
export function Usage(){
  const [course,setCourse]=useState({id:'',name:''})
  const [data,set]=useState<Report>(),[date,filter]=useState(''),[limit,page]=useState(20)
  const [message,say]=useState(''),[busy,lock]=useState(false)
  async function load(limits?:Report['limits']){
    lock(true)
    try{
      const list=await local<{active:string;courses:{id:string;name:string}[]}>('courses',{action:'list_courses'})
      const c=list.courses.find(x=>x.id===list.active)
      if(!c){say('登记课程并绑定智能体后即可查看。');return}
      if(limits&&course.id!==c.id)throw Error('课程已切换，请刷新。')
      setCourse(c)
      const status=await local<{provider:string}>('courses',{courseId:c.id,action:'agent_status'})
      if(!status.provider){set(undefined);say('本课尚未绑定智能体。');return}
      set(await local<Report>('teach',{courseId:c.id,action:limits?'limits':'usage',...limits}))
      say(limits?'已保存本课提醒':'')
    }catch(e){say((e as Error).message)}finally{lock(false)}
  }
  useEffect(()=>{void load()},[])
  const rows=data?.rows.filter(r=>r.time.startsWith(date))??[]
  const sum=(k:'input'|'output'|'cache'|'cost'|'ms'|'total')=>rows.reduce((n,r)=>n+(r[k]??0),0)
  const timed=rows.filter(r=>r.ms!==undefined).length
  const dsh=data?.provider==='dsh'
  const missing=rows.filter(r=>r.total===undefined).length
  return <section className="card flow" style={{minWidth:0,overflowWrap:'anywhere'}} aria-label="用量与费用">
    <div className="section-head wrap"><h2>用量与费用</h2><button className="btn" disabled={busy} onClick={()=>void load()}>刷新统计</button></div>
    {message&&<p role="status">{message}</p>}
    {data&&<>
      <div className="actions wrap"><strong>{course.name} · {dsh?'DSH':'Codex'}</strong><a href="#courses">切换课程</a>
        <label>请求日期 <input type="date" value={date} onChange={e=>{filter(e.target.value);page(20)}}/></label>
        <button className="btn" onClick={()=>{filter('');page(20)}}>全部日期</button></div>
      <strong>{rows.length} 次课堂请求 · {rows.length&&missing===rows.length?'用量未知':sum('total').toLocaleString()+' tokens'} · 平均响应 {seconds(timed?sum('ms')/timed:undefined)}</strong>
      <div>已知未缓存输入 {sum('input')} · 缓存读取 {sum('cache')} · 输出 {sum('output')} · 用量未知 {missing} 次</div>
      <div>{dsh?'已知估算 '+money(rows.length&&!rows.some(r=>r.cost!==undefined)?undefined:sum('cost'))+' · 费用未知 '+rows.filter(r=>r.cost===undefined).length+' 次':'订阅 · 额度扣减未知'} · 实际账单未知</div>
      <small>按北京时间发起日，仅计本课网页请求，含失败和停止。全期本地复用 {data.reused} 次已排除。外部对话不计入。</small>
      {dsh&&<details><summary>DSH 费用提醒与估算依据</summary>
        <p>每百万 tokens 按 Flash 未缓存输入、缓存、输出分别计 1、0.02、4 元。周一至周五 9–12 时、14–18 时翻倍，未扣除法定节假日例外。按请求开始时估算，费率基准为 2026-12-27。</p>
        <form className="actions wrap" onSubmit={e=>{e.preventDefault();const f=new FormData(e.currentTarget);void load({single:Number(f.get('single')),daily:Number(f.get('daily'))})}}>
          {(['single','daily'] as const).map(k=><label className="field" key={k}>{k==='single'?'单次':'本课每日'}提醒（元）<input required name={k} type="number" step="0.00000001" min="0" max="100000" defaultValue={data.limits[k]}/></label>)}
          <button className="btn" disabled={busy}>保存提醒</button>
        </form><small>0 关闭。请求结束后按已知估算提醒，仍可继续使用。</small></details>}
      <details><summary>请求明细（{rows.length}）</summary>
        {rows.slice(0,limit).map(r=><article className="lesson-step" key={r.id}>
          <strong>{actions[r.kind]??r.kind} · {states[r.state]??r.state} · {seconds(r.ms)}</strong>
          <div>{r.time} · {r.model??'模型未知'} · {dsh?money(r.cost)+(r.cost===undefined?'':r.peak?' 高峰':' 空闲'):'订阅'}</div>
          <div>未缓存输入 {r.input??'未知'} · 缓存 {r.cache??'未知'} · 输出 {r.output??'未知'}</div><small>{r.id}</small>
        </article>)}
        {rows.length>limit&&<button className="btn" onClick={()=>page(limit+20)}>显示更多</button>}</details>
    </>}
  </section>
}