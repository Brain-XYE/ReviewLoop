import { z } from 'zod'
import { parseMarkdownSet } from './protocol'

export const version = 1
export const id = () => crypto.randomUUID()
export const now = () => new Date().toISOString()
export const formatDate = (date: string) => new Date(date).toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })
export const round = (n: number) => Math.round(n * 100) / 100
export const sum = (list: number[]) => round(list.reduce((a, b) => a + b, 0))
export const names = {
  single: '单项选择', multiple: '多项选择', trueFalse: '判断', blank: '填空',
  short: '简答', calculation: '计算', proof: '证明', programming: '编程', composite: '综合',
}
export const difficulties = ['基础', '中等', '挑战'] as const
export const examTypes = ['课后练习', '小节测验', '综合考试', '专项强化'] as const
export const reviewStates = ['待订正', '已订正', '待复习', '已掌握', '多次出错'] as const
export const errors = ['概念理解', '公式使用', '计算错误', '审题失误', '证明不严谨', '程序逻辑', '未作答', '其他'] as const
export const key = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_-]{0,95}$/, 'ID 应为 1–96 位英文字母、数字、横线或下划线，且以字母或数字开头').refine(value => !['constructor', 'prototype'].includes(value), '请使用其他 ID')
const label = z.string().trim().min(1, '此字段不能为空').max(160)
const detail = z.string().max(300_000)
const requiredText = z.string().trim().min(1, '此字段不能为空').max(300_000)
export const imageUrl = z.string().max(28_000_000).regex(/^data:image\/(?:png|jpeg|webp|gif|avif);base64,[A-Za-z0-9+/]+={0,2}$/, '图片须为内嵌 PNG、JPEG、WebP、GIF 或 AVIF Data URL')
const score = z.number().min(0).max(10_000).refine(n => round(n) === n, '最多两位小数')
const points = score.refine(n => n > 0, '分值必须大于零')
const datetime = z.iso.datetime()
const optionalText = detail.nullish().transform(value => value ?? '')
const unique = <T extends { id: string }>(list: T[]) => new Set(list.map(x => x.id)).size === list.length
export const subjectSchema = z.object({ id: key, name: label, archived: z.boolean().optional() })
export const chapterSchema = z.object({ id: key, name: label, subjectId: key, archived: z.boolean().optional() })
export const sectionSchema = z.object({ id: key, name: label, chapterId: key, archived: z.boolean().optional() })
const nestedLabel = z.object({ id: key, name: label })
export const chatUrl = z.string().trim().max(320).regex(/^https:\/\/chatgpt\.com\/(?:g\/[A-Za-z0-9_-]+\/)?c\/[A-Za-z0-9_-]{8,100}\/?$/, '请粘贴原 ChatGPT 对话地址，勿使用公开分享链接。')
export const sourceSchema = z.object({ bound: z.boolean(), url: chatUrl.optional(), cloud: z.boolean().optional() })
export const deliverySchema = z.object({
  gradingId: key, phase: z.enum(['pending', 'ready', 'sending', 'sent', 'failed', 'graded']),
  reason: z.string().max(1000).optional(), synced: z.boolean().optional(), blockedBySource:z.boolean().optional(),
})
export type ChatSource = z.output<typeof sourceSchema>
export type Delivery = z.output<typeof deliverySchema>
const subpartSchema = z.object({ id: key, prompt: requiredText, points, answer: optionalText, rubric: optionalText })
const graphSchema = z.object({
  nodes: z.array(z.object({ id: key, label, x: z.number().min(0).max(100), y: z.number().min(0).max(100) })).min(1).max(100),
  edges: z.array(z.object({ from: key, to: key, label: label.optional(), directed: z.boolean().optional() })).max(300),
  caption: label.optional(),
}).refine(graph => unique(graph.nodes) && graph.edges.every(edge => graph.nodes.some(node => node.id === edge.from) && graph.nodes.some(node => node.id === edge.to)), '图的顶点 ID 必须唯一，边的两端必须引用已有顶点')
const optionSchema = z.object({ id: z.string().regex(/^[A-Z]$/), text: requiredText })
const questionBase = z.object({
  id: key,
  type: z.enum(['single', 'multiple', 'trueFalse', 'blank', 'short', 'calculation', 'proof', 'programming', 'composite']),
  prompt: requiredText, points,
  options: z.array(optionSchema).max(26).default([]),
  difficulty: z.enum(difficulties).default('中等'),
  tags: z.array(label).max(30).default([]),
  source: z.string().max(300).default(''),
  parts: z.array(subpartSchema).max(40).default([]),
  answer: optionalText, rubric: optionalText,
  media: z.array(z.object({ alt: label, dataUrl: imageUrl })).max(10).default([]),
  graph: graphSchema.optional(),
})
export const questionSchema = questionBase.superRefine((q, ctx) => {
  if ((q.type === 'single' || q.type === 'multiple') && q.options.length < 2) ctx.addIssue({ code: 'custom', path: ['options'], message: '单选和多选至少需要两个选项' })
  if (!unique(q.options)) ctx.addIssue({ code: 'custom', path: ['options'], message: '选项 ID 重复' })
  if (q.type === 'trueFalse' && q.options.length && (q.options.length !== 2 || !q.options.some(x => x.id === 'A') || !q.options.some(x => x.id === 'B'))) ctx.addIssue({ code: 'custom', path: ['options'], message: '判断题的选项请留空，或提供 A、B' })
  if (q.type !== 'single' && q.type !== 'multiple' && q.type !== 'trueFalse' && q.options.length) ctx.addIssue({ code: 'custom', path: ['options'], message: '该题型不使用选项' })
  if (q.type === 'composite' && q.parts.length === 0) ctx.addIssue({ code: 'custom', path: ['parts'], message: '综合题至少需要一个小问' })
  if (q.options.length && q.parts.length || q.type === 'trueFalse' && q.parts.length) ctx.addIssue({ code: 'custom', path: ['parts'], message: '客观题不支持小问' })
  if (q.parts.length && (!unique(q.parts) || sum(q.parts.map(part => part.points)) !== q.points)) ctx.addIssue({ code: 'custom', path: ['parts'], message: '小问 ID 必须唯一，分值总和须等于整题分值' })
})
export const unitSchema = z.string().regex(/^ch-[0-9]{2,5}$/)
const examFields = {
  unit: unitSchema.optional(),
  id: key, title: label,
  kind: z.enum(examTypes).default('小节测验'),
  minutes: z.number().int().min(1).max(1440).nullable().optional(),
  demo: z.boolean().default(false),
  questions: z.array(questionSchema).min(1, '至少需要一道题').max(500).refine(unique, '试卷内题目 ID 重复'),
}
export const questionSetSchema = z.object({
  type: z.literal('QuestionSet'), schemaVersion: z.literal(version),
  subject: nestedLabel, chapter: nestedLabel, section: nestedLabel,
  exam: z.object(examFields),
})
export const paperSchema = z.object({
  chatSource: sourceSchema.optional(),
  ...examFields, subjectId: key, chapterId: key, sectionId: key, archived: z.boolean().optional(),
  createdAt: datetime, updatedAt: datetime,
})
export const imageRefSchema = z.object({ id: key, name: label, rotation: z.union([z.literal(0), z.literal(90), z.literal(180), z.literal(270)]) })
const answerSchema = z.object({
  text: detail, selected: z.array(z.string().regex(/^[A-Z]$/)).max(26),
  images: z.array(imageRefSchema).max(30), marked: z.boolean(),
  parts: z.record(key, z.object({ text: detail, images: z.array(imageRefSchema).max(30) })),
})
export const attemptSchema = z.object({
  chatSource: sourceSchema.optional(), delivery: deliverySchema.optional(), reviewOnExpiry: z.boolean().optional(),
  id: key, examId: key, snapshot: questionSetSchema, mode: z.enum(['practice', 'exam']), answers: z.record(key, answerSchema),
  independent: z.boolean().optional(), startedAt: datetime, updatedAt: datetime, submittedAt: datetime.optional(), deadline: datetime.optional(),
  retryOf: key.optional(), elapsedMs: z.number().int().nonnegative(), lastQuestionId: key.optional(),
})
const gradePart = z.object({ id: key, score, feedback: optionalText })
const gradeQuestion = z.object({
  questionId: key, score, parts: z.array(gradePart).max(40).default([]),
  steps:z.array(z.object({label,points,score,feedback:requiredText})).min(1).max(60).optional(),
  correctAnswer: optionalText, explanation: optionalText, deductions: optionalText,
  errorTypes: z.array(label).max(20).default([]), weakTags: z.array(label).max(30).default([]),
})
export const gradeSchema = z.object({
  type: z.literal('GradingResult'), schemaVersion: z.literal(version),
  subjectId: key, examId: key, attemptId: key, gradingId: key,
  gradedBy: z.string().trim().max(160).default('AI 与本地规则'),
  advice: optionalText, results: z.array(gradeQuestion).min(1).max(500),
})
const submissionImage = imageRefSchema.extend({ dataUrl: imageUrl, path: z.string().optional() })
export const submissionSchema = z.object({
  type: z.literal('AnswerSubmission'), schemaVersion: z.literal(version),
  subjectId: key, examId: key, attemptId: key, set: questionSetSchema,
  mode: z.enum(['practice', 'exam']), startedAt: datetime, submittedAt: datetime.optional(),
  exportedAt: datetime, elapsedMs: z.number().int().nonnegative(), maxScore: z.number().min(0),
  gradingPrompt: requiredText,
  answers: z.array(z.object({
    questionId: key, unanswered: z.boolean(), text: detail, selected: z.array(optionSchema.shape.id),
    images: z.array(submissionImage),
    parts: z.array(z.object({ id: key, text: detail, images: z.array(submissionImage) })),
  })),
}).superRefine((data, ctx) => {
  const questions = data.set.exam.questions
  if (data.subjectId !== data.set.subject.id || data.examId !== data.set.exam.id ||
      data.maxScore !== maxScore(data.set) || questions.length !== data.answers.length) {
    ctx.addIssue({ code: 'custom', message: '答卷 ID、题数或满分与试卷快照不匹配。' })
    return
  }
  for (const [index, answer] of data.answers.entries()) {
    const q = questions[index]
    if (answer.questionId !== q.id || answer.parts.length !== q.parts.length ||
        answer.parts.some((part, j) => part.id !== q.parts[j].id) ||
        answer.selected.some(option => !optionsFor(q).some(o => o.id === option))) {
      ctx.addIssue({ code: 'custom', path: ['answers', index], message: '答卷的题目 ID、小问 ID 或选项与试卷不匹配。' })
    }
  }
})
export const storedGradeSchema = gradeSchema.extend({ importedAt: datetime })
export const correctionSchema = z.object({
  id: key, attemptId: key, questionId: key, text: detail, reflection: detail,
  images: z.array(imageRefSchema).max(30), state: z.enum(reviewStates),
  createdAt: datetime, remindAt: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
})
export const practiceEventSchema = z.object({
  id:key, unit:unitSchema, question:questionSchema, response:requiredText,
  topic:label, recordedAt:datetime, paperId:key.optional()
})
const issuedSchema=z.object({
  lesson:z.object({lessonId:key,blockId:key,revision:z.number().int().positive()}).optional(),
  id:key, unit:unitSchema, requestId:key, fingerprint:z.string().regex(/^[a-f0-9]{64}$/),
  sourceWrong:z.object({attemptId:key,questionId:key,gradingId:key,stage:z.enum(['practice','retest'])}).optional(),
  keys:z.array(z.object({answer:optionalText,rubric:optionalText,parts:z.array(z.object({id:key,answer:optionalText,rubric:optionalText}))})).optional(),
  issuedAt:datetime, origins:z.array(z.object({kind:z.enum(['practice','bank','new']),id:key,questionId:key})).max(500)
})
const noteSchema=z.object({id:key,attemptId:key,questionId:key,base:key.nullable(),kind:z.enum(['pending','appeal']),reason:requiredText,createdAt:datetime})
export const stateSchema = z.object({
  gradingNotes:z.array(noteSchema).refine(unique).optional(),
  practiceEvents:z.array(practiceEventSchema).refine(unique).optional(),
  issuedExams:z.array(issuedSchema).refine(unique).optional(),
  reviewSync: z.object({ submissions: z.number().int().nonnegative(), grades: z.number().int().nonnegative() }).optional(),
  subjects: z.array(subjectSchema).refine(unique), chapters: z.array(chapterSchema).refine(unique),
  sections: z.array(sectionSchema).refine(unique), papers: z.array(paperSchema).refine(unique),
  attempts: z.array(attemptSchema).refine(unique),
  grades: z.array(storedGradeSchema).refine(list => new Set(list.map(item => item.gradingId)).size === list.length),
  corrections: z.array(correctionSchema).refine(unique),
  theme: z.enum(['light', 'dark', 'system']),
  cloudImport: z.object({
    cursor: z.number().int().nonnegative(),
    sourceCursor: z.number().int().nonnegative().optional(),
    conflicts: z.record(z.string().regex(/^[1-9]\d{0,15}$/), z.string()),
  }).optional(),
})
// Each version stores only the blocks it changed.
const blockBase={id:key,title:label}
const body=z.string().min(1).max(32000)
export const lessonBlock=z.discriminatedUnion('type',[
  z.object({...blockBase,type:z.literal('markdown'),text:body}).strict(),
  z.object({...blockBase,type:z.literal('example'),text:body,steps:z.array(body).min(1).max(24)}).strict(),
  z.object({...blockBase,type:z.literal('reveal'),text:body}).strict(),
  z.object({...blockBase,type:z.literal('graph'),graph:graphSchema,text:body.optional()}).strict(),
  z.object({...blockBase,type:z.literal('practice'),questions:z.array(questionSchema).min(1).max(30).refine(unique)}).strict(),
])
const cursor=z.object({revision:z.number().int().positive(),blockId:key})
const lessonVersion=z.object({
  revision:z.number().int().positive(),requestId:key,fingerprint:z.string().regex(/^[0-9a-f]{64}$/),
  title:label,sourceRefs:z.array(z.string().trim().min(1).max(300).refine(s=>!/(?:[a-z]:[\\/]|^[/\\]|https?:\/\/)/i.test(s))).min(1).max(20),
  preferencesRevision:z.number().int().nonnegative(),createdAt:datetime,
  blocks:z.array(lessonBlock).min(1).max(80).refine(unique),helpId:key.optional()
})
export const lessonRecord=z.object({
  schemaVersion:z.literal(1),lessonId:key,unit:unitSchema,updatedAt:datetime,
  versions:z.array(lessonVersion).min(1),position:cursor.optional(),
  views:z.array(cursor.extend({revealed:z.boolean(),at:datetime})),
  requests:z.array(cursor.extend({id:key,question:z.string().trim().min(1).max(600),at:datetime})).refine(unique)
}).strict().superRefine((lesson,ctx)=>{
  const ids=new Map<string,string>(),writes=new Set<string>(),answered=new Set<string>()
  const bad=()=>ctx.addIssue({code:'custom',message:'课堂版本或内容块关联无效。'})
  lesson.versions.forEach((v,i)=>{
    if(v.revision!==i+1 || writes.has(v.requestId))bad()
    writes.add(v.requestId)
    if(v.helpId){
      const request=lesson.requests.find(q=>q.id===v.helpId)
      if(!request || request.revision>=v.revision || answered.has(v.helpId) ||
        v.blocks.length!==1 || ids.has(v.blocks[0].id) || v.blocks[0].type==='practice')bad()
      answered.add(v.helpId)
    }
    for(const b of v.blocks){
      if(ids.has(b.id) && ids.get(b.id)!==b.type)bad()
      ids.set(b.id,b.type)
    }
    if(ids.size>240 || !['markdown','graph','example'].includes([...ids.values()][0]))bad()
  })
  for(const c of [...lesson.requests,...lesson.views,...(lesson.position?[lesson.position]:[])]){
    if(c.revision>lesson.versions.length || !lesson.versions.some(v=>v.revision<=c.revision && v.blocks.some(b=>b.id===c.blockId)))bad()
  }
})
export type LessonRecord=z.output<typeof lessonRecord>
export type LessonBlock=z.output<typeof lessonBlock>
export const backupSchema = z.object({
  classroom:z.array(lessonRecord).refine(rows=>new Set(rows.map(r=>r.lessonId)).size===rows.length).optional(),
  type: z.literal('StudyLoopBackup'), schemaVersion: z.literal(version), exportedAt: datetime,
  state: stateSchema, images: z.array(z.object({ id: key, dataUrl: imageUrl })).refine(unique),
})
export type Subject = z.output<typeof subjectSchema>
export type Chapter = z.output<typeof chapterSchema>
export type Section = z.output<typeof sectionSchema>
export type Paper = z.output<typeof paperSchema>
export type QuestionSet = z.output<typeof questionSetSchema>
export type Question = z.output<typeof questionSchema>
export type Attempt = z.output<typeof attemptSchema>
export type Answer = z.output<typeof answerSchema>
export type ImageRef = z.output<typeof imageRefSchema>
export type Grade = z.output<typeof gradeSchema>
export type StoredGrade = z.output<typeof storedGradeSchema>
export type Correction = z.output<typeof correctionSchema>
export type State = z.output<typeof stateSchema>
export type Backup = z.output<typeof backupSchema>
export type Scope = Pick<Subject, 'id' | 'name'> & { subjectId?: string; chapterId?: string; archived?: boolean }
export type StatsFilter = { subjectId: string; chapterId: string; sectionId: string; days: string; type: string; tag: string; difficulty: string; error: string; status: string; paperId: string }
export const allFilters: StatsFilter = { subjectId: '', chapterId: '', sectionId: '', days: '', type: '', tag: '', difficulty: '', error: '', status: '', paperId: '' }
export const blankAnswer = (): Answer => ({ text: '', selected: [], images: [], marked: false, parts: {} })
export const blankState = (): State => ({ subjects: [], chapters: [], sections: [], papers: [], attempts: [], grades: [], corrections: [], theme: 'system' })
export const optionsFor = (q: Question) => q.type === 'trueFalse' && !q.options.length ? [{ id: 'A', text: '正确' }, { id: 'B', text: '错误' }] : q.options
export const isAnswered = (a?: Answer) => Boolean(a && (a.text.trim() || a.selected.length || a.images.length || Object.values(a.parts).some(p => p.text.trim() || p.images.length)))
export const partAnswered = (a: Answer | undefined, partId: string) => Boolean(a?.parts[partId]?.text.trim() || a?.parts[partId]?.images.length)
export const partScoreable = (a: Answer | undefined, partId: string) => Boolean(a?.text.trim() || a?.images.length || partAnswered(a, partId))
export const gradeStatus = (q: Question, scoreValue: number, answer?: Answer) => !isAnswered(answer) ? '未作答' : scoreValue === q.points ? '正确' : scoreValue > 0 ? '部分正确' : '错误'
export const latestGrade = (state: State, attemptId: string) => state.grades.findLast(g => g.attemptId === attemptId)
export const correctionsFor = (state: State, attemptId: string, questionId: string) => state.corrections.filter(r => r.attemptId === attemptId && r.questionId === questionId)
export const maxScore = (set: QuestionSet) => sum(set.exam.questions.map(q => q.points))
export const archivedPaper = (state: State, paper: Paper) => paper.archived || state.subjects.find(x => x.id === paper.subjectId)?.archived || state.chapters.find(x => x.id === paper.chapterId)?.archived || state.sections.find(x => x.id === paper.sectionId)?.archived

