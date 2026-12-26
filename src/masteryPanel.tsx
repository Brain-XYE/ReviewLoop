import {useEffect,useState} from 'react'
import {useApp} from './context'
import {local} from './storage'
import {formatDate,round} from './model'
import type {Report} from './mastery'
import './mastery.css'

const pct=(v:number|null)=>v===null?'—':v+'%'
export function MasteryPanel({compact=false}){
  const {state,go}=useApp()
  const [data,setData]=useState<Report>()
  const [error,setError]=useState('')
  const [filter,setFilter]=useState('')
  useEffect(()=>{
    let live=true
    local<Report>('mastery').then(r=>{if(live){setData(r);setError('')}}).catch(e=>{if(live)setError(e.message)})
    return ()=>{live=false}
  },[state])
  if(error)return <p>无法读取学情 · {error}</p>
  if(!data)return null
  const d=data
  const priority=d.topics.find(t=>['薄弱','需巩固','待复测'].includes(t.status))
  const metrics=[
    ['教学覆盖率',pct(d.teaching),d.planned?d.completed+' / '+d.planned+' 单元':'未设置计划'],
    ['作答覆盖率',pct(d.coverage),d.answered+' / '+d.total+' 个知识点'],
    ['实际得分率',pct(d.score),round(d.overall.earned)+' / '+round(d.overall.possible)+' 分'],
    ['已掌握',d.mastered+' 项',d.topics.filter(t=>t.losses>1).length+' 项重复失分']
  ]
  return <section className="card flow mastery">
    <div className="section-head"><h2>{compact?'学习概览':'知识点地图'}</h2>{compact?
      <button className="btn" onClick={()=>go('analysis')}>知识点地图 →</button>:<span className="meta">当前学习库全程 · 不受下方筛选影响</span>}</div>
    <div className="mastery-grid">{metrics.map(([label,value,hint])=><div key={label}><span>{label}</span><strong>{value}</strong><small>{hint}</small></div>)}</div>
    {priority&&<div className="priority"><strong>建议先看 · {priority.name}（{priority.status}）</strong><p>{priority.reason}。{priority.action}</p></div>}
    {!compact&&<>
      <p className="meta">只统计已交实答与聊天实答。得分按最新评分，空白题不计。掌握需 {d.min} 道独立异题，至少一道中等或挑战，独立与近期平均得分率均达 85%。超过 {d.days} 天待复测。</p>
      <div className="badges">{d.plan.map(p=><span key={p.id}>{p.done?'✓':'○'} {p.id} {p.title}</span>)}</div>
      {d.total?<><div className="actions"><select aria-label="知识点状态" value={filter} onChange={e=>setFilter(e.target.value)}>
        <option value="">全部状态</option>{[...new Set(d.topics.map(t=>t.status))].map(s=><option key={s}>{s}</option>)}</select></div>
      <div>{d.topics.filter(t=>!filter||t.status===filter).map(t=><details key={JSON.stringify([t.unit,t.name])}>
        <summary><b data-status={t.status}>{t.status}</b> {t.unit}　<strong>{t.name}</strong>　<span className="meta">{t.answers} 次实答 · {t.losses} 次失分</span></summary>
        <p>{t.before.length?t.before.join('、')+' → ':''}{t.name} · {t.reason}</p>
        <p>{t.action}</p><p className="meta">来源　{t.sources.slice(0,3).join('、')||'章节记录'}</p>
        {t.sources.length>3&&<details><summary>其余 {t.sources.length-3} 条来源</summary><p className="meta">{t.sources.slice(3).join('、')}</p></details>}
        {t.evidence.map((r,i)=><p key={i}>{formatDate(r.at)} · {r.ref} · {r.difficulty} · {r.independent?'独立':'未确认独立'} · {Math.round(100*r.ratio)}%</p>)}
      </details>)}</div></>:<p>在「我的课程」编辑路线添加知识点，或导入带标签的试题。</p>}
      {!!d.trend.length&&<details><summary>实答分析 · 章节、题型、错因与历次用时</summary>
        {[d.chapters,d.types].map((list,i)=><p key={i}>{i?'题型':'章节'}　{list.map(x=>x.name+' '+pct(x.rate)+'（'+x.count+' 题）').join('、')}</p>)}
        <p>错因　{d.errors.map(([k,n])=>k+' × '+n).join('、')||'暂无'}</p>
        <p>用时分布　{d.durations.map(x=>x.name+' '+x.count+' 卷'+(x.rate===null?'':' · 得分率 '+pct(x.rate))).join('　')}</p>
        <div className="table-wrap"><table><thead><tr><th>交卷</th><th>试卷</th><th>整卷成绩</th><th>实答得分率</th><th>用时</th></tr></thead><tbody>
          {d.trend.map((x,i)=><tr key={i}><td>{formatDate(x.at)}</td><td>{x.title}</td><td>{round(x.earned)} / {round(x.full)}</td><td><progress max={100} value={x.rate??0}/> {pct(x.rate)}</td><td>{x.ms?Math.ceil(x.ms/1000)+' 秒':'未记录'}</td></tr>)}
        </tbody></table></div></details>}
    </>}
  </section>
}
