import {refreshOpenContractProgress} from './contractProgressView.js';
import {fileToken} from '../files/fileApi.js';
import {contractRepository} from '../../data/contractRepository.js';
import {projectRepository} from '../../data/projectRepository.js';

export function ownerDocumentEditor(projectId){
  const access=window.KarhaSaosaWorkspaceAccess?.[projectId];
  return !access || access.role==='owner' || access.isOwner===true;
}

export async function saveContractHandoff(projectId,contract,action,options={}){
  const addendum=!!contract.parentContractId,statement=!!contract.statementType;
  const field=statement?'contractStatusReports':addendum?'contractAddenda':'contracts';
  const response=await fetch('/api/v1/projects/'+encodeURIComponent(projectId)+(statement?'/statements/':addendum?'/addenda/':'/contracts/')+encodeURIComponent(contract.id)+'/handoff',{
    method:'POST',headers:{authorization:'Bearer '+fileToken(),'content-type':'application/json'},
    body:JSON.stringify({...options,action,version:contract.handoffVersion||0,updatedAt:contract.updatedAt||0}),
  });
  const result=await response.json().catch(()=>({}));
  if(action==='payment_sources' && response.ok && result.sources)return result.sources;
  if(!response.ok || !result.contract)throw new Error(result.message || 'ثبت تغییرات انجام نشد؛ دوباره تلاش کنید');
  if(addendum || statement){
    projectRepository.updateProject(projectId,project=>{
      const rows=project[field]||[];
      const found=rows.some(row=>row.id===result.contract.id);
      return {...project,[field]:found?rows.map(row=>row.id===result.contract.id?result.contract:row):[...rows,result.contract]};
    });
  }else contractRepository.save(projectId,result.contract);
  const live=window.KarhaLegacy?.getProject?.(projectId),stored=projectRepository.find(projectId);
  if(live && stored){
    live[field]=stored[field];
  }
  if(stored)refreshOpenContractProgress(window.document,stored,result.contract);
  window.dispatchEvent(new CustomEvent('karha:contract-handoff',{detail:{projectId,contractId:contract.id}}));
  return result.contract;
}
