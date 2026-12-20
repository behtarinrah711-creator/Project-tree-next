import test from 'node:test';
import assert from 'node:assert/strict';
import {Readable} from 'node:stream';
import {directoryOf,changeDirectory,under} from '../src/domain/wbs/catalogDirectory.js';
import {catalogRequest} from '../server/src/catalog.js';

const row={id:'a',code:'K-A',origin:'p',version:2,name:'کلید',unit:'عدد',category:'برق / کلید / دوپل',brand:'آریا'};
const change=(kind,name,previous='',parent='')=>({kind,name,previous,parent,version:0});

test('independent brands and categories are selectable with zero products',()=>{
  const brand={...change('brand','آریا'),english:'Aria',website:'https://example.org'};
  const a=changeDirectory(null,[],brand);
  const b=changeDirectory(a.directory,[],{...change('category','برق'),version:1});
  assert.equal(b.directory.brands[0].english,'Aria');
  assert.deepEqual(b.directory.categories,['برق']);
  assert.throws(()=>changeDirectory(a.directory,[],brand),{statusCode:409});
  assert.throws(()=>changeDirectory(null,[],{...brand,website:'javascript:alert(1)'}));
  assert.throws(()=>changeDirectory(null,[],{...brand,logo:'x'}));
});

test('move entire subtree and preserve product ID, code and unaffected categories',()=>{
  const products=[row,{...row,id:'b',category:'ساختمان',name:'مصالح'}];
  const result=changeDirectory(null,products,change('category','کلیدها','برق / کلید','ساختمان'));
  assert.deepEqual(result.changed,[{...row,category:'ساختمان / کلیدها / دوپل',version:3}]);
  assert.ok(result.directory.categories.includes('برق'));
  assert.ok(under(result.rows[0].category,'ساختمان'));
  assert.equal(under('ساختمان۲','ساختمان'),false);
  assert.throws(()=>changeDirectory(null,products,change('category','برق','برق',row.category)));
  assert.throws(()=>changeDirectory(null,products,change('category','کليد','','برق')));
});

test('renaming a brand updates products and blocks collisions',()=>{
  const renamed=changeDirectory(null,[row],change('brand','نام جدید',row.brand));
  assert.equal(renamed.changed[0].brand,'نام جدید');
  assert.equal(renamed.changed[0].code,row.code);
  assert.throws(()=>changeDirectory(null,[row],change('brand','آريا')));
  assert.deepEqual(directoryOf(null,[row]).categories,['برق','برق / کلید',row.category]);
});

test('directory endpoint checks membership and settings independently of shopping',async()=>{
  let level='view',shopping='full',stored,owner='owner';
  const pool={connect:async()=>pool,release(){},async query(sql,args){
    if(sql.includes('project_memberships'))return {rows:[{owner_account_id:owner,permissions:{modules:{
      'project-settings':level,'execution:shopping':shopping,
    }}}]};
    if(sql.includes('INSERT INTO app_snapshots'))stored=JSON.parse(args[1]).directory;
    if(sql.includes('FROM app_snapshots'))return {rows:[{item:row,summary:row},{directory:stored}]};
    return {rows:[]};
  }};
  async function send(item){
    const req=Readable.from(item?[Buffer.from(JSON.stringify(item))]:[]);
    req.method=item?'POST':'GET';
    const res={writeHead(status){this.status=status;},end(raw){this.value=JSON.parse(raw);}};
    await catalogRequest(pool,req,res,'user','other',p=>p.modules,new URL('https://example.org/?directory=1'));
    return res;
  }
  assert.equal((await send()).status,200);
  assert.equal((await send(change('brand','جدید'))).status,403);
  level='none';shopping='none';assert.equal((await send()).status,403);
  level='full';
  assert.equal((await send(change('brand','جایگزین',row.brand))).status,403);
  assert.equal((await send(change('brand','جدید'))).status,200);
  assert.ok((await send()).value.directory.brands.some(b=>b.name==='جدید'));
});
