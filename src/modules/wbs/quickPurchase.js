import {loadNames} from './purchaseNames.js';
import {documented,currentRows} from '../../domain/wbs/purchaseIdentity.js';
import {todayRepository} from '../../data/todayRepository.js';
import {projectRepository} from '../../data/projectRepository.js';
import {workTaskApi,saveIndependentPurchase} from '../../domain/wbs/workTaskApi.js';
import {wbsApi} from '../../domain/wbs/wbsApi.js';
import {workFormHistoryEntry} from '../../domain/wbs/workFormHistory.js';
import {collectShoppingItems} from '../../domain/wbs/shoppingDomain.js';
import {serviceDirectory,validatePurchaseItems} from '../../domain/wbs/purchaseItems.js';
import {canManageExecutionReports,canWriteProjectModule} from '../roleManagement/permissionState.js';
import {canWritePlanning,planningAccessLevel} from '../roleManagement/planningAccess.js';
import {currentExecutionActor} from './executionActor.js';
import {purchaseItemsField} from './purchaseItemsField.js';
import {openWbsSheet} from './wbsSheet.js';

export async function openPurchaseLine(projectId,item,id,numericButton,refresh,kind){
  const ref={kind:item.kind,id:item.id,workId:item.workId};
  const toast=text=>window.KarhaUI?.showToast?.(text);
  const allowed=()=>canWriteProjectModule(projectId,'execution:shopping') &&
    (ref.kind==='standalone' || (canManageExecutionReports(projectId,'execution:shopping') &&
      canWritePlanning(planningAccessLevel(projectId,'tree',window))));
  const get=()=>todayRepository.get(projectId,ref);
  if(!allowed())return;
  const original=get();
  const line=id && original?.purchaseItems?.find(row=>row.id===id);
  if(!original || (id && !line))return toast('فهرست خرید تغییر کرده است');
  if(documented(original)){
    return toast('اقلام این خرید سند دارند و برای حفظ سوابق قابل تغییر نیستند');
  }
  let shown=line;
  if(line?.catalogId){
    try{shown=currentRows([line],await loadNames(projectId))[0];}
    catch{return toast('دریافت نام جاری کالا انجام نشد');}
  }
  let editor,dirty=false,remove;
  const paint=root=>{
    const services=(line?.kind||kind)==='service'
      ? serviceDirectory(collectShoppingItems(projectRepository.find(projectId),undefined,{includeApproved:true})
          .flatMap(row=>row.entity.purchaseItems||[])) : [];
    editor=purchaseItemsField(document,[shown||{kind}],{projectId,readOnly:false,numericButton,single:true,services});
    root.replaceChildren(editor.element);
    if(id){
      remove=document.createElement('input');
      remove.type='checkbox';
      const label=document.createElement('label');
      label.className='is-danger';
      label.append(remove,' حذف این قلم هنگام ذخیره');
      root.append(label);
    }
    root.querySelector('.catalog-select')?.focus();
  };
  openWbsSheet({title:id?'ویرایش قلم':kind==='service'?'افزودن خدمات':'افزودن کالا',saveLabel:id?'ذخیره':'ثبت و بعدی',
    autoFocus:false,historyKey:'purchase-line:'+projectId+':'+item.id,
    body:paint,onClose:()=>{if(dirty)refresh?.();},
    onSave(root){
      if(!allowed())return false;
      const current=get();
      if(!current || current.trashed || current.type!=='خرید' || current.completed ||
        ['approved','pending_approval'].includes(current.completionState)){
        toast('این خرید قابل ویرایش نیست');return false;
      }
      if(documented(current)){toast('برای این خرید سند ثبت شده است');return false;}
      const lines=current.purchaseItems||[];
      if(id && JSON.stringify(lines.find(row=>row.id===id))!==JSON.stringify(line)){
        toast('قلم تغییر کرده است؛ دوباره باز کنید');return false;
      }
      const [value]=editor.value();
      if(remove?.checked && current.purchaseOrder?.lines?.some(row=>row.itemId===id)){
        toast('ابتدا این قلم را از سفارش حذف کنید');return false;
      }
      const updated=remove?.checked?lines.filter(row=>row.id!==id)
        :id?lines.map(row=>row.id===id?value:row):[...lines,value];
      const checked=validatePurchaseItems(updated);
      if(!checked.ok){toast('نام، واحد و مقدار مثبت را وارد کنید');return false;}
      const patch={purchaseItems:checked.items};
      let result;
      if(ref.kind==='standalone'){
        result=saveIndependentPurchase(projectId,{...current,...patch},current);
      }else if(ref.kind==='task'){
        result=workTaskApi.update(projectId,ref.workId,ref.id,patch,Date.now,{fromForm:true});
      }else{
        if(current.purchaseOrder){toast('ابتدا سفارش ثبت‌شده را بررسی کنید');return false;}
        const project=projectRepository.find(projectId);
        const event=workFormHistoryEntry(project,current,patch,currentExecutionActor(project),Date.now());
        if(event)patch.formHistory=[...(current.formHistory||[]),event];
        result={ok:!!wbsApi.updateItem(projectId,ref.id,patch)};
      }
      if(!result.ok){toast('قلم ثبت نشد؛ وضعیت سفارش و تأییدهای خرید را بررسی کنید');return false;}
      dirty=true;
      if(id)return true;
      toast('قلم ثبت شد');
      paint(root);
      return false;
    }
  });
}