export function parseInput(text: string) {
  const cleaned = text.replace(/^\uFEFF/, '').trim()
  const fenced = cleaned.match(/^```(?:json)?[ \t]*\r?\n([\s\S]*?)\r?\n```\s*$/i)
  return JSON.parse(fenced ? fenced[1] : cleaned) as unknown
}

export function parseQuestionInput(text: string) {
  const cleaned = text.replace(/^\uFEFF/, '').trim()
  const raw = /^#\s/.test(cleaned) ? parseMarkdownSet(cleaned) : parseInput(cleaned)
  const sets = Array.isArray(raw) ? raw : [raw]
  if (!sets.length || sets.length > 30) throw new Error('一次请导入 1–30 份试卷。')
  return sets.map(value => questionSetSchema.parse(value))
}

export function formatError(error: unknown) {
  if (error instanceof z.ZodError) return error.issues.slice(0, 12).map(issue => `${issue.path.join('.') || '文档'}：${issue.message}`).join('\n')
  return error instanceof Error ? error.message : String(error)
}

export function snapshotOf(state: State, paper: Paper): QuestionSet {
  const subject = state.subjects.find(item => item.id === paper.subjectId)
  const chapter = state.chapters.find(item => item.id === paper.chapterId)
  const section = state.sections.find(item => item.id === paper.sectionId)
  if (!subject || !chapter || !section) throw new Error('该试卷没有完整的科目、章节和小节。')
  return questionSetSchema.parse({ type: 'QuestionSet', schemaVersion: version, subject, chapter, section, exam: paper })
}

