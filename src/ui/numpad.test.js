import test from 'node:test';
import assert from 'node:assert/strict';
import {openNumpadGeneric,installNumpadBindings} from './numpad.js';

test('optional decimal quantity keypad shows unit and does not leak decimal mode into money inputs',()=>{
  const nodes=new Map();
  let decimalAfter='';
  const element=()=>({style:{},dataset:{},classList:{add(){},remove(){},toggle(){},contains(){return false;}},setAttribute(){},before(node){nodes.set(node.id,node);},after(node){nodes.set(node.id,node);}});
  for(const id of ['numpadDisplay','numpadOverlay','numpadBackspace','numpadDoneBtn','numpadCancelBtn','numpadError']) nodes.set(id,element());
  nodes.get('numpadBackspace').after=node=>{decimalAfter='numpadBackspace';nodes.set(node.id,node);};
  const keys=[...'0123456789'].map(d=>({...element(),dataset:{d}}));
  let paste;
  const documentRef={addEventListener(name,fn){if(name==='paste')paste=fn;},getElementById:id=>nodes.get(id),createElement:element,querySelectorAll:()=>keys};
  const env={documentRef,windowRef:{}};let saved;
  installNumpadBindings(env);
  openNumpadGeneric('12',value=>{saved=value;},{allowDecimal:true,suffix:' مترمربع'},env);
  assert.equal(decimalAfter,'numpadBackspace');
  nodes.get('numpadDecimal').onclick();keys[5].onclick();
  assert.equal(nodes.get('numpadDisplay').textContent,'۱۲٫۵ مترمربع');
  nodes.get('numpadDoneBtn').onclick();assert.equal(saved,'12.5');
  openNumpadGeneric('1000',()=>{},{suffix:' تومان'},env);
  assert.equal(nodes.get('numpadDecimal').hidden,true);
  nodes.get('numpadDecimal').onclick();
  assert.equal(nodes.get('numpadDisplay').textContent,'۱,۰۰۰ تومان');
  openNumpadGeneric('',value=>{saved=value;},{prefix:'IR',suffix:'',maxLen:4,group:false,strictNumericPaste:true,rejectOverflowPaste:true},env);
  const clip=text=>paste({clipboardData:{getData:()=>text},preventDefault(){}});
  clip('IR ۱۲-۳۴');
  assert.equal(nodes.get('numpadDisplay').textContent,'IR۱۲۳۴');
  clip('IR12345');
  assert.match(nodes.get('numpadError').textContent,/حد مجاز/);
  clip('شماره 1234');
  assert.match(nodes.get('numpadError').textContent,/فقط شماره/);
  nodes.get('numpadDoneBtn').onclick();
  assert.equal(saved,'1234');
  nodes.get('numpadDoneBtn').closest=()=>element();
  const values=[];
  openNumpadGeneric('12',number=>{values.push(number);},{
    estimateTitle:'اول',next:()=>openNumpadGeneric('20',number=>{values.push(number);},{estimateTitle:'دوم'},env)
  },env);
  nodes.get('estimateNext').onclick();
  assert.equal(nodes.get('estimateTitle').textContent,'دوم');
  assert.equal(nodes.get('estimateNext').hidden,true);
  nodes.get('numpadDoneBtn').onclick();
  assert.deepEqual(values,['12','20']);
});
