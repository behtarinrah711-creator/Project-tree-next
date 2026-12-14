import test from 'node:test';
import assert from 'node:assert/strict';
import {editPlan,planRows,planSession,mergePlan} from './visualPlan.js';
import {jalaliDayNumber,scheduleDate} from './scheduling.js';

const day=jalaliDayNumber('1405/02/01');
const task=(id,n)=>({id,title:id,scheduleStart:scheduleDate(day+n),scheduleEnd:scheduleDate(day+n+1),
  scheduleDuration:2,scheduleMode:'manual',baselineStart:scheduleDate(day+n),baselineEnd:scheduleDate(day+n+1)});
const fixture=()=>({id:'p',tasks:[{id:'w',kind:'work',workTasks:[task('a',0),task('b',2),task('c',4)]},
  {id:'w2',kind:'work',workTasks:[task('d',2)]}]});
const move=(id,n,group=false)=>({kind:'range',id,start:day+n,end:day+n+1,group});
const link=(source,id,type,lag=0)=>({kind:'link',source,id,type,lag});
function run(project,op){
  const result=editPlan(project,op);
  assert.ifError(result.error);
  return result.project;
}
const offsets=p=>planRows(p).map(r=>r.range.start-day);

test('visual draft: order, group, undo, redo, cancel, concurrent changes and baseline',()=>{
  const base=fixture(),saved=structuredClone(base),session=planSession(base);
  session.commit(run(base,{kind:'order',id:'c',to:0}));
  session.commit(run(session.value,move('a',3,true)));
  assert.deepEqual(offsets(session.value),[4,3,5,2]);
  assert.equal(planRows(session.value)[1].item.baselineStart,scheduleDate(day));
  session.undo();assert.deepEqual(offsets(session.value),[4,0,2,2]);
  session.redo();assert.deepEqual(offsets(session.value),[4,3,5,2]);
  assert.deepEqual(base,saved);
  assert.equal(mergePlan(run(base,move('a',1)),base,session.value),null);
  assert.equal(mergePlan({...base,name:'new'},base,session.value).name,'new');
  session.undo();session.undo();assert.equal(session.dirty,false);
});

test('FS chain moves once with or without group, earlier, later, resize, cycle rejection',()=>{
  const p=run(run(fixture(),link('a','b','FS')),link('b','c','FS'));
  for(const grouped of [false,true])assert.deepEqual(offsets(run(p,move('a',2,grouped))),[2,4,6,2]);
  assert.deepEqual(offsets(run(p,move('a',-2))),[-2,0,2,2]);
  assert.deepEqual(offsets(run(p,{...move('a',0),end:day+4})),[0,5,7,2]);
  assert.ok(editPlan(p,link('c','a','SS')).error);
  assert.ok(editPlan(p,move('b',0)).error);
  assert.ok(editPlan(p,{...move('a',0),end:day-1}).error);
});

test('SS, FF, lag, multiple predecessors, changing and removing links',()=>{
  let p=run(fixture(),link('a','b','SS',1));
  assert.deepEqual(offsets(p),[0,1,4,2]);
  p=run(p,link('a','b','FF',-1));
  assert.deepEqual(offsets(p),[0,-1,4,2]);
  p=run(p,link('d','b','FS'));
  assert.equal(planRows(p)[1].links.length,2);
  assert.equal(offsets(p)[1],4);
  p=run(p,link('d','b',null));
  assert.equal(offsets(p)[1],-1);
  p=run(p,link('a','b',null));
  assert.equal(planRows(p)[1].item.scheduleMode,'manual');
  assert.equal(planRows(p)[1].links.length,0);
});

test('undated placement, locks and explicit manual pin',()=>{
  const p=fixture();
  const [,b,c]=p.tasks[0].workTasks;
  b.scheduleStart=b.scheduleEnd='';
  c.completed=true;
  assert.equal(offsets(run(p,move('b',3)))[1],3);
  assert.ok(editPlan(p,move('c',1)).error);
  assert.ok(editPlan(p,link('a','c','FS')).error);
  const pinned=editPlan(run(p,link('a','b','FS')),move('b',5));
  assert.deepEqual(pinned.pinned,['b']);
  assert.equal(planRows(pinned.project)[1].links.length,1);
});
