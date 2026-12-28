import {openSearchPicker} from '../../ui/searchPickerAdapter.js';
import {fieldRow,textInput} from './wbsSheet.js';
import {catalogText} from '../../domain/wbs/purchaseCatalog.js';
export {availableUnits as allUnits} from '../../domain/wbs/catalogDirectory.js';
import {availableUnits as allUnits} from '../../domain/wbs/catalogDirectory.js';
import {decimal} from '../../domain/wbs/catalogSteel.js';

export function chooseUnit(list,select,add){
  openSearchPicker({title:'انتخاب واحد',listTitle:'واحدها',selectedTitle:'واحد منتخب',
    compact:true,contextKey:'goods-units',showStar:false,showAdd:!!add,
    items:[...new Set(list)].map(name=>({id:name,name})),
    onSelect:item=>select(item.id),onAdd:()=>{window.KarhaSearchTemplate?.close(false);add?.();}});
}


export function initFields(draft){
  draft.tags=[...(draft.tags||String(draft.aliases||'').split(/[،,;؛\n]/).map(s=>s.trim()).filter(Boolean))];
  draft.conversions=(draft.conversions||[]).map(c=>({...c}));
  draft.specification ||= '';
}
export function serializeFields(product){
  product.aliases=product.tags.join('، ');
  product.conversions=product.conversions.map(c=>({unit:c.unit,factor:decimal(c.factor)}));
}
function block(label,open=false){
  const node=document.createElement('details'),head=document.createElement('summary');
  node.className='goods-section';node.open=open;head.textContent=label;node.append(head);
  return node;
}
export function renderFields(body,draft,directory,button,input){
  const info=block('کد سازنده و نام‌های دیگر'),extra=block('تبدیل واحدها');
  const remove=(list,value,row)=>{
    const x=button('×',()=>{list.splice(list.indexOf(value),1);row.remove();});
    x.classList.add('goods-icon');x.setAttribute('aria-label','حذف '+(value.name||value.unit||value));return x;
  };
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
  draft.conversions.forEach(conversion);
  extra.append(conversions,button('＋ واحد جایگزین',()=>chooseUnit(
    allUnits(directory).filter(u=>u!==draft.unit&&!draft.conversions.some(c=>c.unit===u)),
    unit=>{const c={unit,factor:''};draft.conversions.push(c);conversion(c);})));
  body.append(info,extra);
  return commit;
}
