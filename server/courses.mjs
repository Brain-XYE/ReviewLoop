import {mastery,teachingSchema,preview} from '../.runtime/local.js'
import {DatabaseSync} from 'node:sqlite'
import {randomUUID} from 'node:crypto'
import {join,resolve,isAbsolute,parse,relative} from 'node:path'
import {lstatSync,realpathSync,readFileSync,writeFileSync,renameSync,mkdirSync,rmdirSync,readdirSync} from 'node:fs'
import {z} from 'zod'
import {parseIndex,checkRequest,checkedResume,digest} from '../skills/review-loop/scripts/checkpoint.mjs'
import {Fault,requireOk} from './store.mjs'

const unitPattern=/^ch-[0-9]{2,5}$/
const speeds=['low','medium','high','express','auto']
const preference=z.object({
  teaching:teachingSchema.optional(),
  chapterExam:z.object({
    choiceCount:z.number().int().min(0).max(100),applicationCount:z.number().int().min(0).max(100)
  }).refine(x=>x.choiceCount+x.applicationCount>0).optional(),
  speed:z.enum(speeds).optional(),notes:z.string().max(2000).optional(),
  practice:z.object({choiceCount:z.number().int().min(0).max(100).optional(),
    applicationCount:z.number().int().min(0).max(100).optional(),
    difficulty:z.enum(['easy','normal','hard']).optional()}).passthrough().optional()
}).passthrough()
const schema=z.object({schemaVersion:z.literal(1),revision:z.number().int().nonnegative(),overrides:preference}).passthrough()
const encode=x=>JSON.stringify(x,null,2)+'\n'
const fail=(condition,message)=>requireOk(condition,message,409)
function stat(path){
  try{
    const s=lstatSync(path,{bigint:true})
    fail(!s.isSymbolicLink(),'禁止链接或目录跳转。')
    return s
  }catch(e){if(e.code==='ENOENT')return null;throw e}
}
function identity(path){
  const s=stat(path)
  fail(s?.isDirectory() && realpathSync.native(path).toLowerCase()===resolve(path).toLowerCase(),'目录不存在或经过重定向。')
  return s.dev+':'+s.ino
}
function inside(parent,path){
  const tail=relative(parent,path)
  return !isAbsolute(tail) && !tail.startsWith('..')
}
function locate(root,file,create=false){
  fail(/^(?:AGENTS\.md|复习进度交接\.md|\.review\/(?:route\.md|preferences\.json|preference-history\.jsonl|state\.json|units\/ch-[0-9]{2,5}\.md))$/.test(file),'未授权文件。')
  const path=join(root,file)
  for(const folder of [join(root,'.review'),join(root,'.review','units')]){
    if(!inside(folder,path))continue
    if(!stat(folder) && create)mkdirSync(folder)
    if(stat(folder))identity(folder)
  }
  const s=stat(path)
  if(s)fail(s.isFile() && s.nlink===1n && s.size<=2000000n,'文件类型或容量不受支持。')
  return path
}
function read(root,file){
  const path=locate(root,file)
  return stat(path)?readFileSync(path,'utf8'):null
}
function parseFile(raw,fn){
  try{return fn(raw)}catch{throw new Fault('课程记录格式未知或损坏，保留原文件，暂停写入。',409)}
}
const defaultPrefs={schemaVersion:1,revision:0,overrides:{}}
// Older quiz fragments have a JSON header. Never execute HTML or return question content.
function practiceHints(root){
  const folder=join(root,'tmp','review')
  const titles=[]
  try {
    identity(join(root,'tmp'))
    identity(folder)
    for(const name of readdirSync(folder).filter(n=>n.endsWith('.html')).slice(0,20)){
      const path=join(folder,name),s=stat(path)
      if(!s?.isFile() || s.nlink!==1n || s.size>500000n)continue
      const head=readFileSync(path,'utf8').slice(0,12000)
      const match=head.match(/<script type="application\/json" data-quiz-data>\{"id":"[\w-]+","title":"([^"<>\r\n]{1,100})","mode":"practice"/)
      if(match)titles.push(match[1])
    }
  }catch{/* Optional evidence only. */}
  return titles
}
// Only flag explicit instructions. Free text stays inert and is shown for review.
function conflicts(rules,old,next){
  if(!rules?.trim())return []
  const changes=[]
  const t=next.teaching??{}
  const language={zh:'中文',en:'英文',both:'中英双语'}
  const speed={low:'低档',medium:'中档',high:'高档',express:'极速',auto:'自动档'}
  const labels={explanation:'讲解|授课|教学语言',stem:'题干|出题|题目|试题',options:'选项',response:'作答|答题',terminology:'术语'}
  for(const line of rules.split(/[\n。；，,]/)){
    const text=line.trim()
    if(!text)continue
    const push=value=>changes.push({rule:text.slice(0,200),proposed:value})
    if(next.speed && old.speed!==next.speed && /速度|默认|档位/.test(text)){
      const value=text.match(/低档|中档|高档|极速|自动档/)?.[0]
      if(value && value!==speed[next.speed])push('教学速度 · '+speed[next.speed])
    }
    for(const [key,label] of Object.entries(labels)){
      if(!t[key]||t[key]===old.teaching?.[key]||!new RegExp(label).test(text))continue
      const wanted=text.match(/中英双语|双语|中文|英文|英语|汉语/)?.[0]
      if(!wanted)continue
      const value=wanted.includes('双语')?'both':['中文','汉语'].includes(wanted)?'zh':'en'
      if(value!==t[key])push(label.split('|')[0]+' · '+language[t[key]])
    }
    if(next.chapterExam && JSON.stringify(old.chapterExam)!==JSON.stringify(next.chapterExam)){
      const n=text.match(/(\d+)\s*道?\s*选择.*?(\d+)\s*道?\s*大题/)
      if(n && (+n[1]!==next.chapterExam.choiceCount || +n[2]!==next.chapterExam.applicationCount))
        push('章测 · '+next.chapterExam.choiceCount+' 选择 + '+next.chapterExam.applicationCount+' 大题')
    }
    if(next.notes && next.notes!==old.notes && /讲解|授课|题干|选项|作答|考试|试题|出题|教材|课件|优先|速度|必须|禁止/.test(text))
      push('新教学要求 · '+next.notes.slice(0,200))
    if(changes.length>=8)break
  }
  return changes
}
function inspect(row,unit){
  const get=name=>read(row.path,name)
  const state=parseFile(get('.review/state.json'),parseIndex)
  const prefs=parseFile(get('.review/preferences.json'),s=>s===null?defaultPrefs:schema.parse(JSON.parse(s.replace(/^\uFEFF/,''))))
  const route=get('.review/route.md')
  const legacy=get('复习进度交接.md')
  const rules=get('AGENTS.md')
  const target=unit??state?.activeUnit??'ch-01'
  requireOk(typeof target==='string' && unitPattern.test(target),'请指定 ch-01 形式的章节。')
  const markdown=get('.review/units/'+target+'.md')
  const inherited=rules?.match(/(?:默认|当前教学速度为)[“「]?(低档|中档|高档|极速|自动档)/)?.[1]
  const speed=prefs.overrides.speed??speeds[['低档','中档','高档','极速','自动档'].indexOf(inherited)]??'auto'
  const hints=state || route || legacy?[]:practiceHints(row.path)
  return {state,preferences:prefs,unit:target,unitDigest:digest(markdown),unitMarkdown:markdown,practiceHints:hints,
    route,routeDigest:digest(route),legacy,rules,speed,
    source:prefs.overrides.speed?'课程偏好':inherited?'课程规则':'默认',
    status:state?'可接续':legacy?'待核对旧交接':route?.trim()?'已有路线':hints.length?'待核对旧练习':'待确认路线'}
}

