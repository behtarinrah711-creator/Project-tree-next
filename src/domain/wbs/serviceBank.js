import {catalogText} from './purchaseCatalog.js';
import {serviceDirectory} from './purchaseItems.js';

// Older purchase lines are suggestions only. Never rewrite their snapshots.
export function bankServices(directory,history=[]){
  const hidden=new Set(directory.retiredServices||[]);
  const rows=new Map();
  for(const name of serviceDirectory(history)){
    const key=catalogText(name);
    if(!hidden.has(key))rows.set(key,{name,unit:'',specification:''});
  }
  for(const row of directory.services||[])rows.set(catalogText(row.name),row);
  return [...rows.values()].sort((a,b)=>a.name.localeCompare(b.name,'fa'));
}

export function saveService(directory,change,units,reject){
  const {previous='',unit='',specification=''}=change;
  const name=change.name;
  if(![name,previous,unit,specification].every(v=>typeof v==='string'&&v.length<=500)||
    !catalogText(name)||change.remove||(unit&&!units.includes(unit)))reject('عنوان، واحد و توضیحات خدمات را بررسی کنید');
  const key=catalogText(name),old=catalogText(previous);
  if(old!==key && bankServices(directory).some(row=>catalogText(row.name)===key))
    reject('این عنوان خدمات قبلاً ثبت شده است',409);
  const hidden=new Set(directory.retiredServices||[]);
  if(old && old!==key)hidden.add(old);
  hidden.delete(key);
  directory.retiredServices=[...hidden];
  directory.services=(directory.services||[]).filter(row=>catalogText(row.name)!==old);
  directory.services.push({name:name.trim(),unit,specification:specification.trim()});
  directory.version++;
}
