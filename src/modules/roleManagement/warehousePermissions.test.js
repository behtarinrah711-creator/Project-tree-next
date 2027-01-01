import test from 'node:test';
import assert from 'node:assert/strict';
import {warehouseKeys,warehouseLevel} from '../../domain/warehouse.js';
import {permissionGroups,normalizePermissions} from './roleManagementDomain.js';
import {warehouseVisible} from './permissionState.js';

test('warehouse group has independent tab and seven section levels',()=>{
  const group=permissionGroups().find(g=>g.id==='warehouse');
  assert.equal(group.modules.length,8);
  assert.deepEqual(group.modules.map(m=>m.id),warehouseKeys);
  const settings={warehouse:{enabled:true,managerId:'c'}};
  const permissions=normalizePermissions({warehouse:'view','warehouse:requests':'full','warehouse:stock':'edit'});
  assert.equal(warehouseLevel(settings,permissions,'warehouse:requests'),'view');
  assert.equal(warehouseLevel(settings,permissions,'warehouse:stock'),'view');
  assert.equal(warehouseLevel(settings,permissions,'warehouse:issues'),'none');
  permissions.warehouse='full';
  assert.equal(warehouseLevel(settings,permissions,'warehouse:stock'),'create');
  assert.equal(warehouseLevel(settings,permissions,'warehouse:requests'),'full');
  const windowRef={KarhaSaosaWorkspaceAccess:{p:{role:'member',permissions:{modules:permissions}}}};
  assert.equal(warehouseVisible({id:'p',settings},'warehouse:requests',windowRef),true);
  permissions.warehouse='none';
  assert.equal(warehouseVisible({id:'p',settings},'warehouse:requests',windowRef),false);
});