export function installQuestionSets(state: State, sets: QuestionSet[], editingId?: string) {
  const draft = structuredClone(state)
  for (const set of sets) {
    const existing = draft.papers.find(p => p.id === set.exam.id)
    if (existing && existing.id !== editingId) throw new Error(`试卷 ID ${existing.id} 已存在。可在题库编辑原卷，或修改试卷 ID 后导入副本。`)
    if (editingId && (!existing || existing.id !== editingId)) throw new Error('编辑时须保留原试卷 ID。')
    const { subject, chapter, section } = set
    addScope(draft.subjects, subject, '科目')
    addScope(draft.chapters, { ...chapter, subjectId: subject.id }, '章节')
    addScope(draft.sections, { ...section, chapterId: chapter.id }, '小节')
    const stamp = now()
    const paper: Paper = { ...set.exam, subjectId: subject.id, chapterId: chapter.id, sectionId: section.id, archived: existing?.archived, createdAt: existing?.createdAt ?? stamp, updatedAt: stamp }
    if (existing) draft.papers[draft.papers.indexOf(existing)] = paper
    else draft.papers.push(paper)
  }
  return draft
}

function addScope<T extends Scope>(items: T[], incoming: T, name: string) {
  const match = items.find(item => item.id === incoming.id)
  if (match && (match.name !== incoming.name || match.subjectId !== incoming.subjectId || match.chapterId !== incoming.chapterId)) {
    throw new Error(`${name} ID ${incoming.id} 已存在，名称或所属层级与本地数据不同。`)
  }
  if (!match) items.push(incoming)
}

