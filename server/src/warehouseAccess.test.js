import test from 'node:test';
import assert from 'node:assert/strict';
import {canReadWarehouse} from './warehouseAccess.js';

test('warehouse access is independent of shopping, assignment and restricted ownership',()=>{
  const member=warehouse=>({role:'member',permissions:{edit:true,modules:{warehouse,'execution:shopping':'full'}}});
  assert.equal(canReadWarehouse(member('none')),false);
  assert.equal(canReadWarehouse(member('view')),true);
  assert.equal(canReadWarehouse({role:'owner',permissions:{adminAccess:true,modules:{}}}),false);
  assert.equal(canReadWarehouse({role:'owner'}),true);
  assert.equal(canReadWarehouse({role:'member',permissions:{modules:{warehouse:'full'}}}),true);
});
