import test from 'node:test';
import assert from 'node:assert/strict';
import {catalogIndex,purchaseRows,snapshotPurchase,inventoryReceipts,validReceipt,receiptRows,currentRows} from './purchaseIdentity.js';
import {combinedLines} from './purchaseCatalog.js';

const concrete={id:'a',catalogId:'c',name:'بتن',unit:'مترمکعب',quantity:340};
const pump={id:'b',kind:'service',name:'پمپ',unit:'سرویس',quantity:1};
const excess={...pump,id:'e',name:'مازاد',unit:'مترمکعب',quantity:290};
const task={id:'p',type:'خرید',purchaseItems:[concrete,pump,excess]};
const index=catalogIndex([{id:'c',name:'بتن C25'}],'project');

test('catalog names follow the ID until first document, then stay frozen across the purchase',()=>{
  assert.equal(purchaseRows(task,index)[0].name,'بتن C25');
  const draft={...task,purchaseQuote:{amount:10}};
  snapshotPurchase(draft,task,index);
  const renamed=catalogIndex([{id:'c',name:'نام جدید'}]);
  assert.equal(purchaseRows(draft,renamed)[0].name,'بتن C25');
  const order=structuredClone(draft);
  order.purchaseOrder={lines:[{itemId:'a',quantity:320,unitPrice:1},{itemId:'b',quantity:1}]};
  snapshotPurchase(order,draft,renamed);
  const invoice=structuredClone(order);
  invoice.purchaseRecord={total:10};
  snapshotPurchase(invoice,order,renamed);
  assert.equal(invoice.purchaseRecord.invoiceItems[0].name,'بتن C25');
  assert.equal(invoice.purchaseRecord.invoiceItems[0].quantity,320);
  assert.equal(invoice.purchaseRecord.invoiceItems.length,2);
  assert.equal(invoice.purchaseQuote.items[0].quantity,340);
  assert.equal(concrete.name,'بتن');
});

test('aggregate title does not depend on order, archived and unlinked entries survive',()=>{
  const second={...concrete,name:'نام قدیمی',quantity:120};
  for(const rows of [[second,concrete],[concrete,second]]){
    const sum=combinedLines(currentRows(rows,index));
    assert.equal(sum[0].quantity,460);
    assert.equal(sum[0].name,'بتن C25');
  }
  assert.equal(currentRows([concrete],new Map())[0].name,'بتن');
  assert.equal(currentRows([pump],index)[0].name,'پمپ');
});

test('partial receipts exclude services, wrong units, duplicates and overdelivery',()=>{
  const receive=(...received)=>({...task,purchaseRecord:{delivered:true,received}});
  const first={...concrete,quantity:100};
  assert.ok(validReceipt(receive(first)));
  for(const bad of [receive(pump),receive(excess),receive(first,first),receive({...first,quantity:341}),receive({...first,unit:'تن'}),receive()]){
    assert.equal(validReceipt(bad),false);
  }
  const totals=inventoryReceipts([receive(first),receive(concrete),receive(pump)],index);
  assert.equal(totals.length,1);
  assert.equal(totals[0].quantity,440);
  assert.equal(totals[0].name,'بتن C25');
});

test('legacy receipt is attributed only with one matching material and unit',()=>{
  const old={...task,purchaseRecord:{delivered:true,unit:concrete.unit,quantity:50}};
  assert.equal(receiptRows(old)[0].quantity,50);
  assert.deepEqual(receiptRows({...old,purchaseItems:[concrete,{...concrete,id:'x'}]}),[]);
  assert.deepEqual(receiptRows({...old,trashed:true}),[]);
});
