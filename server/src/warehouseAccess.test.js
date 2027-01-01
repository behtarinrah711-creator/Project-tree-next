import test from 'node:test';
import assert from 'node:assert/strict';
import {canReadWarehouse,canSetWarehouse} from './warehouseAccess.js';

test('warehouse access is independent of shopping, assignment and restricted ownership',()=>{
  const settings={warehouse:{enabled:true,managerId:'c'}};
  const read=access=>canReadWarehouse(access,settings);
  const member=warehouse=>({role:'member',permissions:{edit:true,modules:{warehouse,'warehouse:requests':'view','execution:shopping':'full'}}});
  assert.equal(read(member('none')),false);
  assert.equal(read(member('view')),true);
  assert.equal(read({role:'owner',permissions:{adminAccess:true,modules:{}}}),false);
  assert.equal(read({role:'owner'}),true);
  assert.equal(read({role:'member',permissions:{modules:{warehouse:'full','warehouse:requests':'view'}}}),true);
});

test('warehouse must be enabled and request access is separately checked',()=>{
  const settings={warehouse:{enabled:true,managerId:'c'}};
  const modules={warehouse:'full','execution:shopping':'full'};
  const access={role:'member',contactId:'c',permissions:{edit:true,modules}};
  assert.equal(canReadWarehouse(access,settings),false);
  modules['warehouse:requests']='none';
  assert.equal(canReadWarehouse(access,settings),false);
  modules['warehouse:requests']='view';
  assert.equal(canReadWarehouse(access,settings),true);
  assert.equal(canReadWarehouse(access,{warehouse:{enabled:false}}),false);
  assert.equal(canReadWarehouse({role:'owner'},{}),false);
});

test('manager must be an active project contact and assignment cannot grant settings writes',()=>{
  const config={enabled:true,managerId:'c'};
  const contacts=[{id:'c'}];
  assert.equal(canSetWarehouse(true,{},config,contacts),true);
  assert.equal(canSetWarehouse(false,{modules:{warehouse:'full'}},config,contacts),false);
  assert.equal(canSetWarehouse(true,{adminAccess:true,modules:{'project-settings':'view'}},config,contacts),false);
  assert.equal(canSetWarehouse(true,{},config,[{id:'c',trashed:true}]),false);
  assert.equal(canSetWarehouse(true,{},config,[]),false);
  assert.equal(canSetWarehouse(true,{},{enabled:false,managerId:''},[]),true);
});
