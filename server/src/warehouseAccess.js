import {warehouseLevel,validWarehouseSettings} from '../../src/domain/warehouse.js';

export function canReadWarehouse(access,settings){
  if(!access || settings?.warehouse?.enabled!==true)return false;
  if(access.role==='owner' && !access.permissions?.adminAccess)return true;
  const permissions=access.permissions;
  const modules=permissions?.modules || permissions;
  if(!modules)return false;
  if(!permissions.modules && !Object.hasOwn(modules,'warehouse') && !Object.hasOwn(modules,'warehouse:requests'))
    return permissions.view===true || permissions.edit===true;
  return warehouseLevel(settings,modules,'warehouse:requests')!=='none';
}

export function canSetWarehouse(owner,permissions,value,contacts){
  const modules=permissions?.modules || permissions;
  return owner && (permissions?.adminAccess!==true || ['create','edit','full'].includes(modules['project-settings']))
    && validWarehouseSettings(value,contacts);
}
