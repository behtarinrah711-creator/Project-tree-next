import test from 'node:test';
import assert from 'node:assert/strict';
import {Readable} from 'node:stream';
import {catalogRequest} from '../server/src/catalog.js';
import {directoryOf} from '../src/domain/wbs/catalogDirectory.js';
import {orderProduct} from '../src/domain/wbs/catalogProduct.js';
import {simpleDirectory,withSteel} from '../src/domain/wbs/steelItems.js';
import {combinedLines} from '../src/domain/wbs/purchaseCatalog.js';
import {branchCounts,recycle,visibleCatalog} from '../src/domain/wbs/catalogTrash.js';

const base=simpleDirectory(directoryOf(null,[])), rows=withSteel(base,[]);
const root='آهن‌آلات',profile=root+' / پروفیل';
const remove=(d,path)=>({kind:'category',remove:true,previous:path,version:d.version,...branchCounts(d,rows,path)});
const restore=(d,token)=>({kind:'restore',token,version:d.version});

test('restore only descendants removed together, preserve purchases',()=>{
  const box=rows.find(p=>p.id==='steel-box-2x2');
  const purchases=[12,4].map(quantity=>Object.freeze({...orderProduct(box),catalogId:box.id,quantity}));
  const before=structuredClone(purchases);
  const child=recycle(base,rows,remove(base,profile));
  const parent=recycle(child,rows,remove(child,root));
  assert.equal(visibleCatalog(parent,rows,true).products.length,0);
  assert.equal(parent.trash[0].count+child.trash[0].count,rows.length);
  assert.throws(()=>recycle(parent,rows,restore(parent,1)),/والد/);
  const partial=recycle(parent,rows,restore(parent,2));
  assert.deepEqual(visibleCatalog(partial,rows).products,visibleCatalog(child,rows).products);
  const all=recycle(partial,rows,restore(partial,1));
  assert.deepEqual(visibleCatalog(all,rows).products,rows);
  assert.deepEqual(purchases,before);
  assert.equal(combinedLines(purchases)[0].quantity,16);
});
test('refuse stale count or partial permissions',()=>{
  const action=remove(base,root);
  assert.throws(()=>recycle(base,rows.slice(1),action),{statusCode:409});
  assert.throws(()=>recycle(base,rows,action,p=>p!==rows[0]),{statusCode:403});
});
test('API protects removal and restore, hides bin from viewers',async()=>{
  let level='view',directory;
  const pool={connect:async()=>pool,release(){},async query(sql,args){
    if(sql.includes('project_memberships'))return {rows:[{owner_account_id:'owner',permissions:{modules:{'project-settings':level}}}]};
    if(sql.includes('FROM app_snapshots'))return {rows:[{directory}]};
    if(sql.includes('INSERT INTO app_snapshots'))directory=JSON.parse(args[1]).directory;
    return {rows:[]};
  }};
  async function send(input){
    const req=Readable.from(input?[Buffer.from(JSON.stringify(input))]:[]);req.method=input?'POST':'GET';
    const res={writeHead(status){this.status=status;},end(raw){this.value=JSON.parse(raw);}};
    await catalogRequest(pool,req,res,'user','p',p=>p.modules,new URL('https://example.org/?'+'directory=1'));
    return res;
  }
  assert.equal((await send(remove(base,root))).status,403);
  level='full';
  assert.equal((await send(remove(base,root))).status,200);
  assert.equal((await send()).value.directory.trash[0].count,rows.length);
  level='view';
  const hidden=(await send()).value;
  assert.equal(hidden.directory.trash,undefined);
  assert.equal(hidden.products.length,0);
  assert.equal(hidden.directory.categories.length,0);
  level='edit';
  assert.equal((await send(restore(directory,1))).status,403);
  level='full';
  assert.equal((await send(restore(directory,1))).status,200);
  assert.equal((await send()).value.products.length,rows.length);
});
