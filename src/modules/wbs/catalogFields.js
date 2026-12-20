import {openSearchPicker} from '../../ui/searchPickerAdapter.js';
import {fieldRow,textInput} from './wbsSheet.js';
import {catalogText} from '../../domain/wbs/purchaseCatalog.js';
import {under} from '../../domain/wbs/catalogDirectory.js';
import {decimal,describe,grades,template,units} from '../../domain/wbs/catalogSteel.js';

export function chooseUnit(list,select,add){
  openSearchPicker({title:'انتخاب واحد',listTitle:'واحدها',selectedTitle:'واحد منتخب',
    contextKey:'goods-units',showStar:false,showAdd:!!add,
    items:[...new Set(list)].map(name=>({id:name,name})),
    onSelect:item=>select(item.id),onAdd:()=>{window.KarhaSearchTemplate?.close(false);add?.();}});
}

export const allUnits=directory=>[...units,...(directory.units||[])];
export function initFields(draft,directory,applyDefaults){
  draft.tags=[...(draft.tags||String(draft.aliases||'').split(/[،,;؛\n]/).map(s=>s.trim()).filter(Boolean))];
  draft.conversions=(draft.conversions||[]).map(c=>({...c}));
  const fields=draft.attributes?.map(f=>({...f}))||
    (draft.specification?[{name:'شرح قبلی',value:draft.specification,unit:'',variant:true}]:[]);
  const defaults=template(draft.category);
  for(const f of directory.features||[])if(under(draft.category,f.category))defaults.push({...f,value:''});
  for(const f of defaults){
    if(!fields.some(a=>catalogText(a.name)===catalogText(f.name)))fields.push({...f,value:applyDefaults?f.value:''});
  }
  draft.attributes=fields;
  if(applyDefaults&&defaults.some(f=>f.name==='طول شاخه'))draft.unit='شاخه';
}
export function serializeFields(product){
  product.attributes=product.attributes.filter(f=>String(f.value).trim()).map(f=>({
    name:f.name.trim(),value:f.value.trim(),unit:f.unit,variant:!!f.variant
  }));
  product.specification=describe(product.attributes);
  product.aliases=product.tags.join('، ');
  product.conversions=product.conversions.map(c=>({unit:c.unit,factor:decimal(c.factor)}));
  if(product.unit==='شاخه'&&product.category?.startsWith('آهن‌آلات / ')){
    product.conversions=product.conversions.filter(c=>c.unit!=='متر'||!template(product.category).some(f=>f.name==='طول شاخه'));
  }
  const length=product.attributes.find(f=>f.name==='طول شاخه'&&f.unit==='متر');
  if(length&&product.unit==='شاخه'){
    product.conversions=product.conversions.filter(c=>c.unit!=='متر');
    product.conversions.push({unit:'متر',factor:decimal(length.value)});
  }
}
function block(label,open=false){
  const node=document.createElement('details'),head=document.createElement('summary');
  node.className='goods-section';node.open=open;head.textContent=label;node.append(head);
  return node;
}
export function renderFields(body,draft,directory,button,input,ask){
  const attrs=block('مشخصات فنی',true),info=block('کد سازنده و نام‌های دیگر'),extra=block('تبدیل واحدها');
  const remove=(list,value,row)=>{
    const x=button('×',()=>{list.splice(list.indexOf(value),1);row.remove();});
    x.classList.add('goods-icon');x.setAttribute('aria-label','حذف '+(value.name||value.unit||value));return x;
  };
  const fields=document.createElement('div');
  function addField(f){
    const value=f.name==='رده وزنی'?document.createElement('select'):input(f,'value',f.name);
    if(f.name==='رده وزنی'){
      value.className='wbs-input';value.add(new Option('انتخاب',''));
      for(const grade of grades)value.add(new Option(grade,grade));
      value.value=f.value;value.onchange=()=>{f.value=value.value;};
    }else if(f.unit)value.inputMode='decimal';
    const row=fieldRow(f.name+(f.unit?' ('+f.unit+')':''),value);
    value.setAttribute('aria-label',f.name);
    row.append(remove(draft.attributes,f,row));fields.append(row);
  }
  draft.attributes.forEach(addField);
  attrs.append(fields,button('＋ افزودن مشخصه',()=>ask('نام مشخصه',name=>{
    if(draft.attributes.some(f=>catalogText(f.name)===catalogText(name)))return false;
    const field={name,value:'',unit:'',variant:true};draft.attributes.push(field);addField(field);
  })));
  const tags=document.createElement('div');tags.className='goods-tags';
  function chip(t){
    const node=document.createElement('span');node.textContent=t;
    node.append(remove(draft.tags,t,node));tags.append(node);
  }
  draft.tags.forEach(chip);
  const tag=textInput('');tag.placeholder='نام دیگر و سپس ＋';tag.maxLength=100;
  const commit=()=>{
    for(const word of tag.value.split(/[،,;؛\n]/).map(v=>v.trim()).filter(Boolean)){
      if(!draft.tags.some(t=>catalogText(t)===catalogText(word))){draft.tags.push(word);chip(word);}
    }
    tag.value='';
  };
  tag.onkeydown=e=>{if(e.key==='Enter'&&!e.isComposing){e.preventDefault();commit();}};
  tag.onblur=commit;
  const tagRow=fieldRow('نام‌های دیگر',tag),plus=button('＋',commit);
  plus.classList.add('goods-icon');tagRow.append(plus);
  info.append(fieldRow('کد سازنده',input(draft,'factoryCode','کد سازنده')),tagRow,tags);
  const conversions=document.createElement('div');
  function conversion(c){
    const value=input(c,'factor','ضریب تبدیل');value.inputMode='decimal';
    const row=fieldRow('هر '+draft.unit+' چند '+c.unit+' است؟',value);
    row.append(remove(draft.conversions,c,row));conversions.append(row);
  }
  const automatic=draft.unit==='شاخه'&&draft.attributes.some(f=>f.name==='طول شاخه'&&f.unit==='متر');
  if(automatic)extra.append('تبدیل به متر از طول شاخه محاسبه می‌شود.');
  draft.conversions.filter(c=>!automatic||c.unit!=='متر').forEach(conversion);
  extra.append(conversions,button('＋ واحد جایگزین',()=>chooseUnit(
    allUnits(directory).filter(u=>u!==draft.unit&&!(automatic&&u==='متر')&&!draft.conversions.some(c=>c.unit===u)),
    unit=>{const c={unit,factor:''};draft.conversions.push(c);conversion(c);})));
  body.append(attrs,info,extra);
  return commit;
}
