import {test} from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync,cpSync} from 'node:fs'
import {fresh,start,mcp} from './helpers.mjs'

test('发布示例课可登记、确认路线、导入并按标签检索，接口文档与运行时一致',async t=>{
  const server=await start(t),client=mcp(t,server.env)
  const version=JSON.parse(readFileSync('package.json')).version
  assert.equal((await client.rpc('initialize')).serverInfo.version,version)
  assert.equal((await (await fetch(server.origin+'/health')).json()).version,version)
  assert.deepEqual((await client.rpc('tools/list')).tools,JSON.parse(readFileSync('docs/tools.json')))
  const path=fresh()
  cpSync('examples/river',path,{recursive:true})
  const {id:courseId}=await server.api('courses',{action:'register',name:'河岸交通',path,writable:true})
  await server.api('courses',{action:'select',courseId})
  const route=readFileSync(path+'/route.md','utf8')
  await server.api('courses',{action:'confirm_route',courseId,route,confirmed:true,expectedDigest:null,requestId:crypto.randomUUID()})
  const questionSet=JSON.parse(readFileSync(path+'/paper.json'))
  const result=await client.call('import_question_set',{courseId,questionSet})
  assert.ok(result.structuredContent?.url,result.content[0].text)
  for(const q of questionSet.exam.questions)for(const topic of q.tags){
    assert.ok(route.includes(topic))
    const r=await client.call('list_topic_questions',{courseId,unit:'ch-01',topic})
    assert.equal(r.structuredContent.total,1)
  }
})
