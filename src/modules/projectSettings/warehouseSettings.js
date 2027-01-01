import {openSearchPicker} from '../../ui/searchPickerAdapter.js';
import {validWarehouseSettings} from '../../domain/warehouse.js';

export function warehouseSettings(project,editable,save){
  const box=document.createElement('div');
  box.className='form-template';
  const toggle=document.createElement('label');
  toggle.className='workspace-option';
  const enabled=document.createElement('input');
  enabled.type='checkbox';
  enabled.checked=project.settings?.warehouse?.enabled===true;
  enabled.disabled=!editable();
  toggle.append('انبارداری در این پروژه فعال است',enabled);
  const manager=document.createElement('button');
  manager.type='button';
  manager.className='ft-row';
  const label=document.createElement('span');
  label.className='ft-label';
  label.textContent='مسئول انبار';
  const value=document.createElement('span');
  const contacts=(project.contacts||[]).filter(c=>c && !c.trashed).map(c=>({
    id:String(c.id),name:[c.firstName,c.lastName].filter(Boolean).join(' ')||c.name||c.phone||'بدون نام',
  }));
  let managerId=project.settings?.warehouse?.managerId||'';
  const paint=()=>{
    manager.disabled=!editable() || !enabled.checked;
    const name=contacts.find(c=>c.id===managerId)?.name;
    value.className='ft-value'+(name?'':' ft-placeholder');
    value.textContent=enabled.checked?(name||'انتخاب از مخاطبین'):'غیرفعال';
  };
  manager.append(label,value);
  manager.onclick=()=>{
    if(!editable() || !enabled.checked)return;
    if(!contacts.length)return window.KarhaUI?.showToast?.('ابتدا مسئول انبار را به مخاطبین پروژه اضافه کنید.');
    openSearchPicker({title:'مسئول انبار',listTitle:'مخاطبین پروژه',contextKey:'warehouse-manager:'+project.id,
      items:contacts,resourceType:'other',showAdd:false,showStar:false,onSelect:item=>{managerId=item.id;paint();}});
  };
  enabled.onchange=paint;
  paint();
  box.append(toggle,manager);
  if(editable()){
    const button=document.createElement('button');
    button.className='wbs-input';
    button.type='button';
    button.textContent='ذخیره تنظیمات انبار';
    button.onclick=()=>{
      if(!editable())return;
      const warehouse={enabled:enabled.checked,managerId:enabled.checked?managerId:''};
      if(!validWarehouseSettings(warehouse,project.contacts)){
        window.KarhaUI?.showToast?.('مسئول انبار را از مخاطبین پروژه انتخاب کنید.');
        return;
      }
      save(warehouse);
    };
    box.append(button);
  }
  return box;
}
