'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const html=fs.readFileSync(__dirname+'/../dist/index.html','utf8');
const scripts=[...html.matchAll(/<script src="([\w.-]+)\?v=/g)].map(x=>x[1]);
assert.ok(scripts.includes('app.js')&&scripts.includes('workspace.js'));
assert.doesNotMatch(html,/demoPill|aboutBtn|minutes-import|workspaceStatus|نسخه آزمایشی/);
const meeting={id:'real',title:'گزارش محصول',date:'2026-01-01',minutes:'',status:'open',sample:false,parent:null,chain:'own',
 people:['p1'],recordings:[{id:'audio',processing:{id:'job',status:'done',result:{segments:[{text:'گفت‌وگو',start:0,end:65,speaker:'A'}]}}}],
 minutesDraft:{title:'عنوان گزارش',sourceJobId:'job',summary:'خلاصه جلسه',topics:[{title:'محور',summary:'شرح',segmentIds:[0]}],
  actions:[{text:'اقدام',segmentIds:[0]}],decisions:[{status:'proposed',text:'پیشنهاد',segmentIds:[0]}],openQuestions:[],warnings:[],importedAt:1},
 minutesPrevious:{title:'نسخه قبل'},transcript:[]};
function load(input){
 const storage=new Map(),elements=new Map(),element=id=>{
  if(!elements.has(id))elements.set(id,{innerHTML:'',addEventListener(){},showModal(){},classList:{add(){}}});
  return elements.get(id);
 };
 if(input)storage.set('hamjalaseh-v1',JSON.stringify(input));
 const c=vm.createContext({console,location:{hash:'#meetings'},setTimeout:()=>1,clearTimeout(){},window:{addEventListener(){}},
  localStorage:{getItem:key=>storage.get(key)||null,setItem:(key,value)=>storage.set(key,value)},
  document:{querySelectorAll:()=>[],querySelector:element,getElementById:id=>['account','meetingLink'].includes(id)?element('#'+id):null,addEventListener(){}}});
 const run=src=>vm.runInContext(src,c);
 for(const name of scripts){
  const script=fs.readFileSync(__dirname+'/../dist/'+name,'utf8');
  run(name==='workspace.js'?script.replace('render();syncWorkspace(true);','render();'):script);
 }
 function visit(page){
  c.location.hash='#'+page;run('render()');
  const pageHtml=element('#main').innerHTML;
  assert.doesNotMatch(pageHtml,/workspaceStatus|نسخه آزمایشی|بارگذاری نسخه آماده|داده نمونه|تست با|مشاهده و تهیه صورت‌جلسه/);
  return pageHtml;
 }
 return {run,visit,storage,element};
}
const blank=load();
for(const page of ['dashboard','meetings','people','decisions','upload'])assert.doesNotMatch(blank.visit(page),/class="meeting-card"|class="person-card"|class="decision-row"/);
assert.equal(blank.run('state.people.length'),0);
const c=load({meetings:[{id:'m3',sample:true,recordings:[{id:'record'}]},meeting],people:[{id:'p1',name:'حاضر'},{id:'p2'},{id:'user',name:'فرد دیگر'}],
 decisions:[{id:'one',meeting:'real',text:'اقدام',done:false},{id:'trial',meeting:'m3'}]});
assert.equal(c.run('state.meetings.length'),1);
assert.equal(c.run('state.decisions.length'),1);
assert.equal(c.run('state.people.map(p=>p.id).join()'),'p1,user');
assert.ok(c.storage.get('ashvin-starter-archive-v1').includes('record'));
assert.match(c.visit('meetings'),/۲ دقیقه/);
assert.match(c.visit('dashboard'),/گزارش محصول/);
assert.match(c.visit('people'),/فرد دیگر/);
assert.match(c.visit('decisions'),/اقدام/);
const detail=c.visit('meeting/real');
assert.match(detail,/خلاصه جلسه/);assert.match(detail,/مشاهده نسخه قبلی/);
assert.doesNotMatch(detail,/data-tab="chain"|data-minutes="actions"|data-minutes="apply"|id="minutesEditor"|دریافت پیش‌نویس آماده/);
assert.equal(detail.match(/data-minutes="export"/g).length,1);
assert.equal(c.run(`workspacePhase='missing';workspaceLink(meeting("real"))`),'');
assert.match(c.run(`workspacePhase='ready';workspaceLink(meeting("real"))`),/کپی لینک جلسه/);
assert.match(c.run('minutesDocument(meeting("real"))'),/خلاصه جلسه/);
c.run('meetingApproval(meeting("real"))');
assert.match(c.element('#dialogContent').innerHTML,/closeMeetingForm/);
assert.equal(c.run('meeting("real").minutes'),'');
for(const tab of ['transcript','audio','decisions']){
 c.run(`tab="${tab}"`);assert.ok(c.visit('meeting/real').length>300);
}
console.log('PASS: clean first run, removal of old examples, real people, retained local recording metadata, navigation, filtered meeting controls, report download and approval without copying.');
