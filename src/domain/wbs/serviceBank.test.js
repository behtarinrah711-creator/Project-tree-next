import test from 'node:test';
import assert from 'node:assert/strict';
import {bankServices} from './serviceBank.js';
import {changeDirectory} from './catalogDirectory.js';

const change=(stored,entry)=>changeDirectory(stored,[],{
  kind:'service',version:stored.version,...entry
}).directory;

test('editing a suggested service persists without changing previous purchase lines',()=>{
  const history=[{kind:'service',name:'پمپ بتن',quantity:1,unit:'عدد'}];
  const saved=change({version:0},{previous:'پمپ بتن',name:'پمپ دکل',unit:'سرویس',specification:'۳۶ متری'});
  const next=change(saved,{previous:'پمپ دکل',name:'پمپ دکل ۳۶',unit:'مقطوع'});
  const rows=bankServices(JSON.parse(JSON.stringify(next)),history);
  assert.equal(rows.some(r=>['پمپ بتن','پمپ دکل'].includes(r.name)),false);
  assert.equal(rows.find(r=>r.name==='پمپ دکل ۳۶').unit,'مقطوع');
  assert.equal(history[0].name,'پمپ بتن');
  assert.equal(saved.services[0].name,'پمپ دکل');
  assert.equal(next.version,2);
});
test('editing built-ins, duplicates, invalid units and stale directory versions',()=>{
  const directory=change({version:0},{name:'حمل بتن',previous:'حمل',unit:'سرویس'});
  assert.equal(bankServices(directory).some(row=>row.name==='حمل'),false);
  assert.throws(()=>change(directory,{name:'حمل بتن'}));
  assert.throws(()=>change(directory,{name:'جدید',unit:'invalid'}));
  assert.throws(()=>change(directory,{name:'جدید',version:0}));
});
