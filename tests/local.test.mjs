import { test } from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { readdirSync } from 'node:fs'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { start,mcp,set,fresh } from './helpers.mjs'
import { openStore } from '../server/store.mjs'
import { snapshotOf } from '../.runtime/local.js'

test('回环权限、两个资料库与跨科目重复编号',async t=>{
  const a=await start(t),b=await start(t)
  assert.equal((await fetch(a.origin+'/health')).status,200)
  assert.equal((await a.post('state',{},'wrong')).status,403)
  assert.equal((await a.post('state',{},undefined,'https://foreign.invalid')).status,403)
  assert.equal((await a.post('mcp',{})).status,403)
  assert.equal((await fetch(a.origin+'/reviewloop.db')).status,404)
  const {call}=mcp(t,a.env)
  const put=questionSet=>call('import_question_set',{questionSet})
  assert.equal((await put(set)).structuredContent.duplicate,false)
  assert.equal((await put({...set,subject:{id:'other',name:'其他'}})).isError,true)
  assert.equal((await b.api('state')).state.papers.length,1)
  assert.equal((await a.api('state')).state.papers.length,2)
  const item={...await a.api('state'),id:randomUUID()}
  assert.equal((await b.post('commit',item)).status,409)
  assert.equal((await a.post('grant',{attemptId:'not-submitted'})).status,400)
})
test('同一修订并发写只接收一次，重复回执与冲突跨进程保留',async t=>{
  const a=await start(t)
  const item={...await a.api('state'),id:randomUUID()}
  const results=await Promise.all([a.post('commit',item),a.post('commit',{...item,id:randomUUID()})])
  assert.deepEqual(results.map(r=>r.status).sort(),[200,409])
  const second={...await a.api('state'),id:randomUUID()}
  await a.api('commit',second)
  await a.stop()
  const b=await start(t,a.dir)
  assert.equal((await b.api('commit',second)).duplicate,true)
  assert.equal((await b.post('commit',{...second,extra:true})).status,409)
  assert.equal((await b.api('state')).revision,2)
})
test('迁移版本、不可变答卷、备份与附件失败回滚',()=>{
  const dir=fresh()
  const store=openStore(dir)
  const write=(fn,images=[])=>{
    const current=store.load()
    fn(current.state)
    return store.commit({...current,id:randomUUID(),images})
  }
  const stamp=new Date().toISOString()
  write(s=>s.attempts.push({id:'draft',examId:s.papers[0].id,snapshot:snapshotOf(s,s.papers[0]),mode:'practice',answers:{},startedAt:stamp,updatedAt:stamp,elapsedMs:0}))
  assert.throws(()=>write(s=>s.attempts[0].snapshot.exam.title='变更'),/快照/)
  const attach=s=>{
    const a=s.attempts[0]
    a.answers[a.snapshot.exam.questions[0].id]={text:'a',selected:[],marked:false,images:[{id:'img',name:'a.png',rotation:0}],parts:{}}
  }
  assert.throws(()=>write(attach),/附件缺失/)
  assert.throws(()=>write(attach,[{id:'img',dataUrl:'data:image/png;base64,YWJj'}]),/图片/)
  assert.equal(store.load().revision,1)
  write(s=>s.attempts[0].submittedAt=stamp)
  assert.throws(()=>write(s=>delete s.attempts[0].submittedAt),/快照/)
  const backup=store.backup()
  const restore=backup=>store.commit({...store.load(),id:randomUUID(),backup},true)
  assert.throws(()=>restore({...backup,schemaVersion:42}),/备份/)
  const bad=structuredClone(backup)
  attach(bad.state)
  assert.throws(()=>restore(bad),/缺少图片/)
  assert.deepEqual(store.backup().state,backup.state)
  store.close()
  const db=new DatabaseSync(join(dir,'reviewloop.db'))
  assert.equal(db.prepare('select count(*) n from migrations').get().n,3)
  assert.equal(db.prepare('select count(*) n from drafts').get().n,0)
  assert.equal(db.prepare('select count(*) n from submissions').get().n,1)
  assert.equal(db.prepare('pragma integrity_check').get().integrity_check,'ok')
  db.exec('PRAGMA user_version=999')
  db.close()
  assert.throws(()=>openStore(dir),/版本过新/)
})

test('数据库升级先备份，第二条 DDL 失败整批回滚，重试保留原记录',()=>{
  const dir=fresh(),path=join(dir,'reviewloop.db')
  const store=openStore(dir)
  const {uuid}=store.load()
  store.close()
  let db=new DatabaseSync(path)
  // Recreate schema 1 with a conflicting index so migration 2 fails midway.
  db.exec('DROP TABLE lessons; DROP INDEX grades_by_attempt; DELETE FROM migrations WHERE version>=2; PRAGMA user_version=1')
  db.close()
  assert.throws(()=>openStore(dir),/already exists/)
  db=new DatabaseSync(path)
  assert.equal(db.prepare('pragma user_version').get().user_version,1)
  assert.equal(db.prepare("select count(*) n from sqlite_master where name='grades_by_attempt'").get().n,0)
  db.exec('DROP INDEX grades_by_position')
  db.close()
  const upgraded=openStore(dir)
  assert.equal(upgraded.health().schema,3)
  assert.equal(upgraded.load().uuid,uuid)
  upgraded.close()
  const backups=readdirSync(dir).filter(s=>s.startsWith('before-'))
  assert.equal(backups.length,2)
  for(const filename of backups){
    const before=new DatabaseSync(join(dir,filename),{readOnly:true})
    assert.equal(before.prepare('pragma user_version').get().user_version,1)
    assert.equal(before.prepare('select uuid from identity').get().uuid,uuid)
    before.close()
  }
})

test('v2 升级课堂表失败时回滚，保留旧库后重试',()=>{
  const dir=fresh(),path=join(dir,'reviewloop.db')
  const store=openStore(dir),before=store.load()
  store.close()
  let db=new DatabaseSync(path)
  db.exec('DROP TABLE lessons; DELETE FROM migrations WHERE version=3; PRAGMA user_version=2; CREATE TABLE lesson_order(dummy)')
  db.close()
  assert.throws(()=>openStore(dir),/already exists|already a table named lesson_order/)
  db=new DatabaseSync(path)
  assert.equal(db.prepare('pragma user_version').get().user_version,2)
  assert.equal(db.prepare("select count(*) n from sqlite_master where name='lessons'").get().n,0)
  db.exec('DROP TABLE lesson_order')
  db.close()
  const retry=openStore(dir)
  assert.deepEqual(retry.load(),before)
  assert.equal(retry.health().schema,3)
  retry.close()
  assert.equal(readdirSync(dir).filter(s=>s.startsWith('before-')).length,2)
})
