export const warehouseSections=[
  {key:'requests',id:'warehouse-requests',title:'درخواست‌ها',meta:'مشاهدهٔ اقلام درخواستی پروژه'},
  {key:'stock',title:'موجودی',meta:'موجودی، رزرو و مقدار قابل استفاده'},
  {key:'receipts',title:'ورود',meta:'رسید کالا و مصالح'},
  {key:'issues',title:'خروج',meta:'حوالهٔ مصرف و تحویل مصالح'},
  {key:'transfers',title:'انتقال',meta:'انتقال بین انبارها و پروژه‌ها'},
  {key:'loans',title:'امانات',meta:'تحویل و بازگشت ابزار و تجهیزات'},
  {key:'counts',title:'انبارگردانی',meta:'شمارش و بررسی مغایرت موجودی'},
];
export const warehouseKeys=['warehouse',...warehouseSections.map(s=>'warehouse:'+s.key)];

export function warehouseLevel(settings,levels,key='warehouse'){
  if(settings?.warehouse?.enabled!==true || !warehouseKeys.includes(key))return 'none';
  const rank={none:0,view:1,edit:2,create:2,full:3};
  return ['none','view','create','full'][Math.min(rank[levels.warehouse]||0,rank[levels[key]]||0)] || 'none';
}

export function validWarehouseSettings(value,contacts=[]){
  if(typeof value?.enabled!=='boolean' || typeof value.managerId!=='string')return false;
  if(!value.enabled)return value.managerId==='';
  return !!value.managerId && contacts.some(c=>c && !c.trashed && String(c.id)===value.managerId);
}
