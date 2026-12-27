import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {existsSync,readdirSync} from 'node:fs'
import {join} from 'node:path'
import {fresh,start} from './helpers.mjs'
import {register} from './lesson-fixture.mjs'

test('DSH 缺失时保持绑定、临时课堂清理、无 Codex 回退',async t=>{
  process.env.REVIEWLOOP_DSH_ROOT=fresh()
  const s=await start(t)
  const {courseId}=await register(s,fresh,'合成离线课',false)
  await s.api('courses',{action:'bind_agent',courseId,provider:'dsh'})
 const api=async body=>{
   const {uuid}=await s.api('state')
   const token=s.pair.split('pair=')[1]
     const r=await fetch(s.origin+'/api/teach',{method:'POST',headers:{origin:s.origin,authorization:'Bearer '+token,'content-type':'application/json','x-reviewloop-library':uuid},body:JSON.stringify(body)})
     assert.ok(r.ok);return r.json()

 }
  const id=randomUUID()
  const input={courseId,id,kind:'analyze',action:'run',material:'第一章 加法'}
  await api(input)
  const job=await api({courseId,id,action:'status'})
  assert.equal(job.state,'failed')
  assert.match(job.error,/DSH 安装/)
  assert.equal((await api(input)).state,'failed')
  assert.equal((await s.api('courses',{courseId,action:'agent_status'})).provider,'dsh')
  assert.equal(existsSync(join(s.dir,'codex',courseId)),false)
  assert.deepEqual(readdirSync(join(s.dir,'dsh',courseId)),[])
})
