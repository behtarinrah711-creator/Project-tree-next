import test from 'node:test';
import assert from 'node:assert/strict';
import {nextProduct,suggestColor,validProduct,productKey,categoryTree,orderProduct} from '../src/domain/wbs/catalogProduct.js';
import {catalogRequest,catalogRights} from '../server/src/catalog.js';
import {Readable} from 'node:stream';

const product={name:'کلید دوپل',brand:'آریا',category:'برق / کلید',unit:'عدد',
  specification:'مدل ۲',factoryCode:'123',aliases:'دو پل',photo:'',colors:[{name:'سفید',photo:''}]};

test('next clears all per-product values and retains selections',()=>{
  assert.deepEqual(nextProduct(product),{unit:'عدد',brand:'آریا',category:'برق / کلید',colors:[]});
  assert.equal(validProduct(product),true);
  assert.equal(validProduct({...product,colors:[]}),true);
  assert.equal(validProduct({...product,colors:[...product.colors,{name:'سفيد',photo:''}]}),false);
  assert.equal(validProduct({...product,photo:'https://untrusted'}),false);
  assert.notEqual(productKey(product),productKey({...product,brand:'دیگر'}));
  assert.equal(categoryTree([product,product]).children[0].children.length,1);
  assert.match(orderProduct(product,'سفید').specification,/سفید/);
});

test('view and unrelated edits cannot grant catalog writes',()=>{
  const rights=catalogRights(false,{edit:true},{'project-settings':'view','planning:tree':'full'});
  assert.deepEqual(rights,{read:true,add:false,manage:false});
  assert.equal(catalogRights(false,{},{}).read,false);
  assert.deepEqual(catalogRights(false,{}, {'execution:shopping':'create'}),{read:true,add:true,manage:false});
});

test('server enforces membership, scope, revision, owner isolation and stable codes',async()=>{
  let owner='A',level='full',active=true,record;
  const pool={connect:async()=>pool,release(){},async query(sql,args){
    if(sql.includes('project_memberships'))return {rows:active?[{owner_account_id:owner,permissions:{modules:{'project-settings':level}}}]:[]};
    if(sql.includes('INSERT INTO app_snapshots'))record={...JSON.parse(args[2]),owner:args[0]};
    if(sql.includes('FROM app_snapshots'))return {rows:record?.owner===args[0]?[{...record,item:record.summary}]:[]};
    return {rows:[]};
  }};
  async function send(item,id,project='p'){
    const req=Readable.from(item?[Buffer.from(JSON.stringify(item))]:[]);
    req.method=item?'POST':'GET';
    const res={writeHead(status){this.status=status;},end(raw){this.value=JSON.parse(raw);}};
    await catalogRequest(pool,req,res,'A',project,p=>p.modules,new URL('https://example.org/'+(id?'?id='+id:'')));
    return res;
  }
  const created=(await send(product)).value;
  assert.ok(created.code.startsWith('K-'));
  assert.equal((await send(null,null,'other')).value[0].id,created.id);
  assert.equal((await send(product)).status,409);
  const updated=await send({...product,version:1,name:'جدید'},created.id);
  assert.equal(updated.value.code,created.code);
  assert.equal((await send({...product,version:1},created.id)).status,409);
  owner='B';level='view';
  assert.deepEqual((await send()).value,[]);
  assert.equal((await send(product)).status,403);
  level='none';assert.equal((await send()).status,403);
  active=false;assert.equal((await send()).status,403);
});

test('file name and center sample provide an editable color hint',()=>{
  assert.deepEqual(suggestColor('کلید-black.webp',[245,245,245,255]),{value:'مشکی',conflict:true});
  assert.equal(suggestColor('photo.jpg',[10,10,10,255]).value,'مشکی');
  assert.equal(suggestColor('photo.jpg',[0,0,0,0]).value,'');
});
