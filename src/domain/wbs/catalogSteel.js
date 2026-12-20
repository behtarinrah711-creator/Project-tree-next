import {catalogText} from './purchaseCatalog.js';

export const units='عدد،دستگاه،ساعت،روز،ماه،جفت،دست،ست،شاخه،ورق،رول،حلقه،بسته،کارتن،کیسه،بندیل،پالت،متر،سانتی‌متر،میلی‌متر،مترمربع،مترمکعب،لیتر،گرم،کیلوگرم،تن'.split('،');
export const grades=['سبک','متوسط','سنگین'];
const groups={
  'پروفیل':'قوطی مربع،قوطی مستطیل،پروفیل مبلی،پروفیل صنعتی،درب و پنجره،سپری،زد،سی پرلین،کلاهی،آبرو',
  'تسمه':'نوردی،فابریک،ماشین‌کاری،ترانس،برشی',
  'ناودانی':'ناودانی UPN،ناودانی UPE،ناودانی پرسی،ناودانی مشبک',
  'نبشی':'بال مساوی،بال نامساوی،نبشی پرسی،نبشی لقمه',
  'تیرآهن':'تیرآهن IPE،تیرآهن INP،هاش سبک HEA،هاش سنگین HEB،هاش HEM،لانه زنبوری',
  'میلگرد':'ساده A1،آجدار A2،آجدار A3،آجدار A4،کلاف ساده،کلاف آجدار،میلگرد بستر',
  'ورق':'سیاه،روغنی،گالوانیزه،رنگی،آجدار،پانچ،استیل،اسیدشویی،عرشه فولادی،شادولاین',
  'لوله':'داربستی،درزدار،بدون درز،گالوانیزه،گازی،مبلی،صنعتی',
  'محصولات مفتولی':'مفتول سیاه،مفتول گالوانیزه،سیم آرماتوربندی،توری حصاری،توری مرغی،مش جوشی،رابیتس،سیم خاردار',
  'مقاطع توپر':'چهارپهلو،شش‌پر،گرد فولادی'
};
const root='آهن‌آلات';
export const steelPaths=[root,...Object.entries(groups).flatMap(([group,types])=>{
  const path=root+' / '+group;
  return [path,...types.split('،').map(type=>path+' / '+type)];
})];

export function defaultDirectory(stored){
  if(stored?.steelVersion)return stored;
  const paths=[...(stored?.categories||[])];
  const known=new Map(paths.map(p=>[catalogText(p),p]));
  for(const path of steelPaths){
    const parts=path.split(' / '),leaf=parts.pop();
    const actual=[known.get(catalogText(parts.join(' / '))),leaf].filter(Boolean).join(' / ');
    if(!known.has(catalogText(actual))){
      paths.push(actual);
      known.set(catalogText(actual),actual);
    }
  }
  return {...stored,steelVersion:1,categories:paths};
}

export const dimensions={
  'پروفیل':['عرض','ارتفاع','ضخامت','رده وزنی'],
  'نبشی':['بال اول','بال دوم','ضخامت','رده وزنی'],
  'ناودانی':['سایز','ضخامت','رده وزنی'],
  'تسمه':['عرض','ضخامت'],
  'تیرآهن':['سایز','رده وزنی'],
  'میلگرد':['قطر','گرید'],
  'لوله':['قطر','ضخامت','رده وزنی'],
  'ورق':['عرض','ارتفاع','ضخامت'],
  'محصولات مفتولی':['قطر','چشمه'],
  'مقاطع توپر':['سایز']
};
export function template(category){
  const [family,group,type='']=(category||'').split(' / ');
  if(catalogText(family)!==catalogText(root)||!Object.hasOwn(dimensions,group))return [];
  const bars=!['ورق','محصولات مفتولی'].includes(group)&&!type.includes('کلاف')&&type!=='نبشی لقمه';
  const length=bars?(['تیرآهن','میلگرد'].includes(group)?'12':group==='پروفیل'?'6':''):'';
  return [...dimensions[group],...(bars?['طول شاخه','وزن شاخه']:[])].map(name=>({
    name,value:name==='طول شاخه'?length:'',
    unit:name==='طول شاخه'?'متر':name==='وزن شاخه'?'کیلوگرم':
      ['رده وزنی','گرید','سایز'].includes(name)?'':'میلی‌متر',
    variant:name!=='وزن شاخه'
  }));
}
export function decimal(value){
  const s=catalogText(value).replace('٫','.');
  return /^\d+(\.\d+)?$/.test(s)&&Number.isFinite(Number(s))?Number(s):0;
}
export function describe(fields){
  return fields.map(f=>f.name==='شرح قبلی'?f.value:[f.name,f.value,f.unit].filter(Boolean).join(' ')).join(' · ');
}
export function validFields(fields){
  return Array.isArray(fields)&&fields.length<=40&&fields.every(f=>f&&
    [f.name,f.value,f.unit].every(x=>typeof x==='string'&&x.length<=500)&&
    catalogText(f.name)&&catalogText(f.value)&&typeof f.variant==='boolean'&&
    (f.name!=='رده وزنی'||grades.includes(f.value))&&
    (!f.unit||decimal(f.value)>0))&&
    new Set(fields.map(f=>catalogText(f.name))).size===fields.length;
}
