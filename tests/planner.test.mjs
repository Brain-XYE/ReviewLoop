import {test} from 'node:test'
import assert from 'node:assert/strict'
import {existsSync} from 'node:fs'
import {join} from 'node:path'
import {chromium} from 'playwright-core'
import {fresh,start,mcp} from './helpers.mjs'
import {browserFlow} from './flow.mjs'
import {allocate,schedule} from '../server/planner.mjs'

test('三科期末周 · 浏览器排程、实答评分、换课与重启', {timeout:100000},async t=>{
  const s=await start(t),ids=[]
  for(const name of ['数据结构','大学物理','数学']){
    ids.push((await s.api('courses',{action:'register',name,path:fresh(),writable:true})).id)
  }
  const courseId=ids[2]
  const select=id=>s.api('courses',{action:'select',courseId:id})
  await select(courseId)
  const get=()=>s.api('planner')
  const initial=await get()
  const browser=await chromium.launch({executablePath:[process.env.REVIEWLOOP_CHROME,'C:/Program Files/Google/Chrome/Application/chrome.exe','C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'].find(f=>f&&existsSync(f))})
  t.after(()=>browser.close())
  const page=await browser.newPage()
  page.setDefaultTimeout(6000)
  await page.goto(s.pair)
  await page.locator('#show-sidebar').click()
  await page.locator('#navigation a[href*="planner"]').click()
  for(const [i,id] of ids.entries()){
    await page.locator('[name="'+id+'date"]').fill(new Date(Date.parse(initial.today)+[2,3,3][i]*86400000).toISOString().slice(0,10))
    const topic=['二叉树','电场','四则运算'][i]
    await page.locator('[name="'+id+'history"]').fill('2024|'+topic+'|10\n2025|'+topic+'|12')
  }
  await page.getByText('保存并重排').click()
  await page.getByText(/距考试 2 天/).waitFor()
  const before=await get()
  assert.equal(new Set(before.rows.filter(x=>x.take).map(x=>x.id)).size,3)
  assert.equal(before.groups[0].stats[0].points,11)
  assert.notEqual(before.rows[0].id,courseId)
  assert.equal((await s.post('planner',{},'bad')).status,403)
  const save={config:before.config,revision:0}
  assert.equal((await s.api('planner',save)).revision,1)
  assert.equal((await s.post('planner',{...save,config:{...before.config,minutes:20}})).status,409)
  let client=mcp(t,s.env)
  await browserFlow({pair:s.pair,courseId,onGraded:async()=>{
    const low=await get()
    assert.equal(low.rows[0].id,courseId)
    assert.match(low.rows[0].why,/薄弱/)
    assert.equal(low.groups[2].recent,44)
  },run:(...args)=>client.call(...args),reconnect:async()=>{
    client.stop();client=mcp(t,s.env)
  }})
  await select(ids[0])
  const after=await get()
  assert.equal(after.rows[0].id,courseId)
  assert.match(after.rows[0].why,/需巩固/)
  assert.ok(!JSON.stringify(after).includes('HIDDEN_'))
  assert.equal((await s.api('courses',{action:'list_courses'})).active,ids[0])
  t.diagnostic([before,after].map(p=>p.rows.filter(r=>r.take).map(r=>r.title+' '+r.take).join(', ')).join(' => '))
  await page.reload()
  await page.locator('.rlplan article').first().getByText(/需巩固/).waitFor()
  await page.screenshot({path:join(s.dir,'planner.png'),fullPage:true})
  await browser.close()
  await s.stop()
  const restart=await start(t,s.dir)
  assert.deepEqual(await restart.api('planner'),after)
  const spend=async day=>restart.api('planner',{revision:(await restart.api('planner')).revision,config:{...after.config,spent:113,day}})
  const short=await spend(after.today)
  assert.equal(short.rows[0].take,7)
  assert.ok(short.rows.slice(1).every(t=>!t.take))
  const restored=await spend('2000-01-01')
  assert.equal(restored.config.spent,0)
  assert.deepEqual(restored.rows,after.rows)
})

test('到期间隔、前置、已掌握、预算与过期',()=>{
  const state={attempts:[],papers:[]}
  const c={id:'a',history:'',scope:'',priority:2,goal:80,date:'2027-01-02'}
  const r={plan:[],trend:[],days:30,topics:['待复测','已掌握'].map((status,i)=>({status,name:'知识'+i,before:['基础'],losses:0,lastIndependent:'2026-12-01'}))}
  const g=schedule(c,state,r,'2027-01-01',false)
  assert.ok(g.tasks.some(t=>t.title.includes('间隔复测')))
  assert.ok(g.tasks.some(t=>t.title.includes('补前置')))
  assert.ok(!g.tasks.some(t=>t.title.includes('知识1')))
  assert.equal(allocate([g],6).rows.reduce((s,t)=>s+t.take,0),6)
  assert.equal(allocate([g],0).rows.every(t=>!t.take),true)
  assert.equal(schedule(c,state,r,'2027-01-03',false).tasks.length,0)
})


