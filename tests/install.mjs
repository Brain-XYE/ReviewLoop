import {fresh} from './helpers.mjs'
import {spawn,spawnSync,execFileSync} from 'node:child_process'
import {join,resolve} from 'node:path'
import {existsSync,readFileSync,readdirSync,mkdirSync} from 'node:fs'
import {createHash} from 'node:crypto'
import assert from 'node:assert/strict'
import {chromium} from 'playwright-core'
import {setTimeout as wait} from 'node:timers/promises'
import {once} from 'node:events'
const dir=fresh(),home=join(dir,'ReviewLoop'),app=join(home,'app'),data=join(home,'data')
const env={LOCALAPPDATA:dir,SystemRoot:process.env.SystemRoot,PATH:join(process.env.SystemRoot,'System32'),REVIEWLOOP_PORT:'0',TEMP:dir,TMP:dir}
execFileSync('tar.exe',['-xf',resolve('release/ReviewLoop-2.0.0-win-x64.zip'),'-C',dir])
function setup(action='Install',expected=0,cwd=dir){
  const r=spawnSync('cmd.exe',['/d','/c',action+'.cmd','/quiet'],{cwd,env,encoding:'utf8',timeout:30000})
  assert.equal(r.status,expected,r.error?.message||r.stderr)
}
const upgrade=process.argv.includes('--upgrade')
const beta=process.argv.includes('--beta')
const previous=process.argv.includes('--v1')?'1.0.0':beta?'0.9.0':'0.8.0'
if(upgrade){
  const old=join(dir,'old'),zip=resolve(`release/ReviewLoop-${previous}-win-x64.zip`)
  assert.equal(createHash('sha256').update(readFileSync(zip)).digest('hex'),previous==='1.0.0'?'213d95a7b66ddaa8ed63bad20917f1a5c8b1f18200d0130df4aee84d38eafe65':beta?'68ca7d043ac85f3c1013ed1cc8d25dade137bff2bb799896353719e08d43f14d':'bd1e22392bd0a668324f342c1e73456122788a3da2a473a42dc8be376e8d1043')
  mkdirSync(old)
  execFileSync('tar.exe',['-xf',zip,'-C',old])
  setup('Install',0,old)
}else setup()
const version=()=>JSON.parse(readFileSync(join(app,'package.json'))).version
assert.equal(version(),upgrade?previous:'2.0.0')
function checkLicenses(){
  for(const file of ['LICENSE','LICENSE.StudyLoop','skills/review-loop/LICENSE','THIRD_PARTY_NOTICES.txt']){
    assert.deepEqual(readFileSync(join(app,file)),readFileSync(file))
  }
  assert.equal(JSON.parse(readFileSync(join(app,'package.json'))).license,'MIT')
}
if(!upgrade)checkLicenses()
const config=readFileSync(join(app,'Codex.txt'),'utf8')
assert.ok(config.includes(JSON.stringify(join(app,'node.exe')))&&config.includes(JSON.stringify(data)))
const browser=await chromium.launch({executablePath:[process.env.REVIEWLOOP_CHROME,'C:/Program Files/Google/Chrome/Application/chrome.exe','C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'].find(f=>f&&existsSync(f))})
const errors=[]
async function run(fn){
  const child=spawn('cmd.exe',['/d','/c','Start.cmd','--no-open'],{cwd:app,env,windowsHide:true})
  child.stderr.on('data',b=>console.log(String(b)))
  await once(child.stdout,'data',{signal:AbortSignal.timeout(10000)})
  const s=JSON.parse(readFileSync(join(data,'session.json')))
  try{await fn(s.origin+'/#pair='+s.web)}
  finally{const exit=once(child,'exit');process.kill(s.pid);child.stdin.end();await exit}
}
try{
  await run(async url=>{
    setup('Install',1)
    for(const [width,deviceScaleFactor,colorScheme] of [[1920,1,'light'],[360,2,'dark'],[1024,1.5,'light']]){
      const page=await browser.newPage({viewport:{width,height:900},deviceScaleFactor,colorScheme})
      page.setDefaultTimeout(5000)
      page.on('pageerror',e=>errors.push(e.message))
      await page.goto(url)
      await page.locator('.rl-welcome').waitFor()
      await page.screenshot({path:join(dir,'home'+width+'.png'),scale:'css'})
      for(const route of ['home','planner','courses','learning','library','import','results','wrongs','analysis','batch','protocol','settings']){
        await page.evaluate(r=>location.hash=r,route)
        await wait(180)
        const gap=await page.evaluate(()=>document.documentElement.scrollWidth-innerWidth)
        if(gap>1)errors.push([width,route,gap])
        assert.ok(await page.locator('main').innerText())
      }
      if(width===1024){
        await page.evaluate(()=>location.hash='home')
        await page.getByText('打开图论示例').click()
        await page.getByText('开始作答',{exact:true}).first().click();await page.getByText('进入答题',{exact:true}).first().click()
        await page.locator('.choice').first().click()
        await wait(900)
      }
      await page.close()
    }
  })
  console.log(errors)
  setup()
  assert.equal(version(),'2.0.0')
  checkLicenses()
  const backup=join(home,'backups',readdirSync(join(home,'backups'))[0])
  assert.deepEqual(readFileSync(join(backup,'reviewloop.db')),readFileSync(join(data,'reviewloop.db')))
  assert.ok(!existsSync(join(backup,'session.json')))
  assert.deepEqual(readFileSync(join(backup,'courses.db')),readFileSync(join(data,'courses.db')))
  await run(async url=>{
    const p=await browser.newPage()
    await p.goto(url)
    await p.getByText(/继续答题|继续作答/).first().waitFor({timeout:5000})
    await p.close()
  })
  setup('Uninstall')
  assert.ok(!existsSync(app)&&existsSync(join(data,'reviewloop.db')))
  setup()
  await run(async url=>{
    const p=await browser.newPage()
    await p.goto(url)
    await p.getByText(/继续答题|继续作答/).first().waitFor({timeout:5000})
  })
  assert.deepEqual(errors,[])
  if(upgrade){
    setup('Uninstall')
    const {renameSync,cpSync}=await import('node:fs')
    renameSync(data,join(home,'post-upgrade'))
    cpSync(backup,data,{recursive:true})
    setup('Install',0,join(dir,'old'))
    assert.equal(version(),previous)
    await run(async url=>{
      const page=await browser.newPage()
      await page.goto(url)
      await page.getByText(/继续答题|继续作答/).first().waitFor({timeout:5000})
      await page.close()
    })
    console.log('Rollback OK',previous)
  }
  console.log('Windows ZIP OK')
}finally{await browser.close()}

