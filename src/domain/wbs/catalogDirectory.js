import {catalogText} from './purchaseCatalog.js';
import {productKey} from './catalogProduct.js';

export const under=(path,root)=>path===root||!!path?.startsWith(root+' / ');
export function directoryOf(stored,products){
  const brands=new Map((stored?.brands||[]).map(b=>[b.name,b]));
  const categories=new Set(stored?.categories||[]);
  for(const {brand,category} of products){
    if(brand&&!brands.has(brand))brands.set(brand,{name:brand});
    if(!category)continue;
    let path='';
    for(const part of category.split(' / ')){
      path=path?path+' / '+part:part;
      categories.add(path);
    }
  }
  return {version:stored?.version||0,brands:[...brands.values()],categories:[...categories]};
}

export function changeDirectory(stored,products,change){
  const reject=(message,statusCode=400)=>{throw Object.assign(new Error(message),{statusCode});};
  const directory=directoryOf(stored,products);
  if(!change||directory.version!==change.version)reject('فهرست تغییر کرده، دوباره باز کنید',409);
  const {kind,previous='',parent='',english='',website='',logo=''}=change;
  const name=typeof change.name==='string'?change.name.trim():'';
  if(!catalogText(name)||name.length>120||name.includes('/')||typeof previous!=='string')reject('نام نامعتبر است');
  const {brands,categories}=directory;
  const duplicate=value=>catalogText(value)===catalogText(name)&&value!==previous;
  let transform;
  if(kind==='brand'){
    if(previous&&!brands.some(b=>b.name===previous))reject('برند پیدا نشد',409);
    if(brands.some(b=>duplicate(b.name)))reject('این برند قبلاً ثبت شده است',409);
    if(typeof english!=='string'||english.length>120||typeof website!=='string'||website.length>500||
      (website&&(!URL.canParse(website)||!/^https?:\/\//i.test(website))))reject('نشانی وب‌سایت معتبر نیست');
    if(typeof logo!=='string'||logo.length>65000||(logo&&!/^data:image\/webp;base64,UklGR[A-Za-z0-9+/]+=*$/.test(logo)))reject('لوگو معتبر نیست');
    directory.brands=brands.filter(b=>b.name!==previous).concat({name,english:english.trim(),website,logo});
    transform=row=>previous&&row.brand===previous?{brand:name}:null;
  }else if(kind==='category'){
    if((previous&&!categories.includes(previous))||(parent&&!categories.includes(parent))||
      typeof parent!=='string'||(previous&&under(parent,previous)))reject('دستهٔ والد معتبر نیست');
    const path=parent?parent+' / '+name:name;
    const move=value=>previous&&under(value,previous)?path+value.slice(previous.length):value;
    const next=categories.map(move);
    if(!previous)next.push(path);
    if(next.some(p=>p.length>500||p.split(' / ').length>24))reject('مسیر دسته بیش از حد طولانی است');
    if(new Set(next.map(catalogText)).size!==next.length)reject('دستهٔ تکراری در این سطح',409);
    directory.categories=next;
    transform=row=>move(row.category)!==row.category?{category:move(row.category)}:null;
  }else reject('نوع نامعتبر است');
  directory.version++;
  const changed=[];
  const rows=products.map(row=>{
    const patch=transform(row);
    if(!patch)return row;
    const updated={...row,...patch,version:row.version+1};
    changed.push(updated);
    return updated;
  });
  if(new Set(rows.map(productKey)).size!==rows.length)reject('کالای تکراری ایجاد می‌شود',409);
  return {directory,rows,changed};
}
