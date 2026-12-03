import test from 'node:test';
import assert from 'node:assert/strict';
import { previewTimelineChain, saveTimelineChain } from './timelineChain.js';

const drafts = ['a','b','c'].map(id => ({id,duration:2}));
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
  assert.ok(previewTimelineChain(project({b:{scheduleStart:start,scheduleEnd:start}}),drafts,start).error);
});

test('bulk save requires write access to the timeline even with tree edit access', t => {
  globalThis.window = {KarhaSaosaWorkspaceAccess:{unavailable:{role:'invite',permissions:{modules:{
    'planning:timeline':'view','planning:tree':'create',
  }}}}};
  t.after(() => { delete globalThis.window; });
  assert.match(saveTimelineChain('unavailable',drafts,start).error,/دسترسی/);
});