export function checkGrade(state: State, value: unknown, allowExisting = false) {
  const grade = gradeSchema.parse(value)
  const attempt = state.attempts.find(a => a.id === grade.attemptId)
  if (!attempt?.submittedAt) throw new Error('只能批改已交卷的答题记录。')
  if (attempt.examId !== grade.examId || attempt.snapshot.subject.id !== grade.subjectId) throw new Error('科目 ID、试卷 ID、答卷 ID 与已交卷记录不匹配。')
  if (!allowExisting && state.grades.some(g => g.gradingId === grade.gradingId)) throw new Error('该批改 ID 已导入。重新批改请使用新的 gradingId。')
  const questions = attempt.snapshot.exam.questions
  if (new Set(grade.results.map(r => r.questionId)).size !== grade.results.length) throw new Error('批改结果中有重复的题目 ID。')
  const missing = questions.filter(q => !grade.results.some(r => r.questionId === q.id))
  const unknown = grade.results.filter(r => !questions.some(q => q.id === r.questionId))
  if (missing.length || unknown.length) throw new Error([missing.length && `缺少题目：${missing.map(q => q.id).join('、')}`, unknown.length && `未知题目：${unknown.map(q => q.questionId).join('、')}`].filter(Boolean).join('\n'))
  for (const result of grade.results) {
    const q = questions.find(question => question.id === result.questionId)!
    if(result.steps && (sum(result.steps.map(s=>s.points))!==q.points || sum(result.steps.map(s=>s.score))!==result.score ||
      result.steps.some(s=>s.score>s.points) || new Set(result.steps.map(s=>s.label)).size!==result.steps.length)) throw Error('步骤分值不一致')
    if (result.score > q.points) throw new Error(`${q.id} 得分超过满分 ${q.points}。`)
    if (!isAnswered(attempt.answers[q.id]) && result.score) throw new Error(`${q.id} 未作答，得分必须为 0。`)
    if (result.parts.length !== q.parts.length || !unique(result.parts) || q.parts.some(p => !result.parts.some(r => r.id === p.id))) throw new Error(`${q.id} 小问 ID 不匹配或缺少小问评分。`)
    if (result.parts.some(r => r.score > q.parts.find(p => p.id === r.id)!.points)) throw new Error(`${q.id} 小问得分超过满分。`)
    if (!allowExisting && result.parts.some(r => r.score > 0 && !partScoreable(attempt.answers[q.id], r.id))) throw new Error(`${q.id} 未作答的小问得分必须为 0。`)
    if (q.parts.length && sum(result.parts.map(x => x.score)) !== result.score) throw new Error(`${q.id} 的小问得分之和不等于整题得分。`)
  }
  if (!allowExisting) {
    const sameContent = state.grades.some(old => {
      if (old.attemptId !== grade.attemptId) return false
      const { gradingId: _old, ...oldGrade } = gradeSchema.parse(old)
      const { gradingId: _incoming, ...incoming } = grade
      return JSON.stringify(oldGrade) === JSON.stringify(incoming)
    })
    if (sameContent) throw new Error('此答卷已有内容相同的批改记录。')
  }
  return { grade, attempt, total: sum(grade.results.map(x => x.score)), max: maxScore(attempt.snapshot) }
}

