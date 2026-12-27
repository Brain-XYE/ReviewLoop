import { DatabaseSync } from 'node:sqlite'
import { createHash, randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { unlinkSync, mkdirSync, readFileSync, writeFileSync, renameSync, existsSync, lstatSync, statfsSync } from 'node:fs'
import {keyOf,publicQuestion} from './learning.mjs'
import {localGrade} from './grading.mjs'
import { questionSchema, lessonRecord, sum, snapshotOf, seed, stateSchema, validateState, checkGrade, imageRefs, sameRecord, backupSchema, blankState, mergeBackup, imageUrl, key } from '../.runtime/local.js'

export class Fault extends Error {
  constructor(message, status=400) { super(message); this.status=status }
}
export function requireOk(value, message, status) {
  if (!value) throw new Fault(message,status)
}
const hash = data => createHash('sha256').update(data).digest('hex')
const migrations = [
  `CREATE TABLE workspace (id INTEGER PRIMARY KEY CHECK(id=1), revision INTEGER NOT NULL, data TEXT NOT NULL);
   CREATE TABLE drafts (id TEXT PRIMARY KEY, pos INTEGER, data TEXT NOT NULL);
   CREATE TABLE submissions (id TEXT PRIMARY KEY, pos INTEGER, data TEXT NOT NULL);
   CREATE TABLE grades (id TEXT PRIMARY KEY, attempt TEXT NOT NULL REFERENCES submissions(id), pos INTEGER, data TEXT NOT NULL);
   CREATE TABLE attachments (id TEXT PRIMARY KEY, digest TEXT NOT NULL, mime TEXT NOT NULL);
   CREATE TABLE receipts (id TEXT PRIMARY KEY, digest TEXT NOT NULL, revision INTEGER NOT NULL);
   CREATE TABLE migrations (version INTEGER PRIMARY KEY, applied_at TEXT);
   CREATE TABLE identity (uuid TEXT PRIMARY KEY);`,
  `CREATE INDEX grades_by_attempt ON grades(attempt,pos);
   CREATE INDEX grades_by_position ON grades(pos);`,
  `CREATE TABLE lessons (id TEXT PRIMARY KEY, unit TEXT NOT NULL, changed TEXT NOT NULL, seq INTEGER NOT NULL, data TEXT NOT NULL);
   CREATE INDEX lesson_order ON lessons(changed DESC,id);`
]
function decode(url) {
  requireOk(imageUrl.safeParse(url).success,'图片格式不受支持。')
  const [head,data]=url.split(',')
  const mime=head.slice(5,-7), bytes=Buffer.from(data,'base64')
  const tag=bytes.toString('ascii',0,12)
  const valid = {
    'image/png': bytes.subarray(0,8).toString('hex')==='89504e470d0a1a0a',
    'image/jpeg': bytes.subarray(0,3).toString('hex')==='ffd8ff',
    'image/gif': /^GIF8[79]a/.test(tag),
    'image/webp': tag.startsWith('RIFF') && tag.endsWith('WEBP'),
    'image/avif': ['ftypavif','ftypavis'].includes(tag.slice(4))
  }
  requireOk(valid[mime] && bytes.length>12 && bytes.length<=20*1024**2 && bytes.toString('base64')===data,'图片头、大小或编码无效。')
  return {mime,bytes,digest:hash(bytes)}
}
export function openStore(root) {
  mkdirSync(root,{recursive:true})
  const folder=join(root,'attachments')
  const file=join(root,'reviewloop.db')
  for(const path of [root,folder,file]) if(existsSync(path)) requireOk(!lstatSync(path).isSymbolicLink(),'数据路径不能为链接。')
  requireOk(existsSync(file)?lstatSync(file).size>0:!existsSync(folder)&&!existsSync(join(root,'courses.db')),
    '学习库缺失或为空，请停服并恢复完整数据目录。',409)
  const db=new DatabaseSync(file)
  try {return initialize(db,root,folder)}
  catch(error){db.close();throw error}
}
function initialize(db,root,folder){
  const sql=s=>db.prepare(s)
  db.exec('PRAGMA foreign_keys=ON; PRAGMA busy_timeout=1000; PRAGMA synchronous=FULL; PRAGMA locking_mode=EXCLUSIVE')
  db.exec('BEGIN EXCLUSIVE; COMMIT')
  function transaction(fn) {
    db.exec('BEGIN IMMEDIATE')
    try { const result=fn(); db.exec('COMMIT'); return result }
    catch(e){ db.exec('ROLLBACK'); throw e }
  }
  const version=sql('PRAGMA user_version').get().user_version
  requireOk(version>=0 && version<=migrations.length,'数据库版本过新，请使用对应版本打开。')
  if(!version)requireOk(!existsSync(folder)&&!sql("SELECT count(*) n FROM sqlite_master").get().n,'请使用空目录或已有 ReviewLoop 资料库。')
  else requireOk(sql('SELECT max(version) n FROM migrations').get().n===version,'迁移记录与数据库版本不一致。')
  if(version<migrations.length){
    if(version) {
      sql('VACUUM INTO ?').run(join(root,'before-'+version+'-'+randomUUID()+'.db'))
    }
    transaction(()=>{
      for(let i=version;i<migrations.length;i++){
        db.exec(migrations[i])
        sql("INSERT INTO migrations VALUES (?,datetime('now'))").run(i+1)
        db.exec('PRAGMA user_version='+(i+1))
      }
      if(!version){
        sql('INSERT INTO identity VALUES (?)').run(randomUUID())
        sql('INSERT INTO workspace VALUES (1,0,?)').run(JSON.stringify(seed()))
      }
    })
  }
  const uuid=sql('SELECT uuid FROM identity').get().uuid
  function load(){
    const {revision,data}=sql('SELECT * FROM workspace').get()
    const state=JSON.parse(data)
    state.attempts=sql('SELECT * FROM submissions UNION ALL SELECT * FROM drafts ORDER BY pos').all().map(r=>JSON.parse(r.data))
    state.grades=sql('SELECT data FROM grades ORDER BY pos').all().map(r=>JSON.parse(r.data))
    return {revision,state,uuid}
  }
  function pathFor(digest){
    requireOk(/^[a-f0-9]{64}$/.test(digest),'附件摘要异常。')
    const path=join(folder,digest)
    if(existsSync(path)) requireOk(!lstatSync(path).isSymbolicLink(),'附件不能为链接。')
    return path
  }
  function image(id){
    const row=sql('SELECT * FROM attachments WHERE id=?').get(id)
    requireOk(row,'图片不存在。',404)
    const path=pathFor(row.digest)
    requireOk(existsSync(path),'图片文件丢失，请从备份恢复。',409)
    const bytes=readFileSync(path)
    requireOk(hash(bytes)===row.digest,'图片损坏，请从备份恢复。',409)
    return {id,dataUrl:'data:'+row.mime+';base64,'+bytes.toString('base64')}
  }
  const refs = state=>new Set(imageRefs(state).map(x=>x.id))
  // Draft sync never includes lesson bodies or practice answer keys.
  function lessonSeq(id){return sql('SELECT seq FROM lessons WHERE id=?').get(id)?.seq}
  function lesson(id){
    const row=sql('SELECT data,seq FROM lessons WHERE id=?').get(id)
    return row && {data:JSON.parse(row.data),seq:row.seq}
  }
  function saveLesson(data,seq){
    const parsed=lessonRecord.safeParse(data)
    requireOk(parsed.success,'课堂内容或版本无效。')
    const json=JSON.stringify(parsed.data)
    requireOk(Buffer.byteLength(json)<=12*1024**2,'本节内容过长，请拆分为多节。')
    const {lessonId:id,unit,updatedAt}=data
    if(!seq)sql('INSERT INTO lessons VALUES (?,?,?,1,?)').run(id,unit,updatedAt,json)
    else requireOk(sql('UPDATE lessons SET changed=?,seq=seq+1,data=? WHERE id=? AND seq=?').run(updatedAt,json,id,seq).changes===1,'课堂已更新，请刷新。',409)
  }
  function lessonList(unit,offset){
    return sql('SELECT id FROM lessons WHERE (? IS NULL OR unit=?) ORDER BY changed DESC,id LIMIT 11 OFFSET ?')
      .all(unit??null,unit??null,offset).map(r=>r.id)
  }
  function backup(){
    const {state}=load()
    const images=[]
    let bytes=Buffer.byteLength(JSON.stringify(state))
    for(const id of refs(state)){
      const item=image(id)
      bytes+=item.dataUrl.length
      requireOk(bytes<=limit,'备份超过 128 MiB，请保留整个本机数据目录。',413)
      images.push(item)
    }
    const result={type:'StudyLoopBackup',schemaVersion:1,exportedAt:new Date().toISOString(),state,images}
    const lessons=sql('SELECT data FROM lessons ORDER BY id').all()
    if(lessons.length)result.classroom=lessons.map(row=>JSON.parse(row.data))
    requireOk(Buffer.byteLength(JSON.stringify(result))<=limit,'备份超过 128 MiB，请保留整个本机数据目录。',413)
    return result
  }
  function commit(input,restore=false,learning=false){
    const {id,revision}=input
    requireOk(key.safeParse(id).success && input.uuid===uuid,'无效操作或资料库已切换。',409)
    const digest=hash(JSON.stringify([restore,input]))
    return transaction(()=>{
      const receipt=sql('SELECT * FROM receipts WHERE id=?').get(id)
      const current=load(),old=current.state
      if(receipt){
        requireOk(receipt.digest===digest,'同一操作编号内容冲突。',409)
        return {...current,duplicate:true}
      }
      requireOk(current.revision===revision,'已有更新，已阻止覆盖。请导出冲突副本后刷新。',409)
      let raw=input.state, images=input.images??[]
      if(restore){
        const b=backupSchema.safeParse(input.backup)
        requireOk(b.success,'备份结构不正确。')
        images=b.data.images
        for(const item of b.data.classroom??[]){
          const oldLesson=lesson(item.lessonId)
          if(oldLesson)requireOk(sameRecord(oldLesson.data,item),'讲义或阅读记录冲突，请在空白课程中恢复。',409)
          else saveLesson(item,0)
        }
        const ids=new Set(images.map(x=>x.id))
        requireOk([...refs(b.data.state)].every(x=>ids.has(x)),'备份缺少图片。')
        try{
          mergeBackup(blankState(),b.data)
          raw=mergeBackup(sameRecord(old,{...seed(),theme:old.theme})?blankState():old,b.data)
        }catch{throw new Fault('备份数据无效或同 ID 内容冲突，原库未变。',409)}
      }
      const parsed=stateSchema.safeParse(raw)
      requireOk(parsed.success && Array.isArray(images),'数据格式无效。')
      const state=parsed.data
      if(!restore && !learning){
        for(const exam of state.issuedExams??[]){
          if(!exam.keys)exam.keys=old.issuedExams?.find(e=>e.id===exam.id)?.keys
        }
        for(const k of ['practiceEvents','issuedExams','gradingNotes'])requireOk(sameRecord(old[k],state[k]),'不能改写教学记录。',409)
      }
      for(const {id} of old.issuedExams??[]){
        const prior=old.papers.find(p=>p.id===id)
        requireOk(sameRecord(prior,state.papers.find(p=>p.id===id)),'已发放的章测不能删除或改写。',409)
      }
      if(restore || learning)for(const e of state.issuedExams??[]){
        if(!e.lesson)continue
        const {lessonId,revision,blockId}=e.lesson
        const record=lesson(lessonId)?.data
        const block=record?.versions[revision-1]?.blocks.find(b=>b.id===blockId)
        requireOk(record?.unit===e.unit && block?.type==='practice' && sameRecord(block.questions.map(keyOf),e.keys) &&
          sameRecord(block.questions.map(q=>questionSchema.parse(publicQuestion(q))),state.papers.find(p=>p.id===e.id)?.questions) &&
          state.attempts.some(a=>a.examId===e.id),
          '随堂练习缺少原讲义版本。',409)
      }
      try {validateState(state)}catch{throw new Fault('答卷、评分或题库关联无效。')}
      const {attempts,grades,...rest}=state
      for(const a of old.attempts){
        const n=attempts.find(v=>v.id===a.id)
        requireOk(n && a.retryOf===n.retryOf && sameRecord(a.snapshot,n.snapshot) && a.startedAt===n.startedAt && a.mode===n.mode && a.deadline===n.deadline && (!a.submittedAt || sameRecord(a,n)),'禁止覆盖答卷快照。',409)
      }
      for(const [index,g] of old.grades.entries()) {
        const prior=restore?grades.find(x=>x.gradingId===g.gradingId):grades[index]
        requireOk(prior && sameRecord(prior,g),'禁止修改评分历史。',409)
      }
      if(!restore){
        for(const [i,g] of grades.entries()) if(i>=old.grades.length){
          try{checkGrade({...state,grades:grades.slice(0,i)},g)}
          catch{throw new Fault('新增评分无效或重复。')}
        }
      }
      for(const a of attempts) if(!restore && !old.attempts.some(x=>x.id===a.id)){
        requireOk((a.retryOf && old.attempts.some(x=>x.submittedAt && x.examId===a.retryOf && x.snapshot.subject.id===a.snapshot.subject.id)) || state.papers.some(p=>p.id===a.examId && p.subjectId===a.snapshot.subject.id),'试卷归属不一致。')
      }
      if(!restore){
        const prior=new Map(old.attempts.map(a=>[a.id,a]))
        for(const a of attempts){
          const before=prior.get(a.id)
          if(before?.submittedAt)continue
          if(!before){
            const fromLesson=learning && state.issuedExams?.some(e=>e.id===a.examId && e.lesson)
            const source=fromLesson?state:old
            const paper=source.papers.find(p=>p.id===a.examId)
            const questions=a.snapshot.exam.questions
            const matches=a.retryOf ? questions.length===1 && old.attempts.some(x=>x.submittedAt &&
              x.examId===a.retryOf && x.snapshot.subject.id===a.snapshot.subject.id &&
              x.snapshot.exam.questions.some(q=>sameRecord(q,questions[0]))) :
              paper && sameRecord(snapshotOf(source,paper),a.snapshot)
            requireOk(matches,'新答卷必须对应已保存的原卷快照。',409)
          }
          if(!a.submittedAt)continue
          requireOk(!grades.some(g=>g.attemptId===a.id),'交卷时不能附带评分。',409)
          for(const q of a.snapshot.exam.questions){
            const ids=a.answers[q.id]?.selected??[]
            requireOk(new Set(ids).size===ids.length && (q.type==='multiple'||ids.length<=1),'选项重复或超出数量。')
          }
          const result=localGrade(state,a,uuid)
          if(result){
            const {grade}=checkGrade(state,result)
            grades.push({...grade,importedAt:new Date().toISOString()})
            delete a.delivery
          }
        }
      }
      const wanted=refs(state)
      requireOk(new Set(images.map(x=>x?.id)).size===images.length,'附件编号重复。')
      for(const item of images){
        requireOk(wanted.has(item?.id),'附件未关联作答或订正。')
        const {mime,bytes,digest}=decode(item.dataUrl)
        const previous=sql('SELECT * FROM attachments WHERE id=?').get(item.id)
        requireOk(!previous || previous.digest===digest,'图片编号冲突。',409)
        const file=pathFor(digest)
        if(!existsSync(file) || (restore && hash(readFileSync(file))!==digest)){
          const tmp=join(folder,randomUUID()+'.tmp')
          writeFileSync(tmp,bytes,{flag:'wx',flush:true})
          renameSync(tmp,file)
        }
        requireOk(hash(readFileSync(file))===digest,'附件校验失败。')
        sql('INSERT OR IGNORE INTO attachments VALUES (?,?,?)').run(item.id,digest,mime)
      }
      for(const id of wanted){
        const file=sql('SELECT digest FROM attachments WHERE id=?').get(id)
        requireOk(file && existsSync(pathFor(file.digest)),'附件缺失，已取消保存。',409)
      }
      db.exec('DELETE FROM drafts')
      attempts.forEach((a,i)=>{
        if(a.submittedAt) sql('INSERT OR IGNORE INTO submissions VALUES (?,?,?)').run(a.id,i,JSON.stringify(a))
        else sql('INSERT INTO drafts VALUES (?,?,?)').run(a.id,i,JSON.stringify(a))
      })
      grades.forEach((g,i)=>sql('INSERT INTO grades VALUES (?,?,?,?) ON CONFLICT(id) DO UPDATE SET pos=excluded.pos').run(g.gradingId,g.attemptId,i,JSON.stringify(g)))
      sql('UPDATE workspace SET revision=?,data=?').run(revision+1,JSON.stringify(rest))
      sql('INSERT INTO receipts VALUES (?,?,?)').run(id,digest,revision+1)
      return load()
    })
  }
  const revision=()=>sql('SELECT revision FROM workspace').get().revision
  const health=()=>{
    const {bavail,bsize}=statfsSync(root)
    return {version:'2.0.0',schema:migrations.length,revision:revision(),freeMB:Math.floor(bavail*bsize/1048576)}
  }
  requireOk(sql('PRAGMA quick_check').get().quick_check==='ok','数据库检查失败。')
  mkdirSync(folder,{recursive:true})
  // Local consent belongs to this library and never travels in exported state.
  const permission=join(root,'inbox-'+uuid+'.enabled')
  const allowed=()=>existsSync(permission) && lstatSync(permission).isFile()
  function consent(enabled){
    if(enabled===true && !allowed())writeFileSync(permission,'1',{flag:'wx',flush:true})
    if(enabled===false && allowed())unlinkSync(permission)
    return {enabled:allowed()}
  }
  let preview
  function backfill(input){
    const current=load(),{state,revision}=current
    const candidates=state.attempts.flatMap(a=>{
      if(state.gradingNotes?.some(n=>n.attemptId===a.id && n.kind==='pending'))return []
      const grade=localGrade(state,a,uuid)
      if(!grade)return []
      return [{title:a.snapshot.exam.title,grade:checkGrade(state,grade).grade}]
    })
    if(input.action==='preview'){
      preview={token:randomUUID(),revision,until:Date.now()+900000}
      return {...preview,rows:candidates.map(({title,grade})=>({title,attemptId:grade.attemptId,
        score:sum(grade.results.map(r=>r.score))}))}
    }
    requireOk(input.action==='apply' && input.confirmed===true && preview && input.token===preview.token &&
      preview.revision===revision && preview.until>Date.now() && candidates.length,'预览已失效，请重新核对。',409)
    const file='before-grading-'+preview.token+'.json'
    const bytes=JSON.stringify(backup())
    writeFileSync(join(root,file),bytes,{flag:'wx',flush:true})
    requireOk(readFileSync(join(root,file),'utf8')===bytes,'备份校验失败。')
    const importedAt=new Date().toISOString()
    for(const {grade} of candidates)state.grades.push({...grade,importedAt})
    const id=preview.token
    preview=undefined
    commit({...current,id})
    return {count:candidates.length,file}
  }
  return {lesson,lessonSeq,lessonList,saveLesson,uuid,load,commit,image,backup,revision,health,consent,allowed,backfill,close:()=>db.close()}
}
export const limit=128*1024**2
