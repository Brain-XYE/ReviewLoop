import {existsSync} from 'node:fs'
import {chromium} from 'playwright-core'
import test from 'node:test'
import assert from 'node:assert/strict'
import {meter,report,reminder} from '../server/usage.mjs'
import {openCourses} from '../server/courses.mjs'
import {start,fresh} from './helpers.mjs'
import {register} from './lesson-fixture.mjs'
import {randomUUID} from 'node:crypto'

const job={id:randomUUID(),kind:'ask',state:'failed',model:'deepseek-flash',started:Date.parse('2026-12-27T02:00Z'),
  usage:{inputTokens:100,cacheReadTokens:50,outputTokens:20,totalTokens:170}}
test('分时边界、缓存无重计、无回执不记免费',()=>{
  assert.equal(meter(job,'dsh').cost,18100)
  for(const [hour,factor] of [[8,1],[9,2],[12,1],[14,2],[18,1]]){
    assert.equal(meter({...job,started:Date.UTC(2026,11,28,hour-8)},'dsh').cost,18100*factor)
  }
  const codex=meter({...job,usage:{inputTokens:150,cachedInputTokens:50,outputTokens:20,totalTokens:170}},'codex')
  assert.equal(codex.input,100)
  assert.equal(codex.cost,undefined)
  for(const usage of [undefined,{...job.usage,totalTokens:90},{...job.usage,cacheWriteTokens:11}]){
    assert.equal(meter({...job,usage},'dsh').cost,undefined)
  }
  assert.equal(meter({...job,model:'other'},'dsh').cost,undefined)
})
test('课程隔离、提醒重启与去重、跨日、状态及最少返回字段',async t=>{
  let s=await start(t)
  const bind=async provider=>{
    const {courseId}=await register(s,fresh,provider)
    await s.api('courses',{action:'bind_agent',courseId,provider})
    return courseId
  }
  const b=await bind('codex'),a=await bind('dsh')
  async function api(courseId,extra={},code=200){
    const {uuid}=await s.api('state')
    const res=await fetch(s.origin+'/api/teach',{method:'POST',headers:{origin:s.origin,authorization:'Bearer '+s.pair.split('pair=')[1],'content-type':'application/json','x-reviewloop-library':uuid},body:JSON.stringify({action:'usage',courseId,...extra})})
    assert.equal(res.status,code)
    return res.json()
  }
  const limits={action:'limits',single:0.000181,daily:0.000362}
  await api(b,limits,403)
  await api(a,{...limits,daily:-1},400)
  await api(a,limits);await api(a,limits)
  await s.stop()
  const db=openCourses(s.dir)
  try{
    const j=db.jobs
    const insert=r=>j.add(a,r.id,'digest',r)
    insert({...job,proposal:'PRIVATE'})
    insert({...job,id:randomUUID(),started:job.started-86400000})
    insert({...job,id:randomUUID(),cached:true})
    assert.doesNotMatch(reminder(j,a,job),/当日/)
    assert.match(reminder(j,a,{...job,id:randomUUID()}),/单次.*当日/)
    insert({...job,id:randomUUID(),usage:undefined,state:'running'})
    assert.equal(report(j,b,'codex').rows.length,0)
  }finally{db.close()}
  s=await start(t,s.dir)
  const r=await api(a)
  assert.equal(r.rows.length,3)
  assert.equal(r.rows[0].state,'unknown')
  assert.equal(r.reused,1)
  assert.equal(r.limits.daily,limits.daily)
  assert.ok(!JSON.stringify(r).includes('PRIVATE'))
  const executablePath=[process.env.REVIEWLOOP_CHROME,'C:/Program Files/Google/Chrome/Application/chrome.exe','C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'].find(f=>f&&existsSync(f))
  const browser=await chromium.launch({executablePath})
  t.after(()=>browser.close())
  const p=await browser.newPage({viewport:{width:390,height:844}})
  p.setDefaultTimeout(8000)
  await p.goto(s.pair)
  await p.getByRole('heading',{name:'新手引导'}).waitFor()
  await p.goto(s.origin+'/#settings')
  await p.getByText(/3 次课堂请求/).waitFor()
  await p.getByText(/DSH 费用提醒/).first().click()
  await p.getByText(/请求明细/).click()
  await p.getByLabel('请求日期').fill('2026-12-26')
  await p.getByText(/1 次课堂请求/).waitFor()
  await p.getByText('全部日期',{exact:true}).click()
  await p.getByText(/3 次课堂请求/).waitFor()
  await p.screenshot({path:'.test-data/screens/limits.png'})
  assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
  await p.close()
  await s.api('courses',{action:'select',courseId:b})
  assert.equal((await api(b)).rows.length,0)
  await api(b,limits,400)
  await api(a,{},403)
})
