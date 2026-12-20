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

import {defaultDirectory,template,steelPaths} from '../src/domain/wbs/catalogSteel.js';
import {categoryTree} from '../src/domain/wbs/catalogProduct.js';

test('steel defaults seed once, respect three levels and move only siblings',()=>{
  const base=defaultDirectory(directoryOf(null,[]));
  assert.ok(steelPaths.every(p=>p.split(' / ').length<=3));
  assert.ok(steelPaths.includes('آهن‌آلات / تسمه / نوردی'));
  for(const [group,length] of [['پروفیل','6'],['میلگرد','12'],['تیرآهن','12']]){
    assert.equal(template('آهن‌آلات / '+group).find(f=>f.name==='طول شاخه').value,length);
  }
  assert.ok(!template('آهن‌آلات / میلگرد / کلاف ساده').some(f=>f.name==='طول شاخه'));
  const box='آهن‌آلات / پروفیل / قوطی مربع';
  assert.throws(()=>changeDirectory(base,[],change('category','۹۰','',box)));
  assert.throws(()=>changeDirectory(base,[],change('category','تسمه','آهن‌آلات / تسمه','آهن‌آلات / پروفیل')));
  const result=changeDirectory(base,[],{kind:'reorder',previous:box,target:'آهن‌آلات / پروفیل / قوطی مستطیل',version:0});
  assert.equal(categoryTree(result.directory.categories.map(category=>({category}))).children[0].children[0].children[1].id,box);
  const removed=changeDirectory(base,[],{kind:'category',remove:true,previous:'آهن‌آلات / پروفیل',version:0});
  assert.ok(!defaultDirectory(removed.directory).categories.includes(box));
  assert.ok(defaultDirectory(removed.directory).categories.includes('آهن‌آلات / تسمه'));
});
test('used brands and categories are protected including descendants',()=>{
  for(const [kind,previous] of [['brand',row.brand],['category','برق'],['category',row.category]]){
    const remove={kind,previous,version:0,remove:true};
    const stored=directoryOf(null,[row]);
    assert.throws(()=>changeDirectory(stored,[row],remove),{statusCode:409});
    assert.equal(changeDirectory(stored,[],remove).directory.version,1);
  }
});
test('unit and feature dictionaries validate duplicate and parent',()=>{
  const base=directoryOf(null,[row]);
  assert.throws(()=>changeDirectory(base,[],change('unit','عدد')));
  const d=changeDirectory(base,[],change('unit','قرقره')).directory;
  assert.throws(()=>changeDirectory(d,[],{...change('unit','قرقره'),version:1}));
  const feature={...change('feature','طول کابل','','برق'),version:1,unit:'متر',variant:true};
  assert.equal(changeDirectory(d,[],feature).directory.features[0].category,'برق');
  assert.throws(()=>changeDirectory(d,[],{...feature,parent:'ناموجود'}));
});
test('archive and dictionary deletion require full settings and archive checks origin and revision',async()=>{
  let level='view',archived=false;
  const pool={connect:async()=>pool,release(){},async query(sql){
    if(sql.includes('project_memberships'))return {rows:[{owner_account_id:'owner',permissions:{modules:{
      'project-settings':level,'execution:shopping':'full'
    }}}]};
    if(sql.includes('FROM app_snapshots'))return {rows:[{item:row},{directory:{version:0,brands:[{name:'خالی'}]}}]};
    if(sql.includes('UPDATE app_snapshots'))archived=true;
    return {rows:[]};
  }};
  async function send(input,project='p'){
    const req=Readable.from([Buffer.from(JSON.stringify(input))]);req.method='POST';
    const res={writeHead(status){this.status=status;},end(){}};
    await catalogRequest(pool,req,res,'user',project,p=>p.modules,new URL('https://example.org/?'+(input.archive?'id=a':'directory=1')));
    return res.status;
  }
  const archive={archive:true,version:2,directoryVersion:0};
  const remove={remove:true,kind:'brand',previous:'خالی',version:0};
  for(level of ['view','create','edit']){
    assert.equal(await send(archive),403);
    assert.equal(await send(remove),403);
  }
  level='full';
  assert.equal(await send(archive,'other'),403);
  assert.equal(await send({...archive,version:1}),409);
  assert.equal(archived,false);
  assert.equal(await send(archive),200);
  assert.equal(archived,true);
  assert.equal(await send(remove),200);
});
