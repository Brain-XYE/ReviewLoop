import {isAnswered,latestGrade,names,type State,type Question} from './model'

type Evidence={at:string,ratio:number,independent:boolean,difficulty:string,identity:string,ref:string,errors:string[]}
type Node={unit:string,name:string,sources:Set<string>,before:string[],taught:boolean,answers:number,rows:Evidence[]}
const totals=()=>({earned:0,possible:0,count:0})
type Total=ReturnType<typeof totals>
function add(t:Total,score:number,max:number){
  t.count++
  t.earned+=score
  t.possible+=max
}
function rate(t:Total){return t.possible?Math.round(100*t.earned/t.possible):null}
const percent=(a:number,b:number)=>b?Math.round(100*a/b):null
const rank=['薄弱','需巩固','待复测','证据不足','已讲未验证','未学习','已掌握']
function evaluate(t:Node,now:number,days:number,min:number){
  const rows=t.rows.sort((a,b)=>Date.parse(b.at)-Date.parse(a.at))
  const seen=new Set<string>()
  const independent=rows.filter(r=>{
    if(!r.independent||seen.has(r.identity))return false
    seen.add(r.identity)
    return true
  }).slice(0,min)
  const recent=rows.slice(0,min)
  const losses=rows.filter(r=>r.ratio<1).length
  const mean=(rs:Evidence[])=>rs.reduce((s,r)=>s+r.ratio,0)/rs.length
  const strong=independent.length===min && mean(independent)>=.85 && independent.some(r=>r.difficulty!=='基础')
  const expired=strong && now-Date.parse(independent[0].at)>days*86400000
  const status=!t.answers?(t.taught?'已讲未验证':'未学习'):
    !rows.length?'证据不足':mean(recent)<.6 || recent.filter(r=>r.ratio<.6).length>=2?'薄弱':
    recent.length<2?'证据不足':!strong || mean(recent)<.85?'需巩固':expired?'待复测':'已掌握'
  const errors=[...new Set(recent.flatMap(r=>r.errors))]
  const reason=rows.length?
    '最近 '+recent.length+' 题均分率 '+Math.round(mean(recent)*100)+'%，独立异题 '+independent.length+'/'+min+
    '（中等或挑战 '+independent.filter(r=>r.difficulty!=='基础').length+'），累计失分 '+losses+' 次'+
    (errors.length?'，'+errors.join('、'):'')+(expired?'，超过 '+days+' 天未独立验证':''):
    t.answers?'有实答，尚无有效评分':t.taught?'已讲，尚无实答':'尚无教学或实答记录'
  const action=status==='薄弱'||status==='需巩固'?'先复习'+(t.before.join('、')||t.name)+'，再独立完成两道不同变式。':
    status==='待复测'?'安排一次独立复测。':status==='已掌握'?'保持间隔复习。':!t.answers&&!t.taught?'先学习本节。':'补充独立作答和评分。'
  return {unit:t.unit,name:t.name,before:t.before,sources:[...t.sources],status,reason,action,answers:t.answers,losses,
    lastIndependent:independent[0]?.at,evidence:recent.map(({identity,...r})=>r)}
}

