import test from 'node:test';
import assert from 'node:assert/strict';
import {paymentSources,resolveSource,sourceOptions,sourceSnapshot} from '../src/domain/paymentSources.js';

const data=paymentSources({
  accounts:[{id:'a',kind:'bank'},{id:'b',kind:'cash'},{id:'c',kind:'bank'}],
  cards:[{id:'1',accountId:'a'},{id:'2',accountId:'a'},{id:'3',accountId:'c'}],
  custodians:[{id:'x',contactId:'x',cardIds:['1','3']},{id:'y',contactId:'y',cardIds:['2'],accountIds:['b']}]
},[{id:'x'},{id:'y'}]);

test('each starting field narrows choices and only unique links are selected',()=>{
  assert.deepEqual(resolveSource(data,{accounts:'a'}),{accounts:'a'});
  assert.deepEqual(resolveSource(data,{cards:'1'}),{cards:'1',accounts:'a',custodians:'x'});
  assert.deepEqual(sourceOptions(data,{custodians:'x'}).accounts.map(a=>a.id),['a','c']);
  assert.deepEqual(sourceOptions(data,{custodians:'x'}).cards.map(c=>c.id),['1','3']);
  assert.deepEqual(resolveSource(data,{custodians:'x',accounts:'c'}),{custodians:'x',accounts:'c',cards:'3'});
  assert.deepEqual(resolveSource(data,{accounts:'b'}),{accounts:'b',custodians:'y'});
  assert.equal(sourceSnapshot(data,{accounts:'a'}).cardId,null);
  assert.equal(sourceSnapshot(data,{accounts:'a',cards:'2',custodians:'x'}),null);
});
