import test from 'node:test';
import assert from 'node:assert/strict';
import { previewTimelineChain, reorderTimelineChain, timelineChainGroups } from './timelineChain.js';

import { canWritePlanning, planningAccessLevel } from '../../modules/roleManagement/planningAccess.js';

const drafts = ['a','b','c'].map((id,index) => ({id,duration:2,...(index ? {relation:'FS'} : {})}));
const start = '1405/09/14';
function project(tasks = {}){
  return {id:'p',tasks:[{id:'stage',kind:'stage',workTasks:drafts.map(({id}) => ({
    id,title:id,...tasks[id],
  }))}]};
}

test('chains selected work in order using inclusive two-day ranges', () => {
  const source = project();
  const result = previewTimelineChain(source,drafts,start);
  assert.equal(result.error,undefined);
  assert.deepEqual(result.items.map(item => [item.scheduleMode,item.scheduleStart,item.scheduleEnd]),[
    ['manual','1405/09/14','1405/09/15'],
    ['auto','1405/09/16','1405/09/17'],
    ['auto','1405/09/18','1405/09/19'],
  ]);
  assert.deepEqual(result.items[2].predecessorIds,['b']);
  assert.equal(source.tasks[0].workTasks[1].scheduleMode,undefined);
});

test('rejects a cycle or a conflicting dated manual successor', () => {
  assert.ok(previewTimelineChain(project({a:{predecessorIds:['c']}}),drafts,start).error);
  assert.ok(previewTimelineChain(project({b:{scheduleStart:start,scheduleEnd:start,predecessorIds:['a']}}),
    [drafts[0],{id:'b',duration:2},drafts[2]],start).error);
});

test('Gantt editing requires timeline write access even with tree edit access', t => {
  globalThis.window = {KarhaSaosaWorkspaceAccess:{unavailable:{role:'invite',permissions:{modules:{
    'planning:timeline':'view','planning:tree':'create',
  }}}}};
  t.after(() => { delete globalThis.window; });
  assert.equal(canWritePlanning(planningAccessLevel('unavailable','timeline')),false);
  assert.equal(canWritePlanning(planningAccessLevel('unavailable','tree')),true);
});

test('preserves an existing SS link and starts after the last row, even when another work finishes later', () => {
  const source = project({b:{dependencies:[{predecessorId:'a',type:'SS',lagDays:0}]}});
  source.tasks[0].workTasks.push({id:'d',title:'d'});
  const result = previewTimelineChain(source,[
    {id:'a',duration:6},{id:'b',duration:10},
    {id:'c',duration:2,relation:'SS'},{id:'d',duration:2,relation:'FS'},
  ],start);
  assert.equal(result.error,undefined);
  assert.deepEqual(result.items.map(item => item.scheduleStart),[start,start,start,'1405/09/16']);
  assert.deepEqual(result.items[3].dependencies,[{predecessorId:'c',type:'FS',lagDays:0}]);
  assert.equal(source.tasks[0].workTasks[3].dependencies,undefined);
});

test('changes only the edited relationship and keeps other dependencies', () => {
  const source = project({b:{dependencies:[
    {predecessorId:'a',type:'SS',lagDays:0},
    {predecessorId:'x',type:'FS',lagDays:0},
  ]}});
  source.tasks[0].workTasks.push({id:'x',title:'x',scheduleStart:'1405/09/10',scheduleEnd:'1405/09/11'});
  const result = previewTimelineChain(source,[drafts[0],{...drafts[1],relation:'FS'},drafts[2]],start);
  assert.equal(result.error,undefined);
  assert.deepEqual(result.items[1].dependencies,[
    {predecessorId:'a',type:'FS',lagDays:0},
    {predecessorId:'x',type:'FS',lagDays:0},
  ]);
  assert.equal(result.items[1].scheduleStart,'1405/09/16');
});

test('joining a previously serial work to its SS group removes generated finish constraints', () => {
  const initial = project({
    a:{scheduleStart:start,scheduleEnd:'1405/09/19'},
    b:{dependencies:[{predecessorId:'a',type:'SS',lagDays:0}]},
    c:{timelineChainGroupPredecessorIds:['a'],dependencies:[
      {predecessorId:'a',type:'FS',lagDays:0},{predecessorId:'b',type:'FS',lagDays:0},
    ]},
  });
  const next = previewTimelineChain(initial,[
    {id:'a',duration:6},{id:'b',duration:10},{id:'c',duration:2,relation:'SS'},
  ],start);
  assert.equal(next.error,undefined);
  assert.equal(next.items[2].scheduleStart,start);
  assert.deepEqual(next.items[2].dependencies,[{predecessorId:'b',type:'SS',lagDays:0}]);
});

test('keeps independent selected work independent and leaves undated work undated', () => {
  const result = previewTimelineChain(project({
    a:{predecessorIds:['c']},
    b:{scheduleStart:'1405/09/20',scheduleEnd:'1405/09/21'},
  }),drafts.map(({id,duration}) => ({id,duration})),'');
  assert.equal(result.error,undefined);
  assert.deepEqual(result.items.map(item => item.predecessorIds),[['c'],[],[]]);
  assert.deepEqual(result.items.map(item => item.scheduleStart),['','1405/09/20','']);
});

