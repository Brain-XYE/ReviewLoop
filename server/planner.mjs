import {z} from 'zod'
import {existsSync,lstatSync} from 'node:fs'
import {join} from 'node:path'
import {DatabaseSync} from 'node:sqlite'
import {blankState,latestGrade} from '../.runtime/local.js'
import {requireOk} from './store.mjs'

const number=max=>z.number().int().min(1).max(max)
const schema=z.object({
  spent:z.number().int().min(0).max(1440),day:z.iso.date(),
  minutes:number(1440).or(z.literal(0)), sprint:z.boolean(),
  courses:z.array(z.object({
    id:z.string(),date:z.iso.date().or(z.literal('')),priority:number(5),goal:number(100),
    history:z.string().max(30000),scope:z.string().max(3000)
  }).strict())
}).strict()

// A non-current library must never be initialized or migrated by planning.
function snapshot(data,id){
  const dir=join(data,'libraries',id),file=join(dir,'reviewloop.db')
  for(const p of [join(data,'libraries'),dir,file]){
    if(!existsSync(p)){
      if(p===file)throw Error()
      return blankState()
    }
    if(lstatSync(p).isSymbolicLink())throw Error()
  }
  const db=new DatabaseSync(file,{readOnly:true})
  try{
    const state=JSON.parse(db.prepare('SELECT data FROM workspace').get().data)
    state.attempts=db.prepare('SELECT * FROM submissions UNION ALL SELECT * FROM drafts ORDER BY pos').all().map(r=>JSON.parse(r.data))
    state.grades=db.prepare('SELECT data FROM grades ORDER BY pos').all().map(r=>JSON.parse(r.data))
    return state
  }finally{db.close()}
}

function history(c){
  const topics=new Map(),years=new Set()
  for(const raw of c.history.split('\n')){
    if(!raw.trim())continue
    const [year,name,value,...extra]=raw.split('|').map(s=>s.trim())
    requireOk(/^\d{4}$/.test(year)&&name&&+value>0&&+value<=1000&&!extra.length,'请按 年份|考点|分值 填写历年卷。')
    years.add(year)
    if(!topics.has(name))topics.set(name,new Map())
    const points=topics.get(name)
    requireOk(!points.has(year),'同年同考点请合计分值后录入一次。')
    points.set(year,+value)
  }
  return Array.from(topics,([name,m])=>({name,count:m.size,total:years.size,
    points:Math.round([...m.values()].reduce((a,b)=>a+b,0)*10/years.size)/10}))
    .sort((a,b)=>b.count-a.count||b.points-a.points)
}

