import {projectRepository} from '../../data/projectRepository.js';
import {isAddendumVisibleInFinance,isContractInFinance} from '../../domain/contractHandoff.js';
import {contractSearchInput,normalizeContractSearch,renderContractCard} from '../contracts/contractsModule.js';
export function renderAccountingContracts(body,projectId,query=''){
  const project=projectRepository.find(projectId);body.replaceChildren();
  const contracts=new Map((project?.contracts||[]).filter(c=>!c.trashed && isContractInFinance(c)).map(c=>[String(c.id),c]));
  for(const addendum of (project?.contractAddenda||[]).filter(isAddendumVisibleInFinance)){
    const id=String(addendum.parentContractId);
    const parent=addendum.accountingPackage.contract.parentDocument;
    if(!contracts.has(id) && parent)contracts.set(id,{...parent,id:addendum.parentContractId});
  }
  const list=document.createElement('div');list.className='contract-list';
  const empty=document.createElement('p');empty.className='contract-empty';
  empty.textContent=contracts.size?'قراردادی با این جست‌وجو یافت نشد.':'هنوز قراردادی به واحد مالی ارسال نشده است.';
  const rows=Array.from(contracts.values(),contract=>renderContractCard(project,contract,{
    finance:true,onChanged:()=>renderAccountingContracts(body,projectId,query),
  }));
  const applyFilters=()=>{
    const key=normalizeContractSearch(query);
    const matches=rows.filter(row=>row.dataset.searchText.includes(key));
    list.replaceChildren(...(matches.length?matches:[empty]));
  };
  body.append(contractSearchInput(query,value=>{query=value;applyFilters();}),list);
  applyFilters();
}
