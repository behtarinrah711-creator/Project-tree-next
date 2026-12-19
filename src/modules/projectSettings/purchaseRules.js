import {reasonsForPurchase,validPurchaseReasons} from '../../domain/wbs/purchaseHold.js';
import {stages,modes,roles,policyOf} from '../../domain/wbs/purchasePolicy.js';

export function purchaseSettings(project,editable,save){
  const rules=policyOf(project.settings);
  const box=document.createElement('details');
  box.className='project-stage-modes';
  const title=document.createElement('summary');
  title.className='workspace-option-title';
  title.textContent='تنظیمات خرید';
  box.append(title);
  const people={'':'انتخاب نشده'};
  for(const person of project.contacts||[])if(!person.trashed)
    people[person.id]=[person.firstName,person.lastName].filter(Boolean).join(' ')||person.name;
  const fields={};
  function render(){
    fields.quoteReview.disabled=!editable || fields.quote.value==='off';
    fields.finance.disabled=!editable || project.settings?.purchaseFinanceApproval==='locked';
  }
  for(const [key,label] of Object.entries({...stages,...roles})){
    const row=document.createElement('label');
    row.className='workspace-option';
    const select=document.createElement('select');
    fields[key]=select;
    for(const [value,name] of Object.entries(roles[key]?people:modes))select.add(new Option(name,value));
    select.value=rules[key]||'';
    select.disabled=!editable;
    select.onchange=render;
    row.append(label,select);
    box.append(row);
  }
  const reasons=document.createElement('details');
  const heading=document.createElement('summary');
  heading.textContent='دلایل توقف خرید';
  const lines=document.createElement('textarea');
  lines.className='wbs-input';lines.rows=8;lines.readOnly=!editable;
  lines.value=reasonsForPurchase(project.settings).join('\n');
  reasons.append(heading,'هر دلیل در یک سطر',lines);
  box.append(reasons);
  render();
  if(editable){
    const button=document.createElement('button');
    button.type='button';
    button.className='wbs-input';
    button.textContent='ذخیره تنظیمات خرید';
    button.onclick=()=>{
      const holdReasons=lines.value.split('\n').map(line=>line.trim()).filter(Boolean);
      if(!validPurchaseReasons(holdReasons)){
        reasons.open=true;lines.focus();
        window.KarhaUI?.showToast?.('۱ تا ۱۰۰ دلیل غیرتکراری، هرکدام حداکثر ۱۰۰ حرف وارد کنید');
        return;
      }
      save({...Object.fromEntries(Object.entries(fields).map(([k,v])=>[k,v.value])),holdReasons});
    };
    box.append(button);
  }
  return box;
}
