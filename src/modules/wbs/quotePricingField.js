import {lineAmount,quoteAmount} from '../../domain/wbs/quotePricing.js';
import {purchaseKind} from '../../domain/wbs/purchaseItems.js';
import {fieldRow} from './wbsSheet.js';

export function quotePricingField(doc,items,quote,money,numericButton,readOnly){
  const element=doc.createElement('section');
  const manual=fieldRow('مبلغ کل پیش‌فاکتور',money);
  if(!items.length){
    element.append(manual);
    return {element,value:()=>({amount:Number(money.dataset.value)})};
  }
  const enabled=doc.createElement('input');
  enabled.type='checkbox';
  enabled.checked=!quote || !!quote.lines;
  enabled.disabled=readOnly;
  const rows=doc.createElement('div');
  const total=doc.createElement('strong');
  const format=value=>value.toLocaleString('fa-IR')+' تومان';
  const fields=items.map(item=>{
    const row=doc.createElement('fieldset');
    const title=doc.createElement('legend');
    title.textContent=[purchaseKind(item),item.name,item.quantity.toLocaleString('fa-IR',{maximumSignificantDigits:15})+' '+item.unit].join(' · ');
    const saved=quote?.lines?.find(line=>line.itemId===item.id);
    const price=numericButton('quoteUnitPrice',saved?.unitPrice,{money:true,onChange:paint});
    price.disabled=readOnly;
    const subtotal=doc.createElement('small');
    row.append(title,fieldRow('قیمت واحد',price),subtotal);
    rows.append(row);
    return {item,price,subtotal};
  });
  const taxField=numericButton('quoteTax',quote?.tax,{money:true,onChange:paint});
  taxField.disabled=readOnly;
  rows.append(fieldRow('مبلغ مالیات (اختیاری)',taxField),total);
  element.append(fieldRow('محاسبه از روی اقلام خرید',enabled),rows,manual);
  function pricing(){
    const lines=fields.map(({item,price})=>({itemId:item.id,quantity:item.quantity,unitPrice:Number(price.dataset.value)}));
    const tax=Number(taxField.dataset.value);
    return {lines,tax,amount:quoteAmount(lines,tax)};
  }
  function paint(){
    rows.hidden=!enabled.checked;
    manual.hidden=enabled.checked;
    const {lines,amount}=pricing();
    fields.forEach(({subtotal},index)=>{
      subtotal.textContent=lines[index].unitPrice ? 'جمع ردیف '+format(lineAmount(lines[index])) : 'قیمت واحد را وارد کنید';
    });
    total.textContent='جمع پیش‌فاکتور '+format(amount);
  }
  enabled.onchange=paint;
  paint();
  return {element,value:()=>enabled.checked?pricing():{amount:Number(money.dataset.value)}};
}
