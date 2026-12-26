import {test} from 'node:test'
import assert from 'node:assert/strict'
import {mastery} from '../.runtime/local.js'
const route='ch-01 基础\nch-02 进阶\n@知识点 ch-01 队列 | 课件 p.8 | 取模\n@知识点 ch-01 栈 | p.9\n@知识点 ch-02 树'
const now=Date.parse('2026-01-10')
function data(){
  const s={papers:[],attempts:[],grades:[]}
  for(let i=0;i<3;i++){
    const q={id:'q',prompt:'问题'+i,type:'single',tags:['队列'],points:2,difficulty:'中等'}
    s.attempts.push({id:i,submittedAt:'2026-01-0'+(1+i)+'T00:00:00Z',independent:true,elapsedMs:1000,
      snapshot:{exam:{unit:'ch-01',title:'测验',questions:[q]}},answers:{q:{text:'实答'}}})
    s.grades.push({attemptId:i,results:[{questionId:'q',score:2,errorTypes:[],weakTags:['队列']}]})
  }
  return s
}
const report=(s,stamp=now)=>mastery(s,route,id=>id==='ch-01'?'@已讲 栈\n@完成单元':'',stamp)
const status=(s,stamp)=>report(s,stamp).topics.find(t=>t.name==='队列').status
test('目录、同名去重、只读解析、空答、草稿与覆盖率分母',()=>{
  const s=data()
  s.attempts[0].submittedAt=undefined
  s.attempts[1].answers={}
  const r=report(s)
  assert.equal(r.teaching,50)
  assert.equal(r.coverage,33)
  assert.equal(r.overall.count,1)
  assert.equal(status(s),'证据不足')
  assert.equal(r.topics.find(t=>t.name==='栈').status,'已讲未验证')
  assert.equal(r.topics.find(t=>t.name==='树').status,'未学习')
  assert.deepEqual(r.topics.find(t=>t.name==='队列').before,['取模'])
  assert.equal(mastery(s).teaching,null)
})
test('独立异题、难度、历史记录、过期和课程规则',()=>{
  const s=data()
  assert.equal(status(s),'已掌握')
  assert.equal(status(s,now+31*86400000),'待复测')
  delete s.attempts[0].independent
  assert.equal(status(s),'需巩固')
  assert.equal(mastery(s,'@掌握规则 2 30',undefined,now).mastered,1)
  s.attempts[0].independent=true
  for(const a of s.attempts)a.snapshot.exam.questions[0].difficulty='基础'
  assert.equal(status(s),'需巩固')
  for(const a of s.attempts)Object.assign(a.snapshot.exam.questions[0],{difficulty:'挑战',prompt:'同题'})
  assert.equal(status(s),'需巩固')
})
test('最新重批替换旧分、重复失分与趋势',()=>{
  const s=data()
  for(const i of [0,1])s.grades.push({attemptId:i,results:[{questionId:'q',score:0,errorTypes:['概念'],weakTags:[]}]})
  const r=report(s)
  assert.equal(status(s),'薄弱')
  assert.equal(r.score,33)
  assert.deepEqual(r.errors,[['概念',2]])
  assert.deepEqual(r.trend.map(x=>x.rate),[0,0,100])
  assert.equal(r.topics[0].losses,2)
})