const day=86400000
export function schedule(c,state,r,today,force){
  const days=(Date.parse(c.date)-Date.parse(today))/day
  const sprint=force||days<=3
  const stats=history(c), tasks=[],notes=[]
  const recent=r.trend.at(-1)?.rate
  const gap=Math.max(0,c.goal-(recent??c.goal))
  const timed=r.trend.filter(x=>x.ms>0).slice(-5)
  const pace=timed.length?Math.min(90,Math.max(10,Math.ceil(timed.reduce((s,x)=>s+x.ms,0)/60000/timed.length))):45
  function add(title,time,weight,why,whole=false){
    const rank=Math.round((weight+gap*.6)*(1+c.priority*.2)*(1+3/(days+1)))
    tasks.push({id:c.id,title,time,rank,why,whole})
  }
  if(days<0)return {days,stats,tasks,notes:['考试日期已过，整门暂停。']}
  const topics=[...r.topics]
  const extra=new Set(c.scope.split('\n').map(x=>x.trim()).filter(Boolean))
  for(const name of [...extra,...stats.map(s=>s.name)])
    if(!topics.some(t=>t.name===name))topics.push({name,status:'未学习',before:[],losses:0})
  for(const u of r.plan)if(!u.done&&!topics.some(t=>t.unit===u.id))
    topics.push({name:u.title,unit:u.id,status:'未学习',before:[],losses:0})
  const needed=new Set(topics.filter(t=>t.status!=='已掌握').flatMap(t=>t.before))
  for(const name of needed)if(!topics.some(t=>t.name===name))
    topics.push({name,status:'未学习',before:[],losses:0})
  for(const t of topics){
    if(t.status==='已掌握'){
      notes.push(t.name+' 已掌握，下次间隔复测约 '+new Date(Date.parse(t.lastIndependent)+r.days*day).toLocaleDateString('zh-CN'))
      continue
    }
    const h=stats.find(x=>x.name===t.name)
    const weak=t.status==='薄弱',pre=needed.has(t.name),due=t.status==='待复测'
    const time=due?10:weak||t.status==='未学习'?40:t.status==='需巩固'?30:20
    const value=h?(h.count/h.total*25+Math.min(40,h.points*30/time))*(sprint?1.6:1):0
    const weight=20+value+(weak?65:due?55:t.status==='需巩固'?35:0)+Math.min(20,t.losses*5)+(pre?50:0)+(extra.has(t.name)?25:0)
    const action=pre?'补前置':due?'间隔复测':weak?'错因复盘与变式':time===40?'先学后练':'独立练习'
    add(action+' · '+t.name,time,weight,[t.unit,t.status,extra.has(t.name)&&'新增范围',t.losses&&('失分 '+t.losses+' 次'),
      h&&('出现 '+h.count+'/'+h.total+' 年，年均 '+h.points+' 分'),t.before.length&&'先核对 '+t.before.join('、')].filter(Boolean).join(' · '))
  }
  const pending=new Set((state.issuedExams??[]).map(e=>e.id))
  for(const a of state.attempts)if(!a.submittedAt&&!a.snapshot.exam.demo)pending.add(a.examId)
  for(const id of pending){
    const p=state.papers.find(x=>x.id===id)
    if(p&&!p.demo&&!state.attempts.some(a=>a.examId===id&&a.submittedAt))
      add('继续测试 · '+p.title,p.minutes||pace,105,'已有待交卷，预留整段时间',true)
  }
  const variants=new Map()
  for(const e of state.issuedExams??[])if(e.sourceWrong){
    const w=e.sourceWrong
    if(latestGrade(state,w.attemptId)?.gradingId===w.gradingId)variants.set(JSON.stringify([w.attemptId,w.questionId]),e)
  }
  for(const e of variants.values()){
    const a=state.attempts.find(x=>x.examId===e.id)
    const g=a&&latestGrade(state,a.id)
    if(g&&e.sourceWrong.stage==='practice'&&g.results[0].score===a.snapshot.exam.questions[0].points&&Date.now()-Date.parse(g.importedAt)>=day)
      add('延迟复测 · '+e.sourceWrong.questionId,10,98,'变式满分已满 24 小时')
  }
  if(sprint){
    add('限时模拟与答题策略',pace,42,'先易后难，预留检查时间',true)
    add('最终查漏',10,days<=1?94:35,'闭卷回忆公式、易错条件和关键步骤')
  }
  if(!tasks.length&&!topics.length)add('核对范围与摸底',15,20,'暂无考点或路线')
  return {days,sprint,tasks,notes,stats,recent,pace,timed:timed.length}
}

export function allocate(groups,minutes){
  const queue=groups.flatMap(g=>g.tasks),used=new Map(),rows=[]
  while(queue.length){
    const score=t=>t.rank/(1+(used.get(t.id)||0)/35)
    queue.sort((a,b)=>score(b)-score(a))
    if(minutes<5){
      for(const task of queue)rows.push({...task,take:0})
      break
    }
    const t=queue.shift()
    const take=minutes>=t.time?t.time:t.whole||minutes<5?0:minutes
    rows.push({...t,take})
    minutes-=take
    used.set(t.id,(used.get(t.id)||0)+take)
  }
  return {rows,left:minutes}
}

export function planning(input,registry,store,data){
  const list=registry.run('list_courses',{}).courses
  if(input.config!==undefined){
    const parsed=schema.safeParse(input.config)
    requireOk(parsed.success,'请检查分钟、优先级、目标和考试日期。')
    const courses=parsed.data.courses
    requireOk(courses.length===list.length&&list.every((c,i)=>courses[i].id===c.id),'课程有变化，请刷新。',409)
    courses.forEach(history)
    registry.settings(JSON.stringify(parsed.data),input.revision)
  }
  const {revision,config}=registry.settings()
  const now=new Date(),today=new Date(+now-now.getTimezoneOffset()*60000).toISOString().slice(0,10)
  const courses=list.map(({id})=>config.courses?.find(c=>c.id===id)??{id,date:'',priority:3,goal:80,history:'',scope:''})
  const minutes=config.minutes??120,sprint=config.sprint??false
  const groups=courses.map((c,i)=>{
    const base={name:list[i].name,id:c.id,notes:[],stats:[],tasks:[]}
    if(!c.date)return {...base,notes:['未设考期，暂不排入。']}
    try{
      const state=c.id===registry.active()?store.load().state:snapshot(data,c.id)
      return {...base,...schedule(c,state,registry.report(state,c.id),today,sprint)}
    }catch{return {...base,notes:['课程读取失败，暂缓整门，请检查课程目录与学习库。']}}
  })
  const spent=config.day===today?config.spent:0
  const remaining=Math.max(0,minutes-spent)
  return {revision,today,config:{minutes,sprint,courses,spent,day:today},...allocate(groups,remaining),groups:groups.map(({tasks,...g})=>g)}
}
