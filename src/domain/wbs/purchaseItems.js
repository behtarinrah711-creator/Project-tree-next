export function validatePurchaseItems(items){
  if(!Array.isArray(items))return {ok:false};
  const ids=new Set();
  const values=[];
  for(const [index,item] of items.entries()){
    if(!item || typeof item!=='object')return {ok:false,index};
    const {id,quantity}=item;
    const name=typeof item.name==='string'?item.name.trim():'';
    const unit=typeof item.unit==='string'?item.unit.trim():'';
    if(typeof id!=='string' || !id.trim() || ids.has(id) || !name || !unit ||
      !Number.isFinite(quantity) || quantity<=0)return {ok:false,index};
    ids.add(id);
    const catalogId=typeof item.catalogId==='string'?item.catalogId.trim():'';
    const snapshot={};
    if(item.kind==='service'){
      if(catalogId || item.sku!==undefined)return {ok:false,index};
      snapshot.kind='service';
    }
    if(item.sku!==undefined){
      if(!catalogId||typeof item.sku!=='string'||!item.sku||item.sku.length>4000||
        typeof item.baseUnit!=='string'||!item.baseUnit.trim()||item.baseUnit.length>500||
        !Array.isArray(item.conversions)||item.conversions.length>20||
        item.conversions.some(c=>!c||typeof c.unit!=='string'||!c.unit.trim()||c.unit.length>500||
          !Number.isFinite(c.factor)||c.factor<=0))return {ok:false,index};
      const choices=new Set([item.baseUnit,...item.conversions.map(c=>c.unit)]);
      if(!choices.has(unit)||choices.size!==item.conversions.length+1)return {ok:false,index};
      snapshot.sku=item.sku;snapshot.baseUnit=item.baseUnit;
      snapshot.conversions=item.conversions.map(({unit,factor})=>({unit,factor}));
    }
    values.push({...snapshot,...(catalogId?{catalogId}:{}),id,name,unit,quantity,specification:typeof item.specification==='string'?item.specification.trim():''});
  }
  return {ok:true,items:values};
}

export function purchaseKind(row){
  return row.kind==='service'?'خدمات':'کالا';
}

export function serviceDirectory(items){
  const names=new Set(['پمپاژ بتن','پمپاژ مازاد','حمل','بارگیری','تخلیه','جرثقیل','برشکاری']);
  for(const item of items){
    if(item.kind==='service' && item.name?.trim())names.add(item.name.trim());
  }
  return [...names].sort((a,b)=>a.localeCompare(b,'fa'));
}
