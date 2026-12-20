import test from 'node:test';
import assert from 'node:assert/strict';
import {Readable} from 'node:stream';
import {catalogRequest} from '../server/src/catalog.js';
import {changeDirectory,directoryOf,availableUnits} from '../src/domain/wbs/catalogDirectory.js';
import {orderProduct,productKey,validProduct} from '../src/domain/wbs/catalogProduct.js';
import {compactPath,lookupKey,simpleDirectory,steelItems,withSteel} from '../src/domain/wbs/steelItems.js';
import {combinedLines} from '../src/domain/wbs/purchaseCatalog.js';

const base=simpleDirectory(directoryOf(null,[]));
const profile='آهن‌آلات / پروفیل';
test('two levels plus selectable products, including Persian search in both lists',()=>{
  assert.equal(base.categories.length,11);
  assert.ok(base.categories.every(p=>p.split(' / ').length<=2));
  assert.equal(new Set(steelItems.map(p=>p.id)).size,steelItems.length);
  assert.equal(new Set(steelItems.map(productKey)).size,steelItems.length);
  assert.ok(steelItems.every(validProduct));
  const box=steelItems.find(p=>p.name==='قوطی ۲×۲');
  assert.equal(box.category,profile);
  for(const term of ['قوطی ۲ در ۲','قوطی 2x2','قوطی ٢×٢','پروفیل دو در دو']){
    assert.ok(lookupKey(box.name+' '+box.aliases).includes(lookupKey(term)));
  }
  assert.ok(box.aliases.includes('قوطی ۲ در ۲'));
  const line=orderProduct(box);
  assert.equal(line.unit,'شاخه');
  assert.equal(line.conversions[0].factor,6);
  assert.equal(combinedLines([12,4].map(quantity=>({...line,catalogId:box.id,quantity})))[0].quantity,16);
  for(const group of ['ipe-18','rebar-14'])assert.equal(steelItems.find(p=>p.id==='steel-'+group).conversions[0].factor,12);
  assert.equal(steelItems.filter(p=>/^قوطی ۹×۹ (سبک|متوسط|سنگین)$/.test(p.name)).length,3);
  assert.throws(()=>changeDirectory(base,[],{kind:'category',parent:profile,name:'مربع',version:0}));
  assert.throws(()=>changeDirectory(base,[],{kind:'feature',parent:profile,name:'وزن',version:0}));
});
test('existing third-level product remains reachable, category moves persist and archived seeds stay hidden',()=>{
  const existing={...steelItems[0],starter:false,category:profile+' / قوطی مربع',colors:[{name:'سفید',photo:''}]};
  const d=simpleDirectory(directoryOf({steelVersion:1},[existing]));
  assert.equal(compactPath(existing.category),profile);
  const rows=withSteel(d,[existing]);
  assert.equal(rows.filter(p=>p.id===existing.id).length,1);
  assert.equal(rows[0].colors[0].name,'سفید');
  assert.throws(()=>changeDirectory(d,rows,{kind:'category',previous:profile,version:0,remove:true}));
  const moved=changeDirectory(d,rows,{kind:'category',previous:profile,parent:'آهن‌آلات',name:'پروفیل‌ها',version:0});
  assert.equal(moved.changed.length,1);
  const next=withSteel(moved.directory,moved.changed);
  assert.equal(next.find(p=>p.id==='steel-box-9x9').category,profile+'‌ها');
  assert.ok(!withSteel({...d,hiddenSteel:[existing.id]},[]).some(p=>p.id===existing.id));
});
test('unused units can be changed and in-use units are protected',()=>{
  const remove={kind:'unit',previous:'شاخه',remove:true,version:0};
  assert.throws(()=>changeDirectory(base,steelItems,remove));
  const result=changeDirectory(base,steelItems,{...remove,previous:'دستگاه',remove:false,name:'قرقره'});
  assert.ok(availableUnits(result.directory).includes('قرقره'));
  assert.ok(!availableUnits(result.directory).includes('دستگاه'));
});
test('directory API exposes ready items and persists archive only with full settings access',async()=>{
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
    await catalogRequest(pool,req,res,'user','p',p=>p.modules,new URL('https://example.org/?'+(input?'id=steel-box-2x2':'directory=1')));
    return res;
  }
  const exists=async()=>(await send()).value.products.some(p=>p.id==='steel-box-2x2');
  const archive={archive:true,version:0,directoryVersion:0};
  assert.ok(await exists());
  assert.equal((await send(archive)).status,403);
  level='edit';
  assert.equal((await send(archive)).status,403);
  level='full';
  assert.equal((await send(archive)).status,200);
  assert.equal(await exists(),false);
});

test('existing spaced steel root and seeded ZWNJ root share one visible profile branch',()=>{
  const existing=Array.from({length:8},(_,i)=>({id:'mine-'+i,name:'کالای '+i,unit:'عدد',category:'آهن آلات / پروفیل'}));
  const saved={categories:['آهن آلات','آهن آلات / پروفیل','آهن‌آلات',profile],simpleSteel:true};
  const directory=simpleDirectory(directoryOf(saved,existing));
  assert.deepEqual(directory.categories,['آهن‌آلات',profile]);
  const rows=withSteel(directory,existing);
  const visible=rows.filter(p=>compactPath(p.category)===profile);
  assert.equal(visible.length,8+steelItems.filter(p=>p.category===profile).length);
  assert.equal(visible.filter(p=>p.name==='قوطی ۲×۲').length,1);
  assert.ok(visible.every(p=>p.category===profile));
  assert.equal(existing[0].category,'آهن آلات / پروفیل');
  const moved=changeDirectory(directory,rows,{kind:'category',parent:'آهن‌آلات',previous:profile,name:'پروفیل ساختمانی',version:0});
  assert.equal(moved.changed.length,8);
  assert.equal(withSteel(moved.directory,moved.changed).length,visible.length);
  assert.equal(compactPath('آهن آلات / پروفيل / قوطی مربع'),profile);
  assert.equal(compactPath('سایر / پروفیل'),'سایر / پروفیل');
});

test('existing flats and punched sheet are listed in their own groups without overwriting history',()=>{
  const existing=['تسمه ۴','تسمه ۳','ورق پانچ دایره ای ابعاد ۲ در ۱','پروفیل قوطی ۲ در ۲','پروفیل سپری درب و پنجره ای']
    .map((name,i)=>({name,id:'saved-'+i,category:'آهن آلات / پروفیل',unit:i===3?'شاخه ۶ متری':'شاخه'}));
  const list=withSteel(base,existing);
  assert.deepEqual(list.slice(0,5).map(p=>p.category.split(' / ')[1]),['تسمه','تسمه','ورق','پروفیل','پروفیل']);
  assert.ok(!list.some(p=>['steel-flat-3','steel-flat-4','steel-box-2x2'].includes(p.id)));
  assert.equal(list.filter(p=>p.id.startsWith('saved-')).length,5);
  assert.equal(existing[0].category,'آهن آلات / پروفیل');
  for(const difference of [{brand:'الف'},{specification:'ضخامت ۲'},{unit:'شاخه'},{colors:[{name:'سفید'}]}]){
    assert.ok(withSteel(base,[{...existing[3],...difference}]).some(p=>p.id==='steel-box-2x2'));
  }
});