test('explicitly removing the adjacent relationship preserves other predecessors', () => {
  const result = previewTimelineChain(project({b:{predecessorIds:['a','c']}}),[
    drafts[0],{id:'b',duration:2,relation:'none'},{id:'c',duration:2},
  ],start);
  assert.equal(result.error,undefined);
  assert.deepEqual(result.items[1].predecessorIds,['c']);
});

test('opening and saving a reordered preview preserves all pre-existing links and dates', () => {
  const source = project({
    a:{scheduleStart:start,scheduleEnd:'1405/09/15'},
    b:{predecessorIds:['a']},
    c:{dependencies:[{predecessorId:'a',type:'SS',lagDays:1}]},
  });
  const result = previewTimelineChain(source,[
    {id:'c',duration:2,durationEdited:false},
    {id:'b',duration:2,durationEdited:false},
    {id:'a',duration:2,durationEdited:false},
  ],'');
  assert.equal(result.project,source);
  assert.deepEqual(result.items[0].dependencies,[{predecessorId:'a',type:'SS',lagDays:1}]);
  assert.deepEqual(result.items[1].predecessorIds,['a']);
});

test('changing duration preserves a nonadjacent predecessor and its lag', () => {
  const source = project({
    a:{scheduleStart:start,scheduleEnd:'1405/09/15'},
    c:{scheduleStart:'1405/09/18',scheduleEnd:'1405/09/19',
      dependencies:[{predecessorId:'a',type:'FS',lagDays:2}]},
  });
  const result = previewTimelineChain(source,[
    {id:'a',duration:2,durationEdited:false},
    {id:'b',duration:2,durationEdited:false},
    {id:'c',duration:4,durationEdited:true},
  ],'');
  assert.equal(result.error,undefined);
  assert.equal(result.items[2].scheduleEnd,'1405/09/21');
  assert.deepEqual(result.items[2].dependencies,[{predecessorId:'a',type:'FS',lagDays:2}]);
});

test('swapping SS rows keeps their connected group and moves only the following FS to the last work', () => {
  const links = (predecessorId,type = 'SS') => ({predecessorId,type,lagDays:0});
  const source = project({
    a:{scheduleStart:start,scheduleEnd:'1405/09/19'},
    b:{scheduleMode:'auto',scheduleDuration:10,dependencies:[links('a')]},
    c:{scheduleMode:'auto',scheduleDuration:60,dependencies:[links('b'),links('a')]},
  });
  source.tasks[0].workTasks.push(
    {id:'d',title:'d',dependencies:[links('c','FS'),links('x','FS')]},
    {id:'x',title:'x',scheduleStart:'1405/09/11',scheduleEnd:'1405/09/12'},
  );
  const items = source.tasks[0].workTasks;
  const candidates = new Map(items.map(item => [item.id,{item}]));
  const selected = ['a','b','c','d'].map(id => ({
    id,duration:candidates.get(id).item.scheduleDuration || 6,durationEdited:false,
  }));
  const groups = timelineChainGroups(selected,candidates);
  assert.deepEqual(groups,[['a','b','c'],['d']]);
  const reordered = reorderTimelineChain(selected,['a','c','b','d'],groups,candidates,'c');
  assert.deepEqual(timelineChainGroups(reordered,candidates),[['a','c','b'],['d']]);
  const result = previewTimelineChain(source,reordered,'');
  assert.equal(result.error,undefined);
  assert.deepEqual(result.items[1].dependencies,[links('a')]);
  assert.deepEqual(result.items[2].dependencies,[links('c')]);
  assert.deepEqual(result.items[3].dependencies,[links('x','FS'),links('b','FS')]);
  assert.equal(result.items[3].scheduleStart,'1405/09/24');
});

test('only an adjacent SS relationship continues the displayed group', () => {
  const sources = new Map([
    ['b',{item:{dependencies:[{predecessorId:'a',type:'SS'}]}}],
    ['c',{item:{dependencies:[{predecessorId:'a',type:'SS'}]}}],
  ]);
  const selected = ['a','b','c'].map(id => ({id,duration:2}));
  assert.deepEqual(timelineChainGroups(selected,sources),[['a','b'],['c']]);
  assert.deepEqual(timelineChainGroups([
    selected[0],{...selected[1],relation:'none'},selected[2],
  ],sources),[['a'],['b'],['c']]);
});

test('reordering an SS group leaves an independent following row unlinked', () => {
  const candidates = new Map([['b',{item:{dependencies:[{predecessorId:'a',type:'SS'}]}}]]);
  const selected = ['a','b','c'].map(id => ({id,duration:2}));
  const reordered = reorderTimelineChain(selected,['b','a','c'],[['a','b'],['c']],candidates,'b');
  assert.equal(reordered[2].relation,undefined);
  assert.deepEqual(timelineChainGroups(reordered,candidates),[['b','a'],['c']]);
});
