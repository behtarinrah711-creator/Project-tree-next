import {registeredRows,requestReviewNeeded,requestState} from './purchaseRequest.js';

// Only expose material lines, never task financials, attachments or approval history.
export function warehouseRequests(items,rules){
  const requests=[];
  for(const {entity,id,kind,workId,path} of items){
    if(entity.trashed || entity.completed || entity.type!=='خرید')continue;
    const state=requestState(entity,rules);
    const remaining=new Set(state.remaining);
    const approved=(entity.purchaseItems||[]).filter(row=>row && !remaining.has(row));
    if(!requestReviewNeeded(entity,rules))approved.push(...registeredRows(entity,rules));
    const purchaseItems=approved.filter(row=>row.kind!=='service').map(({id,name,kind,quantity,unit,specification})=>
      ({id,name,kind,quantity,unit,specification}));
    if(purchaseItems.length)requests.push({id,kind,workId,path,entity:{
      id,type:'خرید',title:entity.title||entity.text,purchaseItems,
    }});
  }
  return requests;
}
