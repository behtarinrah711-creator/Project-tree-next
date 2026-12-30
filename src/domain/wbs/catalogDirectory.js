import {saveService} from './serviceBank.js';
import {steelPath} from './steelItems.js';
import {units} from './catalogSteel.js';
import {catalogText} from './purchaseCatalog.js';
import {productKey} from './catalogProduct.js';

export const availableUnits=d=>[...units,...(d?.units||[])].filter(u=>!d?.hiddenUnits?.includes(u));
export const under=(path,root)=>path===root||!!path?.startsWith(root+' / ');
export function directoryOf(stored,products){
  const brands=new Map((stored?.brands||[]).map(b=>[b.name,b]));
  const categories=new Set((stored?.categories||[]).map(steelPath));
  for(const {brand,category} of products){
    if(brand&&!brands.has(brand))brands.set(brand,{name:brand});
    if(!category)continue;
    let path='';
    for(const part of steelPath(category).split(' / ').slice(0,stored?.simpleSteel?2:Infinity)){
      path=path?path+' / '+part:part;
      categories.add(path);
    }
  }
  return {...stored,version:stored?.version||0,brands:[...brands.values()],categories:[...categories]};
}

export function changeDirectory(stored,products,change){
  const reject=(message,statusCode=400)=>{throw Object.assign(new Error(message),{statusCode});};
  const directory=directoryOf(stored,products);
  if(!change||directory.version!==change.version)reject('فهرست تغییر کرده، دوباره باز کنید',409);
  const {kind,previous='',parent='',english='',website='',logo=''}=change;
  const name=typeof change.name==='string'?change.name.trim():'';
  if(kind==='service'){
    saveService(directory,change,['سرویس','مقطوع',...availableUnits(directory)],reject);
    return {directory,rows:products,changed:[]};
  }
  if(directory.simpleSteel&&kind==='feature')reject('تعریف ویژگی غیرفعال است');
  if(kind==='unit'&&previous){
    if(typeof previous!=='string'||!availableUnits(directory).includes(previous))reject('واحد پیدا نشد',409);
    if(directory.services?.some(s=>s.unit===previous))reject('این واحد در بانک خدمات استفاده شده است',409);
    if(products.some(p=>p.unit===previous||p.conversions?.some(c=>c.unit===previous)))reject('این واحد در بانک کالا استفاده شده است',409);
    if(units.includes(previous))directory.hiddenUnits=[...(directory.hiddenUnits||[]),previous];
    directory.units=(directory.units||[]).filter(u=>u!==previous);
    if(change.remove){
      directory.version++;
      return {directory,rows:products,changed:[]};
    }
  }
  if(change.remove){
    if(typeof previous!=='string'||!previous)reject('موردی انتخاب نشده است');
    if(kind==='category'&&directory.categories.includes(previous)){
      if(products.some(p=>under(p.category,previous)))reject('ابتدا کالاهای این شاخه را منتقل کنید',409);
      directory.categories=directory.categories.filter(path=>!under(path,previous));
      directory.features=(directory.features||[]).filter(f=>!under(f.category,previous));
    }else if(kind==='brand'&&directory.brands.some(b=>b.name===previous)){
      if(products.some(p=>p.brand===previous))reject('این برند هنوز کالا دارد',409);
      directory.brands=directory.brands.filter(b=>b.name!==previous);
    }else reject('مورد پیدا نشد',409);
    directory.version++;
    return {directory,rows:products,changed:[]};
  }
  if(kind==='reorder'){
    const a=directory.categories.indexOf(previous),b=directory.categories.indexOf(change.target);
    const parentOf=p=>p.split(' / ').slice(0,-1).join(' / ');
    if(a<0||b<0||parentOf(previous)!==parentOf(change.target))reject('فقط جابه‌جایی در یک سطح مجاز است');
    // Keep parents before descendants so categoryTree preserves sibling order.
    const tree=directory.categories;
    const siblings=tree.filter(p=>parentOf(p)===parentOf(previous));
    const index=siblings.indexOf(change.target);
    siblings.splice(siblings.indexOf(previous),1);
    siblings.splice(index,0,previous);
    const branch=siblings.flatMap(key=>tree.filter(p=>under(p,key)));
    const other=tree.filter(p=>!siblings.some(key=>under(p,key)));
    directory.categories=other.concat(branch);
    directory.version++;
    return {directory,rows:products,changed:[]};
  }
  if(!catalogText(name)||name.length>120||name.includes('/')||typeof previous!=='string')reject('نام نامعتبر است');
  const {brands,categories}=directory;
  const duplicate=value=>catalogText(value)===catalogText(name)&&value!==previous;
  let transform;
  if(kind==='unit'||kind==='feature'){
    const feature=kind==='feature';
    if(feature&&!categories.includes(parent))reject('دسته را انتخاب کنید');
    const values=feature?(directory.features||[]).filter(f=>under(parent,f.category)).map(f=>f.name):
      availableUnits(directory);
    if(values.some(v=>catalogText(v)===catalogText(name)))reject('قبلاً ثبت شده است',409);
    if(feature){
      if(change.unit&&![...units,...(directory.units||[])].includes(change.unit))reject('واحد نامعتبر است');
      directory.features=[...(directory.features||[]),{name,category:parent,unit:change.unit||'',variant:!!change.variant}];
    }else if(directory.hiddenUnits?.includes(name))directory.hiddenUnits=directory.hiddenUnits.filter(u=>u!==name);
    else directory.units=[...(directory.units||[]),name];
    directory.version++;
    return {directory,rows:products,changed:[]};
  }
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
    if(next.some((p,i)=>p!==categories[i]&&(p.length>500||p.split(' / ').length>(directory.simpleSteel?2:3))))reject('حداکثر دو سطح دسته‌بندی مجاز است');
    directory.features=(directory.features||[]).map(f=>({...f,category:move(f.category)}));
    if(new Set(next.map(catalogText)).size!==next.length)reject('دستهٔ تکراری در این سطح',409);
    directory.categories=next;
    transform=row=>move(row.category)!==row.category?{category:move(row.category)}:null;
  }else reject('نوع نامعتبر است');
  directory.version++;
  const changed=[];
  const rows=products.map(row=>{
    const patch=transform(row);
    if(!patch)return row;
    if(row.starter){
      directory.steelCategories={...directory.steelCategories,[row.id]:patch.category};
      return {...row,...patch};
    }
    const updated={...row,...patch,version:row.version+1};
    changed.push(updated);
    return updated;
  });
  if(new Set(rows.map(productKey)).size!==rows.length)reject('کالای تکراری ایجاد می‌شود',409);
  return {directory,rows,changed};
}