export function validateState(state: State) {
  const requests=new Set<string>()
  for(const n of state.gradingNotes??[]){
    if(!state.attempts.some(a=>a.submittedAt && a.id===n.attemptId && a.snapshot.exam.questions.some(q=>q.id===n.questionId)) ||
       (n.base && !state.grades.some(g=>g.attemptId===n.attemptId && g.gradingId===n.base))) throw Error('复核记录无效')
  }
  for(const exam of state.issuedExams??[]){
    const paper=state.papers.find(p=>p.id===exam.id)
    if(!paper || (exam.keys && exam.keys.length!==paper.questions.length) || paper.unit!==exam.unit || exam.origins.length!==paper.questions.length || requests.has(exam.requestId))
      throw Error('章测来源、编号或题量不一致。')
    const source=exam.sourceWrong
    if(source){
      const original=state.attempts.find(a=>a.id===source.attemptId && a.submittedAt)
      const question=original?.snapshot.exam.questions.find(q=>q.id===source.questionId)
      const grade=state.grades.find(g=>g.attemptId===source.attemptId && g.gradingId===source.gradingId)
      const result=grade?.results.find(r=>r.questionId===source.questionId)
      if(!question || !result || result.score>=question.points || original?.examId===exam.id || paper.questions.length!==1)
        throw Error('变式来源与失分记录不一致。')
    }
    requests.add(exam.requestId)
    const attempts=state.attempts.filter(a=>a.examId===exam.id)
    if(attempts.length>1 || attempts.some(a=>!sameRecord(a.snapshot.exam,snapshotOf(state,paper).exam)))
      throw Error('章测必须使用原卷，重测请另建新卷。')
  }
  const chapterFor = (x: string) => state.chapters.find(c => c.id === x)
  for (const chapter of state.chapters) if (!state.subjects.some(s => s.id === chapter.subjectId)) throw new Error('备份含无所属科目的章节。')
  for (const section of state.sections) if (!chapterFor(section.chapterId)) throw new Error('备份含无所属章节的小节。')
  for (const paper of state.papers) if (chapterFor(paper.chapterId)?.subjectId !== paper.subjectId || !state.sections.some(s => s.id === paper.sectionId && s.chapterId === paper.chapterId)) throw new Error('备份内试卷层级不匹配。')
  for (const attempt of state.attempts) {
    if (attempt.examId !== attempt.snapshot.exam.id) throw new Error('备份内答卷快照的试卷 ID 不匹配。')
    for (const [questionId, answer] of Object.entries(attempt.answers)) {
      const question = attempt.snapshot.exam.questions.find(q => q.id === questionId)
      if (!question || answer.selected.some(s => !optionsFor(question).some(o => o.id === s)) || Object.keys(answer.parts).some(partId => !question.parts.some(p => p.id === partId))) throw new Error('备份内答题项的题目、选项或小问 ID 不匹配。')
    }
  }
  for (const grade of state.grades) checkGrade(state, grade, true)
  for (const item of state.corrections) {
    const attempt = state.attempts.find(a => a.id === item.attemptId)
    if (!attempt?.snapshot.exam.questions.some(q => q.id === item.questionId) || !state.grades.some(g => g.attemptId === item.attemptId)) throw new Error('备份内订正记录没有对应的已批改题目。')
  }
}

