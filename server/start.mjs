import { createServer } from 'node:http'
import { randomBytes } from 'node:crypto'
import { readFileSync, writeFileSync, existsSync, unlinkSync } from 'node:fs'
import { join, extname } from 'node:path'
import { spawn } from 'node:child_process'
import { openStore, Fault, requireOk, limit } from './store.mjs'
import { teaching } from './teaching.mjs'
import { classroom } from './lessons.mjs'
import { provisional } from './grading.mjs'
import { createTools } from './tools.mjs'
import { planning } from './planner.mjs'
import { openCourses } from './courses.mjs'
import { root, data, runtime } from './paths.mjs'

const port=Number(process.env.REVIEWLOOP_PORT??43127)
const secret=()=>randomBytes(32).toString('hex')
const web=secret(),mcp=secret()
let store,tools,origin,registry,base,teacher
function switchCourse(id){
  if(id)registry.lookup(id)
  if(store && id===registry.active())return
  teacher?.cancel()
  const next=id?openStore(join(data,'libraries',id)):base
  try{registry.select(id)}
  catch(error){if(next!==base)next.close();throw error}
  if(store && store!==base)store.close()
  store=next
  tools=createTools(store,origin,registry)
}
const mime={'.html':'text/html; charset=utf-8','.js':'text/javascript','.css':'text/css','.svg':'image/svg+xml','.woff':'font/woff','.woff2':'font/woff2','.ttf':'font/ttf','.jpg':'image/jpeg','.png':'image/png'}
async function body(req){
  let size=0,chunks=[]
  for await(const chunk of req){
    size+=chunk.length
    requireOk(size<=limit,'请求超过 128 MiB。',413)
    chunks.push(chunk)
  }
  try{
    const value=JSON.parse(Buffer.concat(chunks))
    requireOk(value && typeof value==='object','无效请求。')
    return value
  }catch{throw new Fault('JSON 读取失败。')}
}
// Keep unreleased exam keys out of normal browser sync. The owner's explicit
// full backup is separate and must retain them for disaster recovery.
function browserState(current){
  const submitted=new Set(current.state.attempts.filter(a=>a.submittedAt).map(a=>a.examId))
  for(const exam of current.state.issuedExams??[])if(!submitted.has(exam.id))delete exam.keys
  return current
}
let lastClient
function handle(path,input){
  if(path==='/api/planner')return planning(input,registry,store,data)
  if(path==='/api/courses'){
    if(input.action==='select'){
      requireOk(typeof input.courseId==='string','请指定课程。')
      switchCourse(input.courseId)
      return registry.run('list_courses',{})
    }
    return registry.run(input.action,input)
  }
  if(path==='/api/connection')return {lastClient}
  if(path==='/api/mcp'){
    lastClient=new Date().toISOString()
    const args=input.arguments??{}
    if(['list_courses','get_course_context','save_checkpoint','set_preferences'].includes(input.name)){
      const value=registry.run(input.name,args)
      return {content:[{type:'text',text:JSON.stringify(value)}],structuredContent:value}
    }
    requireOk((args.courseId??'')===registry.active(),'请选择匹配的课程。',403)
    return tools.run(input)
  }
  switch(path){
    case '/api/teach':return teacher.handle(input,store,tools)
    case '/api/classroom':{
      const courseId=registry.active()
      const result=classroom(store,courseId,input)
      return ['list','read'].includes(input.action)?{...result,courseId,agent:registry.run('agent_status',{courseId})}:result
    }
    case '/api/inbox-access':
      requireOk(registry.active(),'请先选择课程。')
      return store.consent(input.enabled)
    case '/api/backfill':return store.backfill(input)
    case '/api/provisional':{
      const state=store.load().state
      const a=state.attempts.find(x=>x.id===input.attemptId && x.submittedAt)
      requireOk(a,'仅可查看已交卷的暂定分。')
      const {items,...summary}=provisional(state,a)
      return {...summary,items:items.map(({questionId,score})=>({questionId,score}))}
    }
    case '/api/mastery':return registry.report(store.load().state)
    case '/api/state':return {...browserState(store.load()),courseName:registry.run('list_courses',{}).courses.find(c=>c.id===registry.active())?.name}
    case '/api/revision':return {revision:store.revision(),courseId:registry.active()}
    case '/api/commit':return browserState(store.commit(input))
    case '/api/restore':
      if(input.backup?.classroom?.length){
        const courseId=registry.active()
        requireOk(courseId && registry.run('list_courses',{}).courses.find(c=>c.id===courseId)?.writable,'请选择允许写入的课程恢复讲义。',403)
      }
      return browserState(store.commit(input,true))
    case '/api/backup':return store.backup()
    case '/api/images':{
      requireOk(Array.isArray(input.ids) && input.ids.every(s=>typeof s==='string'),'图片编号无效。')
      return Array.from(new Set(input.ids),store.image)
    }
    case '/api/health':return store.health()
    case '/api/grant':return {...tools.grant(input.attemptId),courseId:registry.active()||undefined}
    default:throw new Fault('接口不存在。',404)
  }
}
const app=createServer(async(req,res)=>{
  res.setHeader('Cache-Control','no-store')
  res.setHeader('Referrer-Policy','no-referrer')
  res.setHeader('X-Content-Type-Options','nosniff')
  res.setHeader('Content-Security-Policy',"default-src 'self'; object-src 'none'; frame-ancestors 'none'; base-uri 'none'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; font-src 'self' data:")
  res.setHeader('Content-Type','application/json; charset=utf-8')
  try{
    requireOk('http://'+req.headers.host===origin && (!req.headers.origin || req.headers.origin===origin),'仅允许本机同源请求。',403)
    const path=req.url.split('?')[0]
    if(req.method==='GET'){
      if(path==='/health')return res.end(JSON.stringify({ok:store.health().version==='2.0.0',version:'2.0.0'}))
      const file=path==='/'?'index.html':path.slice(1)
      requireOk(/^(index\.html|favicon\.svg|assets\/[\w.-]+)$/.test(file) && mime[extname(file)],'页面不存在。',404)
      const content=readFileSync(join(root,'dist',file))
      res.setHeader('Content-Type',mime[extname(file)])
      return res.end(content)
    }
    requireOk(req.method==='POST' && req.headers.authorization==='Bearer '+(path==='/api/mcp'?mcp:web),'连接已失效，请重新启动 ReviewLoop 并在新页面打开。',403)
    requireOk(req.headers['content-type']?.startsWith('application/json'),'仅接受 JSON。')
    const input=await body(req)
    if(path!=='/api/mcp' && path!=='/api/courses' && req.headers['x-reviewloop-library']){
      requireOk(req.headers['x-reviewloop-library']===store.uuid,'当前课程已经切换，请刷新页面。',409)
    }
    if(path==='/api/teach')requireOk(req.headers['x-reviewloop-library']===store.uuid,'请刷新课程。',403)
    res.end(JSON.stringify(handle(path,input)))
  }catch(e){
    res.statusCode=e instanceof Fault?e.status:500
    res.end(JSON.stringify({error:e instanceof Fault?e.message:'本地读写失败，请检查空间、文件权限及备份。'}))
  }
})
function stop(){
  teacher?.cancel()
  app.close(()=>{
    if(existsSync(runtime) && JSON.parse(readFileSync(runtime)).web===web)unlinkSync(runtime)
    if(store!==base)store?.close()
    base?.close()
    registry?.close()
  })
}
function openPage({origin,web}){
  if(process.argv.includes('--no-open'))return
  const child=spawn('rundll32.exe',['url.dll,FileProtocolHandler',origin+'/#pair='+web],{windowsHide:true,stdio:'ignore'})
  child.unref()
  child.on('error',()=>console.error('浏览器启动失败，请检查 Windows 默认浏览器。'))
}
app.on('error',async e=>{
  if(e.code==='EADDRINUSE' && existsSync(runtime)){
    try{
      const session=JSON.parse(readFileSync(runtime))
      if(session.origin==='http://127.0.0.1:'+port && session.pid){
        process.kill(session.pid,0)
        console.log('ReviewLoop 已运行。')
        openPage(session)
        return
      }
    }catch{}
  }
  console.error('无法监听本机端口，请检查端口占用。')
  process.exitCode=1
})
app.listen(port,'127.0.0.1',()=>{
  try{
    requireOk(existsSync(join(root,'dist','index.html')),'请先运行 npm run build。')
    origin='http://127.0.0.1:'+app.address().port
    base=openStore(data)
    registry=openCourses(data)
    teacher=teaching(registry,data)
    try{switchCourse(registry.active())}
    catch{
      console.error('上次课程目录或资料库不可用，已返回原工作台。')
      switchCourse('')
    }
    writeFileSync(runtime,JSON.stringify({origin,web,mcp,pid:process.pid}),{mode:0o600})
    console.log('ReviewLoop v2.0.0 已就绪 · '+origin+' · Ctrl+C 停止')
    openPage({origin,web})
    for(const signal of ['SIGINT','SIGTERM'])process.once(signal,stop)
  }catch(e){
    console.error(e instanceof Fault?e.message:'初始化失败，请检查数据目录权限、数据库和磁盘空间。')
    app.close()
    if(store!==base)store?.close()
    base?.close()
    registry?.close()
    process.exitCode=1
  }
})
