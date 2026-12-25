import test from 'node:test';
import assert from 'node:assert/strict';
import {canManageContractFinance} from '../src/domain/contractFinanceAccess.js';

const project={contracts:[{id:'one',financeContactIds:['a',2]},{id:'two',financeContactIds:['b']},
  {id:'none'},{id:'empty',financeContactIds:[]},{id:'removed',trashed:true,financeContactIds:['a']}]};
const allowed=(id,contactId,owner=false,writable=true)=>canManageContractFinance(project,id,{contactId,owner,writable});
test('owner can act regardless of assignment',()=>{
  for(const id of ['one','none','empty'])assert.equal(allowed(id,'owner',true),true);
});
test('only assigned contacts with existing write permission may act',()=>{
  assert.equal(allowed('one','a'),true);
  assert.equal(allowed('one','2'),true);
  assert.equal(allowed('one','b'),false);
  assert.equal(allowed('one','a',false,false),false);
  for(const id of ['none','empty','missing','removed'])assert.equal(allowed(id,'a'),false);
});
test('changing main assignment immediately removes previous access',()=>{
  const p=structuredClone(project);
  const actor={writable:true,contactId:'a'};
  assert.equal(canManageContractFinance(p,'one',actor),true);
  p.contracts[0].financeContactIds=['b'];
  assert.equal(canManageContractFinance(p,'one',actor),false);
});
