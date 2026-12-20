import {hasPaymentRowData,ensureOperationRows,isUnmeasuredRow,numericValue,rowAmount} from '../modules/contracts/contractPricing.js';

export function statementWorkRows(contract,records){
  return ensureOperationRows({...contract}).map((row,index)=>{
    const key=String(row.id ?? index);
    const measured=row.pricingMode==='quantity';
    const limit=measured?(isUnmeasuredRow(row,contract) || row.quantity==null || row.quantity===''?null:numericValue(row.quantity)):numericValue(row.agreedPrice);
    const history=records.filter(record=>!record.statementType || record.statementType==='interim' || !!record.completion)
      .flatMap(record=>record.operations||[]).filter(item=>item.contractRowId===key);
    const previous=history.reduce((sum,item)=>sum+numericValue(measured?item.quantity:item.agreedPrice),0);
    const billed=history.reduce((sum,item)=>sum+rowAmount(item),0);
    const closed=history.some(item=>item.completed===true) || (limit!==null && previous>=limit);
    return {...row,key,measured,limit,previous,closed,billed};
  }).filter(hasPaymentRowData);
}

export function resolveStatementWork(rows,entries){
  if(!Array.isArray(entries) || !entries.length || new Set(entries.map(entry=>entry?.key)).size!==entries.length)return null;
  const operations=[];
  for(const entry of entries){
    const row=rows.find(item=>item.key===entry?.key);
    const value=entry?.value;
    if(!row || row.closed || !Number.isFinite(value) || value<0 ||
      (entry.complete!==undefined && typeof entry.complete!=='boolean'))return null;
    const percent=entry.method==='percent';
    if(percent ? (!row.measured || row.limit===null || value>100) : entry.method!==(row.measured?'quantity':'amount'))return null;
    const performed=percent?Number((row.limit*value/100).toPrecision(14)):value;
    if(row.limit!==null && performed>row.limit-row.previous+Number.EPSILON*Math.max(1,row.limit)*8)return null;
    const cumulative=Number((row.previous+performed).toPrecision(15));
    const completed=entry.complete===true || (row.limit!==null && cumulative>=row.limit);
    const operation={contractRowId:row.key,description:row.description,pricingMode:row.measured?'quantity':'agreed',
      ...(row.measured?{unit:row.unit,quantity:performed,unitPrice:numericValue(row.unitPrice)}:{agreedPrice:performed})};
    if(!Number.isSafeInteger(rowAmount(operation)) || (performed>0 && rowAmount(operation)<=0))return null;
    if(row.limit!==null && (row.billed||0)+rowAmount(operation)>rowAmount(row))return null;
    operations.push({...operation,...(completed?{completed:true}:{}),statementProgress:{
      limit:completed?cumulative:row.limit, cumulative,
    }});
  }
  return operations;
}

export function statementLineProgress(operation,snapshot){
  const {limit,cumulative}=snapshot||{};
  if(!Number.isFinite(limit) || limit<=0 || !Number.isFinite(cumulative) || cumulative<0)return null;
  const measured=operation.pricingMode==='quantity';
  const current=numericValue(measured?operation.quantity:operation.agreedPrice);
  return {limit,cumulative,current,unit:measured?operation.unit||'':'تومان'};
}
