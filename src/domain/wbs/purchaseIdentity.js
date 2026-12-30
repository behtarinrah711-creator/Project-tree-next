export function catalogIndex(products,projectId){
  const index=new Map(products.map(p=>[p.id,p]));
  for(const p of products){
    if(p.legacyId && p.origin===projectId && !index.has(p.legacyId))index.set(p.legacyId,p);
  }
  return index;
}

export function documented(task){
  const r=task.purchaseRecord;
  return !!(task.purchaseQuote||task.purchaseOrder||r?.total||r?.invoice?.length||
    r?.paid||r?.delivered||r?.receipt?.length||task.completed||task.completionState==='approved');
}

export function currentRows(rows,index){
  return rows.map(row=>{
    const product=row.kind!=='service'&&row.catalogId&&index?.get(row.catalogId);
    if(!product)return row;
    return {...row,name:product.name};
  });
}

export function purchaseRows(task,index){
  const rows=task.purchaseItems||[];
  if(!documented(task))return currentRows(rows,index);
  const frozen=task.purchaseQuote?.items||task.purchaseRecord?.invoiceItems||task.purchaseOrder?.items||task.purchaseRecord?.received;
  if(!frozen)return rows;
  const byId=new Map(frozen.map(row=>[row.id,row]));
  return rows.map(row=>byId.has(row.id)?{...row,name:byId.get(row.id).name}:row);
}

// Each document freezes its own quantities. Purchase row IDs are not catalog IDs.
export function orderedRows(items,order){
  if(!order)return items;
  if(!Array.isArray(order.lines))return [];
  const byId=new Map(items.map(item=>[item.id,item]));
  return order.lines.filter(line=>byId.has(line.itemId)).map(line=>({
    ...byId.get(line.itemId),quantity:line.quantity,unitPrice:line.unitPrice
  }));
}

export function snapshotPurchase(draft,prior,index){
  if(draft.type!=='خرید'||!draft.purchaseItems?.length)return;
  const items=documented(prior)?purchaseRows(prior):currentRows(draft.purchaseItems,index);
  const quote=draft.purchaseQuote,order=draft.purchaseOrder,r=draft.purchaseRecord;
  if(quote)quote.items=prior.purchaseQuote?.items||structuredClone(items);
  if(order){
    const source=prior.purchaseOrder?.items||quote?.items||items;
    const saved=new Map(source.map(line=>[line.id,line]));
    order.items=orderedRows(items.map(line=>saved.get(line.id)||line),order);
  }
  if(!r)return;
  const source=order?.items||quote?.items||items;
  if(r.total||r.invoice?.length)r.invoiceItems=prior.purchaseRecord?.invoiceItems||structuredClone(source);
  else delete r.invoiceItems;
  if(r.delivered && r.received){
    const saved=new Map((prior.purchaseRecord?.received||source).map(row=>[row.id,row]));
    r.received=r.received.map(row=>({...saved.get(row.id)||row,quantity:row.quantity}));
  }else if(!r.delivered)delete r.received;
}

export function receiptRows(task){
  const r=task.purchaseRecord;
  if(!r?.delivered||task.trashed)return [];
  if(Array.isArray(r.received))return r.received.filter(line=>line.kind!=='service'&&line.quantity>0);
  const goods=orderedRows(task.purchaseItems||[],task.purchaseOrder).filter(line=>line.kind!=='service');
  return goods.length===1 && goods[0].unit===r.unit && r.quantity>0?[{...goods[0],quantity:r.quantity}]:[];
}

export function validReceipt(task){
  const rows=task.purchaseRecord?.received;
  if(rows===undefined)return true;
  if(!Array.isArray(rows)||!rows.length)return false;
  const goods=new Map(orderedRows(task.purchaseItems||[],task.purchaseOrder)
    .filter(row=>row.kind!=='service').map(row=>[row.id,row]));
  return rows.every(row=>{
    const item=goods.get(row?.id);
    return item && goods.delete(row.id) && row.kind!=='service' && row.catalogId===item.catalogId &&
      row.unit===item.unit && Number.isFinite(row.quantity) && row.quantity>0 && row.quantity<=item.quantity;
  });
}

// Never combine different units or infer a link from matching names.
export function inventoryReceipts(tasks,index){
  const groups=new Map();
  for(const task of tasks){
    for(const row of receiptRows(task)){
      const product=index?.get(row.catalogId);
      const key=JSON.stringify([product?.id||row.catalogId||[task.id,row.id],row.unit]);
      const prior=groups.get(key);
      if(prior)prior.quantity=Number((prior.quantity+row.quantity).toPrecision(15));
      else groups.set(key,{...row,name:product?.name||row.name});
    }
  }
  return [...groups.values()];
}
