// Issuer codes: https://mehrnet.github.io/IranianBanks/. Local hints only;
// unknown codes do not imply an invalid account or identify its owner.
export const IRAN_BANKS = [
  ['010','بانک مرکزی',''],['011','صنعت و معدن','627961'],['012','ملت','610433 991975'],
  ['013','رفاه کارگران','589463'],['014','مسکن','628023'],['015','سپه','589210 627381 639599 504172 627760 636949'],
  ['016','کشاورزی','603770 639217'],['017','ملی ایران','603799 170019'],['018','تجارت','627353 585983'],
  ['019','صادرات ایران','603769 903769'],['020','توسعه صادرات ایران','627648'],
  ['021','پست بانک ایران','627760'],['022','توسعه تعاون','502908'],
  ['051','مؤسسه توسعه','628157'],['053','کارآفرین','627488 502910'],
  ['054','پارسیان','622106 639194 627884'],['055','اقتصاد نوین','627412'],
  ['056','سامان','621986'],['057','پاسارگاد','502229 639347'],['058','سرمایه','639607'],
  ['059','سینا','639346'],['060','قرض‌الحسنه مهر ایران','606373'],
  ['061','شهر','502806 504706'],['062','آینده','636214'],['063','انصار','627381'],
  ['064','گردشگری','505416'],['065','حکمت ایرانیان','636949'],['066','دی','502938'],
  ['069','ایران زمین','505785'],['070','رسالت','504172'],['073','مؤسسه کوثر','505801'],
  ['075','ملل','606256'],['078','خاورمیانه','585947'],['080','نور','507677'],
].map(([id,name,prefixes])=>({id,name,bins:prefixes.split(' ').filter(Boolean)}));

export function bankDigits(value){
  return String(value??'').replace(/[۰-۹]/g,c=>String(c.charCodeAt(0)-1776))
    .replace(/[٠-٩]/g,c=>String(c.charCodeAt(0)-1632)).replace(/[\s\-‐‑–\u200e\u200f\u200c\u200d\u202a-\u202e\u2066-\u2069]/g,'');
}
export function normalizeSheba(value){
  const digits=bankDigits(value).toUpperCase();
  return digits && !digits.startsWith('IR')?'IR'+digits:digits;
}
export function validSheba(value){
  const iban=normalizeSheba(value);
  if(!/^IR\d{24}$/.test(iban))return false;
  const rearranged=iban.slice(4)+'1827'+iban.slice(2,4);
  return [...rearranged].reduce((acc,d)=>(acc*10+Number(d))%97,0)===1;
}
export function validCard(value){
  const number=bankDigits(value);
  return /^[1-9]\d{15}$/.test(number)&&[...number].reduce((sum,d,i)=>{
    const n=Number(d)*(i%2===0?2:1);
    return sum+(n>9?n-9:n);
  },0)%10===0;
}
export function bankFromSheba(value){
  return validSheba(value)?IRAN_BANKS.find(bank=>bank.id===normalizeSheba(value).slice(4,7))||null:null;
}
export function bankFromCard(value){
  if(!validCard(value))return null;
  const hits=IRAN_BANKS.filter(bank=>bank.bins.includes(bankDigits(value).slice(0,6)));
  return hits.length===1?hits[0]:null;
}
export const FINANCE_GROUPS=['accounts','cards','custodians'];
export const ACTIVE_FINANCE_LABELS={accounts:'حساب',cards:'کارت',custodians:'تنخواه‌دار'};

export function financeDefinitions(raw={}){
  return Object.fromEntries(FINANCE_GROUPS.map(key=>[key,Array.isArray(raw?.[key])?raw[key]:[]]));
}
export function financeActive(record){return !!record&&!record.deletedAt&&record.active!==false;}
export function maskFinancialIdentifier(value){
  const tail=String(value||'').slice(-4);
  return tail?'•••• '+tail:'';
}
