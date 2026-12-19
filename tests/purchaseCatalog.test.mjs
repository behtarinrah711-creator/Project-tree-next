import test from 'node:test';
import assert from 'node:assert/strict';
import {validCatalog,canChangeCatalog,combinedLines} from '../src/domain/wbs/purchaseCatalog.js';
import {purchaseStageTree} from '../src/domain/wbs/branchingPolicy.js';
import {validatePurchaseItems} from '../src/domain/wbs/purchaseItems.js';

const row={id:'a',name:'کاشی',unit:'متر',specification:'۶۰'};
test('catalog rejects duplicates and restricts edits to managers',()=>{
  assert.equal(validCatalog([row,{...row,id:'b',name:'كاشي',specification:'60'}]),false);
  assert.equal(canChangeCatalog([], [row],{}),false);
  assert.equal(canChangeCatalog([], [row],{add:true}),true);
  assert.equal(canChangeCatalog([row],[{...row,name:'سنگ'}],{add:true}),false);
  assert.equal(canChangeCatalog([row],[{...row,name:'سنگ'}],{manage:true}),true);
  assert.equal(canChangeCatalog([row],[],{manage:true}),false);
});
test('item references survive validation and totals preserve source quantities',()=>{
  const a={...row,catalogId:'sku',quantity:1.2};
  const b={...a,id:'b',quantity:0.1};
  const result=validatePurchaseItems([a,b]);
  assert.equal(result.items[0].catalogId,'sku');
  assert.deepEqual(combinedLines([...result.items,{...b,unit:'عدد'},{...b,specification:'۴۰'}]).map(x=>x.quantity),[1.3,0.1,0.1]);
  assert.equal(result.items[0].quantity,1.2);
});
test('only final stages selectable, activities never shown',()=>{
  const tasks=[{id:'p',kind:'stage',subtasks:[
    {id:'a',kind:'stage',workTasks:[{id:'task'}]},
    {id:'b',kind:'work',type:'خرید'},
    {id:'c',kind:'stage',trashed:true},
  ]}];
  const tree=purchaseStageTree({tasks});
  assert.equal(tree.children[0].final,false);
  assert.deepEqual(tree.children[0].children.map(x=>[x.id,x.final,x.children.length]),[['branch:a',true,0]]);
});
