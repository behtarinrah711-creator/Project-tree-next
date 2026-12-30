import {quotePricingField} from './quotePricingField.js';
import {purchaseKind} from '../../domain/wbs/purchaseItems.js';
import { mountFileUploader } from '../files/fileUploader.js';
import { fieldRow } from './wbsSheet.js';

export function purchaseOrderField({documentRef,projectId,task,readOnly,numericButton,dateField,items,notify}){
  const element=documentRef.createElement('section');
  const files=[...(task.purchaseQuote?.files||[])];
  const text=(value='')=>{
    const input=documentRef.createElement('input');
    input.type='text';
    input.className='wbs-input';
    input.value=value;
    input.readOnly=readOnly;
    return input;
  };
  const button=(label)=>{
    const el=documentRef.createElement('button');
    el.type='button';
    el.className='wbs-input';
    el.textContent=label;
    return el;
  };
  const date=(name,label,value)=>{
    const wrap=dateField(documentRef,name,label,value);
    return {wrap,button:wrap.querySelector('[name="'+name+'"]')};
  };
  const number=text(task.purchaseQuote?.number);
  const quoteDate=date('quoteDate','تاریخ پیش‌فاکتور',task.purchaseQuote?.date);
  const quoteDelivery=date('quoteDelivery','موعد پیشنهادی تحویل',task.purchaseQuote?.deliveryDate);
  const money=numericButton('quoteTotal',task.purchaseQuote?.amount,{money:true});
  const pricing=quotePricingField(documentRef,items(),task.purchaseQuote,money,numericButton,readOnly);
  const attachments=documentRef.createElement('div');
  const quote=documentRef.createElement('details');
  const quoteHeading=documentRef.createElement('summary');
  quoteHeading.textContent='پیش‌فاکتور';
  quote.append(quoteHeading,fieldRow('شماره پیش‌فاکتور',number),quoteDate.wrap,
    pricing.element,quoteDelivery.wrap,attachments);
  let upload;
  quote.addEventListener('toggle',()=>{
    if(quote.open && !upload)upload=mountFileUploader(attachments,{
      projectId,recordId:task.id,category:'purchase-quotes',files,readOnly,label:'افزودن عکس یا PDF پیش‌فاکتور',onError:notify,
    });
  });
  const order=documentRef.createElement('details');
  const orderHeading=documentRef.createElement('summary');
  orderHeading.textContent='سفارش خرید';
  const enabled=documentRef.createElement('input');
  enabled.type='checkbox';
  enabled.checked=Boolean(task.purchaseOrder);
  enabled.disabled=readOnly;
  const delivery=date('orderDelivery','موعد تحویل سفارش',task.purchaseOrder?.deliveryDate);
  const refresh=button('بارگذاری اقلام از لیست خرید');
  const lines=documentRef.createElement('div');
  const lineFields=new Map();
  const readLines=()=>[...lineFields].map(([itemId,fields])=>{
    const count=Number(fields.quantity.dataset.value);
    const unitPrice=Number(fields.price.dataset.value);
    return {itemId,quantity:count,unitPrice:unitPrice>0?unitPrice:null};
  });
  function renderLines(source,previous){
    lines.replaceChildren();
    lineFields.clear();
    const indexed=new Map(previous.map(line=>[line.itemId,line]));
    for(const item of source){
      if(!item.name.trim() || !item.unit.trim() || !(item.quantity>0))continue;
      const selected=indexed.get(item.id);
      const row=documentRef.createElement('fieldset');
      const heading=documentRef.createElement('legend');
      heading.textContent=purchaseKind(item)+' · '+item.name.trim()+' · '+item.unit.trim();
      const quantity=numericButton('purchaseOrderQuantity',selected?.quantity ?? item.quantity,{decimal:true,unit:()=>item.unit.trim()});
      const price=numericButton('purchaseOrderUnitPrice',selected ? selected.unitPrice : task.purchaseQuote?.lines?.find(line=>line.itemId===item.id)?.unitPrice,{money:true});
      quantity.disabled=readOnly;
      price.disabled=readOnly;
      row.append(heading,fieldRow('مقدار سفارش (صفر برای حذف از سفارش)',quantity),fieldRow('قیمت واحد توافقی (اختیاری)',price));
      lines.append(row);
      lineFields.set(item.id,{quantity,price});
    }
  }
  renderLines(items().filter(item=>!task.purchaseOrder || task.purchaseOrder.lines.some(line=>line.itemId===item.id)),task.purchaseOrder?.lines||[]);
  refresh.hidden=readOnly;
  refresh.addEventListener('click',()=>renderLines(items(),readLines()));
  enabled.addEventListener('change',()=>{
    if(enabled.checked && !lineFields.size)renderLines(items(),[]);
  });
  order.append(orderHeading,fieldRow('ثبت سفارش برای این خرید',enabled),delivery.wrap,refresh,lines);
  if(readOnly){
    money.disabled=true;
    for(const field of [quoteDate,quoteDelivery,delivery]){
      field.wrap.querySelectorAll('button').forEach(button=>{button.disabled=true;});
    }
  }
  element.append(quote,order);
  return {
    element,
    isBusy:()=>upload?.isBusy(),
    destroy:()=>upload?.destroy(),
    value(supplierId){
      const prices=pricing.value();
      const {amount}=prices;
      const quoteExists=number.value.trim() || quoteDate.button.dataset.value || quoteDelivery.button.dataset.value || amount || files.length;
      return {
        purchaseQuote:quoteExists?{supplierId,number:number.value.trim(),date:quoteDate.button.dataset.value,
          deliveryDate:quoteDelivery.button.dataset.value,...prices,files:[...files]}:null,
        purchaseOrder:enabled.checked?{supplierId,deliveryDate:delivery.button.dataset.value,lines:readLines().filter(line=>line.quantity>0)}:null,
      };
    },
  };
}
