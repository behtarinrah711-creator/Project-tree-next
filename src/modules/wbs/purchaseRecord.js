import {orderedRows,purchaseRows} from '../../domain/wbs/purchaseIdentity.js';
import {fieldRow} from './wbsSheet.js';
import {mountFileUploader} from '../files/fileUploader.js';

export function purchaseRecordFields({task,projectId,contacts,rules,numericButton,dateField,readOnly,includeDocuments=true}){
  const record=task.purchaseRecord||{};
  const element=document.createElement('section');
  const readers={},uploads=[];
  const panel=label=>{
    const details=document.createElement('details');
    const title=document.createElement('summary');
    title.textContent=label;
    title.className='workspace-option-title';
    details.append(title);
    element.append(details);
    return details;
  };
  function add(host,label,key,control,get=()=>control.value){
    readers[key]=get;
    control.disabled=readOnly;
    host.append(fieldRow(label,control));
    return control;
  }
  function toggle(host,label,key,initial=false){
    const box=document.createElement('input');
    box.type='checkbox';
    box.checked=record[key]??initial;
    return add(host,label,key,box,()=>box.checked);
  }
  function date(host,label,key){
    const row=dateField(document,key,label,record[key]);
    readers[key]=()=>row.querySelector('[name="'+key+'"]').dataset.value;
    if(readOnly)row.querySelectorAll('button').forEach(button=>button.disabled=true);
    host.append(row);
  }
  function amount(host,label,key,unit){
    const button=numericButton(key,record[key],unit?{decimal:true,unit}:{money:true});
    add(host,label,key,button,()=>Number(button.dataset.value));
  }
  function person(host,label,key){
    const select=document.createElement('select');
    select.className='wbs-input';
    select.add(new Option('انتخاب کنید',''));
    for(const c of contacts)select.add(new Option([c.firstName,c.lastName].filter(Boolean).join(' ')||c.name,c.id));
    select.value=record[key]||'';
    add(host,label,key,select);
  }
  function files(host,key,label){
    const list=[...(record[key]||[])];
    readers[key]=()=>list;
    const container=document.createElement('div');
    host.append(container);
    host.addEventListener('toggle',()=>{
      if(!host.open)return;
      uploads.push(mountFileUploader(container,{projectId,recordId:task.id,category:'purchase-documents',
        files:list,label,readOnly,onError:message=>window.KarhaUI?.showToast?.(message)}));
    },{once:true});
  }
  if(rules.request==='optional')toggle(element,'نیاز به تأیید درخواست خرید','request');
  const instructions=document.createElement('textarea');
  instructions.className='wbs-input';instructions.rows=2;
  instructions.value=record.instructions||'';
  add(panel('توضیحات تکمیلی'),'شرایط خرید و تحویل','instructions',instructions,()=>instructions.value.trim());
  if(rules.quoteReview==='optional')toggle(element,'نیاز به تأیید پیش‌فاکتور','quoteReview',!!task.purchaseQuote);
  if(rules.review==='optional')toggle(element,'نیاز به تأیید نهایی خرید','review',!!task.approvalContactId);
  if(includeDocuments){
    if(rules.invoice!=='off'){
      const invoice=panel('فاکتور نهایی');
      date(invoice,'تاریخ خرید','date');
      amount(invoice,'مبلغ فاکتور','total');
      files(invoice,'invoice','افزودن فاکتور');
    }
    const payment=panel('پرداخت');
    toggle(payment,'پرداخت انجام شده','paid');
    person(payment,'پرداخت‌کننده','payer');
    date(payment,'تاریخ پرداخت','paidDate');
    amount(payment,'مبلغ پرداخت‌شده','paidAmount');
    files(payment,'paymentFiles','افزودن رسید پرداخت');
    if(rules.delivery!=='off'){
      const delivery=panel('تحویل کالا');
      toggle(delivery,'تحویل شده','delivered');
      date(delivery,'تاریخ تحویل','deliveryDate');
      person(delivery,'تحویل‌گیرنده','receiver');
      const goods=orderedRows(purchaseRows(task),task.purchaseOrder).filter(row=>row.kind!=='service');
      if(goods.length && (!record.delivered || record.received)){
        const fields=goods.map(row=>{
          const old=record.received?.find(line=>line.id===row.id);
          const input=numericButton('receivedQuantity',old?.quantity??0,{decimal:true,unit:()=>row.unit});
          input.disabled=readOnly;
          delivery.append(fieldRow(row.name+' · '+row.quantity.toLocaleString('fa-IR')+' '+row.unit,input));
          return {row,input};
        });
        readers.received=()=>fields.map(({row,input})=>({...row,quantity:Number(input.dataset.value)}))
          .filter(row=>row.quantity!==0);
      }else{
        const unit=document.createElement('input');
        unit.className='wbs-input';
        unit.value=record.unit||'';
        add(delivery,'واحد','unit',unit);
        amount(delivery,'مقدار','quantity',()=>unit.value.trim());
      }
      files(delivery,'receipt','افزودن رسید تحویل');
    }
  }
  return {element,isBusy:()=>uploads.some(upload=>upload.isBusy()),destroy:()=>uploads.forEach(upload=>upload.destroy()),
    value:()=>({...record,request:rules.request==='required',...Object.fromEntries(Object.entries(readers).map(([key,get])=>[key,get()])),
      ...(rules.review!=='optional'?{review:rules.review==='required'}:{})})};
}
