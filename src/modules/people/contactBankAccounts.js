import { toEnglishDigits } from '../../ui/digits.js';

// Iranian bank identifiers: https://github.com/mehrnet/IranianBanks#covered-banks--neo-banks
const banks = [
  ['010','بانک مرکزی',''],
  ['012','بانک ملت','610433 991975'],
  ['013','بانک رفاه کارگران','589463'],
  ['014','بانک مسکن','628023'],
  ['015','بانک سپه','589210 627381 639599'],
  ['016','بانک کشاورزی','603770 639217'],
  ['017','بانک ملی ایران','603799 170019'],
  ['018','بانک تجارت','585983 627353'],
  ['019','بانک صادرات ایران','603769 903769'],
  ['020','بانک توسعه صادرات ایران','627648 207177'],
  ['021','پست بانک ایران','627760'],
  ['022','بانک صنعت و معدن','627961'],
  ['051','بانک توسعه تعاون','502908'],
  ['053','بانک کارآفرین','627488 502910'],
  ['054','بانک پارسیان','622106 639194 627884'],
  ['055','بانک اقتصاد نوین','627412'],
  ['056','بانک سامان','621986'],
  ['057','بانک پاسارگاد','639347 502229'],
  ['058','بانک سرمایه','639607'],
  ['059','بانک سینا','639346'],
  ['060','بانک قرض‌الحسنه مهر ایران','606373'],
  ['061','بانک شهر','502806 504706'],
  ['062','بانک آینده','636214'],
  ['064','بانک گردشگری','505416 505426'],
  ['066','بانک دی','502938'],
  ['069','بانک ایران زمین','505785'],
  ['070','بانک قرض‌الحسنه رسالت','504172'],
  ['075','مؤسسه اعتباری ملل','606256'],
  ['078','بانک خاورمیانه','585947'],
  ['080','مؤسسه اعتباری نور','507677'],
];

const bankBySheba = new Map(banks.map(([code,name])=>[code,name]));
const bankByCard = new Map(banks.flatMap(([,name,prefixes])=>
  prefixes.split(' ').filter(Boolean).map(prefix=>[prefix,name])));
const compact = value => toEnglishDigits(String(value??'')).replace(/[\s-]+/g,'');

export function detectContactBank(iban,card){
  const sheba=compact(iban).replace(/^IR/i,'');
  const cardNumber=compact(card);
  return (/^\d{24}$/.test(sheba) && bankBySheba.get(sheba.slice(2,5))) ||
    (/^\d{16}$/.test(cardNumber) && bankByCard.get(cardNumber.slice(0,6))) || '';
}

export function contactPaymentAccounts(contact){
  const accounts=contact.bankAccounts;
  const bankAccounts=Array.isArray(accounts) && accounts.some(bank=>bank?.card || bank?.iban || bank?.account)
    ? accounts
    : [{card:contact.cards,iban:contact.ibans,account:contact.accounts}];
  const contactName=[contact.firstName,contact.lastName].map(name=>String(name??'').trim()).filter(Boolean).join(' ') ||
    String(contact.name??'').trim();
  return bankAccounts.filter(bank=>bank && [bank.card,bank.iban,bank.account].flat().some(value=>String(value??'').trim()))
    .map(bank=>({
      ...bank,
      ownerName:String(bank.ownerName??'').trim() || contactName,
      bankName:String(bank.bankName??'').trim() || detectContactBank(bank.iban,bank.card),
    }));
}

export const paymentAccountFields = [
  ['card','شماره کارت'],['iban','شماره شبا'],['account','شماره حساب'],
  ['bankName','نام بانک'],['ownerName','صاحب حساب'],
];

export function selectablePaymentAccounts(contact){
  if(!contact || contact.trashed)return [];
  const active=Array.isArray(contact.bankAccounts)?contact.bankAccounts:[];
  const hasStructured=active.some(bank=>bank?.card || bank?.iban || bank?.account);
  const accounts=hasStructured
    ? contactPaymentAccounts(contact).filter(bank=>!bank.trashed && !bank.archived && !bank.inactive && bank.active!==false)
    : contactPaymentAccounts(contact);
  const values=value=>(Array.isArray(value)?value:[value]).map(item=>String(item??'').trim());
  // Legacy lists have no reliable link between a card, an IBAN and an account.
  const entries=hasStructured?accounts:accounts.flatMap(bank=>['card','iban','account'].flatMap(key=>
    values(bank[key]).filter(Boolean).map(value=>({
      [key]:value,ownerName:bank.ownerName,bankName:detectContactBank(key==='iban'?value:'',key==='card'?value:''),
    }))));
  return entries.map(bank=>Object.fromEntries(paymentAccountFields.map(([key])=>[key,String(bank[key]??'').trim()])));
}
