import {workspaceOption} from '../../ui/workspaceOption.js';
import {projectPermissionState} from '../roleManagement/permissionState.js';
import {projectRepository} from '../../data/projectRepository.js';
import {isSaosaHost} from '../../cloud/saosaWorkspaceSync.js';
import {fileToken} from '../files/fileApi.js';
import {collectShoppingItems} from '../../domain/wbs/shoppingDomain.js';
import {policyOf} from '../../domain/wbs/purchasePolicy.js';
import {warehouseRequests} from '../../domain/wbs/warehouseRequests.js';
import {tehranTodayJalali} from '../../domain/wbs/todayDomain.js';
import {renderShoppingCard} from '../wbs/shoppingView.js';

const sections=[
  {id:'warehouse-requests',title:'درخواست‌ها',meta:'مشاهدهٔ اقلام درخواستی پروژه'},
  {title:'موجودی',meta:'موجودی، رزرو و مقدار قابل استفاده'},
  {title:'ورود',meta:'رسید کالا و مصالح'},
  {title:'خروج',meta:'حوالهٔ مصرف و تحویل مصالح'},
  {title:'انتقال',meta:'انتقال بین انبارها و پروژه‌ها'},
  {title:'امانات',meta:'تحویل و بازگشت ابزار و تجهیزات'},
  {title:'انبارگردانی',meta:'شمارش و بررسی مغایرت موجودی'},
];
const visible=id=>projectPermissionState(id,['warehouse']).visible;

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
    if(!frame.isConnected || !visible(project.id) || String(window.KarhaRoute?.projectId)!==String(project.id) || window.KarhaRoute?.moduleId!=='warehouse-requests')return;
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
    if(!visible(projectId))return;
    const project=projectRepository.getActiveProject(projectId);
    if(!project)return;
    if(index)renderRequests(body,project);
    else{
      const list=document.createElement('div');
      list.className='workspace-option-list';
      for(const section of sections){
        const row=workspaceOption(section.id?section:{...section,meta:section.meta+' · به‌زودی'});
        if(!section.id)row.disabled=true;
        else row.onclick=()=>{
          if(visible(projectId))window.KarhaApp.projectWorkspace.selectProject(projectId,{moduleId:section.id});
        };
        list.append(row);
      }
      body.append(list);
    }
    return {projectId,moduleId:id};
  },
}));
