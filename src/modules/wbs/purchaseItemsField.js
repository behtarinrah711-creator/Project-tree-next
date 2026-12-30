import {serviceDirectory,purchaseKind} from '../../domain/wbs/purchaseItems.js';
import {chooseUnit} from './catalogFields.js';
import {units} from '../../domain/wbs/catalogSteel.js';
import {pickCatalog,purchaseServices} from './catalogView.js';
import { uid } from '../../data/projectFactories.js';
import { fieldRow } from './wbsSheet.js';

export function purchaseItemsField(documentRef, items, {projectId,readOnly, numericButton,single=false,services=serviceDirectory(items||[])}){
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
  add.textContent='+ افزودن کالا';
  const service=documentRef.createElement('button');
  service.type='button';
  service.className='wbs-input';
  service.textContent='+ افزودن خدمات';
  service.onclick=()=>addRow({kind:'service'}).name.focus();
  if(single)element.append(list);else element.append(heading,list);
  if(!readOnly && !single)element.append(add,service);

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
    const isService=item.kind==='service';
    const name=input(isService?'عنوان خدمات':'نام قلم',item.name,true);
    if(isService && !readOnly){
      const options=documentRef.createElement('datalist');
      options.id='services-'+uid();
      const choices=new Map();
      function populate(rows){
        for(const row of rows){
          const option=documentRef.createElement('option');
          option.value=row.name;
          option.label=[row.unit,row.specification].filter(Boolean).join(' · ')||row.name;
          options.append(option);
          choices.set(row.name,row);
        }
      }
      const fallback=()=>populate(services.map(name=>({name})));
      if(projectId)purchaseServices(projectId).then(populate).catch(fallback);
      else fallback();
      let applied;
      name.addEventListener('change',()=>{
        const selected=choices.get(name.value.trim());
        if(!selected||!('unit' in selected))return;
        if(!unit.value||unit.value===applied?.unit)unit.value=selected.unit||'';
        if(!specification.value||specification.value===applied?.specification)specification.value=selected.specification||'';
        applied=selected;
      });
      name.setAttribute('list',options.id);
      name.placeholder='انتخاب از بانک خدمات یا ورود عنوان جدید';
      row.append(options);
    }
    const specification=input('توضیحات (اختیاری)',item.specification,false);
    const unit=input('واحد',item.unit,true);
    unit.readOnly=true;
    unit.placeholder='انتخاب واحد';
    unit.setAttribute('role','button');
    const quantity=numericButton('purchaseQuantity',item.quantity,{decimal:true,unit:()=>unit.value.trim()});
    quantity.disabled=readOnly;
    quantity.setAttribute('aria-label','مقدار موردنیاز');
    row.append(fieldRow('مقدار موردنیاز',quantity));
    const entry={kind:item.kind,id:item.id || uid(),row,title,name,specification,unit,quantity};
    entry.catalogId=item.catalogId;
    const bind=source=>{
      entry.sku=source.sku;
      entry.baseUnit=source.baseUnit;
      entry.conversions=source.conversions||[];
    };
    bind(item);
    name.addEventListener('input',()=>{entry.catalogId=null;bind({});});
    if(!readOnly){
      unit.onclick=()=>chooseUnit(entry.sku?[entry.baseUnit,...entry.conversions.map(c=>c.unit)]:
        entry.catalogId?[unit.value]:isService?['سرویس','مقطوع',...units]:units,selected=>{
        unit.value=selected;
        row.dispatchEvent(new Event('change',{bubbles:true}));
      });
      unit.onkeydown=e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();unit.click();}};
    }
    if(projectId && !readOnly && !isService){
      const choose=documentRef.createElement('button');
      choose.type='button';choose.className='wbs-input catalog-select';
      choose.textContent=item.name||'انتخاب از بانک کالا';
      choose.onclick=()=>pickCatalog(projectId,selected=>{
        name.value=selected.name;unit.value=selected.unit;specification.value=selected.specification;
        entry.catalogId=selected.id;bind(selected);
        choose.textContent=selected.name;
        row.dispatchEvent(new Event('change',{bubbles:true}));
      },{name:name.value,unit:unit.value,specification:specification.value});
      name.replaceWith(choose);
    }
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
    rows.forEach((entry,index)=>{entry.title.textContent=purchaseKind(entry)+' '+(index+1).toLocaleString('fa-IR');});
  }

  (Array.isArray(items)?items:[]).filter(Boolean).forEach(addRow);
  add.addEventListener('click',()=>{const entry=addRow({});(entry.row.querySelector('.catalog-select')||entry.name).focus();});
  return {
    element,
    value:()=>rows.map(({kind,id,name,specification,unit,quantity,catalogId,sku,baseUnit,conversions})=>({
      ...(kind==='service'?{kind}:{}),...(catalogId?{catalogId}:{}),...(sku?{sku,baseUnit,conversions}:{}),
      id,name:name.value,specification:specification.value,unit:unit.value,quantity:Number(quantity.dataset.value),
    })),
    focus(index){const entry=rows[index];(entry?.row.querySelector('.catalog-select')||entry?.name)?.focus();},
  };
}
