// Beijing time, price in hundred-millionths of a yuan. Keep this tariff for historical jobs.
export function meter(job,provider){
  const time=new Date(job.started+28800000)
  const hour=time.getUTCHours(),day=time.getUTCDay()
  const peak=day>=1&&day<=5&&((hour>=9&&hour<12)||(hour>=14&&hour<18))
  const {id,kind,state,ms,model,usage:u}=job
  const row={id,kind,state,ms,model,time:time.toISOString().slice(0,19).replace('T',' ')}
  const dsh=provider==='dsh'
  if(!u)return row
  const cache=dsh?u.cacheReadTokens:u.cachedInputTokens
  const input=dsh?u.inputTokens:u.inputTokens-cache
  const output=u.outputTokens
  if(![cache,input,output,u.inputTokens,u.totalTokens].every(n=>Number.isSafeInteger(n)&&n>=0)
    ||input+cache+output!==u.totalTokens||dsh&&(u.cacheWriteTokens??0)!==0)return row
  Object.assign(row,{input,cache,output,total:u.totalTokens})
  if(dsh&&model==='deepseek-flash'){
    row.peak=peak
    row.cost=(100*input+2*cache+400*output)*(peak?2:1)
  }
  return row
}

export function report(jobs,course,provider,since=0){
  const rows=[]
  let reused=0
  for(const {result} of jobs.history(course,since)){
    const job=JSON.parse(result)
    if(job.cached){reused++;continue}
    rows.push(meter(job,provider))
  }
  return {provider,rows,reused,limits:jobs.limits(course)??{single:0,daily:0}}
}

export function reminder(jobs,course,job){
  const {single,daily}=jobs.limits(course)??{}
  if(!single&&!daily)return
  const row=meter(job,'dsh')
  if(row.cost===undefined)return '本次费用未知，无法核对提醒额度。'
  const messages=[]
  if(single&&row.cost>=Math.round(single*1e8))messages.push('单次估算 ¥'+(row.cost/1e8).toFixed(8))
  if(daily){
    const since=Date.parse(row.time.slice(0,10)+'T00:00:00+08:00')
    const {rows}=report(jobs,course,'dsh',since)
    const sum=rows.reduce((n,r)=>n+(r.id!==job.id&&r.time.slice(0,10)===row.time.slice(0,10)?r.cost??0:0),row.cost)
    if(sum>=Math.round(daily*1e8))messages.push('当日本课已知估算 ¥'+(sum/1e8).toFixed(8))
  }
  if(messages.length)return messages.join('，')+'，已达提醒金额。'
}