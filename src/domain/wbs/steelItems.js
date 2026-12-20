import {catalogText} from './purchaseCatalog.js';
import {steelPaths,grades} from './catalogSteel.js';

const root='آهن‌آلات';
const fa=v=>String(v).replace(/\d/g,d=>'۰۱۲۳۴۵۶۷۸۹'[d]);
const items=[];
function add(group,key,title,unit='شاخه',length=0,tags=[]){
  const name=fa(title);
  items.push({id:'steel-'+key,code:'ST-'+key.toUpperCase(),name,category:root+' / '+group,
    unit,brand:'',factoryCode:'',photo:'',colors:[],version:0,starter:true,
    specification:length?'شاخه '+fa(length)+' متری':'',tags,aliases:tags.join('، '),
    conversions:length?[{unit:'متر',factor:length}]:[]});
}
const sizes=['2x2','2x3','2x4','2x6','3x3','3x4','3x5','3x6','4x4','4x6','4x8','4x10',
  '5x5','5x10','6x6','6x8','6x10','6x12','7x7','8x8','8x12','9x9','10x10','12x12','14x14'];
for(const size of sizes){
  const [a,b]=size.split('x'),label=fa(a+'×'+b);
  const tags=['قوطی '+fa(a+' در '+b),'پروفیل '+fa(a+' در '+b),'پروفیل '+label,
    'قوطی '+size,fa(a*10+'×'+b*10)+' میلی‌متر'];
  if(size==='2x2')tags.push('قوطی دو در دو','پروفیل دو در دو');
  add('پروفیل','box-'+size,'قوطی '+label,'شاخه',6,tags);
  if(size==='9x9')grades.forEach((g,i)=>add('پروفیل','box-'+size+'-'+i,'قوطی '+label+' '+g,'شاخه',6,tags));
}
for(const size of [8,10,12,14,16,18,20,22,25,28,32,36,40]){
  add('میلگرد','rebar-'+size,'میلگرد '+size+' آجدار','شاخه',12,['میلگرد آجدار '+fa(size)]);
  add('میلگرد','round-'+size,'میلگرد '+size+' ساده','شاخه',12);
}
for(const size of [12,14,16,18,20,22,24,27,30])add('تیرآهن','ipe-'+size,'تیرآهن '+size+' IPE','شاخه',12);
for(const size of [3,4,5,6,7,8,10,12])add('نبشی','angle-'+size,'نبشی '+size+' بال مساوی');
for(const size of [6,8,10,12,14,16,18,20,22,24])add('ناودانی','channel-'+size,'ناودانی '+size);
for(const size of [2,3,4,5,6,8,10,12])add('تسمه','flat-'+size,'تسمه '+size+' سانتی‌متر');
for(const size of [1,1.5,2,2.5,3,4,5,6,8,10,12,15,20])add('ورق','sheet-'+size,'ورق سیاه '+size+' میل','ورق');
const prefix={'تسمه':'تسمه','نبشی':'نبشی','ورق':'ورق','لوله':'لوله','میلگرد':'میلگرد','تیرآهن':'تیرآهن'};
for(const path of steelPaths){
  const [,group,type]=path.split(' / ');
  if(!type||type.startsWith('قوطی '))continue;
  const name=prefix[group]&&!type.includes(group)&&!type.startsWith('هاش')?group+' '+type:type;
  const unit=group==='ورق'?'ورق':group==='محصولات مفتولی'||type.includes('کلاف')?'کیلوگرم':type==='نبشی لقمه'?'عدد':'شاخه';
  const length=group==='پروفیل'?6:group==='تیرآهن'||(group==='میلگرد'&&/A[1-4]/.test(type))?12:0;
  // Stable ASCII identifiers even when Persian titles contain spaces or ZWNJ.
  let hash=2166136261;
  for(const char of path)hash=Math.imul(hash^char.charCodeAt(0),16777619);
  add(group,'type-'+(hash>>>0).toString(36),name,unit,length);
}
export const steelItems=items;
// The tree merges equivalent Persian labels. Use one spelling for steel paths
// before indexing them, keeping the complete suffix on older product records.
export function steelPath(path){
  if(!path)return path;
  const [first,second,...rest]=path.split(' / ');
  if(catalogText(first).replaceAll(' ','')!=='آهنآلات')return path;
  if(second===undefined)return root;
  const group=groupsByKey.get(catalogText(second));
  return [root,group||second,...rest].join(' / ');
}
const groupsByKey=new Map(steelPaths.filter(p=>p.split(' / ').length===2)
  .map(p=>p.split(' / ')[1]).map(group=>[catalogText(group),group]));
export const compactPath=path=>(steelPath(path)||'').split(' / ').slice(0,2).join(' / ');
export function simpleDirectory(directory){
  const categories=new Set(directory.categories.map(compactPath));
  if(!directory.simpleSteel)for(const path of steelPaths)categories.add(compactPath(path));
  return {...directory,categories:[...categories],simpleSteel:true,steelVersion:2};
}
export function lookupKey(value){
  return catalogText(value).replace(/(\d)\s*(?:در|x|×|\*)\s*(?=\d)/g,'$1×');
}
// Apply only unambiguous corrections within the old profile branch.
export function organizeSteel(row,directory){
  let category=steelPath(row.category);
  const title=lookupKey(row.name);
  if(compactPath(category)===root+' / پروفیل'){
    const group=/^تسمه(?:\s|\d|$)/.test(title)?'تسمه':/^ورق\s+پانچ(?:\s|$)/.test(title)?'ورق':'';
    const target=root+' / '+group;
    if(group&&directory.categories.includes(target))category=target;
  }
  return category===row.category?row:{...row,category};
}

function equivalentKey(p){
  const name=lookupKey(p.name).replace(/^پروفیل (?:قوطی )?(?=\d+×\d+$)/,'قوطی ');
  const flat=name.replace(/^تسمه (\d+)(?: سانتی متر)?$/,'تسمه $1');
  const unit=catalogText(p.unit);
  const six=unit==='شاخه 6 متری'||(unit==='شاخه'&&catalogText(p.specification)==='شاخه 6 متری');
  const plain=six&&['','شاخه 6 متری'].includes(catalogText(p.specification));
  return JSON.stringify([compactPath(p.category),flat,plain?'شاخه 6 متری':unit,plain?'':catalogText(p.specification)]);
}

export function withSteel(directory,rows){
  rows=rows.map(row=>organizeSteel(row,directory));
  const ids=new Set([...rows.map(p=>p.id),...(directory.hiddenSteel||[])]);
  const names=new Set(rows.filter(p=>!p.brand&&!p.factoryCode&&!p.colors?.length&&!p.attributes?.length&&
    !p.conversions?.some(c=>c.unit!=='متر'||c.factor!==6)).map(equivalentKey));
  return rows.concat(items.map(p=>{
    const category=steelPath(directory.steelCategories?.[p.id]||p.category);
    return category===p.category?p:{...p,category};
  }).filter(p=>!ids.has(p.id)&&directory.categories.includes(p.category)&&
    !names.has(equivalentKey(p))));
}
