import { createInterface } from 'node:readline'
import { readFileSync } from 'node:fs'
import { runtime } from './paths.mjs'

const string={type:'string'},object={type:'object'}
const grant={attemptId:string,gradingId:string,code:string}
function tool(name,description,properties,readOnlyHint=false,required){
  return {name,description,annotations:{readOnlyHint},inputSchema:{type:'object',properties:{courseId:string,...properties},additionalProperties:false,required:required??Object.keys(properties).filter(k=>k!=='page')}}
}
const integer={type:'integer',minimum:0}
const tools=[
  tool('get_lesson_context','按当前课程查讲义、位置及待补讲摘要。指定 lessonId 查目录，加 blockId 或 helpId 仅取相关块。',{unit:string,lessonId:string,blockId:string,helpId:string,revision:integer,offset:integer},true,['courseId']),
  tool('upsert_lesson','仅当前可写课程确认路线后写讲义或少量变更块。初版需 title、sourceRefs。补讲传 helpId 和一个新块。',{unit:string,lessonId:string,requestId:string,expectedRevision:integer,preferencesRevision:integer,title:string,sourceRefs:{type:'array',items:string},blocks:{type:'array',minItems:1,maxItems:80,items:{type:'object',required:['id','type','title'],properties:{
    id:string,title:string,type:{enum:['markdown','example','reveal','graph','practice'],type:'string'},
    text:string,steps:{type:'array',items:string},graph:object,questions:{type:'array',items:object},refs:{type:'array',items:object}
  }}},helpId:string},false,['courseId','unit','lessonId','requestId','expectedRevision','preferencesRevision','blocks']),
  tool('get_learning_inbox','本课待做、待批、成绩与失分题摘要。按 unit、offset 或 attemptId 筛选，另传 questionId 仅取失分题文字。',{unit:string,offset:integer,attemptId:string,questionId:string},true,['courseId']),
  tool('get_mastery_summary','当前课程学情、目录、趋势和证据，按 unit 筛选地图，offset 分页。',{unit:string,offset:integer},true,['courseId']),
  tool('get_weak_topics','本课薄弱和待复测知识点及依据。',{unit:string,offset:integer},true,['courseId']),
  tool('record_practice','只记录独立聊天练习的实答。传 question 或同章 paperId 与 questionId。',{
    requestId:string,unit:string,topic:string,question:object,paperId:string,questionId:string,response:string,submitted:{type:'boolean'}
  },false,['courseId','unit','topic','requestId','response','submitted']),
  tool('list_topic_questions','按章节和知识点检索题目定位，使用 next 作为下一次 offset。',{unit:string,topic:string,offset:integer},true,['courseId','unit']),
  tool('generate_chapter_exam','从本章组卷，缺题按 missing 补带 tags 的 questions。仅用户明确重测才传 retest。',{
    requestId:string,unit:string,topics:{type:'array',items:string},questions:{type:'array',items:object},
    title:string,minutes:integer,totalPoints:{type:'number'},retest:{type:'boolean'}
  },false,['courseId','unit','requestId']),
  tool('list_pending_exams','查看当前课待开考与进行中试卷，返回原卷链接。',{unit:string},true,['courseId']),
  tool('get_exam_paper','文字答题时读取已发章测整卷，不含参考答案。',{examId:string},true,['courseId','examId']),
  tool('submit_text_exam','用户明确交卷后提交文字整卷。answers 按题号映射 text、selected 或 parts。',{examId:string,answers:object,independent:{type:"boolean"},confirmed:{type:'boolean'},requestId:string},false,['courseId','examId','answers','confirmed','requestId']),
  tool('list_courses','查询已注册课程和当前课程标识。切换与授权请使用课程页。',{},true),
  tool('get_course_context','当前课程摘要、智能体绑定与可用性、偏好与章节摘要值。可按需分页读文档。',{courseId:string,preferenceRevision:integer,unit:string,document:{enum:['route','rules','legacy','unitMarkdown'],type:'string'},offset:integer},true,['courseId']),
  tool('set_preferences','保存当前课程完整偏好覆盖，只保存明确的长期设置。',{courseId:string,requestId:string,expectedRevision:integer,overrides:object,confirmedRulesDigest:string},false,['courseId','requestId','expectedRevision','overrides']),
  tool('save_checkpoint','教学需 expectedRevision 及 resume。补测只更新章节，禁止传主线版本与 resume。',{
    courseId:string,requestId:string,unit:string,kind:{type:'string',enum:['teaching','assessment']},
    expectedUnitDigest:{type:['string','null']},unitMarkdown:string,expectedRevision:integer,
    resume:{type:'object',properties:{activeUnit:string,section:string,nextAction:string},required:['activeUnit','section','nextAction']},
    confirmedLegacy:{type:'boolean'}
  },false,['courseId','requestId','unit','kind','expectedUnitDigest','unitMarkdown']),
  tool('list_studyloop_catalog','分页列出试卷及对应科目、章节，使用 next 作为下一次 offset。',{offset:integer},true,[]),
  tool('import_question_set','导入 StudyLoop QuestionSet v1，同 ID 同内容可重试。',{questionSet:object}),
  tool('grade_submission','按取卷返回的自动判分合并其余 results。提交整卷 total，主观题附 steps 或 parts。',{...grant,results:{type:'array',items:object},total:{type:'number'},advice:string},false,[...Object.keys(grant),'results','total']),
  tool('flag_submission','记录看不清的题或用户申诉，暂不改分。',{...grant,questionId:string,requestId:string,kind:{enum:['pending','appeal']},reason:string}),
  tool('issue_variant','为本卷失分题发一题同知识点新练习。需先讲解，复测需隔天。',{...grant,courseId:string,requestId:string,questionId:string,stage:{enum:['practice','retest']},question:object}),
  tool('get_studyloop_submission','凭成绩页临时授权取已交卷，图片按页读取。',{...grant,page:{type:'integer',minimum:1}},true),
  tool('save_studyloop_grade','凭该卷授权保存 GradingResult v1。重复请求使用相同 gradingId。',{...grant,grade:object})
]
async function call(params){
  try{
    const {origin,mcp}=JSON.parse(readFileSync(runtime))
    if(!/^http:\/\/127\.0\.0\.1:\d+$/.test(origin)) throw Error()
    const res=await fetch(origin+'/api/mcp',{method:'POST',redirect:'error',headers:{authorization:'Bearer '+mcp,'content-type':'application/json'},body:JSON.stringify(params),signal:AbortSignal.timeout(30000)})
    const value=await res.json()
    return res.ok?value:{isError:true,content:[{type:'text',text:value.error}]}
  }catch{return {isError:true,content:[{type:'text',text:'本地服务不可用。请先启动 ReviewLoop，再核对保存状态。'}]}}
}
for await(const line of createInterface({input:process.stdin})){
  let request,reply
  try{
    request=JSON.parse(line)
    if(request.id===undefined)continue
    let result
    switch(request.method){
      case 'initialize':result={protocolVersion:['2024-11-05','2025-03-26','2025-06-18','2025-11-25'].includes(request.params?.protocolVersion)?request.params.protocolVersion:'2025-11-25',capabilities:{tools:{}},serverInfo:{name:'reviewloop',version:'2.0.0'}};break
      case 'ping':result={};break
      case 'tools/list':result={tools};break
      case 'tools/call':result=await call(request.params);break
    }
    reply=result?{result}:{error:{code:-32601,message:'Method not found'}}
  }catch{reply={error:{code:-32700,message:'Parse error'}}}
  console.log(JSON.stringify({jsonrpc:'2.0',id:request?.id??null,...reply}))
}
