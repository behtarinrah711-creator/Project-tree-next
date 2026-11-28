import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {hashToken} from '../src/auth.js';
import {route,sendJson} from '../src/http.js';
import {changeFinancialSettings,createProjectFinancialSettingsHandler} from '../src/projectFinancialSettings.js';
import {bankFromCard,bankFromSheba,normalizeSheba,validSheba,validCard} from '../../src/domain/financialSettings.js';

const contact={id:'ali',firstName:'علی'};
const options={now:123,createId:()=> 'new',cardKey:'test-only-key'};
const account={title:'کارگاه',kind:'bank',bankId:'017',ownerType:'company',ownerName:'شرکت نمونه',accountNumber:'۰۱۲۳'};
const card='6037990000000006';
const iban='IR730170000000000000000123';
function save(data,group,record,id,createId='new'){
  return changeFinancialSettings(data,{group,action:'save',record,id},[contact],{...options,createId:()=>createId});
}
function move(data,group,id,action){
  return changeFinancialSettings(data,{group,id,action},[contact],options);
}

test('check digits, mixed digit formats, issuer hints, and no guessed bank for invalid inputs',()=>{
  assert.equal(validCard('۶۰۳۷ ۹۹۰۰-۰۰۰۰ ۰۰۰۶'),true);
  assert.equal(validCard('6037990000000007'),false);
  assert.equal(bankFromCard(card)?.id,'017');
  assert.equal(bankFromCard('6037990000000007'),null);
  const bban='0170000000000000000123';
  const check=String(98n-BigInt(bban+'182700')%97n).padStart(2,'0');
  const valid='IR'+check+bban;
  assert.equal(normalizeSheba(valid.toLowerCase().replace('017',' ۰۱۷ ')),valid);
  assert.equal(validSheba(valid),true);
  assert.equal(bankFromSheba(valid)?.id,'017');
  assert.equal(validSheba(valid.slice(0,-1)+'4'),false);
  assert.equal(validSheba(iban),false);
});

test('supports multiple linked cards and custodians without retaining the full card number',()=>{
  let state=save({},'accounts',account,undefined,'acc');
  assert.equal(state.accounts[0].accountNumber,'0123');
  state=save(state,'cards',{accountId:'acc',number:card,holderId:'ali'},undefined,'card1');
  const second=Array.from({length:10},(_,i)=>'603799000000001'+i).find(validCard);
  state=save(state,'cards',{accountId:'acc',number:second},undefined,'card2');
  assert.equal(state.cards.length,2);
  assert.equal(state.cards[0].last4,'0006');
  assert.equal(Object.hasOwn(state.cards[0],'number'),false);
  assert.equal(JSON.stringify(state).includes(card),false);
  state=save(state,'custodians',{contactId:'ali',accountIds:['acc'],cardIds:['card1','card2']},undefined,'cust');
  assert.equal(state.custodians[0].cardIds.length,2);
  assert.throws(()=>save(state,'cards',{accountId:'acc',number:card}),/duplicate/);
  assert.throws(()=>save(state,'custodians',{contactId:'not-in-project',accountIds:[],cardIds:[]}),/invalid_financial_contact/);
  assert.throws(()=>save(state,'custodians',{contactId:'ali',accountIds:['another-project-id'],cardIds:[]},'cust'),/invalid_financial_reference/);
  assert.throws(()=>move(state,'accounts','acc','delete'),/financial_account_in_use/);
  assert.throws(()=>move(state,'cards','card1','delete'),/financial_card_in_use/);
  state=move(state,'accounts','acc','deactivate');
  assert.equal(state.accounts[0].active,false);
  assert.throws(()=>move(state,'cards','card1','activate'),/financial_parent_inactive/);
  state=move(state,'accounts','acc','activate');
  state=move(state,'custodians','cust','delete');
  state=move(state,'cards','card1','delete');
  assert.equal(state.cards[0].deletedAt,123);
  state=move(state,'cards','card1','restore');
  assert.equal(state.cards[0].deletedAt,undefined);
  state=move(state,'custodians','cust','restore');
  assert.equal(state.custodians[0].deletedAt,undefined);
});

test('financial settings HTTP route isolates projects and forbids both reads and writes to members',async()=>{
  const owners={'p1':'owner','p2':'other'};
  const saved={};
  const pool={
    async connect(){return this;},release(){},
    async query(sql,args){
      if(sql.includes('FROM sessions'))return {rows:[{account_id:args[0]===hashToken('owner','key')?'owner':'member'}]};
      if(sql.includes('FROM projects'))return {rows:owners[args[0]]===args[1]?[{payload:{contacts:[contact]}}]:[]};
      if(sql.includes('SELECT payload FROM project_financial_settings'))return {rows:saved[args[0]]?[{payload:saved[args[0]]}]:[]};
      if(sql.includes('INSERT INTO project_financial_settings'))saved[args[0]]=JSON.parse(args[1]);
      return {rows:[]};
    },
  };
  const handle=createProjectFinancialSettingsHandler({pool,sessionSecret:'key'});
  const server=createServer(async(req,res)=>{
    try{if(!await handle(req,res,route(req)))sendJson(res,404,{});}
    catch(err){sendJson(res,err.statusCode||500,{error:err.message});}
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  try{
    const send=(project,token,body)=>fetch('http://127.0.0.1:'+server.address().port+'/api/v1/projects/'+project+'/financial-settings',{
      method:body?'POST':'GET',headers:token?{authorization:'Bearer '+token}:{},...(body?{body:JSON.stringify(body)}:{}),
    });
    const mutation={group:'accounts',action:'save',record:account};
    assert.equal((await send('p1')).status,401);
    assert.equal((await send('p1','member')).status,403);
    assert.equal((await send('p1','member',mutation)).status,403);
    assert.equal((await send('p2','owner',mutation)).status,403);
    const posted=await send('p1','owner',mutation);
    assert.equal(posted.status,200);
    const {data}=await posted.json();
    const cards=await send('p1','owner',{group:'cards',action:'save',record:{number:card,accountId:data.accounts[0].id}});
    assert.equal(cards.status,200);
    const result=(await cards.json()).data.cards[0];
    assert.equal(result.last4,'0006');
    assert.equal(Object.hasOwn(result,'fingerprint'),false);
    assert.equal(saved.p2,undefined);
    assert.equal((await send('p1','owner')).headers.get('cache-control'),'no-store');
  }finally{await new Promise(resolve=>server.close(resolve));}
});

test('bank accounts accept empty account number and IBAN without relaxing validation',()=>{
  const unknown={...account,accountNumber:'',iban:''};
  const state=save({},'accounts',unknown);
  assert.equal(state.accounts[0].bankId,'017');
  assert.equal(state.accounts[0].accountNumber,'');
  assert.equal(state.accounts[0].iban,'');
  assert.throws(()=>save({},'accounts',{...unknown,bankId:''}),/financial_bank_required/);
  assert.throws(()=>save({},'accounts',{...unknown,accountNumber:'abc'}),/invalid_account_number/);
  assert.throws(()=>save({},'accounts',{...unknown,iban:'IR000170000000000000000123'}),/invalid_iban/);
});
