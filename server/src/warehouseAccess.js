export function canReadWarehouse(access){
  if(access?.role==='owner' && !access.permissions?.adminAccess)return true;
  const permissions=access?.permissions;
  const modules=permissions?.modules || permissions;
  if(!modules)return false;
  if(Object.hasOwn(modules,'warehouse'))return ['view','create','full','edit'].includes(modules.warehouse);
  return !permissions.modules && (permissions.view===true || permissions.edit===true);
}
