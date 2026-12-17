import test from 'node:test';
import assert from 'node:assert/strict';
import {coverPhotos,loadCoverPhoto} from './reportCover.js';

const older={id:'a',mime:'image/jpeg',createdAt:10};
const newer={id:'b',hasThumbnail:true,createdAt:30};
const entries=coverPhotos([
  {day:'today',photos:[]},
  {day:'yesterday',photos:[older,newer,{trashed:true,mime:'image/jpeg'},{mime:'application/pdf'}]},
  {trashed:true,photos:[newer]},
],r=>r.day);
const image=(results=[true])=>({
  isConnected:true,
  set src(url){
    assert.match(url,/^blob:/);
    queueMicrotask(()=>results.shift()?this.onload():this.onerror());
  },
});
test('select by upload time across reports including mime-only files and legacy photos',()=>{
  assert.deepEqual(entries.map(row=>row.photo),[newer,older]);
  assert.equal(coverPhotos([{photos:['data:image/png;base64,abc','https://invalid.example/a.jpg']}],()=>1).length,1);
});
test('a valid thumbnail needs just one request',async()=>{
  const calls=[];
  const result=await loadCoverPhoto(entries,async(p,thumb)=>{calls.push([p.id,thumb]);return new Blob();},image());
  assert.equal(result.photo,newer);
  assert.deepEqual(calls,[['b',true]]);
});
test('retry original on thumbnail failure',async()=>{
  const calls=[];
  const result=await loadCoverPhoto(entries,async(p,thumb)=>{
    calls.push(thumb);
    if(thumb)throw Error('missing');
    return new Blob();
  },image());
  assert.equal(result.photo,newer);
  assert.deepEqual(calls,[true,false]);
});
test('unreadable thumbnail and original fall back to the older image and its date',async()=>{
  const result=await loadCoverPhoto(entries,async()=>new Blob(),image([false,false,true]));
  assert.equal(result.photo,older);
  assert.equal(result.day,'yesterday');
});
test('empty reports, failed downloads and detached cards leave no broken image',async()=>{
  let calls=0;
  const fail=async()=>{calls++;throw Error('missing')};
  assert.equal(await loadCoverPhoto([],fail,image()),null);
  assert.equal(await loadCoverPhoto(entries,fail,{isConnected:false}),null);
  assert.equal(calls,0);
  assert.equal(await loadCoverPhoto(entries,fail,image()),null);
  assert.equal(calls,3);
});
