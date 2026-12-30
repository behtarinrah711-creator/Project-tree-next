export function catalogText(value){
  return String(value??'').replace(/[يى]/g,'ی').replace(/ك/g,'ک')
    .replace(/[۰-۹٠-٩]/g,d=>String(d.charCodeAt(0)%16))
    .replace(/[\s\u200c]+/g,' ').trim().toLowerCase();
}
export const catalogKey=row=>JSON.stringify([row.name,row.unit,row.specification].map(catalogText));

export function validCatalog(rows){
  if(!Array.isArray(rows))return false;
  const ids=new Set(),keys=new Set();
  for(const row of rows){
    if(!row || !['id','name','unit','specification'].every(key=>typeof row[key]==='string' &&
      row[key].length<=500 && (key==='specification' || catalogText(row[key]))) ||
      Object.keys(row).length!==4 || ids.has(row.id) || keys.has(catalogKey(row)))return false;
    ids.add(row.id);
    keys.add(catalogKey(row));
  }
  return true;
}

export function canChangeCatalog(previous,next,{manage,add}){
  if(!(manage || add) || !validCatalog(next))return false;
  const lookup=new Map(next.map(row=>[row.id,row]));
  return previous.every(row=>{
    const updated=lookup.get(row.id);
    return updated && (manage || Object.keys(row).every(key=>row[key]===updated[key]));
  });
}

export function combinedLines(rows){
  const groups=new Map();
  for(const row of rows){
    // Convert only a mixed-unit group with an explicit, saved conversion.
    const factor=row.unit===row.baseUnit?1:row.conversions?.find(c=>c.unit===row.unit)?.factor;
    const known=row.catalogId&&row.sku&&row.baseUnit&&Number.isFinite(factor)&&factor>0;
    const key=known?JSON.stringify([row.catalogId,row.sku,row.baseUnit]):
      JSON.stringify([row.kind==='service',row.catalogId||'',catalogKey(row)]);
    const line=groups.get(key);
    if(line){
      const prior=line.unit===line.baseUnit?1:line.conversions?.find(c=>c.unit===line.unit)?.factor;
      if(known&&(line.unit!==row.unit||prior!==factor)){
        if(line.unit!==line.baseUnit){
          line.quantity/=prior;
          line.unit=line.baseUnit;
        }
        line.quantity=Number((line.quantity+Number(row.quantity)/factor).toPrecision(15));
      }else line.quantity=Number((line.quantity+Number(row.quantity)).toPrecision(15));
    }
    else groups.set(key,{...row,quantity:Number(row.quantity)});
  }
  return [...groups.values()];
}
