import {LessonShelf} from './classroom'
import {useState} from 'react'
import {BookOpen,Play,History} from 'lucide-react'
import {useApp} from './context'
import {Badge,Empty,Markdown,QuestionBody} from './ui'
import {formatDate,maxScore,snapshotOf} from './model'
import {courseName} from './storage'

export function LearningPage(){
  const {state,go}=useApp()
  const [topic,setTopic]=useState('')
  const [unit,setUnit]=useState('')
  const exams=(state.issuedExams??[]).filter(e=>!e.lesson)
  const events=state.practiceEvents??[]
  const units=[...new Set([...exams,...events].map(e=>e.unit))].sort()
  const selected=events.filter(e=>(!unit||e.unit===unit) && (!topic||e.question.tags.includes(topic))).reverse()
  const pending=state.attempts.filter(a=>!a.submittedAt && !exams.some(e=>e.id===a.examId))
  return <>
    <div className="page-title"><div><h1>课堂练习与记录</h1><p>{courseName||'原工作台'} · 已提交的聊天练习与章末大测</p></div>
      <button className="btn" onClick={()=>go('courses')}><BookOpen size={16}/>我的课程</button></div>
    {courseName && <LessonShelf/>}
    <div className="actions wrap"><button className="btn" onClick={()=>go('library')}>随堂练习与模拟考试</button>
      <button className="btn" onClick={()=>go('results')}>答卷历史</button></div>
    <section className="card flow">
      <div className="section-head"><h2>章末大测</h2><span className="meta">整卷交卷后统一批改</span></div>
      {!exams.length && <Empty title="暂无章测" text="在我的课程中切换到目标课程，再向已连接的 Codex 说「开始本章大测」。"/>}
      <div className="paper-list">{[...exams].reverse().map(e=>{
        const p=state.papers.find(x=>x.id===e.id)!
        const a=state.attempts.find(x=>x.examId===e.id)
        const done=!!a?.submittedAt
        const status=done?(state.grades.some(g=>g.attemptId===a?.id)?'已批改':'已交卷'):a?'进行中':'待开考'
        return <div className="paper-row" key={e.id}>
          <div className="paper-description"><div className="paper-heading"><strong>{p.title}</strong><Badge>{status}</Badge></div>
            <div className="meta">{e.unit} · {p.questions.length} 题 · {maxScore(snapshotOf(state,p))} 分 · {formatDate(e.issuedAt)}</div>
          </div>
          <button className={'btn '+(done?'':'primary')} onClick={()=>go(a?(done?'results/':'attempt/')+a.id:'library/'+p.subjectId+'?paper='+p.id)}>
            {done?<History size={16}/>:<Play size={16}/>}{done?'查看答卷':a?'继续考试':'开始考试'}
          </button>
        </div>
      })}</div>
      {pending.length>0 && <><h2>其他未交卷</h2>{pending.map(a=><button key={a.id} className="btn" onClick={()=>go('attempt/'+a.id)}>继续作答 · {a.snapshot.exam.title}</button>)}</>}
    </section>
    <section className="card flow">
      <div className="section-head"><div><h2>聊天练习</h2><p className="meta">仅展示实际作答记录，次数不代表掌握程度。</p></div><Badge>{selected.length} 次</Badge></div>
      <div className="fields two">
        <label className="field">教学章节<select value={unit} onChange={e=>setUnit(e.target.value)}><option value="">全部章节</option>{units.map(u=><option key={u}>{u}</option>)}</select></label>
        <label className="field">知识点<select value={topic} onChange={e=>setTopic(e.target.value)}><option value="">全部知识点</option>{[...new Set(events.flatMap(e=>e.question.tags))].map(t=><option key={t}>{t}</option>)}</select></label>
      </div>
      {!selected.length && <p className="muted">没有符合条件的作答。</p>}
      {selected.map(e=><details key={e.id} className="part flow">
        <summary>{e.unit} · {e.topic}　{formatDate(e.recordedAt)}</summary>
        <QuestionBody q={e.question}/>
        {e.question.options.map(o=><Markdown key={o.id} text={o.id+'　'+o.text}/>)}
        {e.question.parts.map(p=><Markdown key={p.id} text={p.id+'　'+p.prompt}/>)}
        <strong>我的作答</strong><pre className="course-text">{e.response}</pre>
      </details>)}
    </section>
  </>
}
