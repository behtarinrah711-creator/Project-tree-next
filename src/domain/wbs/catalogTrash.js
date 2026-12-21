import {catalogText} from './purchaseCatalog.js';
import {steelPath,organizeSteel} from './steelItems.js';

const key=path=>catalogText(typeof path==='string'?steelPath(path):'');
const inside=(path,parent)=>key(path)===key(parent)||key(path).startsWith(key(parent)+' / ');
const fail=(message,statusCode=409)=>{throw Object.assign(new Error(message),{statusCode});};

export function hiddenPath(directory,path){
  return (directory.trash||[]).some(t=>t.kind==='category'&&inside(path,t.path));
}
export function hiddenItem(directory,item){
  return hiddenPath(directory,item.category)||(directory.trash||[]).some(t=>t.kind==='product'&&t.id===item.id);
}
export function visibleCatalog(directory,rows,manage){
  const products=rows.filter(p=>!hiddenItem(directory,p));
  const {trash=[],...data}=directory;
  const retired=rows.filter(p=>p.legacyId&&hiddenItem(directory,p)).map(p=>[p.origin,p.legacyId]);
  if(retired.length)data.retired=[...(directory.retired||[]),...retired];
  data.categories=directory.categories.filter(path=>!hiddenPath(directory,path));
  if(manage)data.trash=trash;
  return {directory:data,products};
}
export function branchCounts(directory,rows,path){
  const paths=directory.categories.filter(p=>inside(p,path)&&!hiddenPath(directory,p));
  const affected=rows.filter(p=>inside(p.category,path)&&!hiddenItem(directory,p));
  return {children:Math.max(0,paths.length-1),count:affected.length};
}
export function recycle(directory,rows,action,allowed=()=>true){
  if(action.version!==directory.version)fail('فهرست تغییر کرده است. دوباره باز کنید.');
  const trash=directory.trash||[];
  const version=directory.version+1;
  if(action.kind==='restore'){
    const entry=trash.find(t=>t.token===action.token);
    if(!entry)fail('این مورد قبلاً بازیابی شده است.');
    const next={...directory,version,trash:trash.filter(t=>t!==entry)};
    const path=entry.kind==='category'?entry.path:rows.find(p=>p.id===entry.id)?.category;
    if(hiddenPath(next,path))fail('ابتدا دستهٔ والد را بازگردانید.');
    if(rows.some(p=>hiddenItem(directory,p)&&!hiddenItem(next,p)&&!allowed(p)))fail('دسترسی کافی ندارید',403);
    return next;
  }
  let entry;
  if(action.kind==='category'){
    const path=action.previous;
    if(!directory.categories.includes(path)||hiddenPath(directory,path))fail('دسته پیدا نشد.');
    const {count,children}=branchCounts(directory,rows,path);
    if(count!==action.count||children!==action.children)fail('تعداد کالاها یا زیردسته‌ها تغییر کرده است. فهرست را دوباره باز کنید.');
    if(rows.some(p=>inside(p.category,path)&&!hiddenItem(directory,p)&&!allowed(p)))fail('حذف کل شاخه به دسترسی مالک نیاز دارد.',403);
    entry={kind:'category',path,count,children};
  }else if(action.kind==='product'){
    const item=rows.find(p=>p.id===action.id);
    if(!item||!allowed(item))fail('دسترسی کافی ندارید',403);
    if(item.version!==action.itemVersion||hiddenItem(directory,item))fail('کالا تغییر کرده است. دوباره باز کنید.');
    entry={kind:'product',id:item.id,name:item.name,code:item.code};
  }else fail('درخواست نامعتبر است',400);
  return {...directory,version,trash:[{...entry,token:version},...trash]};
}
export function checkDirectoryChange(directory,change){
  if(!directory.trash?.length)return;
  if(change.kind==='category'||change.kind==='reorder'){
    const {previous,parent,target}=change;
    if([previous,parent,target].some(p=>p&&hiddenPath(directory,p))||
      (previous&&directory.trash.some(t=>t.kind==='category'&&inside(t.path,previous)))){
      fail('ابتدا دسته‌های مرتبط را از حذف‌شده‌ها بازگردانید.');
    }
  }
}
export function blockedProduct(directory,item){
  return hiddenItem(directory,organizeSteel(item,directory))||hiddenPath(directory,item.category);
}
