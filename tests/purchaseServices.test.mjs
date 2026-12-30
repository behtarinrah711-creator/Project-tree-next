import test from 'node:test';
import assert from 'node:assert/strict';
import {validatePurchaseItems,serviceDirectory} from '../src/domain/wbs/purchaseItems.js';
import {combinedLines} from '../src/domain/wbs/purchaseCatalog.js';
import {quoteAmount,validPricing} from '../src/domain/wbs/quotePricing.js';
import {purchaseQuoteKey,validatePurchaseOrder} from '../src/domain/wbs/purchaseOrder.js';

const items=[
  {id:'a',name:'بتن',unit:'مترمکعب',quantity:340},
  {id:'b',kind:'service',name:'پمپ دکل',unit:'سرویس',quantity:1},
  {id:'c',kind:'service',name:'پمپاژ مازاد',unit:'مترمکعب',quantity:290}
];
const lines=items.map(({id,quantity},i)=>({itemId:id,quantity,unitPrice:[7000000,34000000,500000][i]}));
const quote={supplierId:'s',number:'56',date:20000,lines,tax:255900000,amount:2814900000,
  files:[{id:'f',projectId:'p',recordId:'t',mime:'image/jpeg',category:'purchase-quotes'}]};
const task={type:'خرید',hasPreInvoice:true,counterpartyContactId:'s',purchaseItems:items,purchaseQuote:quote};

test('service identity survives edits and combined export separates goods',()=>{
  const result=validatePurchaseItems(items);
  assert.ok(result.ok);
  assert.equal(result.items[1].kind,'service');
  assert.equal(result.items[0].kind,undefined);
  assert.ok(serviceDirectory(result.items).includes('پمپ دکل'));
  assert.equal(combinedLines([...items,{...items[0],kind:'service'}]).length,4);
  assert.equal(validatePurchaseItems([{...items[1],catalogId:'product'}]).ok,false);
});
test('340 cubic metres, pump and excess, with tax once',()=>{
  assert.equal(quoteAmount(lines,0),2559000000);
  assert.equal(quoteAmount(lines,quote.tax),2814900000);
  assert.equal(validatePurchaseOrder(task,'p','t'),'');
  assert.equal(validPricing({...quote,amount:1},items),false);
  assert.equal(validPricing({...quote,lines:[lines[0],lines[0],lines[2]]},items),false);
  assert.equal(validPricing(quote,items.slice(1)),false);
});
test('legacy totals remain valid and approval binds prices even for equal totals',()=>{
  const {lines:ignored,tax,...legacy}=quote;
  assert.ok(validPricing(legacy,items));
  assert.equal(purchaseQuoteKey({...task,purchaseQuote:legacy}),JSON.stringify(['s','56',20000,2814900000,null,['f'],[]]));
  const changed=structuredClone(task);
  changed.purchaseQuote.lines[1].unitPrice+=1;
  changed.purchaseQuote.tax-=1;
  assert.notEqual(purchaseQuoteKey(task),purchaseQuoteKey(changed));
});
