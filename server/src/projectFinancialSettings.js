import {createHmac,randomUUID} from 'node:crypto';
import {authenticate} from './auth.js';
import {readJson,sendJson} from './http.js';
import {IRAN_BANKS,FINANCE_GROUPS,bankDigits,normalizeSheba,validSheba,validCard,bankFromSheba,bankFromCard,financeDefinitions} from '../../src/domain/financialSettings.js';

const fail=(message,statusCode=400)=>{throw Object.assign(new Error(message),{statusCode});};
const trim=(value,max=100)=>String(value??'').trim().slice(0,max);
const otherBank='other';
const knownBanks=new Set(IRAN_BANKS.map(bank=>bank.id));

export function changeFinancialSettings(current,input,contacts=[],{now=Date.now(),createId=randomUUID,cardKey}={}){
  const {group,action,id}=input||{};
  if(!FINANCE_GROUPS.includes(group)||!['save','activate','deactivate','delete','restore'].includes(action))fail('invalid_financial_action');
  const data=structuredClone(financeDefinitions(current));
  const records=data[group];
  const old=records.find(item=>item.id===id);
  const lookup=(key,value)=>data[key].find(item=>item.id===value&&!item.deletedAt);
  const contact=id=>contacts.some(item=>!item.trashed&&String(item.id)===String(id));
  if(action!=='save'||id){
    if(!old)fail('financial_record_not_found',404);
    if(action==='restore'?!old.deletedAt:!!old.deletedAt)fail('invalid_financial_action',409);
  }
  if(action==='delete'){
    if(group==='accounts'&&(data.cards.some(item=>!item.deletedAt&&item.accountId===id)||
        data.custodians.some(item=>!item.deletedAt&&item.accountIds.includes(id))))fail('financial_account_in_use',409);
    if(group==='cards'&&data.custodians.some(item=>!item.deletedAt&&item.cardIds.includes(id)))fail('financial_card_in_use',409);
    old.deletedAt=now;
    return data;
  }
  if(action==='activate'||action==='deactivate'){
    if(action==='activate'&&group==='custodians'&&!contact(old.contactId))fail('invalid_financial_contact',409);
    if(action==='activate'&&group==='cards'&&lookup('accounts',old.accountId)?.active!==true)fail('financial_parent_inactive',409);
    old.active=action==='activate';
    return data;
  }
  const v=action==='restore'?old:input.record||{};
  let next;
  if(group==='accounts'){
    const title=trim(v.title);
    if(!title||!['bank','cash'].includes(v.kind)||!['company','employer','personal'].includes(v.ownerType))fail('invalid_financial_account');
    const ownerId=trim(v.ownerId);
    const ownerName=trim(v.ownerName);
    if((v.ownerType==='personal'||(v.ownerType==='employer'&&ownerId))&&!contact(ownerId))fail('invalid_financial_contact');
    if(v.ownerType==='company'&&!ownerName)fail('invalid_financial_account');
    const accountNumber=v.kind==='bank'?bankDigits(v.accountNumber):'';
    const iban=v.kind==='bank'?normalizeSheba(v.iban):'';
    if(accountNumber&&!/^\d{1,32}$/.test(accountNumber))fail('invalid_account_number');
    if(iban&&!validSheba(iban))fail('invalid_iban');
    if(v.kind==='bank'&&!accountNumber&&!iban)fail('financial_identifier_required');
    const detected=bankFromSheba(iban);
    const requested=v.kind==='bank'?trim(v.bankId):'';
    if(detected&&requested&&requested!==detected.id)fail('financial_bank_mismatch');
    const bankId=detected?.id||requested;
    const bankName=bankId===otherBank?trim(v.bankName):'';
    if(v.kind==='bank'&&!knownBanks.has(bankId)&&!(bankId===otherBank&&bankName))fail('financial_bank_required');
    if(old&&(old.kind!==v.kind||data.cards.some(c=>!c.deletedAt&&c.accountId===old.id&&c.issuerBankId&&bankId!==otherBank&&bankId!==c.issuerBankId)))fail('financial_account_in_use',409);
    if(records.some(item=>item.id!==id&&!item.deletedAt&&((iban&&iban===item.iban)||(accountNumber&&bankId===item.bankId&&bankName===item.bankName&&accountNumber===item.accountNumber))))fail('duplicate_financial_record',409);
    next={title,kind:v.kind,ownerType:v.ownerType,ownerId:v.ownerType==='company'?'':ownerId,ownerName:v.ownerType==='company'?ownerName:'',bankId,bankName,accountNumber,iban};
  }else if(group==='cards'){
    const account=lookup('accounts',trim(v.accountId));
    if(!account||account.kind!=='bank'||(!old&&account.active!==true))fail('invalid_financial_account');
    const holderId=trim(v.holderId);
    if(holderId&&!contact(holderId))fail('invalid_financial_contact');
    if(old&&old.accountId!==account.id)fail('invalid_financial_account',409);
    const number=old?'':bankDigits(v.number);
    if(!old&&(!validCard(number)||!cardKey))fail('invalid_card_number');
    const issuerBankId=old?.issuerBankId||bankFromCard(number)?.id||'';
    if(issuerBankId&&account.bankId!==otherBank&&issuerBankId!==account.bankId)fail('financial_bank_mismatch');
    const fingerprint=old?.fingerprint||createHmac('sha256',cardKey).update('saosa-finance-card:'+number).digest('hex');
    if(records.some(item=>item.id!==id&&!item.deletedAt&&item.fingerprint===fingerprint))fail('duplicate_financial_record',409);
    next={title:trim(v.title),last4:old?.last4||number.slice(-4),fingerprint,issuerBankId,accountId:account.id,holderId};
  }else{
    const contactId=trim(v.contactId);
    if(!contact(contactId))fail('invalid_financial_contact');
    if(records.some(item=>item.id!==id&&!item.deletedAt&&item.contactId===contactId))fail('duplicate_financial_record',409);
    const refs=(value,key)=>{
      if(!Array.isArray(value)||value.length>120)fail('invalid_financial_reference');
      const ids=[...new Set(value.map(item=>trim(item)))];
      if(ids.some(ref=>!lookup(key,ref)))fail('invalid_financial_reference');
      return ids;
    };
    next={contactId,accountIds:refs(v.accountIds,'accounts'),cardIds:refs(v.cardIds,'cards')};
  }
  if(!old&&records.length>=250)fail('financial_limit',409);
  next={...next,id:old?.id||createId(),active:old?.active??true};
  if(old)records[records.indexOf(old)]=next;
  else records.push(next);
  return data;
}

