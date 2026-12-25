// Documents can carry outdated assignments. Always resolve the live main contract.
export function canManageContractFinance(project,contractId,{owner,contactId,writable}){
  if(!writable)return false;
  if(owner===true)return true;
  if(!contractId || !contactId)return false;
  const contract=project.contracts?.find(c=>!c.trashed && String(c.id)===String(contractId));
  return Array.isArray(contract?.financeContactIds) &&
    contract.financeContactIds.some(id=>id!=null && String(id)===String(contactId));
}