export function mastery(state:State,route='',readUnit:(id:string)=>string=()=>'',now=Date.now()){
  const nodes=new Map<string,Node>(),units=new Map<string,string>()
  const completed=new Set<string>()
  let days=30,min=3
  function topic(unit:string,name:string){
    const key=JSON.stringify([unit,name])
    if(!nodes.has(key))nodes.set(key,{unit,name,sources:new Set(),before:[],taught:false,answers:0,rows:[]})
    return nodes.get(key)!
  }
  for(const raw of route.split(/\r?\n/)){
    const line=raw.trim()
    const rule=line.match(/^@掌握规则 (\d+) (\d+)$/)
    if(rule && +rule[1]>=2 && +rule[1]<=10 && +rule[2]>=1 && +rule[2]<=365){
      min=+rule[1];days=+rule[2]
    }
    const match=line.match(/^(?:@单元\s+)?(ch-\d{2,5})(?:\s+(.+))?$/)
    if(match)units.set(match[1],match[2]||match[1])
    const fields=line.match(/^@知识点\s+(ch-\d{2,5})\s+(.+)$/)
    if(!fields)continue
    const [,unit,body]=fields
    const [name,source,before]=body.split('|').map(x=>x.trim())
    if(!name)continue
    if(!units.has(unit))units.set(unit,unit)
    const t=topic(unit,name)
    t.sources.add(source||'课程路线')
    if(before)t.before=before.split('、').map(x=>x.trim()).filter(Boolean)
  }
  for(const id of units.keys()){
    for(const line of readUnit(id).split(/\r?\n/).map(x=>x.trim())){
      if(line==='@完成单元')completed.add(id)
      if(line.startsWith('@已讲 ')&&line.slice(4).trim())topic(id,line.slice(4).trim()).taught=true
    }
  }
  function tags(unit:string,q:Question,ref:string,extra:string[]=[]){
    return [...new Set([...q.tags,...extra].map(x=>x.trim()).filter(Boolean))].map(label=>{
      const t=topic(unit,label)
      t.sources.add(ref+' / '+q.id)
      return t
    })
  }
  for(const p of state.papers)if(!p.demo&&!p.archived)
    for(const q of p.questions)tags(p.unit??p.chapterId,q,p.title)
  for(const e of state.practiceEvents??[])
    for(const t of tags(e.unit,e.question,'聊天练习',[e.topic]))t.answers++
  const overall=totals(),byType=new Map<string,Total>(),byUnit=new Map<string,Total>(),errors=new Map<string,number>()
  function group(map:Map<string,Total>,key:string){
    if(!map.has(key))map.set(key,totals())
    return map.get(key)!
  }
  const trend=[]
  for(const a of state.attempts){
    const {exam,chapter}=a.snapshot
    if(!a.submittedAt||exam.demo)continue
    const unit=exam.unit??chapter.id
    const grade=latestGrade(state,a.id),score=totals()
    for(const q of exam.questions){
      if(!isAnswered(a.answers[q.id]))continue
      const r=grade?.results.find(x=>x.questionId===q.id)
      const list=tags(unit,q,exam.title,r?.weakTags)
      for(const t of list)t.answers++
      if(!r)continue
      for(const g of [score,overall,group(byUnit,unit),group(byType,names[q.type])])add(g,r.score,q.points)
      if(r.score<q.points)for(const key of new Set(r.errorTypes))errors.set(key,(errors.get(key)??0)+1)
      for(const t of list)t.rows.push({at:a.submittedAt,ratio:r.score/q.points,independent:a.independent===true,
        identity:q.prompt.replace(/\s/g,''),difficulty:q.difficulty,ref:exam.title+' / '+q.id,errors:r.errorTypes})
    }
    if(score.count)trend.push({title:exam.title,at:a.submittedAt,ms:a.elapsedMs,...score,rate:rate(score),
      full:exam.questions.reduce((n,q)=>n+q.points,0)})
  }
  trend.sort((a,b)=>Date.parse(a.at)-Date.parse(b.at))
  const durations=new Map<string,Total>()
  for(const item of trend){
    const band=!item.ms?'未记录':item.ms<600000?'不足 10 分钟':item.ms<1800000?'10 至不足 30 分钟':'30 分钟及以上'
    add(group(durations,band),item.earned,item.possible)
  }
  const topics=[...nodes.values()].map(t=>evaluate(t,now,days,min))
    .sort((a,b)=>rank.indexOf(a.status)-rank.indexOf(b.status)||b.losses-a.losses)
  const answered=topics.filter(t=>t.answers).length
  const groups=(map:Map<string,Total>)=>Array.from(map,([name,g])=>({name,...g,rate:rate(g)}))
  return {planned:units.size,completed:completed.size,teaching:percent(completed.size,units.size),
    answered,total:topics.length,coverage:percent(answered,topics.length),score:rate(overall),overall,
    mastered:topics.filter(t=>t.status==='已掌握').length,days,min,topics,trend,errors:[...errors.entries()],
    durations:groups(durations),chapters:groups(byUnit),types:groups(byType),plan:Array.from(units,([id,title])=>({id,title,done:completed.has(id)}))}
}
export type Report=ReturnType<typeof mastery>
