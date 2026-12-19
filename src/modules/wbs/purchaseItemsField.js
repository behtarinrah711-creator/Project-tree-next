import { uid } from '../../data/projectFactories.js';
import { fieldRow } from './wbsSheet.js';

export function purchaseItemsField(documentRef, items, {readOnly, numericButton,single=false}){
  const element=documentRef.createElement('section');
  element.className='buy-editor';
  const heading=documentRef.createElement('h3');
  heading.className='wbs-task-form-section';
  heading.textContent='اقلام خرید';
  const list=documentRef.createElement('div');
  const rows=[];
  const add=documentRef.createElement('button');
  add.type='button';
  add.className='wbs-input';
  add.textContent='+ افزودن قلم';
  if(single)element.append(list);else element.append(heading,list);
  if(!readOnly && !single)element.append(add);

  function addRow(item){
    const row=documentRef.createElement('fieldset');
    const title=documentRef.createElement('legend');
    if(!single)row.append(title);else row.className="quick-purchase-line";
    const input=(label,value,required)=>{
      const field=documentRef.createElement('input');
      field.type='text';
      field.className='wbs-input';
      field.value=value || '';
      field.readOnly=readOnly;
      if(required)field.setAttribute('aria-required','true');
      row.append(fieldRow(label,field));
      return field;
    };
    const name=input('نام قلم',item.name,true);
    const specification=input('مشخصات (اختیاری)',item.specification,false);
    const unit=input('واحد',item.unit,true);
    unit.placeholder='مثلاً متر، عدد یا کیلوگرم';
    const quantity=numericButton('purchaseQuantity',item.quantity,{decimal:true,unit:()=>unit.value.trim()});
    quantity.disabled=readOnly;
    quantity.setAttribute('aria-label','مقدار موردنیاز');
    row.append(fieldRow('مقدار موردنیاز',quantity));
    const entry={id:item.id || uid(),row,title,name,specification,unit,quantity};
    row.dataset.lineId=entry.id;
    rows.push(entry);
    if(!readOnly && !single){
      const remove=documentRef.createElement('button');
      remove.type='button';
      remove.className='wbs-task-delete';
      remove.textContent='حذف قلم';
      remove.addEventListener('click',()=>{
        rows.splice(rows.indexOf(entry),1);
        row.remove();
        numberRows();
      });
      row.append(remove);
    }
    list.append(row);
    numberRows();
    return entry;
  }

  function numberRows(){
    rows.forEach((entry,index)=>{entry.title.textContent='قلم '+(index+1).toLocaleString('fa-IR');});
  }

  (Array.isArray(items)?items:[]).filter(Boolean).forEach(addRow);
  add.addEventListener('click',()=>addRow({}).name.focus());
  return {
    element,
    value:()=>rows.map(({id,name,specification,unit,quantity})=>({
      id,name:name.value,specification:specification.value,unit:unit.value,quantity:Number(quantity.dataset.value),
    })),
    focus(index){rows[index]?.name.focus();},
  };
}
