import test from 'node:test'
import assert from 'node:assert/strict'
import {copyFileSync, mkdirSync, writeFileSync, readdirSync} from 'node:fs'
import {join} from 'node:path'
import {fresh} from './helpers.mjs'
import {dsh} from '../server/dsh.mjs'

test('DSH 模拟登录失效、余额不足与掉线，拒收残缺结果，清理后可重新请求',async t=>{
  const root=fresh(),home=fresh()
  const cli=join(root,'resources/app.asar/dsh/node_modules/@deepseek-ai/dsh-desktop-host/lib')
  mkdirSync(cli,{recursive:true})
  copyFileSync(process.execPath,join(root,'DeepSeek Harness.exe'))
  const env={...process.env}
  t.after(()=>{process.env=env})
  process.env.REVIEWLOOP_DSH_ROOT=root
  process.env.DEEPSEEK_API_KEY='fixture'
  writeFileSync(join(cli,'cli.js'),`
    let input=''
    process.stdin.on('data',b=>input+=b).on('end',()=>{
      console.log(JSON.stringify({type:'text',sessionId:'session-test',text:'sample'}))
      if(input.endsWith('offline'))process.exitCode=1
      else if(!input.endsWith('success'))console.log(JSON.stringify({type:'error',status:Number(input.slice(-3))}))
    })
  `)
  let saved=0
  const run=prompt=>dsh({home,ephemeral:true,prompt,signal:new AbortController().signal,
    onThread(){saved++},onText(){},onUsage(){}})
  for(const failure of ['401','402','offline']){
    await assert.rejects(run(failure),/^Error: exit$/)
    assert.equal(saved,0)
    assert.deepEqual(readdirSync(home),[])
  }
  assert.equal((await run('success')).text,'sample')
  assert.equal(saved,1)
})
