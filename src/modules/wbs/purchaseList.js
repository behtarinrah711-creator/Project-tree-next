import {loadNames} from './purchaseNames.js';
import {purchaseRows,currentRows,inventoryReceipts,receiptRows} from '../../domain/wbs/purchaseIdentity.js';
import {collectShoppingItems} from '../../domain/wbs/shoppingDomain.js';
import {purchaseKind} from '../../domain/wbs/purchaseItems.js';
import {combinedLines} from '../../domain/wbs/purchaseCatalog.js';
import {openWbsSheet} from './wbsSheet.js';
import {toPersianDigits} from '../../ui/digits.js';

export function purchaseLines(entity,index){
  return purchaseRows(entity,index).filter(row=>row?.name);
}
export function purchaseNotes(entity){
  return entity.purchaseRecord?.instructions || (entity.kind==='work'?entity.description:'') || '';
}
function element(tag,text){
  const node=document.createElement(tag);
  if(text)node.textContent=text;
  return node;
}
export function itemTable(lines,edit){
  const table=element('table');
  table.className='buy-grid';
  const head=table.createTHead().insertRow();
  for(const name of ['عنوان','مقدار','واحد'])head.append(element('th',name));
  const body=table.createTBody();
  for(const line of lines){
    const row=body.insertRow();
    const cell=row.insertCell();
    cell.textContent=line.name;
    const badge=element('span',purchaseKind(line));
    const service=line.kind==='service';
    badge.className=service?'buy-kind is-service':'buy-kind';
    cell.append(badge);
    if(line.specification)cell.append(element('small',line.specification));
    row.insertCell().textContent=toPersianDigits(String(line.quantity));
    row.insertCell().textContent=line.unit;
    if(edit){
      const button=element('button','✎');
      button.type='button';
      button.setAttribute('aria-label','ویرایش '+line.name);
      button.onclick=()=>edit(line.id);
      cell.prepend(button);
    }
  }
  return table;
}
export async function exportPurchases(project,items){
  let index;
  try{index=await loadNames(project.id);}
  catch{window.KarhaUI?.showToast?.('بانک کالا در دسترس نیست؛ نام‌های ثبت‌شده نمایش داده می‌شوند');}
  openWbsSheet({title:'خروجی لیست خرید',autoFocus:false,showSave:false,body(root){
    root.classList.add('buy-export');
    const choices=element('section'),preview=element('section'),actions=element('div');
    preview.className='buy-export-preview';
    actions.className='buy-links';
    const rows=[];
    function check(host,name,checked=true){
      const label=element('label'),box=element('input');
      box.type='checkbox';box.checked=checked;box.onchange=paint;
      label.append(box,' '+name);host.append(label);
      return box;
    }
    const combined=check(choices,'تجمیع اقلام یکسان',false);
    const notes=check(choices,'نمایش توضیحات تکمیلی');
    for(const {entity} of items){
      const lines=purchaseLines(entity,index);
      const group=element('details'),heading=element('summary');
      const name=entity.title||entity.text||'خرید';
      const all=check(heading,name+' ('+toPersianDigits(String(lines.length))+')',!!lines.length);
      all.disabled=!lines.length;
      group.append(heading);
      const picks=lines.map(line=>check(group,purchaseKind(line)+' · '+line.name+' · '+toPersianDigits(String(line.quantity))+' '+line.unit));
      all.onchange=()=>{for(const box of picks)box.checked=all.checked;paint();};
      rows.push({entity,name,lines,picks,all});
      choices.append(group);
    }
    const share=element('button','اشتراک‌گذاری'),print=element('button','چاپ / PDF');
    actions.append(share,print);
    root.append(choices,actions,preview);
    let text;
    function paint(){
      text='لیست خرید '+(project.name||'');
      preview.replaceChildren(element('h3',text));
      let count=0;
      const totals=[],instructions=[];
      function render(name,selected){
        preview.append(element('h4',name),itemTable(selected));
        text+='\n\n'+name;
        for(const row of selected)text+='\n• '+purchaseKind(row)+' · '+row.name+' — '+row.quantity+' '+row.unit+(row.specification?' · '+row.specification:'');
      }
      for(const {entity,name,lines,picks,all} of rows){
        const selected=lines.filter((_,i)=>picks[i].checked);
        all.checked=!!selected.length && selected.length===lines.length;
        all.indeterminate=!!selected.length && !all.checked;
        if(!selected.length)continue;
        count+=selected.length;
        if(combined.checked)totals.push(...selected);
        else render(name,selected);
        if(notes.checked && purchaseNotes(entity)){
          const note=purchaseNotes(entity);
          if(combined.checked)instructions.push(name+' — '+note);
          else{preview.append(element('p',note));text+='\n'+note;}
        }
      }
      if(totals.length){
        render('لیست تجمیعی',combinedLines(currentRows(totals,index)));
        for(const note of instructions){preview.append(element('p',note));text+='\n'+note;}
      }
      if(!count)preview.append(element('p','قلمی انتخاب نشده است. ابتدا اقلام خرید را ثبت یا انتخاب کنید.'));
      share.disabled=print.disabled=!count;
    }
    const received=collectShoppingItems(project,undefined,{includeApproved:true})
      .map(row=>row.entity).filter(task=>task.purchaseRecord?.delivered);
    if(received.length){
      const stock=element('details');
      stock.append(element('summary','ورودی انبار کل پروژه'));
      const totals=inventoryReceipts(received,index);
      if(totals.length)stock.append(itemTable(totals));
      stock.append(element('small','جمع تحویل کالا قبل از کسر مصرف و خروج'));
      for(const task of received){
        const rows=receiptRows(task);
        stock.append(element('h4',task.title||task.text||'خرید'));
        if(rows.length)stock.append(itemTable(rows));
        else stock.append(element('small','تحویل فاقد ردیف کالای قابل تشخیص، خارج از جمع'));
      }
      root.prepend(stock);
    }
    paint();
    share.onclick=async()=>{
      try{
        if(navigator.share)return await navigator.share({text});
        await navigator.clipboard.writeText(text);
        share.textContent='کپی شد';
      }catch(error){
        if(error.name!=='AbortError')window.prompt('متن لیست خرید',text);
      }
    };
    print.onclick=()=>{
      const frame=element('iframe');
      frame.className='purchase-print-frame';
      root.append(frame);
      const doc=frame.contentDocument;
      doc.dir='rtl';doc.title='لیست خرید';
      doc.head.append(element('style','body{font:14px/1.8 Tahoma,sans-serif}table{width:100%;border-collapse:collapse}th,td{border:1px solid #999;padding:6px}small{display:block}tr{break-inside:avoid}h4{break-after:avoid}p{white-space:pre-wrap}'));
      doc.body.append(preview.cloneNode(true));
      frame.contentWindow.onafterprint=()=>frame.remove();
      frame.contentWindow.print();
    };
  }});
}
