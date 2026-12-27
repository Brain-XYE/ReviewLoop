import {z} from 'zod'

const language=z.enum(['zh','en','both'])
export const teachingSchema=z.object({
  explanation:language.optional(),stem:language.optional(),options:language.optional(),
  terminology:language.optional(),response:language.optional(),
  englishCues:z.boolean().optional(),
  contexts:z.array(z.enum(['example','practice','chapter','mock','variant'])).min(1).max(5)
    .refine(a=>new Set(a).size===a.length).optional(),
  types:z.array(z.enum(['single','multiple','trueFalse','blank','short','calculation','proof','programming','composite']))
    .min(1).max(9).refine(a=>new Set(a).size===a.length).optional(),
  sources:z.string().trim().max(300).optional()
}).strict()
export type Teaching=z.infer<typeof teachingSchema>
export const fields={explanation:'讲解语言',stem:'题干语言',options:'选项语言',terminology:'术语对照',response:'作答语言'}
export const languages={zh:'中文',en:'英文',both:'中英双语'}
export const contexts={example:'例题',practice:'随堂练习',chapter:'章测',mock:'模拟卷',variant:'错题变式'}
export const types={single:'单选',multiple:'多选',trueFalse:'判断',blank:'填空',short:'简答',calculation:'计算',proof:'证明',programming:'编程',composite:'综合'}
export const englishPaper:Teaching={explanation:'zh',stem:'en',options:'en',terminology:'both',englishCues:true}

export function preview(t:Teaching={}){
  const summary=(Object.keys(fields) as (keyof typeof fields)[]).map(k=>{
    const v=t[k]
    return fields[k]+' · '+(v?languages[v]:k==='response'?'沿用课程要求，不额外限定':'沿用课程规则')
  })
  if(t.englishCues)summary.push('讲解穿插英文问法与关键词')
  if(t.sources)summary.push('资料优先级 · '+t.sources)
  return [t.contexts?.map(k=>contexts[k]).join('、')||'全部场景',t.types?.map(k=>types[k]).join('、')||'全部题型',...summary]
}