export function imageRefs(state: Pick<State, 'attempts' | 'corrections'>) {
  const answers = state.attempts.flatMap(attempt => Object.values(attempt.answers))
  return [...answers.flatMap(a => [...a.images, ...Object.values(a.parts).flatMap(p => p.images)]), ...state.corrections.flatMap(r => r.images)]
}

export function sameRecord(left: unknown, right: unknown) {
  const normalize = (_key: string, value: unknown) => {
    if (value && typeof value === 'object' && !Array.isArray(value)) {
      return Object.fromEntries(Object.entries(value).sort(([a], [b]) => a.localeCompare(b)))
    }
    return value
  }
  return JSON.stringify(left, normalize) === JSON.stringify(right, normalize)
}

export function mergeBackup(current: State, backup: Backup) {
  const merge = <T>(local: T[], incoming: T[], identify: (item: T) => string) => {
    const items = new Map(local.map(item => [identify(item), item]))
    for (const item of incoming) {
      const itemId = identify(item)
      const old = items.get(itemId)
      if (old && !sameRecord(old, item)) throw new Error(`记录 ${itemId} 与本地同 ID 记录不同。请在空白资料库中恢复此备份。`)
      items.set(itemId, item)
    }
    return [...items.values()]
  }
  const restore = backup.state
  const getId = (item: { id: string }) => item.id
  const state = {
    subjects: merge(current.subjects, restore.subjects, getId), chapters: merge(current.chapters, restore.chapters, getId),
    practiceEvents: current.practiceEvents||restore.practiceEvents ? merge(current.practiceEvents??[],restore.practiceEvents??[],g=>g.id):undefined,
    gradingNotes: current.gradingNotes||restore.gradingNotes ? merge(current.gradingNotes??[],restore.gradingNotes??[],g=>g.id):undefined,
    issuedExams: current.issuedExams||restore.issuedExams ? merge(current.issuedExams??[],restore.issuedExams??[],g=>g.id):undefined,
    sections: merge(current.sections, restore.sections, getId), papers: merge(current.papers, restore.papers, getId),
    attempts: merge(current.attempts, restore.attempts, getId), corrections: merge(current.corrections, restore.corrections, getId),
    grades: merge(current.grades, restore.grades, g => g.gradingId).sort((a, b) => a.importedAt.localeCompare(b.importedAt)),
    theme: restore.theme, cloudImport: current.cloudImport, reviewSync: current.reviewSync,
  }
  validateState(state)
  return state
}

