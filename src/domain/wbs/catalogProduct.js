import {catalogText} from './purchaseCatalog.js';

export function productKey(item){
  return JSON.stringify(['name','brand','unit','specification','factoryCode','category'].map(k=>catalogText(item[k])));
}

export function productCode(id){
  return 'K-'+String(id).replaceAll('-','').toUpperCase();
}

export function categoryTree(products){
  const tree={id:'',title:'دسته‌بندی کالا',children:[]};
  for(const item of products){
    let node=tree;
    for(const title of (item.category||'').split(' / ').filter(Boolean)){
      let child=node.children.find(c=>catalogText(c.title)===catalogText(title));
      if(!child){
        child={id:[node.id,title].filter(Boolean).join(' / '),title,children:[]};
        node.children.push(child);
      }
      node=child;
    }
  }
  return tree;
}

export const nextProduct=({brand='',category='',unit='عدد'}={})=>({brand,category,unit,colors:[]});

export function validProduct(item){
  const str=s=>typeof s==='string' && s.length<=500;
  const image=s=>s==='' || (typeof s==='string' && s.length<=600000 &&
    /^data:image\/webp;base64,UklGR[A-Za-z0-9+/]+=*$/.test(s));
  if(!item || !['name','unit','brand','category','specification','factoryCode','aliases'].every(k=>str(item[k])) ||
    !catalogText(item.name) || !catalogText(item.unit) || !image(item.photo) ||
    !Array.isArray(item.colors) || item.colors.length>50)return false;
  const seen=new Set();
  for(const c of item.colors){
    if(!c || !str(c.name) || !catalogText(c.name) || seen.has(catalogText(c.name)) || !image(c.photo))return false;
    seen.add(catalogText(c.name));
  }
  return true;
}

export function orderProduct(item,color){
  return {id:item.id,name:item.name,unit:item.unit,
    specification:[item.specification,item.brand,item.factoryCode,color].filter(Boolean).join(' · ')};
}

export function suggestColor(fileName,[r,g,b,a]){
  const choices=[['سفید','white'],['مشکی','black'],['طلایی','gold'],['آبی','blue'],
    ['قرمز','red'],['سبز','green'],['طوسی','gray'],['نقره‌ای','silver']];
  const tokens=catalogText(fileName).split(/[ ._-]+/);
  const named=choices.find(pair=>pair.some(word=>tokens.includes(word)))?.[0];
  const high=Math.max(r,g,b);
  let sample='';
  if(a>180){
    if(high<60)sample='مشکی';
    else if(high-Math.min(r,g,b)<22)sample=high>220?'سفید':'طوسی';
    else if(r>g && g>b && g>r*0.65 && r>150)sample='طلایی';
    else if(b>Math.max(r,g)*1.5)sample='آبی';
    else if(g>Math.max(r,b)*1.5)sample='سبز';
    else if(r>Math.max(g,b)*1.5)sample='قرمز';
  }
  return {value:named||sample,conflict:!!(named&&sample&&named!==sample)};
}
