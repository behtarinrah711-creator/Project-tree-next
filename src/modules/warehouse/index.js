import {warehouseSections as sections} from '../../domain/warehouse.js';
import {workspaceOption} from '../../ui/workspaceOption.js';
import {warehouseVisible} from '../roleManagement/permissionState.js';
import {projectRepository} from '../../data/projectRepository.js';
import {isSaosaHost} from '../../cloud/saosaWorkspaceSync.js';
import {fileToken} from '../files/fileApi.js';
import {collectShoppingItems} from '../../domain/wbs/shoppingDomain.js';
import {policyOf} from '../../domain/wbs/purchasePolicy.js';
import {warehouseRequests} from '../../domain/wbs/warehouseRequests.js';
import {tehranTodayJalali} from '../../domain/wbs/todayDomain.js';
import {renderShoppingCard} from '../wbs/shoppingView.js';

async function loadRequests(project){
  if(!isSaosaHost(window))return warehouseRequests(collectShoppingItems(project),policyOf(project.settings));
  const result=await fetch('/api/v1/projects/'+encodeURIComponent(project.id)+'/warehouse/requests',{
    headers:{authorization:'Bearer '+fileToken()},cache:'no-store',
  });
  if(!result.ok)throw new Error('warehouse');
  return (await result.json()).requests;
}

async function renderRequests(body,project){
  const frame=document.createElement('div');
  frame.className='wbs-shopping-frame';
  const notice=document.createElement('div');
  notice.className='mgmt-empty';
  notice.textContent='در حال دریافت درخواست‌ها…';
  frame.append(notice);
  body.append(frame);
  try{
    const rows=await loadRequests(project);
    if(!frame.isConnected || !warehouseVisible(projectRepository.find(project.id),'warehouse:requests') || String(window.KarhaRoute?.projectId)!==String(project.id) || window.KarhaRoute?.moduleId!=='warehouse-requests')return;
    if(!rows.length){notice.textContent='درخواست کالایی برای انبار وجود ندارد.';return;}
    const today=tehranTodayJalali();
    const cards=rows.map(item=>renderShoppingCard(document,project,item,today,null,{warehouse:true}));
    frame.replaceChildren(...cards);
  }catch{
    notice.textContent='دریافت درخواست‌ها انجام نشد. دوباره تلاش کنید.';
  }
}

export const warehouseModules=['warehouse','warehouse-requests'].map((id,index)=>({
  id,route:id,title:index?'درخواست‌های انبار':'انبار',assignablePermission:!index,
  mount({projectId}){
    const body=document.getElementById('warehousePageBody');
    body.replaceChildren();
    body.scrollTop=0;
    const project=projectRepository.getActiveProject(projectId);
    if(!warehouseVisible(project,index?'warehouse:requests':'warehouse'))return;
    if(index)renderRequests(body,project);
    else{
      const list=document.createElement('div');
      list.className='workspace-option-list';
      for(const section of sections){
        const key='warehouse:'+section.key;
        if(!warehouseVisible(project,key))continue;
        const row=workspaceOption(section.id?section:{...section,meta:section.meta+' · به‌زودی'});
        if(!section.id)row.disabled=true;
        else row.onclick=()=>{
          if(warehouseVisible(projectRepository.find(projectId),key))window.KarhaApp.projectWorkspace.selectProject(projectId,{moduleId:section.id});
        };
        list.append(row);
      }
      if(!list.childElementCount){
        list.className='mgmt-empty';
        list.textContent='برای بخش‌های انبار دسترسی تعیین نشده است.';
      }
      body.append(list);
    }
    return {projectId,moduleId:id};
  },
}));