export function createProjectFinancialSettingsHandler({pool,sessionSecret}){
  return async(request,response,url)=>{
    const path=/^\/api\/v1\/projects\/([^/]+)\/financial-settings$/.exec(url.pathname);
    if(!path||!['GET','POST'].includes(request.method))return false;
    const projectId=decodeURIComponent(path[1]);
    const actor=await authenticate(request,pool,sessionSecret);
    if(!actor){sendJson(response,401,{error:'authentication_required'});return true;}
    const write=request.method==='POST';
    const client=write?await pool.connect():pool;
    try{
      if(write)await client.query('BEGIN');
      // Sensitive setup is intentionally not part of member workspace snapshots.
      const project=await client.query('SELECT payload FROM projects WHERE id=$1 AND owner_account_id=$2'+(write?' FOR UPDATE':''),[projectId,actor]);
      if(!project.rows[0]){
        if(write)await client.query('ROLLBACK');
        sendJson(response,403,{error:'forbidden_project_financial_settings'});
        return true;
      }
      const current=await client.query('SELECT payload FROM project_financial_settings WHERE project_id=$1',[projectId]);
      let data=financeDefinitions(current.rows[0]?.payload);
      if(write){
        data=changeFinancialSettings(data,await readJson(request,32*1024),project.rows[0].payload.contacts||[],{cardKey:sessionSecret});
        await client.query('INSERT INTO project_financial_settings(project_id,payload) VALUES ($1,$2::jsonb) ON CONFLICT(project_id) DO UPDATE SET payload=excluded.payload',[projectId,JSON.stringify(data)]);
        await client.query('COMMIT');
      }
      sendJson(response,200,{data:{...data,cards:data.cards.map(({fingerprint,...card})=>card)}});
    }catch(error){
      if(write)await client.query('ROLLBACK');
      throw error;
    }finally{
      if(write)client.release();
    }
    return true;
  };
}
