import {canManageContractFinance} from '../../domain/contractFinanceAccess.js';
import {canWriteProjectModule} from '../roleManagement/permissionState.js';
import {currentExecutionActor} from '../wbs/executionActor.js';

export function canWriteContractFinance(project,contractId){
  const access=window.KarhaSaosaWorkspaceAccess?.[project.id];
  const permissions=access?.permissions||{};
  const scope=Object.hasOwn(permissions.modules||permissions,'accounting-contracts')?'accounting-contracts':'accounting';
  const actor=currentExecutionActor(project);
  return canManageContractFinance(project,contractId,{
    writable:canWriteProjectModule(project.id,scope),
    owner:access?.role==='owner'||access?.isOwner===true,
    contactId:actor.contactId,
  });
}
