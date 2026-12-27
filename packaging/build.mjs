import {cpSync,mkdirSync,mkdtempSync,writeFileSync,readFileSync,readdirSync} from 'node:fs'
import {join,resolve} from 'node:path'
import {execFileSync} from 'node:child_process'
if(process.platform!=='win32'||process.arch!=='x64'||process.version!=='v24.19.0')throw Error('需要与 LICENSE.Node 对应的 Windows x64 Node v24.19.0')
mkdirSync('release',{recursive:true})
const stage=mkdtempSync(resolve('release/build-')),app=join(stage,'app')
mkdirSync(app)
const notices=readFileSync('THIRD_PARTY_NOTICES.txt','utf8')
for(const [path,pkg] of Object.entries(JSON.parse(readFileSync('package-lock.json')).packages)){
  if(path && !pkg.dev && !notices.includes(path.split('node_modules/').at(-1)+' '+pkg.version))throw Error('缺少第三方声明 '+path)
}
const server=['codex','dsh','study','teaching','usage','courses','grading','learning','lessons','mcp','paths','planner','start','store','tools'].map(n=>'server/'+n+'.mjs')
const skill=['LICENSE','SKILL.md','agents/openai.yaml','assets/quiz.example.json','assets/quiz.fragment.html',
  'scripts/checkpoint.mjs','scripts/render-quiz.mjs',...['assessment','course-state','grading','interaction','learning','mastery','teaching-and-feedback'].map(n=>'references/'+n+'.md')]
for(const name of ['docs/INSTALL.md','docs/MANUAL.md','docs/MCP.md','docs/tools.json','CHANGELOG.md',...server,...skill.map(n=>'skills/review-loop/'+n),'dist','.runtime/local.js','node_modules/zod','LICENSE','LICENSE.StudyLoop','THIRD_PARTY_NOTICES.txt']){
  cpSync(name,join(app,name),{recursive:true,filter:path=>!/[\\/]zod[\\/](src|v3)([\\/]|$)/.test(path)})
}
for(const file of ['notes.md','route.md','paper.json']){
  const path=join('examples','river',file)
  cpSync(path,join(stage,path))
}
cpSync(process.execPath,join(app,'node.exe'))
cpSync('packaging/LICENSE.Node',join(app,'LICENSE.Node'))
cpSync('packaging/LICENSE.KaTeX-Fonts',join(app,'LICENSE.KaTeX-Fonts'))
cpSync('packaging/setup.mjs',join(stage,'setup.mjs'))
cpSync('packaging/使用说明.txt',join(stage,'README.txt'))
writeFileSync(join(app,'package.json'),JSON.stringify({name:'reviewloop',type:'module',version:'2.0.0',license:'MIT'}))
writeFileSync(join(app,'Start.cmd'),['@echo off','setlocal','chcp 65001 >nul','set "REVIEWLOOP_DATA=%~dp0..\\data"','"%~dp0node.exe" "%~dp0server\\start.mjs" %*','if errorlevel 1 pause',''].join('\r\n'))
for(const action of ['Install','Uninstall']){
  writeFileSync(join(stage,action+'.cmd'),['@echo off','setlocal','chcp 65001 >nul','"%~dp0app\\node.exe" "%~dp0setup.mjs" '+action,'if errorlevel 1 (','  if /i not "%~1"=="/quiet" pause','  exit /b 1',')','if /i "%~1"=="/quiet" exit /b 0','if "'+action+'"=="Install" start "" "%LOCALAPPDATA%\\ReviewLoop\\app"','pause',''].join('\r\n'))
}
for(const name of readdirSync(stage,{recursive:true,withFileTypes:true})){
  const rel=join(name.parentPath,name.name).slice(stage.length+1).replaceAll('\\','/')
  if(name.isFile() && rel.startsWith('app/dist/') && !/^app\/dist\/(index\.html|favicon\.svg|assets\/[\w.-]+\.(js|css|ttf|woff2?))$/.test(rel))throw Error('未知网页资源')
  if(name.isSymbolicLink()||/^(session\.json|\.review|\.local|\.codex|\.env.*|config\.toml|HANDOFF\.md|attachments|.*\.db.*|.*\.(sqlite3?|log|map|pem|key|jsonl|pdf|docx?|pptx?))$/i.test(name.name))throw Error(name.name)
  if(name.isFile() && name.name!=='node.exe' && /[a-z]:[\\/]+Users[\\/]+|-----BEGIN (?:RSA |OPENSSH )?PRIVATE KEY-----|#pair=[a-f0-9]{64}/i.test(readFileSync(join(name.parentPath,name.name),'utf8')))throw Error(name.name)
}
const zip=resolve('release/ReviewLoop-2.0.0-win-x64.zip')
execFileSync('tar.exe',['-acf',zip,'-C',stage,'Install.cmd','Uninstall.cmd','README.txt','setup.mjs','app','examples'])
console.log('Windows x64 ZIP 已生成')
