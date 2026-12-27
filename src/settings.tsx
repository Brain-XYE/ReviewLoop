import {Usage} from './usage'
import { useEffect, useState } from 'react'
import { z } from 'zod'
import { ArrowDownToLine, BookOpen, Clipboard, Database, FileCode2, HardDrive, Monitor, Moon, Sun, Upload } from 'lucide-react'
import { useApp } from './context'
import { backupSchema, formatDate, formatError, gradeSchema, parseInput, questionSetSchema, submissionSchema, type Backup, type State } from './model'
import { copy, downloadJSON, stringify } from './export'
import { conflicts, local, parseBackup, previewRestore, restoreBackup, saveBackup } from './storage'
import { analysisPrompt, gradingPrompt, markdownExample, protocols, questionPrompt, retryPrompt, summaryPrompt } from './protocol'
import { Badge, Notice } from './ui'

export function ProtocolPage() {
  const { toast, go } = useApp()
  const [index, setIndex] = useState(0)
  const protocol = protocols[index]
  const schema = [questionSetSchema, submissionSchema, gradeSchema][index]
  const copyIt = async (text: string) => {
    try { await copy(text); toast('已复制到剪贴板。') }
    catch (error) { toast(formatError(error), true) }
  }
  return <>
    <div className="page-title"><div><h1>AI 对接与格式协议</h1><p>通过复制和文件交换，把题库、答卷与 ChatGPT 接在一起。</p></div><button className="btn" onClick={() => go('import')}><Upload size={16} />去导入题目</button></div>
    <section className="card flow">
      <div className="tabs">{protocols.map((p, i) => <button key={p.title} className={index === i ? 'active' : ''} onClick={() => setIndex(i)}>{p.title}</button>)}</div>
      <div className="section-head"><div><h2>{protocol.purpose}</h2><p className="meta">{protocol.title} · Schema Version 1</p></div>
        <div className="actions"><button className="btn small" onClick={() => void copyIt(stringify(protocol.example))}><Clipboard size={15} />复制 JSON 模板</button>
          <button className="btn small" onClick={() => downloadJSON(protocol.title + '-v1.json', protocol.example)}><ArrowDownToLine size={15} />下载示例</button>
          <button className="btn small" onClick={() => downloadJSON(protocol.title + '-schema-v1.json', z.toJSONSchema(schema, { io: 'input', unrepresentable: 'any' }))}>下载 JSON Schema</button></div>
      </div>
      <p>{protocol.fields}</p>
      <pre className="code-preview">{stringify(protocol.example)}</pre>
      {index === 0 && <details><summary>Markdown 导入格式</summary><div className="inset flow"><p>一份 Markdown 对应一份试卷。所有 ID 规则与 JSON 相同。带图试卷可使用 JSON 的 media 与 graph 字段，或在表单添加题图。</p><div><button className="btn small" onClick={() => void copyIt(markdownExample)}><Clipboard size={15} />复制 Markdown 模板</button></div><pre className="code-preview">{markdownExample}</pre></div></details>}
    </section>
    <section className="card flow"><div className="section-head"><h2>可直接复制的 AI 提示词</h2><FileCode2 size={19} className="muted" /></div>
      {([
        ['AI 出题提示词', questionPrompt], ['AI 批改提示词', gradingPrompt], ['AI 错题分析提示词', analysisPrompt],
        ['AI 专项强化训练提示词', retryPrompt], ['AI 阶段性学习总结提示词', summaryPrompt],
      ] as const).map(([title, prompt]) => <details className="prompt-item" key={title}><summary>{title}</summary><div className="inset flow"><p className="prompt-text">{prompt}</p><div><button className="btn" onClick={() => void copyIt(prompt)}><Clipboard size={16} />复制提示词</button></div></div></details>)}
    </section>
  </>
}

