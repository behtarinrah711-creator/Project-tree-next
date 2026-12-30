import {catalogProducts} from './catalogView.js';
import {catalogIndex,documented} from '../../domain/wbs/purchaseIdentity.js';

const pending=new Map();
const opened=new WeakMap();
export const formCatalog=task=>opened.get(task);

export async function loadNames(projectId){
  if(!pending.has(projectId)){
    pending.set(projectId,catalogProducts(projectId)
      .then(rows=>catalogIndex(rows,projectId))
      .finally(()=>pending.delete(projectId)));
  }
  return pending.get(projectId);
}

export async function openWithNames(projectId,task,open){
  if(!documented(task)&&task.purchaseItems?.some(row=>row.catalogId)){
    try{opened.set(task,await loadNames(projectId));}
    catch{
      window.KarhaUI?.showToast?.('دریافت نام جاری کالا انجام نشد. دوباره تلاش کنید.');
      return;
    }
  }
  open();
}
