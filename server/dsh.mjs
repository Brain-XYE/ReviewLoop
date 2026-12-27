import {spawn,execFileSync} from 'node:child_process'
import {readdirSync,mkdirSync,writeFileSync,existsSync,mkdtempSync,rmSync} from 'node:fs'
import {join,resolve} from 'node:path'
import {createInterface} from 'node:readline'

const disabled='tool-plugin-manager tool-bash tool-pwsh tool-jobs tool-fs tool-fs-search agent-instructions skill-filesystem tool-skill tool-agent-team tool-subagent-control tool-subagent tool-subagent-fork tool-workflow tool-todo tool-goal tool-web'.split(' ')
export async function dsh({home,thread,ephemeral,prompt,signal,onThread,onText,onUsage}){
  home=resolve(home)
  mkdirSync(home,{recursive:true})
  if(ephemeral)home=mkdtempSync(join(home,'once-'))
  try{
    const cwd=join(home,'work'),patch=join(home,'text.yml')
    mkdirSync(cwd,{recursive:true})
    writeFileSync(patch,disabled.map(id=>'- id: '+id+'\n  disabled: true\n').join(''))
    const root=process.env.REVIEWLOOP_DSH_ROOT||'D:/dsh'
    const exe=join(root,'DeepSeek Harness.exe')
    if(!existsSync(exe))throw Error('install')
    if(thread){
      const sessions=join(home,'sessions')
      if(!/^session-[\w-]+$/.test(thread)||!existsSync(sessions)||
        !readdirSync(sessions).some(dir=>existsSync(join(sessions,dir,thread,'session.v4.jsonl.zstd'))))
        throw Error('thread/resume')
    }
    let key=process.env.DEEPSEEK_API_KEY
    if(!key)try{
      key=execFileSync('python',['-I','-c',`import pathlib,yaml
print(yaml.safe_load((pathlib.Path.home()/'.dsh/.credentials.yaml').read_text('utf8'))['refs']['DEEPSEEK_API_KEY'])`],{encoding:'utf8',windowsHide:true,stdio:['ignore','pipe','ignore'],timeout:5000}).trim()
    }catch{throw Error('login')}
    signal.throwIfAborted()
    const args=['--expose-internals',join(root,'resources/app.asar/dsh/node_modules/@deepseek-ai/dsh-desktop-host/lib/cli.js'),'--profile','headless','--patch',patch,'--permission-mode','read-only','--approval-policy','never','--json',...(thread?['--session-id',thread]:[]),'-']
    const env={DSH_HOME:home,ELECTRON_RUN_AS_NODE:'1',DEEPSEEK_API_KEY:key}
    for(const k of ['SystemRoot','PATH','TEMP','TMP','USERPROFILE','LOCALAPPDATA','APPDATA'])env[k]=process.env[k]
    return await new Promise((ok,fail)=>{
      const child=spawn(exe,args,{cwd,env,signal,windowsHide:true,stdio:['pipe','pipe','ignore']})
      let sid,text='',bad=false
      child.on('error',fail)
      child.stdin.on('error',()=>{})
      createInterface({input:child.stdout}).on('line',line=>{
        let e
        try{e=JSON.parse(line)}catch{return}
        sid??=e.sessionId
        if(e.type==='text'){text+=e.text??e.delta??e.content??'';onText(text)}
        if(e.type==='status'&&e.usage)onUsage(e.usage)
        if(/tool|error/.test(e.type))bad=true
      })
      child.on('close',rc=>{
        if(rc||bad||!sid||thread&&sid!==thread||!text)return fail(Error('exit'))
        onThread(sid,'deepseek-flash')
        ok({text:text.trim(),streamed:true})
      })
      const schema=prompt.startsWith('按本章资料和往年题风格生成新卷')?
        '例如 {"choice":[["计算 16+9","25","24","A","加法"]],"long":[["写出 12+17 的步骤","先算个位再算十位，得29","加法"]]}。示例仅展示类型，切勿照抄。各行严格使用字符串，行数按下文，题干互异，勿用 LaTeX。\n':''
      child.stdin.end('只输出要求的正文或 JSON，不要调用工具或使用代码围栏。\n'+schema+prompt)
    })
  }finally{if(ephemeral)rmSync(home,{recursive:true,force:true})}
}
