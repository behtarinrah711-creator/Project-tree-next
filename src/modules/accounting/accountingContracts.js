import {financeCategory} from '../../domain/contractLifecycle.js';
import {statementsFor} from '../../domain/contractStatements.js';
import {projectRepository} from '../../data/projectRepository.js';
import {isAddendumVisibleInFinance,isContractInFinance} from '../../domain/contractHandoff.js';
import {contractSearchInput,normalizeContractSearch,renderContractCard} from '../contracts/contractsModule.js';
export function renderAccountingContracts(body,projectId,query='',status=''){
  const project=projectRepository.find(projectId);body.replaceChildren();
  const contracts=new Map((project?.contracts||[]).filter(c=>!c.trashed && (isContractInFinance(c) || (c.accountingStatus==='rejected' && c.accountingPackage?.contract))).map(c=>[String(c.id),c]));
  for(const addendum of (project?.contractAddenda||[]).filter(isAddendumVisibleInFinance)){
    const id=String(addendum.parentContractId);
    const parent=addendum.accountingPackage.contract.parentDocument;
    if(!contracts.has(id) && parent)contracts.set(id,{...parent,id:addendum.parentContractId});
  }
  const list=document.createElement('div');list.className='contract-list';
  const empty=document.createElement('p');empty.className='contract-empty';
  empty.textContent=contracts.size?'قراردادی با این جست‌وجو و وضعیت یافت نشد.':'هنوز قراردادی به واحد مالی ارسال نشده است.';
  const filter=document.createElement('select');filter.className='contract-status-filter';
  filter.setAttribute('aria-label','وضعیت مالی اسناد');
  for(const [key,title] of [['','همه اسناد'],['pending','در انتظار تأیید مالی'],['unpaid','در انتظار پرداخت'],['partial','پرداخت ناقص'],['paid','پرداخت‌شده'],['rejected','ردشده']]){
    const option=document.createElement('option');option.value=key;option.textContent=title;filter.append(option);
  }
  filter.value=status;
  filter.onchange=()=>renderAccountingContracts(body,projectId,query,filter.value);
  const rows=Array.from(contracts.values()).filter(contract=>!status || [
    contract,...statementsFor(project,contract.id),
    ...(project.contractAddenda||[]).filter(item=>String(item.parentContractId)===String(contract.id) && isAddendumVisibleInFinance(item)),
  ].some(item=>financeCategory(item)===status)).map(contract=>renderContractCard(project,contract,{
    finance:true,financeFilter:status,onChanged:()=>renderAccountingContracts(body,projectId,query,status),
  }));
  const applyFilters=()=>{
    const key=normalizeContractSearch(query);
    const matches=rows.filter(row=>row.dataset.searchText.includes(key));
    list.replaceChildren(...(matches.length?matches:[empty]));
  };
  body.append(contractSearchInput(query,value=>{query=value;applyFilters();}),filter,list);
  applyFilters();
}
