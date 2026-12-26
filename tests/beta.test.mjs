import {test} from 'node:test'
import assert from 'node:assert/strict'
import {join} from 'node:path'
import {cpSync,readFileSync,readdirSync,renameSync,writeFileSync,existsSync} from 'node:fs'
import {randomUUID} from 'node:crypto'
import {openCourses} from '../server/courses.mjs'
import {openStore} from '../server/store.mjs'
import {snapshotOf,blankAnswer} from '../.runtime/local.js'
import {fresh} from './helpers.mjs'

test('数据库缺失、截断和损坏时不重建，恢复停服副本后保留两库关联',()=>{
  const root=fresh(),backup=fresh(),restored=fresh()
  const store=openStore(root),registry=openCourses(root)
  const {id}=registry.run('register',{name:'测试课',path:fresh()})
  registry.select(id)
  const record=store.commit({...store.load(),id:randomUUID()})
  registry.close()
  store.close()
  cpSync(root,backup,{recursive:true})
  for(const [file,open] of [['courses.db',openCourses],['reviewloop.db',openStore]]){
    const path=join(root,file)
    renameSync(path,path+'.old')
    assert.throws(()=>open(root),/缺失/)
    assert.ok(!existsSync(path))
    for(const bad of ['','damaged database']){
      writeFileSync(path,bad)
      assert.throws(()=>open(root))
      assert.equal(readFileSync(path,'utf8'),bad)
    }
  }
  cpSync(backup,restored,{recursive:true})
  const r=openCourses(restored),s=openStore(restored)
  assert.equal(r.active(),id)
  assert.deepEqual(s.load(),record)
  r.close()
  s.close()
})

test('附件损坏、缺失均可从已校验的同库备份修复，冲突备份不覆盖',()=>{
  const root=fresh(),s=openStore(root),current=s.load()
  const paper=current.state.papers[0],snapshot=snapshotOf(current.state,paper),stamp=new Date().toISOString()
  const ref={id:'photo',name:'photo.png',rotation:0}
  const answer={...blankAnswer(),images:[ref]}
  current.state.attempts.push({id:'a',examId:paper.id,snapshot,mode:'practice',startedAt:stamp,updatedAt:stamp,elapsedMs:0,
    answers:{[snapshot.exam.questions[0].id]:answer}})
  const bytes=readFileSync('tests/handwriting.png')
  s.commit({...current,id:randomUUID(),images:[{id:ref.id,dataUrl:'data:image/png;base64,'+bytes.toString('base64')}]})
  const backup=s.backup(),folder=join(root,'attachments'),file=join(folder,readdirSync(folder)[0])
  const restore=b=>s.commit({...s.load(),id:randomUUID(),backup:b},true)
  writeFileSync(file,'broken')
  assert.throws(()=>s.backup(),/损坏/)
  const bad=structuredClone(backup)
  bad.images[0].dataUrl='data:image/png;base64,'+bytes.subarray(0,25).toString('base64')
  assert.throws(()=>restore(bad),/冲突/)
  assert.equal(readFileSync(file,'utf8'),'broken')
  restore(backup)
  assert.deepEqual(readFileSync(file),bytes)
  renameSync(file,file+'.old')
  assert.throws(()=>s.image(ref.id),/丢失/)
  restore(backup)
  s.close()
  const reopened=openStore(root)
  assert.deepEqual(reopened.backup().images,backup.images)
  reopened.close()
})
