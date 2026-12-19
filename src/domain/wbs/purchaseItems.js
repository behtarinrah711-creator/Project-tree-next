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
    values.push({...(catalogId?{catalogId}:{}),id,name,unit,quantity,specification:typeof item.specification==='string'?item.specification.trim():''});
  }
  return {ok:true,items:values};
}
