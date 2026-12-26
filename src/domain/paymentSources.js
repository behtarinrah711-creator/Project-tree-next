import {financeDefinitions,financeActive,maskFinancialIdentifier} from './financialSettings.js';

// Return only display labels and links, never bank credentials or card fingerprints.
export function paymentSources(raw,contacts=[]){
  const data=financeDefinitions(raw);
  const accounts=data.accounts.filter(financeActive).map(a=>({
    id:a.id,kind:a.kind,name:[a.title,maskFinancialIdentifier(a.accountNumber||a.iban)].filter(Boolean).join(' ')
  }));
  const banks=new Set(accounts.filter(a=>a.kind==='bank').map(a=>a.id));
  const cards=data.cards.filter(c=>financeActive(c)&&banks.has(c.accountId)).map(c=>({
    id:c.id,accountId:c.accountId,name:(c.title||'کارت')+' '+maskFinancialIdentifier(c.last4)
  }));
  const people=new Map(contacts.filter(c=>!c.trashed).map(c=>[String(c.id),c]));
  const custodians=[];
  for(const entry of data.custodians.filter(financeActive)){
    const c=people.get(entry.contactId);
    if(!c)continue;
    const accountIds=accounts.filter(a=>entry.accountIds?.includes(a.id)).map(a=>a.id);
    const cardIds=cards.filter(a=>entry.cardIds?.includes(a.id)).map(a=>a.id);
    if(accountIds.length||cardIds.length)custodians.push({id:entry.id,accountIds,cardIds,
      name:[c.firstName,c.lastName].filter(Boolean).join(' ')||c.name||'تنخواه‌دار'});
  }
  return {accounts,cards,custodians};
}

export const sourceKeys=['accounts','cards','custodians'];
export function sourceOptions(data,chosen={}){
  const {accounts,cards,custodians}=data;
  const person=custodians.find(p=>p.id===chosen.custodians);
  const selected=cards.find(c=>c.id===chosen.cards);
  const matchesCard=c=>(!chosen.accounts||chosen.accounts===c.accountId)&&(!person||person.cardIds.includes(c.id));
  const availableCards=cards.filter(matchesCard);
  return {
    accounts:accounts.filter(a=>selected?a.id===selected.accountId:
      !person||person.accountIds.includes(a.id)||(!chosen.cards&&cards.some(c=>c.accountId===a.id&&person.cardIds.includes(c.id)))),
    cards:availableCards,
    custodians:custodians.filter(p=>selected?p.cardIds.includes(selected.id):
      !chosen.accounts||p.accountIds.includes(chosen.accounts)||(!chosen.cards&&cards.some(c=>c.accountId===chosen.accounts&&p.cardIds.includes(c.id)))),
    direct:!person||person.accountIds.includes(chosen.accounts)
  };
}

export function resolveSource(data,manual){
  const chosen={...manual};
  for(let i=0;i<3;i++){
    const options=sourceOptions(data,chosen);
    const key=sourceKeys.find(k=>(k==='accounts'||chosen.accounts)&&!chosen[k]&&options[k].length===1);
    if(!key)break;
    chosen[key]=options[key][0].id;
  }
  return chosen;
}

export function sourceSnapshot(data,value){
  if(!value||typeof value!=='object')return null;
  const account=data.accounts.find(a=>a.id===value.accounts);
  const card=data.cards.find(c=>c.id===value.cards);
  const person=data.custodians.find(p=>p.id===value.custodians);
  if(!account||(value.cards&&(!card||card.accountId!==account.id))||
    (value.custodians&&(!person||!(card?person.cardIds.includes(card.id):person.accountIds.includes(account.id)))))return null;
  return {accountId:account.id,cardId:card?.id||null,custodianId:person?.id||null,
    label:[account.name,card?.name,person?.name].filter(Boolean).join(' · ')};
}
