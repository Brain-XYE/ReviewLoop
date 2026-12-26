import {readdirSync,existsSync,readFileSync,writeFileSync,cpSync,renameSync,mkdirSync,lstatSync,rmSync,mkdtempSync} from 'node:fs'
import {join,isAbsolute,basename} from 'node:path'
import {createHash} from 'node:crypto'
const base=process.env.LOCALAPPDATA
if(!base||!isAbsolute(base))throw Error('缺少本地应用目录')
const home=join(base,'ReviewLoop'),app=join(home,'app'),data=join(home,'data')
const source=join(import.meta.dirname,'app')
function check(path){
  if(existsSync(path)&&lstatSync(path).isSymbolicLink())throw Error('拒绝链接目录')
}
function copy(from,to){
  cpSync(from,to,{recursive:true,errorOnExist:true,force:false,filter:path=>{
    check(path)
    return basename(path)!=='session.json'
  }})
}
function digest(path){return createHash('sha256').update(readFileSync(path)).digest('hex')}
function fingerprint(path){return lstatSync(path).isDirectory()?'directory':digest(path)}
function swapDirectory(from,to){
  for(let attempt=0;;attempt++){
    check(from)
    if(existsSync(to))throw Error('目标目录已出现，已取消替换。')
    try{renameSync(from,to);return}
    catch(error){
      if(attempt===6 || !['EPERM','EBUSY','EACCES'].includes(error.code))throw error
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,30*2**attempt)
    }
  }
}
function run(){
  const action=process.argv[2]
  if(!['Install','Uninstall'].includes(action))throw Error('请使用安装包内的入口')
  for(const path of [home,app,data,join(home,'backups')])check(path)
  const marker=join(home,'.reviewloop-install')
  if(existsSync(home)){
    check(marker)
    if(!existsSync(marker)||readFileSync(marker,'utf8')!=='ReviewLoop Windows x64')throw Error('目录已存在，未识别为本程序安装目录')
  }else{
    if(action==='Uninstall')throw Error('未安装')
    mkdirSync(home)
    writeFileSync(marker,'ReviewLoop Windows x64',{flag:'wx'})
  }
  const session=join(data,'session.json')
  if(existsSync(session)){
    try{process.kill(JSON.parse(readFileSync(session)).pid,0);throw Error('请先关闭工作台服务')}
    catch(e){if(e.code!=='ESRCH')throw e}
  }
  if(existsSync(app)&&(!existsSync(join(app,'package.json'))||JSON.parse(readFileSync(join(app,'package.json'))).name!=='reviewloop'))throw Error('无法识别已有程序')
  if(existsSync(app)){
    const expected=JSON.parse(readFileSync(join(app,'installed.json')))
    for(const file of readdirSync(app,{recursive:true})){
      const path=join(app,file)
      check(path)
      if(file!=='installed.json'&&(!Object.hasOwn(expected,file)||expected[file]!==fingerprint(path)))throw Error('程序目录中有新增或修改的文件，请移出后重试。')
    }
  }
  if(action==='Uninstall'){
    if(existsSync(app))rmSync(app,{recursive:true,maxRetries:5})
    console.log('已移除程序，保留 data、备份和外部课程。请按说明移除自行添加的 Codex 配置。')
    return
  }
  if(existsSync(data)){
    const backup=join(home,'backups',String(Date.now()))
    copy(data,backup)
    for(const file of listFiles(data)){
      if(digest(join(data,file))!==digest(join(backup,file)))throw Error('备份校验失败')
    }
  }
  const tmp=mkdtempSync(join(home,'setup-')),next=join(tmp,'next'),old=join(tmp,'old')
  copy(source,next)
  const quote=name=>JSON.stringify(join(app,name))
  writeFileSync(join(next,'Codex.txt'),`可选连接 · 先启动 Start.cmd。关闭 Codex 后，在自己的 CODEX_HOME（默认用户目录下 .codex）备份 config.toml。
仅在不存在同名配置时把以下三行和 env 行追加到文件末尾。

[mcp_servers.reviewloop]
command = ${quote('node.exe')}
args = [${quote('server/mcp.mjs')}]
env = { REVIEWLOOP_DATA = ${JSON.stringify(data)} }

将本目录 skills 内的 review-loop 文件夹复制到 CODEX_HOME 下的 skills，若已存在请先比较，勿覆盖。保留 review-mode。
重启 Codex，选择 review-loop，请它读取当前课程摘要。仅对信任的课程开启写入。卸载时仅撤回自行添加的配置和技能。`)
  const manifest=readdirSync(next,{recursive:true}).map(f=>[f,fingerprint(join(next,f))])
  writeFileSync(join(next,'installed.json'),JSON.stringify(Object.fromEntries(manifest)))
  if(existsSync(app))swapDirectory(app,old)
  try{swapDirectory(next,app)}catch(e){if(existsSync(old))swapDirectory(old,app);throw e}
  rmSync(tmp,{recursive:true,maxRetries:5})
  console.log('已安装 v1.0.0，双击 Start.cmd 开始。')
}
function listFiles(dir){
  return readdirSync(dir,{recursive:true}).filter(f=>basename(f)!=='session.json'&&lstatSync(join(dir,f)).isFile())
}
try{run()}catch(e){console.error(e.code?'操作失败，请关闭服务并检查权限、空间和目录。'+e.code:e.message);process.exitCode=1}