export function openCourses(data,afterWrite=()=>{}){
  const file=join(data,'courses.db')
  const existing=stat(file)
  fail(existing?existing.size>0n:!stat(join(data,'libraries'))&&!stat(join(data,'.courses-ready')),
    '课程库缺失或为空，请停服并恢复完整数据目录。')
  const db=new DatabaseSync(file)
  try{
  const sql=s=>db.prepare(s)
  fail(sql('PRAGMA quick_check').get().quick_check==='ok','课程库检查失败。')
  fail(sql('PRAGMA user_version').get().user_version<=1,'课程库版本过新。')
  db.exec(`PRAGMA synchronous=FULL; PRAGMA locking_mode=EXCLUSIVE;
    BEGIN IMMEDIATE;
    CREATE TABLE IF NOT EXISTS courses(id TEXT PRIMARY KEY,name TEXT NOT NULL UNIQUE,path TEXT UNIQUE,identity TEXT UNIQUE,writable INTEGER);
    CREATE TABLE IF NOT EXISTS agents(course TEXT PRIMARY KEY REFERENCES courses(id),
      provider TEXT NOT NULL CHECK(provider IN ('codex','dsh')), session_ref TEXT,
      last_connection TEXT, resume_policy TEXT NOT NULL DEFAULT 'auto');
    CREATE TABLE IF NOT EXISTS usage_limits(course TEXT PRIMARY KEY REFERENCES courses(id),single REAL NOT NULL,daily REAL NOT NULL);
    CREATE TABLE IF NOT EXISTS teaching_jobs(id TEXT PRIMARY KEY,course TEXT NOT NULL,digest TEXT NOT NULL,result TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS jobs_course ON teaching_jobs(course);
    CREATE TABLE IF NOT EXISTS planner(id INTEGER PRIMARY KEY,revision INTEGER,data TEXT);
    INSERT OR IGNORE INTO planner VALUES(1,0,'{}');
    CREATE TABLE IF NOT EXISTS current(singleton INTEGER PRIMARY KEY CHECK(singleton=1),course TEXT);
    INSERT OR IGNORE INTO current VALUES(1,'');
    CREATE TABLE IF NOT EXISTS operations(course TEXT,id TEXT,hash TEXT,changes TEXT,PRIMARY KEY(course,id));
    CREATE TABLE IF NOT EXISTS owned_locks(course TEXT PRIMARY KEY,identity TEXT);
    PRAGMA user_version=1;
    COMMIT;`)
  const active=()=>sql('SELECT course FROM current').get().course
  const list=()=>({active:active(),courses:sql('SELECT id,name,writable FROM courses ORDER BY rowid').all()})
  function agentInfo(id){
    const row=sql('SELECT provider,last_connection,resume_policy FROM agents WHERE course=?').get(id)
    return {provider:row?.provider??null,available:false,status:row?.provider?'on_demand':'not_connected',
      lastConnection:row?.last_connection??null,resumePolicy:row?.resume_policy??'auto'}
  }
  function bind(id,provider){
    requireOk(['codex','dsh'].includes(provider),'请选择 Codex 或 DSH。')
    const duplicate=!sql('INSERT INTO agents(course,provider) VALUES(?,?) ON CONFLICT(course) DO NOTHING').run(id,provider).changes
    const agent=agentInfo(id)
    requireOk(agent.provider===provider,'课程已绑定其他智能体，不能切换。',409)
    return {agent,duplicate}
  }
  function register({name,path,writable=false,provider}){
    requireOk(typeof name==='string' && name.trim() && name.length<=80 && !/[\\/:]/.test(name),'请输入简短、无路径的课程名称。')
    requireOk(typeof path==='string' && isAbsolute(path) && !/^[\\/]{2}/.test(path),'请使用本机课程目录的绝对路径。')
    const root=resolve(path)
    requireOk(root!==parse(root).root && !inside(data,root) && !inside(root,data) && !root.split(/[\\/]/).includes('.review'),'请选择独立的课程根目录。')
    const fingerprint=identity(root)
    const existing=sql('SELECT * FROM courses WHERE identity=? OR name=? OR path=?').get(fingerprint,name.trim(),root)
    if(existing){
      fail(existing.identity===fingerprint && existing.name===name.trim() && existing.writable===Number(writable===true),'课程名称、目录或权限冲突。')
      if(provider!==undefined)requireOk(agentInfo(existing.id).provider===provider,'已有课程请在课程页核对绑定。',409)
      return {id:existing.id,duplicate:true}
    }
    const id=randomUUID()
    db.exec('BEGIN IMMEDIATE')
    try{
      sql('INSERT INTO courses VALUES(?,?,?,?,?)').run(id,name.trim(),root,fingerprint,Number(writable===true))
      if(provider!==undefined)bind(id,provider)
      db.exec('COMMIT')
    }catch(e){db.exec('ROLLBACK');throw e}
    return {id,duplicate:false}
  }
  function lookup(id){
    const row=sql('SELECT * FROM courses WHERE id=?').get(id)
    requireOk(row,'请先在工作台注册课程。',403)
    fail(identity(row.path)===row.identity,'课程目录已更换，已停止访问。')
    return row
  }
  function select(id){
    if(id!=='')lookup(id)
    sql('UPDATE current SET course=?').run(id)
  }
  function apply(row,op,changes){
    const files=changes.map(c=>({...c,actual:digest(read(row.path,c.file))}))
    for(const c of files)fail(c.actual===c.before || c.actual===digest(c.text),'检测到外部修改，已停止恢复，请先核对原文件。')
    for(const c of files){
      if(c.actual===digest(c.text))continue
      const path=locate(row.path,c.file,true)
      const tmp=path+'.'+randomUUID()+'.tmp'
      writeFileSync(tmp,c.text,{flag:'wx',flush:true})
      // Windows can briefly hold the destination open after a read.
      for(let attempt=0;;attempt++){
        fail(digest(read(row.path,c.file))===c.before,'记录刚被修改，请核对。')
        try{renameSync(tmp,path);break}
        catch(error){
          if(attempt===5 || !['EPERM','EBUSY','EACCES'].includes(error.code))throw error
          Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,20*2**attempt)
        }
      }
      afterWrite(c.file)
    }
    for(const c of files)fail(read(row.path,c.file)===c.text,'文件写入复核失败。')
    sql('UPDATE operations SET changes=NULL WHERE course=? AND id=?').run(row.id,op)
  }
  function guard(row,fn){
    const review=join(row.path,'.review')
    if(!stat(review))mkdirSync(review)
    identity(review)
    const lock=join(review,'.checkpoint-lock')
    if(stat(lock)){
      const owned=sql('SELECT identity FROM owned_locks WHERE course=?').get(row.id)
      fail(owned && identity(lock)===owned.identity,'课程正在写入或上次写入异常退出，请先核对写入锁。')
      rmdirSync(lock)
    }
    mkdirSync(lock)
    try{
      sql('INSERT OR REPLACE INTO owned_locks VALUES(?,?)').run(row.id,identity(lock))
      return fn()
    }finally{
      rmdirSync(lock)
      sql('DELETE FROM owned_locks WHERE course=?').run(row.id)
    }
  }
  function recover(row){
    const ops=sql('SELECT * FROM operations WHERE course=? AND changes IS NOT NULL').all(row.id)
    if(ops.length)guard(row,()=>{for(const op of ops)apply(row,op.id,JSON.parse(op.changes))})
  }
  function run(action,input){
    const {courseId,unit,requestId}=input
    if(action==='list_courses')return list()
    if(action==='register')return register(input)
    requireOk(courseId && active()===courseId,'课程已切换，请重新读取当前课程。',403)
    const row=lookup(courseId)
    recover(row)
    if(action==='bind_agent')return bind(courseId,input.provider)
    if(action==='agent_status')return agentInfo(courseId)
    if(action==='permission'){
      requireOk(typeof input.writable==='boolean','请选择读取或保存权限。')
      sql('UPDATE courses SET writable=? WHERE id=?').run(Number(input.writable),courseId)
      return list()
    }
    if(action==='get_course_context'){
      const info=inspect(row,unit)
      const {rules,legacy,unitMarkdown,route,...summary}=info
      if(input.preferenceRevision!==undefined){
        const revision=input.preferenceRevision
        requireOk(Number.isSafeInteger(revision) && revision>=0 && revision<info.preferences.revision,'请选择已有的历史版本。')
        const raw=read(row.path,'.review/preference-history.jsonl')??''
        const entry=parseFile(raw,s=>s.split(/\r?\n/).filter(Boolean).map(line=>JSON.parse(line)).findLast(e=>e.revision===revision+1))
        const parsed=preference.safeParse(entry?.before)
        requireOk(parsed.success,'该版本没有可用的偏好记录。')
        return {courseId,revision,overrides:parsed.data}
      }
      const sections={rules,legacy,unitMarkdown,route}
      if(input.document){
        const text=sections[input.document]
        const offset=input.offset??0
        requireOk(Object.hasOwn(sections,input.document) && Number.isSafeInteger(offset) && offset>=0,'资料定位无效。')
        return {text:text?.slice(offset,offset+6000)??'',next:(text?.length??0)>offset+6000?offset+6000:null}
      }
      return {...summary,courseId,agent:agentInfo(courseId),name:row.name,writable:!!row.writable,
        preferencePreview:info.preferences.overrides.teaching?preview(info.preferences.overrides.teaching):[],
        sizes:Object.fromEntries(Object.entries(sections).map(([k,v])=>[k,v?.length??0])),
        unitPreview:unitMarkdown?.slice(-1200),routePreview:route?.slice(0,1200)}
    }
    requireOk(row.writable,'课程仅授权读取。',403)
    requireOk(typeof requestId==='string' && /^[a-zA-Z0-9_-]{1,96}$/.test(requestId),'需要稳定的请求编号。')
    const hash=digest(JSON.stringify([action,input]))
    const prior=sql('SELECT hash FROM operations WHERE course=? AND id=?').get(courseId,requestId)
    if(prior){
      fail(prior.hash===hash,'请求编号冲突。')
      return {saved:true,duplicate:true}
    }
    const info=inspect(row,unit)
    if(action==='save_checkpoint' && input.kind==='teaching'){
      fail(info.state || info.route?.trim() || ((info.legacy || info.practiceHints.length) && input.confirmedLegacy===true),'新课请先确认路线，旧记录需明确确认采用。')
    }
    return guard(row,()=>{
      const locked=inspect(row,unit)
      fail(info.unitDigest===locked.unitDigest && info.routeDigest===locked.routeDigest &&
        JSON.stringify(info.state)===JSON.stringify(locked.state) &&
        JSON.stringify(info.preferences)===JSON.stringify(locked.preferences),'课程刚被修改，请重新读取。')
      const now=new Date().toISOString()
      const changes=[]
      function put(name,text){
        requireOk(Buffer.byteLength(text)<=2000000,'文件超过大小限制。')
        const file='.review/'+name
        changes.push({file,text,before:digest(read(row.path,file))})
      }
      if(action==='set_preferences'){
        const old=info.preferences
        fail(input.expectedRevision===old.revision,'偏好已更新，请重新读取。')
        const updates=preference.safeParse(input.overrides)
        requireOk(updates.success,'偏好内容无效。')
        const overrides={...old.overrides}
        // Preserve legacy extension keys, never let a client add or edit them.
        for(const k of Object.keys(updates.data)){
          if(!Object.hasOwn(preference.shape,k))
            requireOk(Object.hasOwn(overrides,k) && JSON.stringify(overrides[k])===JSON.stringify(updates.data[k]),'未知的偏好字段。')
        }
        if(updates.data.teaching!==undefined){
          if(Object.keys(updates.data.teaching).length)overrides.teaching=updates.data.teaching
          else delete overrides.teaching
        }
        for(const k of ['speed','notes','practice','chapterExam']){
          if(updates.data[k]===undefined)delete overrides[k]
          else overrides[k]=updates.data[k]
        }
        const differences=conflicts(locked.rules,old.overrides,overrides)
        const confirmation=digest(JSON.stringify([row.id,old.revision,locked.rules,overrides]))
        if(differences.length && input.confirmedRulesDigest!==confirmation)
          return {saved:false,requiresConfirmation:true,differences,confirmation}
        const next={...old,revision:old.revision+1,overrides}
        const history=read(row.path,'.review/preference-history.jsonl')??''
        const entry={updatedAt:now,revision:next.revision,scope:'course',before:old.overrides,after:overrides}
        put('preference-history.jsonl',history+(history && !history.endsWith('\n')?'\n':'')+JSON.stringify(entry)+'\n')
        put('preferences.json',encode(next))
      }else if(action==='confirm_route'){
        requireOk(input.confirmed===true && typeof input.route==='string' && input.route.trim(),'请确认复习路线。')
        fail(input.expectedDigest===info.routeDigest,'路线已经变更。')
        put('route.md',input.route.trimEnd()+'\n')
      }else if(action==='save_checkpoint'){
        try{checkRequest(input)}catch{throw new Fault('停点格式无效，请核对章节、版本与摘要。')}
        fail(input.expectedUnitDigest===info.unitDigest,'章节已更新，请重读后再保存。')
        const teaching=input.kind==='teaching'
        if(teaching){
          fail(input.expectedRevision===(info.state?.revision??0),'教学索引已更新。')
          fail(input.resume.activeUnit===unit,'章节与主线停点不一致。')
        }else fail(info.unitMarkdown!==null,'补测必须指定已有章节。')
        put('units/'+unit+'.md',input.unitMarkdown.trimEnd()+'\n')
        if(teaching)put('state.json',encode({...info.state,schemaVersion:1,revision:input.expectedRevision+1,...checkedResume(input.resume),updatedAt:now}))
      }else throw new Fault('未知课程操作。')
      sql('INSERT INTO operations VALUES(?,?,?,?)').run(row.id,requestId,hash,JSON.stringify(changes))
      apply(row,requestId,changes)
      return {saved:true,duplicate:false}
    })
  }
  function report(state,id=active()){
    if(!id)return mastery(state)
    const row=lookup(id)
    if(id===active())recover(row)
    return mastery(state,read(row.path,'.review/route.md')??'',unit=>
      read(row.path,'.review/units/'+unit+'.md')??'')
  }
  function settings(data,revision){
    const current=sql('SELECT revision,data FROM planner WHERE id=1').get()
    if(data!==undefined && current.data!==data){
      requireOk(current.revision===revision,'计划已更新，请刷新后重试。',409)
      sql('UPDATE planner SET data=?, revision=revision+1 WHERE id=1').run(data)
      return {revision:revision+1,config:JSON.parse(data)}
    }
    return {revision:current.revision,config:JSON.parse(current.data)}
  }
  if(!stat(join(data,'.courses-ready')))writeFileSync(join(data,'.courses-ready'),'1',{flag:'wx',flush:true})
  const jobs={
    history:(course,since)=>sql("SELECT result FROM teaching_jobs WHERE course=? AND json_extract(result,'$.started')>=? ORDER BY rowid DESC").iterate(course,since),
    limits:course=>sql('SELECT single,daily FROM usage_limits WHERE course=?').get(course),
    setLimits:(course,single,daily)=>sql('INSERT INTO usage_limits VALUES(?,?,?) ON CONFLICT(course) DO UPDATE SET single=excluded.single,daily=excluded.daily').run(course,single,daily),
    get:(course,id)=>id?sql('SELECT * FROM teaching_jobs WHERE course=? AND id=?').get(course,id):
      sql('SELECT * FROM teaching_jobs WHERE course=? ORDER BY rowid DESC LIMIT 1').get(course),
    add:(course,id,digest,result)=>sql('INSERT INTO teaching_jobs VALUES(?,?,?,?)').run(id,course,digest,JSON.stringify(result)),
    update:(course,result)=>sql('UPDATE teaching_jobs SET result=? WHERE course=? AND id=?').run(JSON.stringify(result),course,result.id),
    interrupted:()=>sql("SELECT course,result FROM teaching_jobs WHERE json_extract(result,'$.state')='running'").all(),
    next:(course,lesson)=>sql("SELECT result FROM teaching_jobs WHERE course=? AND json_extract(result,'$.sourceLesson')=? AND json_extract(result,'$.kind')='next' AND json_extract(result,'$.state')='done' ORDER BY rowid DESC LIMIT 1").get(course,lesson),
    thread:course=>sql('SELECT session_ref FROM agents WHERE course=?').get(course)?.session_ref,
    connect:(course,id)=>sql("UPDATE agents SET session_ref=?,last_connection=? WHERE course=? AND provider IN ('codex','dsh')").run(id,new Date().toISOString(),course)
  }
  return {jobs,run,active,select,lookup,report,settings,close:()=>db.close()}
  }catch(error){db.close();throw error}
}
