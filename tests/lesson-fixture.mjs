export const section={
  unit:'ch-01',lessonId:'sum',title:'从等差数列到求和',sourceRefs:['合成讲义 §1.1，第 2 页'],
  expectedRevision:0,preferencesRevision:0,requestId:'first',
  blocks:[
    {id:'idea',type:'markdown',title:'看出相同的间隔',text:'**等差数列**中，每一步增加同一个数 $d$。\n\n|项数|1|2|3|\n|---|---|---|---|\n|数值|2|5|8|\n\n```js\nconst next = n => n + 3\n```'},
    {id:'diagram',type:'graph',title:'每次增加 3',graph:{caption:'等差数列',nodes:[{id:'a',x:10,y:50,label:'2'},{id:'b',x:50,y:50,label:'5'},{id:'c',x:90,y:50,label:'8'}],edges:[{from:'a',to:'b',directed:true,label:'+3'},{from:'b',to:'c',directed:true,label:'+3'}]}},
    {id:'example',type:'example',title:'首尾配对',text:'计算 $2+5+8+11$。',steps:['先把首项和末项配成一对，得到 $2+11=13$。','另一对也是 $5+8=13$，所以总和为 $26$。']},
    {id:'why',type:'reveal',title:'为什么除以 2？',text:'顺序和倒序相加，每一项都出现两次。'},
    {id:'quiz',type:'practice',title:'试一试 · 等差数列',questions:[{id:'a1',type:'single',points:3,tags:['等差数列'],prompt:'What follows 3, 7, 11?',options:[{id:'A',text:'14'},{id:'B',text:'15'}],answer:'B'}]},
  ]
}
export async function register(s,fresh,name='合成数学',route=true){
  const path=fresh(),{id:courseId}=await s.api('courses',{action:'register',path,name,writable:true})
  await s.api('courses',{action:'select',courseId})
  if(route)await s.api('courses',{action:'confirm_route',courseId,requestId:'route',expectedDigest:null,confirmed:true,route:'ch-01 数列\n@知识点 ch-01 等差数列 | 讲义第 2 页'})
  return {courseId,path}
}
