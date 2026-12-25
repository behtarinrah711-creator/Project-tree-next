import {projectRepository} from '../../data/projectRepository.js';
import {projectPermissionState} from '../roleManagement/permissionState.js';

const screens={'accounting-contracts':'contracts','pending-payments':'payments','account-ledger':'ledger'};
function visible(id,section){
  const access=window.KarhaSaosaWorkspaceAccess?.[id];
  const permissions=access?.permissions||{};
  const modules=permissions.modules||permissions;
  const finance=Object.hasOwn(modules,'accounting-contracts')?'accounting-contracts':'accounting';
  const canRead=key=>projectPermissionState(id,[key]).visible;
  return canRead(finance) && (section==='accounting-contracts'||canRead(section));
}
function reviewEnabled(id){
  const flags=projectRepository.find(id)?.settings?.contractFinanceReview;
  return flags?.contracts===true||flags?.documents===true;
}
const ACCOUNTING_SECTIONS = Object.freeze([
  Object.freeze({id:'accounting-contracts',title:'قراردادها',meta:'خلاصه مالی قراردادهای فعال، با سند و بدون سند'}),
  Object.freeze({
    id: 'accounting-statements',
    title: 'صورت وضعیت‌ها',
    meta: 'ثبت و مدیریت صورت وضعیت‌های پروژه',
  }),
  Object.freeze({
    id: 'pending-payments',
    title: 'در انتظار پرداخت',
    meta: 'اسناد تأییدشده با مانده قابل پرداخت',
  }),
  Object.freeze({
    id: 'account-ledger',
    title: 'گردش حساب',
    meta: 'واریزی‌های ثبت‌شده بابت قراردادها',
  }),
  Object.freeze({
    id: 'party-ledgers',
    title: 'گردش حساب اشخاص',
    meta: 'مشاهده بدهکاری، بستانکاری و مانده اشخاص',
  }),
  Object.freeze({
    id: 'petty-cash',
    title: 'تنخواه',
    meta: 'مدیریت تنخواه‌ها و هزینه‌های روزمره پروژه',
  }),
  Object.freeze({
    id: 'payment-forecast',
    title: 'پیش‌بینی پرداخت‌ها',
    meta: 'برنامه پرداخت‌های آینده پروژه',
  }),
]);

let activeSection=null;
function accountingBody(){
  return document.getElementById('accountingPageBody');
}

function renderAccountingRoot(projectId){
  activeSection='accounting';
  const body = accountingBody();
  if(!body) return;
  body.replaceChildren();

  const list = document.createElement('div');
  list.className = 'workspace-option-list';

  const sections=ACCOUNTING_SECTIONS.filter(section=>section.id!=='accounting-statements');
  if(reviewEnabled(projectId))sections.unshift({id:'accounting-contracts',title:'در انتظار تأیید مالی',meta:'قراردادها و اسناد منتظر تصمیم مالی',review:true});
  sections.forEach(section => {
    if(screens[section.id]&&!visible(projectId,section.id))return;
    const row = document.createElement('button');
    row.type = 'button';
    row.className = 'workspace-option';
    row.innerHTML = `
      <span class="workspace-option-main">
        <span class="workspace-option-title">${section.title}</span>
        <span class="workspace-option-meta">${section.meta}</span>
      </span>
      <span class="workspace-option-arrow"><svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m15 6-6 6 6 6"/></svg></span>
    `;
    row.addEventListener('click', () => {
      if(section.review)window.KarhaApp?.router?.navigate(projectId,section.id,{settingsSection:'review'});
      else window.KarhaApp?.router?.navigate(projectId,section.id);
    });
    list.appendChild(row);
  });

  body.appendChild(list);
}

function renderEmptyAccountingSection(){
  accountingBody()?.replaceChildren();
}

const accountingModule = {
  id: 'accounting',
  title: 'مالی',
  route: 'accounting',
  mount({ projectId } = {}){
    renderAccountingRoot(projectId);
    return { projectId: projectId || null, moduleId: 'accounting' };
  },
};

export const accountingSectionModules = ACCOUNTING_SECTIONS.map(section => ({
  id: section.id,
  title: section.title,
  route: section.id,
  mount({ projectId } = {}){
    activeSection=section.id;
    renderEmptyAccountingSection();
    if(section.id==='accounting-statements')window.KarhaApp?.router?.navigate(projectId,'accounting-contracts');
    if(screens[section.id] && visible(projectId,section.id)){
      const body=accountingBody();
      const review=section.id==='accounting-contracts' && new URLSearchParams(window.location?.hash.split('?')[1]).get('section')==='review';
      const mode=review && reviewEnabled(projectId)?'reviews':screens[section.id];
      const token=activeSection={projectId,mode};
      if(body?.isConnected)import('./financeBoard.js').then(({renderFinanceBoard})=>{
        if(activeSection===token && body?.isConnected && visible(projectId,section.id))renderFinanceBoard(body,projectId,mode);
      });
    }
    return { projectId: projectId || null, moduleId: section.id };
  },
}));

export { ACCOUNTING_SECTIONS };
export default accountingModule;
