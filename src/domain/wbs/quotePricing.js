export function lineAmount(line){
  return Math.round(line.quantity*line.unitPrice);
}

export function quoteAmount(lines,tax){
  return lines.reduce((sum,line)=>sum+lineAmount(line),tax);
}

export function validPricing(quote,items=[]){
  if(quote.lines===undefined)return quote.tax===undefined;
  const {lines,tax,amount}=quote;
  if(!Array.isArray(lines)||!lines.length||lines.length!==items.length||
    !Number.isSafeInteger(tax)||tax<0||!Number.isSafeInteger(amount))return false;
  const remaining=new Map(items.map(item=>[item.id,item]));
  for(const line of lines){
    const item=remaining.get(line?.itemId);
    if(!item||line.quantity!==item.quantity||!Number.isFinite(line.quantity)||line.quantity<=0||
      !Number.isSafeInteger(line.unitPrice)||line.unitPrice<=0)return false;
    remaining.delete(line.itemId);
  }
  return amount===quoteAmount(lines,tax);
}
