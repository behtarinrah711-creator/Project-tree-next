import {assistantProjectIdentity,readAssistantProjectMembership} from '../src/auth.js';
import {canAccessFiles} from '../src/fileUploads.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import {bearerToken, constantTimeEqual, hashToken} from '../src/auth.js';

test('extracts a bearer token', () => {
  assert.equal(bearerToken({headers:{authorization:'Bearer abc123'}}), 'abc123');
  assert.equal(bearerToken({headers:{}}), null);
});

test('token hashing is deterministic and secret-dependent', () => {
  assert.equal(hashToken('token', 'secret'), hashToken('token', 'secret'));
  assert.notEqual(hashToken('token', 'secret'), hashToken('token', 'different'));
});

test('constant-time comparison keeps value semantics', () => {
  assert.equal(constantTimeEqual('123456', '123456'), true);
  assert.equal(constantTimeEqual('123456', '123457'), false);
  assert.equal(constantTimeEqual('1', 'longer'), false);
});

test('assistant project credentials reuse member levels and cannot grant ownership',async()=>{
  const token='saosa_assistant_'+'a'.repeat(64);
  const identity=assistantProjectIdentity({headers:{authorization:'Bearer '+token}},'olive');
  const db={async query(sql,params){
    assert.match(sql,/enabled AND expires_at>now/);
    return {rows:params[0]==='olive'?[{permissions:{contracts:'full',people:'view'}}]:[]};
  }};
  const grant=await readAssistantProjectMembership(db,'olive',identity,'test');
  const row={...grant,owner_account_id:'owner',payload:{}};
  assert.equal(canAccessFiles(row,identity.id,true,'contracts'),true);
  assert.equal(canAccessFiles(row,identity.id,true,'people'),false);
  assert.equal(canAccessFiles(row,identity.id,false,'people'),true);
  assert.equal(canAccessFiles(row,identity.id,true,'accounting'),false);
  assert.equal(await readAssistantProjectMembership(db,'other',identity,'test'),null);
});
