import test from 'node:test';
import assert from 'node:assert/strict';
import {positionInsertedRows, addInsertionButtons, revealInsertedRow} from './timelineInsertion.js';

const row=(id,placement,createdAt=1)=>({kind:'workTask',item:{id,text:id,ganttPlacement:placement,createdAt}});
test('insertions survive sorting, repeated insertion, and a hidden parent without changing dependency data',()=>{
  const a=row('a'),b=row('b');
  b.item.dependencies=[{predecessorId:'a',type:'SS',lagDays:3}];
  const before=structuredClone([a,b]);
  const c=row('c',{above:'a',below:'b'});
  const d=row('d',{above:'c',below:'b'},2);
  assert.deepEqual(positionInsertedRows([d,a,b,c]),[a,c,d,b]);
  assert.deepEqual(positionInsertedRows([b,c]),[c,b]);
  assert.deepEqual(positionInsertedRows([c,a]),[a,c]);
  assert.deepEqual([a,b],before);
});

test('each shared border gets one control without adding rows',()=>{
  const buttons=[];
  const names={ownerDocument:{createElement:()=>({setAttribute(){}})},
    querySelectorAll:()=>Array.from({length:3},()=>({prepend(button){buttons.push(button);}}))};
  let placement;
  addInsertionButtons(names,[row('a'),row('b'),row('c')],value=>placement=value);
  assert.equal(buttons.length,2);
  buttons[1].onclick();
  assert.deepEqual(placement,{above:'b',below:'c'});
});

test('focus the actual bar or unscheduled button on both axes only once it exists',()=>{
  let options,target;
  const line={classList:{add(){}},querySelector:selector=>{
    assert.equal(selector,'.wbs-gantt-bar,.wbs-gantt-unscheduled');
    return target;
  }};
  const gantt={querySelectorAll:()=>[null,line]};
  assert.equal(revealInsertedRow(gantt,1),false);
  target={scrollIntoView:value=>{options=value;}};
  assert.equal(revealInsertedRow(gantt,1),true);
  assert.deepEqual(options,{block:'center',inline:'center',behavior:'instant'});
});
