import {uid} from '../../data/projectFactories.js';
import {projectRepository} from '../../data/projectRepository.js';
import {markDirty,persist} from '../../sync/persistAdapter.js';
import {openSearchPicker} from '../../ui/searchPickerAdapter.js';
import {fieldRow,openWbsSheet,textInput} from './wbsSheet.js';
import {canWriteProjectModule} from '../roleManagement/permissionState.js';
import {catalogText,catalogKey,validCatalog} from '../../domain/wbs/purchaseCatalog.js';

const entries=id=>projectRepository.find(id)?.settings?.purchaseCatalog||[];
const caption=row=>[row.name,row.specification,row.unit].filter(Boolean).join(' · ');
const button=(title,click)=>{
  const el=document.createElement('button');
  el.type='button';el.className='wbs-input';el.textContent=title;el.onclick=click;
  return el;
};

function editor(id,done,original,seed={}){
  const allowed=()=>canWriteProjectModule(id,'project-settings') ||
    (!original && canWriteProjectModule(id,'execution:shopping'));
  if(!allowed())return;
  const fields={};
  openWbsSheet({title:original?'ویرایش کالا':'افزودن به بانک کالا',keepParent:true,historyKey:'catalog-edit:'+id,
    body(root){
      for(const [key,label] of Object.entries({name:'نام کالا',unit:'واحد',specification:'مشخصات (اختیاری)'})){
        const field=textInput((original||seed)[key]||'');
        field.maxLength=500;field.setAttribute('aria-label',label);
        fields[key]=field;root.append(fieldRow(label,field));
      }
    },
    onSave(){
      if(!allowed())return false;
      const item={id:original?.id||uid()};
      for(const [key,input] of Object.entries(fields)){
        item[key]=input.value.trim();
        if(key!=='specification' && !catalogText(item[key])){input.focus();return false;}
      }
      const rows=entries(id);
      const old=rows.find(row=>row.id===item.id);
      if(original && (!old || catalogKey(old)!==catalogKey(original))){
        window.KarhaUI?.showToast?.('کالا تغییر کرده، دوباره باز کنید');return false;
      }
      const duplicate=rows.find(row=>row.id!==item.id && catalogKey(item)===catalogKey(row));
      if(duplicate){
        window.KarhaUI?.showToast?.('این کالا در بانک موجود است');
        if(original)return false;
        done(duplicate);return true;
      }
      const purchaseCatalog=original?rows.map(row=>row.id===item.id?item:row):[...rows,item];
      if(!validCatalog(purchaseCatalog))return false;
      const saved=projectRepository.updateProject(id,current=>({...current,settings:{...current.settings,purchaseCatalog}}));
      if(!saved)return false;
      markDirty(id);persist();done(item);return true;
    },
  });
}

export function pickCatalog(id,select,seed){
  const rows=entries(id);
  openSearchPicker({title:'انتخاب کالا',listTitle:'بانک کالا',selectedTitle:'کالای منتخب',
    contextKey:'purchase-catalog:'+id,showStar:false,showAdd:canWriteProjectModule(id,'execution:shopping') || canWriteProjectModule(id,'project-settings'),
    items:rows.map(row=>({id:row.id,name:caption(row)})),
    onSelect:value=>{
      const row=rows.find(entry=>entry.id===value.id);
      if(row)select(row);
    },
    onAdd:()=>{window.KarhaSearchTemplate?.close(false);editor(id,select,null,seed);},
  });
}

export function catalogSettings(body,list,id){
  const nav=document.createElement('nav'),panel=document.createElement('section');
  nav.className='project-catalog-tabs';panel.className='workspace-option-list';
  const search=textInput('',{placeholder:'جست‌وجو در بانک کالا…',type:'search'});
  const results=document.createElement('div');
  const writable=()=>canWriteProjectModule(id,'project-settings');
  function paint(){
    results.replaceChildren();
    for(const row of entries(id).filter(row=>catalogText(caption(row)).includes(catalogText(search.value)))){
      const edit=button(caption(row),()=>editor(id,paint,row));
      edit.disabled=!writable();results.append(edit);
    }
    if(!results.childElementCount)results.textContent='کالایی پیدا نشد';
  }
  search.oninput=paint;
  panel.append(search);
  if(writable())panel.append(button('＋ افزودن کالا',()=>editor(id,paint)));
  panel.append(results);
  if(!list){
    panel.classList.add('project-catalog-direct');
    paint();
    body.replaceChildren(panel);
    return;
  }
  function show(catalog){
    tree.setAttribute('aria-pressed',String(!catalog));goods.setAttribute('aria-pressed',String(catalog));
    if(catalog)paint();
    body.replaceChildren(nav,catalog?panel:list);
  }
  const tree=button('تنظیمات درخت پروژه',()=>show(false)),goods=button('بانک کالا',()=>show(true));
  nav.append(tree,goods);show(false);
}