export function SettingsPage() {
  const { state, apply, setState, toast } = useApp()
  const [backup, setBackup] = useState<Backup>()
  const [busy, setBusy] = useState(false)
  const [failure, setFailure] = useState('')
  const [space, setSpace] = useState('')
  const [connection,setConnection]=useState('')
  const [selectedTheme, setSelectedTheme] = useState(state.theme)
  useEffect(() => setSelectedTheme(state.theme), [state.theme])
  async function run(task: () => Promise<void>) {
    setBusy(true); setFailure('')
    try { await task() } catch (error) { setFailure(formatError(error)) }
    finally { setBusy(false) }
  }
  async function choose(file?: File) {
    setBackup(undefined)
    if (!file) return
    await run(async () => {
      if (file.size > 128*1024**2) throw Error("备份超过 128 MiB。")
      const draft = parseBackup(parseInput(await file.text()))
      previewRestore(state, draft)
      setBackup(draft)
    })
  }
  async function changeTheme(theme: State['theme']) {
    setSelectedTheme(theme)
    await run(async () => {
      try { await apply(s => ({ ...s, theme })) }
      catch (error) { setSelectedTheme(state.theme); throw error }
    })
  }
  return <>
    <div className="page-title"><div><h1>设置与备份</h1><p>管理显示主题和本地学习数据。</p></div></div>
    <Usage/>
    <section className="card flow"><div className="section-head wrap"><h2>使用帮助与 AI 连接</h2>
      <a href="#home?guide=1">重新查看新手引导</a></div>
      <p>在已连接的客户端说「用 ReviewLoop 列出课程」，然后检查最近请求。首次配置请查看安装目录的 Codex.txt。</p>
      <div><button className="btn" disabled={busy} onClick={()=>void run(async()=>{
        const {lastClient}=await local<{lastClient?:string}>('connection')
        setConnection(lastClient?'本次启动最近收到 MCP 请求 · '+new Date(lastClient).toLocaleString()+'。不代表客户端仍在线。':'本次启动尚未收到 MCP 请求。请核对客户端与本地服务的数据目录。')
      })}>检查 AI 连接</button></div>
      {connection && <p role="status">{connection}</p>}
    </section>
    <section className="card flow"><div className="section-head"><h2>外观</h2><Sun size={19} className="muted" /></div>
      <div className="mode-options three">
        {([{ key: 'light', name: '浅色模式', icon: Sun }, { key: 'dark', name: '深色模式', icon: Moon }, { key: 'system', name: '跟随系统', icon: Monitor }] as const).map(({ key, name, icon: Icon }) =>
          <label className={selectedTheme === key ? 'on' : ''} key={key}><input type="radio" name="theme" checked={selectedTheme === key} onChange={() => void changeTheme(key)} /><Icon size={18} /><strong>{name}</strong></label>)}
      </div>
    </section>
    <section className="card flow">
      <div className="section-head"><div><h2>备份与恢复</h2><p className="meta">答卷、批改、订正、图片和主题均包含在备份中。</p></div><Database size={19} className="muted" /></div>
      <div className="actions wrap">
        <button className="btn primary" disabled={busy} onClick={() => void run(async () => {
          const snapshot = backupSchema.parse(await saveBackup())
          downloadJSON('StudyLoop-Backup-' + snapshot.exportedAt.slice(0, 10) + '.json', snapshot)
          toast('已导出完整备份。')
        })}><ArrowDownToLine size={16} />下载完整备份</button>
        <label className="btn file-button"><Upload size={16} />选择备份文件<input type="file" accept=".json" aria-label="选择备份文件" disabled={busy} onChange={e => { void choose(e.target.files?.[0]); e.target.value = '' }} /></label>
      </div>
      <Notice kind="error" message={failure} />
      {backup && <section className="part flow" aria-label="备份恢复预览">
        <div className="toolbar"><div><strong>备份校验通过</strong><p className="meta">{formatDate(backup.exportedAt)} · Schema Version {backup.schemaVersion}</p></div><Badge tone="teal">可合并</Badge></div>
        <div className="badges">{backup.classroom && <Badge>{backup.classroom.length} 节讲义，含答案和私人问题，请核对当前课程</Badge>}<Badge>{backup.state.subjects.length} 科</Badge><Badge>{backup.state.papers.length} 份试卷</Badge><Badge>{backup.state.attempts.length} 份答卷</Badge><Badge>{backup.state.grades.length} 次批改</Badge><Badge>{backup.state.corrections.length} 个订正版本</Badge><Badge>{backup.images.length} 张答题及订正图片</Badge></div>
        <p className="muted">新记录会合并进当前题库。遇到同 ID 且内容不同的记录，恢复会停止。</p>
        <div className="actions"><button className="btn primary" disabled={busy} onClick={() => void run(async () => {
          const restored = await restoreBackup(backup)
          setState(restored); setBackup(undefined); toast('备份恢复成功。')
        })}>确认恢复</button><button className="btn" onClick={() => setBackup(undefined)}>取消</button></div>
      </section>}
    </section>
    <section className="card flow">
      <div className="section-head"><h2>本地存储</h2><HardDrive size={19} className="muted" /></div>
      <p>ReviewLoop v2.0.0 · 已确认的数据保存在本机 SQLite 和附件目录。换浏览器请从启动器重新打开。备份包含答卷和图片，请妥善保管。</p>
      <div className="actions wrap">
        <button className="btn" onClick={()=>void run(async()=>{
          const h=await local<{freeMB:number;revision:number;version:string}>('health')
          const rows=await conflicts()
          setSpace('服务正常 · v'+h.version+' · 修订 '+h.revision+' · 可用 '+h.freeMB+' MB · 待同步 '+rows.length+' 份')
        })}>检查本地服务</button>
        <button className="btn" onClick={()=>void run(async()=>{
          const rows=await conflicts()
          if(!rows.length)return setSpace('没有待同步副本。')
          downloadJSON('ReviewLoop-pending.json',rows)
          setSpace('已导出待同步操作供人工核对。此文件不能当作完整备份恢复。')
        })}>导出待同步副本</button>
      </div>
      <Notice message={space} />
    </section>
  </>
}
