import test from 'node:test';
import assert from 'node:assert/strict';
import {recordAndSend,approveRequest,recallRequest} from './purchaseRequest.js';
import {warehouseRequests} from './warehouseRequests.js';

const rules={request:'required',reviewer:'r'};
const actor={contactId:'r'};
const goods={id:'a',name:'بتن',unit:'مترمکعب',quantity:25,specification:'C25',price:100};
const task={id:'p',title:'خرید بتن',type:'خرید',amount:123,purchaseItems:[goods,{...goods,id:'b'},{...goods,kind:'service',id:'s'}]};
const collect=(entity,policy=rules)=>warehouseRequests([{id:'p',entity,kind:'work',workId:'p',path:['سوله']}],policy);

test('warehouse excludes pending, rejected, withdrawn and unregistered lines',()=>{
  const sent=recordAndSend(task,rules,['a','s'],1,actor);
  for(const item of [task,sent,approveRequest(sent,rules,actor,2,'مقدار اشتباه'),recallRequest(sent,rules,2,actor,'اصلاح')]){
    assert.deepEqual(collect(item),[]);
  }
  const approved=approveRequest(sent,rules,actor,2);
  const [item]=collect(approved);
  assert.deepEqual(item.entity.purchaseItems.map(row=>row.id),['a']);
  assert.equal(item.entity.purchaseItems[0].specification,'C25');
  assert.equal('price' in item.entity.purchaseItems[0],false);
  assert.equal('amount' in item.entity,false);
  assert.deepEqual(collect({...approved,purchaseItems:[{...goods,quantity:26}]}),[]);
});

test('with review disabled only registered goods appear',()=>{
  const off={request:'off'};
  const saved=recordAndSend(task,off,['b'],1,actor);
  assert.deepEqual(collect(saved,off)[0].entity.purchaseItems.map(row=>row.id),['b']);
  assert.deepEqual(collect(recallRequest(saved,off,2,actor,'اصلاح'),off),[]);
});
