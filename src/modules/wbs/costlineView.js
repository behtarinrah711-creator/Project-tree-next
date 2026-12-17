import {allocationTotals,estimateRows,estimateGroups,budgetPeriod,fundingRequest} from '../../domain/wbs/estimateLedger.js';
import { paintOverview } from './periodOverview.js';
import { tehranTodayDayNumber } from '../../domain/wbs/scheduling.js';
import { costlineWorksForSource, visibleBaselineVersions } from '../../domain/wbs/baseline.js';
import {findInTree} from '../../domain/wbs/normalize.js';
import {workTaskApi} from '../../domain/wbs/workTaskApi.js';
import {canWriteProjectModule} from '../roleManagement/permissionState.js';
import { openCostlineExport } from './costlineExportView.js';
import { jalaliDayNumber, jalaliFromDay, COSTLINE_RANGES, WEEKDAYS, plannedCostline, scheduledPayments, sliceShare, collectPlannedWorks, FUNDING_ROUTES, PAYMENT_METHODS, FUNDING_ACCRUAL } from '../../domain/wbs/costline.js';
import { formatJalaliDisplay } from '../../ui/jalali.js';
import { toPersianDigits } from '../../ui/digits.js';
import { closeWbsSheet, fieldRow, openWbsSheet } from './wbsSheet.js';
import { createViewToolbar } from './viewHeader.js';
import { uid } from '../../data/projectFactories.js';
import { projectRepository } from '../../data/projectRepository.js';
import { markDirty, persist } from '../../sync/persistAdapter.js';
import { firstFundingShortage, fundingCoverage, planUnfundedCost, allocatedForBucket, allocatedForTask, fundingReceiptsOf, placeCardFunding, poolReceived, poolRemaining, receiptTotalAllowed, setBucketFunding, setTaskFunding } from '../../domain/wbs/fundingReceipts.js';
import { openNumpadGeneric } from '../../ui/numpad.js';
import { contactRepository } from '../../data/contactRepository.js';
import { openSearchPicker } from '../../ui/searchPickerAdapter.js';
import { WORK_TYPES, FOLLOW_UP_WORK_TYPE, taskCostOf, walkTree } from '../../domain/wbs/normalize.js';
import { openExecutionBranchFilter, selectableWbsTree, selectedWbsBranches } from './executionBranchFilter.js';

const RECEIPT_BLOCKED = 'ابتدا مبلغ تأمین‌شده کارت‌ها را کاهش دهید. در حال حاضر این بودجه به کارها تخصیص داده شده است.';
const money = value => new Intl.NumberFormat('fa-IR').format(Math.round(Number(value) || 0));
const chartMoney = value => Math.trunc((Number(value) || 0) / 1000) * 1000;
const BAR_WIDTH = 28;
const BAR_HEIGHT = 220;
const BAR_RADIUS = 5;
const TIMESCALE_ICON = 'M120-240q-33 0-56.5-23.5T40-320q0-33 23.5-56.5T120-400h10.5q4.5 0 9.5 2l182-182q-2-5-2-9.5V-600q0-33 23.5-56.5T400-680q33 0 56.5 23.5T480-600q0 2-2 20l102 102q5-2 9.5-2h21q4.5 0 9.5 2l142-142q-2-5-2-9.5V-640q0-33 23.5-56.5T840-720q33 0 56.5 23.5T920-640q0 33-23.5 56.5T840-560h-10.5q-4.5 0-9.5-2L678-420q2 5 2 9.5v10.5q0 33-23.5 56.5T600-320q-33 0-56.5-23.5T520-400v-10.5q0-4.5 2-9.5L420-522q-5 2-9.5 2H400q-2 0-20-2L198-340q2 5 2 9.5v10.5q0 33-23.5 56.5T120-240Z';
const ORIGIN_ICON = 'M480-80q-83 0-156-31.5T197-197q-54-54-85.5-127T80-480q0-83 31.5-156T197-763q54-54 127-85.5T480-880q83 0 156 31.5T763-763q54 54 85.5 127T880-480q0 83-31.5 156T763-197q-54 54-127 85.5T480-80Zm0-80q134 0 227-93t93-227q0-134-93-227t-227-93q-134 0-227 93t-93 227q0 134 93 227t227 93Zm112-192 56-56-128-128v-184h-80v216l152 152Z';

const periods=[...COSTLINE_RANGES.slice(0,4),{id:'month2',label:'۲ ماهه',shade:.9},...COSTLINE_RANGES.slice(4)];
function projectPeriod(project){
  const filters=estimateFilters.get(project.id);
  return {range:periods[filters?.rangeIndex??1],originWeekday:filters?.originWeekday??4};
}
const estimateFilters = new Map();

const widePlanning = globalThis.matchMedia?.('(min-width:768px)');
const updateOverview = new WeakMap();
widePlanning?.addEventListener?.('change',()=>{
  document.querySelectorAll('.plan-overview').forEach(host=>updateOverview.get(host)?.());
});

export function renderCostline(project, access = {}){
  project = projectRepository.getActiveProject(project.id) || project;
  const permissions = { canWrite:access.canWrite !== false, canDelete:access.canDelete !== false };
  const root = document.createElement('section');
  root.className = 'wbs-costline';
  const {range,originWeekday}=projectPeriod(project);
  const filters = estimateFilters.get(project.id) || { query:'', branch:'', type:'', dates:null };
  estimateFilters.set(project.id, filters);
  const baselines=visibleBaselineVersions(project);
  if(!baselines.some(version=>String(version.number)===filters.source))filters.source='actual';
  const historical=filters.source!=='actual';
  const workPermissions=historical?{canWrite:false,canDelete:false}:permissions;
  const allRows=estimateRows(project,costlineWorksForSource(project,filters.source,{includeUndated:true}),historical);
  const sourceWorks=allRows.filter(work=>work.amount && (work.start || work.paymentPlan?.length));
  const funding=!!filters.funding;
  const today=tehranTodayDayNumber();
  const basePeriod=budgetPeriod(range.id,originWeekday,filters.dates?.startDay??filters.dates?.endDay??filters.day??today);
  const period={startDay:filters.dates?.startDay??basePeriod.startDay,endDay:filters.dates?.endDay??basePeriod.endDay};
  const coveredIn=fundingCoverage(project,historical?undefined:sourceWorks);
  const tree = selectableWbsTree(project);
  const chartFrame = document.createElement('section');
  chartFrame.className = 'wbs-costline-frame wbs-view-frame is-costline-frame';
  const refresh = () => {
    const previous=root.querySelector('.wbs-costline-results');
    const next = renderCostline(projectRepository.getActiveProject(project.id) || project, permissions);
    root.replaceWith(next);
    const results = next.querySelector('.wbs-costline-results');
    if(results && previous){
      results.scrollLeft=previous.scrollLeft;
      results.scrollTop=previous.scrollTop;
    }
    return next;
  };
  const toolbar = renderToolbar(project,()=>{
    if(funding){filters.day=period.startDay;filters.dates=null;}
    refresh();
  });
  const exportButton = toolbar.querySelector('.wbs-export-tool');
  exportButton.onclick = () => openCostlineExport(projectRepository.getActiveProject(project.id) || project, {
    rangeId:range.id, originWeekday, trigger:exportButton, branch:filters.branch, source:filters.source,
    bounds:funding?period:filters.dates,query:filters.query,type:filters.type,request:funding && !historical,
  });
  const results = document.createElement('div');
  const fundingSummary=document.createElement('div');
  fundingSummary.className='wbs-costline-results-summary';
  const overview = document.createElement('section');
  overview.className='plan-overview';
  let chart;
  const paint = () => {
    const query = filters.query.trim().toLocaleLowerCase('fa');
    const matchingNodes = new Set();
    const include = node => { matchingNodes.add(node.id); node.children.forEach(include); };
    const branches=selectedWbsBranches(tree,filters.branch);
    branches.forEach(({node})=>include(node));
    const matches=work=>(!query || (work.text+' '+work.path).toLocaleLowerCase('fa').includes(query)) &&
      (!filters.type || work.type===filters.type) && (!branches.length ||
      matchingNodes.has('branch:'+work.itemId) || matchingNodes.has('task:'+work.itemId+':'+work.id));
    const rows=allRows.filter(matches);
    const model=plannedCostline([],{
      rangeId:range.id,originWeekday,bounds:funding?period:filters.dates,works:sourceWorks,filter:matches
    });
    fundingSummary.replaceChildren();
    fundingSummary.hidden=!funding || historical;
    let request;
    if(funding && !historical){
      const scoped=!!(query || branches.length || filters.type);
      const need=fundingRequest(project,rows,period,scoped);
      request=need;
      renderRequest(fundingSummary,need,scoped);
    }
    const selectPeriod = bucket => {
      filters.dates = { startDay:bucket.startDay, endDay:bucket.endDay };
      refresh();
    };
    const nextChart = renderChart(model, coveredIn, selectPeriod);
    updateOverview.set(overview,()=>{
      overview.hidden=!widePlanning?.matches;
      if(overview.hidden) overview.replaceChildren();
      else paintOverview(overview,model.buckets,coveredIn,money,selectPeriod);
    });
    updateOverview.get(overview)();
    if(chart)chart.replaceWith(nextChart);
    else chartFrame.append(nextChart);
    chart = nextChart;
    results.replaceChildren();
    const ledger=!funding && !filters.dates;
    const groups=ledger?estimateGroups(rows,filters.order==='time'):model.buckets;
    results.append(renderEstimateTable(project,groups,workPermissions,refresh,coveredIn,filters.source));
    csv.onclick=()=>downloadEstimate(groups,project,coveredIn,request,period);
    order.hidden=!ledger;
    selections.replaceChildren();
    for(const [key,label,value] of [
      ['branch','مرحله',branches.map(({node})=>node.title).join('، ')],
      ['dates','بازه',filters.dates && rangeText(filters.dates)],
      ['type','نوع کار',filters.type],
    ]){
      if(!value)continue;
      const chip = document.createElement('div');
      chip.className = 'wbs-costline-filter-chip';
      const text = document.createElement('span');
      text.className = 'execution-details-filter-value';
      text.textContent = label+' '+value;
      const clear = document.createElement('button');
      clear.type = 'button';
      clear.className = 'execution-details-filter-clear';
      clear.textContent = '×';
      clear.setAttribute('aria-label','حذف فیلتر '+label);
      clear.onclick = () => {
        filters[key] = key === 'dates' ? null : '';
        if(key==='dates'){filters.day=null;refresh();return;}
        paint();
        ({branch:stages,dates, type:types})[key].focus();
      };
      chip.append(text,clear);
      selections.append(chip);
    }
    selections.hidden = !selections.childElementCount;
  };
  const controls = document.createElement('section');
  controls.className = 'wbs-costline-filters';
  const source=estimateSelect([
    ['actual','اجرا و پیش‌بینی'],
    ...baselines.map(version=>[String(version.number),'بیس‌لاین '+toPersianDigits(version.number)]),
  ],filters.source,'مبنای برآورد هزینه',true,value=>{
    filters.source=value;
    refresh();
  });
  const selectedBaseline=baselines.find(version=>String(version.number)===filters.source);
  const tabs=document.createElement('div');
  tabs.className='estimate-tabs';
  for(const [label,value] of [['ریز برآورد',false],['نیاز به تأمین',true]]){
    const tab=budgetButtonFor(label,()=>{filters.funding=value;refresh();});
    tab.setAttribute('aria-pressed',String(funding===value));
    tabs.append(tab);
  }
  const tools=document.createElement('div');
  tools.className='estimate-tools';
  const order=estimateSelect([['tree','درخت پروژه'],['time','زمان شروع گانت']],filters.order||'tree','ترتیب نمایش',true,value=>{
    filters.order=value;refresh();
  });
  const csv=budgetButtonFor('CSV');
  csv.setAttribute('aria-label','خروجی CSV برای اکسل');
  tools.append(order,csv);
  if(baselines.length)tools.prepend(source);
  controls.append(tabs,tools);
  if(workPermissions.canWrite && canWriteProjectModule(project.id,'planning:costline')){
    const edit=document.createElement('button');
    edit.type='button';
    edit.className='estimate-edit';
    edit.textContent='ثبت یا ویرایش برآورد';
    edit.onclick=()=>chooseEstimateTask(project,refresh);
    tools.append(edit);
  }
  if(selectedBaseline && !Array.isArray(selectedBaseline.costWorks)){
    const note=document.createElement('small');
    note.textContent='تاریخ‌ها از بیس‌لاین و مبالغ از برآورد فعلی هستند.';
    controls.append(note);
  }

  const search = document.createElement('input');
  search.type = 'search';
  search.className = 'execution-branch-search';
  search.placeholder = 'جست‌وجو در نام کار یا مسیر…';
  search.setAttribute('aria-label', 'جست‌وجو در نام کار یا مسیر');
  search.value = filters.query;
  search.oninput = () => { filters.query = search.value; paint(); };
  const stages = cycleButton({ label:'همه مراحل', ariaLabel:'انتخاب مرحله', shade:0, icon:TIMESCALE_ICON,
    onClick:() => openExecutionBranchFilter(project, tree, value => { filters.branch = value; paint(); }, null,{selectedIds:filters.branch}) });
  const dates = cycleButton({ label:'بازهٔ زمانی', ariaLabel:'انتخاب بازهٔ زمانی', shade:0, icon:ORIGIN_ICON,
    onClick:() => openEstimateDates(filters.dates, value => { filters.dates = value; filters.day=null; refresh(); }) });
  const types = cycleButton({ label:'نوع کار', ariaLabel:'انتخاب نوع کار', shade:0, icon:TIMESCALE_ICON,
    onClick:() => openWbsSheet({
      title:'نوع کار', showSave:false, autoFocus:false,
      body(host, close){
        host.classList.add('execution-branch-filter');
        for(const value of ['', ...WORK_TYPES]){
          const choice = document.createElement('button');
          choice.type = 'button';
          choice.className = 'execution-branch-filter-choice';
          choice.textContent = value || 'همه نوع کارها';
          choice.setAttribute('aria-pressed', String(filters.type === value));
          choice.onclick = () => { filters.type = value; close(); paint(); };
          host.append(choice);
        }
      },
    }) });
  const buttons = document.createElement('div');
  buttons.className = 'wbs-costline-filter-buttons';
  buttons.append(stages, dates, types);
  const selections = document.createElement('div');
  selections.className = 'wbs-costline-filter-selections today-task-secondary';
  selections.setAttribute('aria-label','فیلترهای انتخاب‌شده');
  controls.append(search, buttons, selections);
  root.append(controls);
  if(funding){
    const nav=document.createElement('div');
    nav.className='estimate-period';
    const move=day=>{filters.dates=null;filters.day=day;refresh();};
    nav.append(budgetButtonFor('قبلی',()=>move(period.startDay-(range.days||1))),
      budgetButtonFor(rangeText(period),()=>dates.click()),budgetButtonFor('بعدی',()=>move(period.endDay+1)));
    toolbar.querySelector('.wbs-costline-title').textContent='دوره تأمین';
    root.append(toolbar,nav,fundingSummary);
  }else tools.append(exportButton);
  if(funding && !historical){
    const preview=budgetButtonFor('خروجی درخواست تأمین بودجه',()=>exportButton.click());
    preview.className='estimate-preview';
    root.append(preview);
  }
  const deposits=budgetDisclosure('دریافتی‌های کارفرما · مانده کل '+money(poolRemaining(project))+' تومان',renderFundingPanel(project,refresh,permissions));
  deposits.open=!!filters.deposits;
  deposits.ontoggle=()=>{if(deposits.isConnected)filters.deposits=deposits.open;};
  chartFrame.append(overview);
  const charts=budgetDisclosure('نمودار و پیش‌بینی',chartFrame);
  if(!funding)chartFrame.prepend(toolbar);
  charts.open=!!filters.charts;
  charts.ontoggle=()=>{if(charts.isConnected)filters.charts=charts.open;};
  const ledger=funding?budgetDisclosure('جدول دوره و تخصیص‌ها',results):results;
  if(funding){
    ledger.open=!!filters.periodRows;
    ledger.ontoggle=()=>{if(ledger.isConnected)filters.periodRows=ledger.open;};
  }
  root.append(deposits,charts,ledger);
  paint();
  return root;
}

function canEstimate(owner,task){
  return task && !task.trashed && task.type!==FOLLOW_UP_WORK_TYPE &&
    !owner.workTasks.some(child=>child && !child.trashed && child.parentTaskId===task.id);
}

function chooseEstimateTask(project,refresh){
  if(!canWriteProjectModule(project.id,'planning:costline'))return;
  const tree=selectableWbsTree(project);
  tree.title='انتخاب کار برای برآورد';
  const choices=new Map();
  walkTree(project.tasks||[],owner=>{
    for(const task of owner.workTasks||[]){
      if(canEstimate(owner,task))choices.set('task:'+owner.id+':'+task.id,{owner,task});
    }
  });
  openExecutionBranchFilter(project,tree,key=>{
    const choice=choices.get(key);
    if(choice)editEstimate(project.id,choice.owner.id,choice.task.id,refresh);
  },null,{selectionMode:true,canSelect:node=>choices.has(node.id)});
}

function editEstimate(projectId,workId,taskId,refresh,nextTask){
  if(!canWriteProjectModule(projectId,'planning:costline'))return;
  const task=workTaskApi.get(projectId,workId,taskId);
  if(!task)return;
  openNumpadGeneric(taskCostOf(task)||'',raw=>{
    const current=projectRepository.getActiveProject(projectId);
    if(!current || !canWriteProjectModule(projectId,'planning:costline'))return false;
    const owner=findInTree(current.tasks||[],workId)?.item;
    const live=owner?.workTasks?.find(item=>item?.id===taskId);
    if(!canEstimate(owner,live))return false;
    const amount=Number(raw);
    if(raw==='' || !Number.isSafeInteger(amount) || amount<0)return false;
    if(amount<(live.costPaymentPlan||[]).reduce((sum,item)=>sum+(Number(item.amount)||0),0)){
      window.KarhaUI?.showToast?.('ابتدا مبلغ برنامه پرداخت را اصلاح کنید');
      return false;
    }
    if(amount<allocatedForTask(current,taskId)){
      window.KarhaUI?.showToast?.('برآورد نمی‌تواند کمتر از مبلغ تخصیص‌یافته باشد');
      return false;
    }
    const result=workTaskApi.update(projectId,workId,taskId,{amount},Date.now,{fromForm:true});
    if(!result.ok){
      window.KarhaUI?.showToast?.('ذخیره برآورد انجام نشد');
      return false;
    }
    const next=refresh();
    if(nextTask)nextTask.root=next;
    window.KarhaUI?.showToast?.('برآورد '+live.title+' ثبت شد');
    return true;
  },{group:true,suffix:' تومان',maxLen:15,estimateTitle:task.title,next:nextTask?()=>{
    const button=[...nextTask.root.querySelectorAll('.estimate-amount')].find(el=>el.dataset.id===nextTask.id);
    button?.scrollIntoView({block:'center'});
    button?.click();
  }:null});
}

function rangeText({startDay,endDay}){
  const format = day => formatJalaliDisplay(jalaliFromDay(day));
  if(startDay == null) return 'تا '+format(endDay);
  if(endDay == null) return 'از '+format(startDay);
  return startDay === endDay ? format(startDay) : format(startDay)+' تا '+format(endDay);
}

function openEstimateDates(selected, onSelect){
  openWbsSheet({
    title:'بازهٔ زمانی برآورد', saveLabel:'اعمال', autoFocus:false,
    body(host, close){
      const start = dateButton('estimateStart', selected?.startDay != null ? jalaliFromDay(selected.startDay) : '');
      const end = dateButton('estimateEnd', selected?.endDay != null ? jalaliFromDay(selected.endDay) : '');
      const clear = document.createElement('button');
      clear.type = 'button';
      clear.className = 'execution-branch-filter-choice';
      clear.textContent = 'کل بازهٔ پروژه';
      clear.onclick = () => { close(); onSelect(null); };
      host.append(fieldRow('از تاریخ', start), fieldRow('تا تاریخ', end), clear);
    },
    onSave(host){
      const startDay = jalaliDayNumber(host.querySelector('[name="estimateStart"]').dataset.value);
      const endDay = jalaliDayNumber(host.querySelector('[name="estimateEnd"]').dataset.value);
      if(startDay != null && endDay != null && startDay > endDay){
        window.KarhaUI?.showToast?.('تاریخ پایان باید بعد از تاریخ شروع باشد.');
        return false;
      }
      onSelect(startDay == null && endDay == null ? null : {startDay,endDay});
      return true;
    },
  });
}

function saveCostPaymentPlan(projectId, workId, createPlan){
  let saved = false;
  projectRepository.updateProject(projectId, current => {
    const live = collectPlannedWorks(current.tasks || [], {includeUndated:true}).find(item => String(item.id) === String(workId));
    const plan = live && createPlan(current,live);
    if(!plan)return current;
    const update = task => String(task.id) === String(workId) ? {...task,costPaymentPlan:plan,updatedAt:Date.now()} : task;
    const walk = nodes => (nodes || []).map(node => {
      if(!node)return node;
      const next = {...update(node),subtasks:walk(node.subtasks)};
      if(Array.isArray(node.workTasks))next.workTasks=node.workTasks.map(task => task ? update(task) : task);
      return next;
    });
    saved = true;
    return {...current,tasks:walk(current.tasks)};
  });
  if(saved){
    markDirty(projectId);
    persist({local:false});
  }
  return saved;
}

function openFundingBalanceDate(project, work, refresh){
  const remaining = Math.max(0, work.amount-allocatedForTask(project,work.id));
  const plan = work.paymentPlan || [];
  const previous = plan.find(payment=>payment?.movedFundingBalance) ||
    (plan.length===1 && Number(plan[0]?.amount)===remaining ? plan[0] : null);
  openWbsSheet({
    title:'انتقال ماندهٔ تأمین‌نشده', saveLabel:'ذخیره', autoFocus:false, keepParent:true,
    body(host){
      host.append(
        costlineDetailRow('ماندهٔ تأمین‌نشده',money(remaining)+' تومان'),
        fieldRow('تاریخ جدید تأمین',dateButton('balanceDueDate',previous?.date || '')),
      );
    },
    onSave(host){
      const date=host.querySelector('[name="balanceDueDate"]').dataset.value;
      if(jalaliDayNumber(date)==null){
        window.KarhaUI?.showToast?.('تاریخ جدید تأمین را انتخاب کنید.');
        return false;
      }
      const saved=saveCostPaymentPlan(project.id,work.id,(current,live)=>{
        const forecast=costlineWorksForSource(current,'actual').find(item=>String(item.id)===String(live.id)) || live;
        return planUnfundedCost(current,forecast,date);
      });
      if(!saved){
        window.KarhaUI?.showToast?.('مانده‌ای برای انتقال نیست یا تاریخ جدید قبل از بخش تأمین‌شده است.');
        return false;
      }
      refresh();
      return true;
    },
  });
}

function openCostPaymentPlan(project, work, refresh){
  const rows = (work.paymentPlan || []).map(payment => ({...payment}));
  if(!rows.length)rows.push({date:'',amount:0});
  openWbsSheet({
    title:'برنامهٔ پرداخت '+(work.text || work.path), saveLabel:'ذخیره', autoFocus:false,
    keepParent:true,
    body(host){
      const container = document.createElement('div');
      const add = document.createElement('button');
      add.type = 'button';
      add.className = 'execution-branch-filter-choice';
      add.textContent = 'افزودن پرداخت';
      const paint = () => {
        container.replaceChildren();
        rows.forEach((payment,index) => {
          const group = document.createElement('section');
          group.className = 'wbs-costline-work';
          const date = dateButton('paymentDate', payment.date);
          const amount = document.createElement('button');
          amount.type = 'button';
          amount.className = 'wbs-input';
          amount.textContent = payment.amount ? money(payment.amount)+' تومان' : 'وارد کردن مبلغ';
          amount.onclick = () => openNumpadGeneric(payment.amount || '', value => {
            payment.amount = Number(value) || 0;
            amount.textContent = money(payment.amount)+' تومان';
            return true;
          });
          const choice = (key,options) => {
            const select = document.createElement('select');
            select.className = 'wbs-input';
            for(const [value,label] of options)select.add(new Option(label,value));
            select.value = payment[key] || '';
            select.onchange = () => { payment[key] = select.value; };
            return select;
          };
          const remove = document.createElement('button');
          remove.type = 'button';
          remove.className = 'execution-branch-filter-choice';
          remove.textContent = 'حذف این پرداخت';
          remove.onclick = () => { captureDates(); rows.splice(index,1); paint(); };
          group.append(fieldRow('موعد پرداخت',date),fieldRow('مبلغ',amount),
            fieldRow('مسیر تأمین',choice('route',FUNDING_ROUTES)),
            fieldRow('روش پرداخت',choice('method',PAYMENT_METHODS)),remove);
          container.append(group);
        });
      };
      const captureDates = () => container.querySelectorAll('[name="paymentDate"]').forEach((date,index) => {
        rows[index].date = date.dataset.value;
      });
      add.onclick = () => { captureDates(); rows.push({date:'',amount:0}); paint(); };
      host.append(container,add);
      paint();
    },
    onSave(host){
      host.querySelectorAll('[name="paymentDate"]').forEach((date,index) => { rows[index].date = date.dataset.value; });
      const saved = saveCostPaymentPlan(project.id,work.id,(_current,live) => {
        if(rows.some(row => jalaliDayNumber(row.date) == null || !Number.isSafeInteger(row.amount) || row.amount <= 0) ||
          rows.reduce((sum,row) => sum+row.amount,0) > live.amount)return null;
        return rows.map(row => ({...row}));
      });
      if(!saved){
        window.KarhaUI?.showToast?.('موعد و مبلغ معتبر وارد کنید. جمع پرداخت‌ها نباید از برآورد کار بیشتر باشد.');
        return false;
      }
      refresh();
      return true;
    },
  });
}

function estimateSelect(options,value,label,canWrite,onChange){
  const select=document.createElement('select');
  select.className='wbs-input';
  select.setAttribute('aria-label',label);
  for(const [key,text] of options)select.add(new Option(text,key));
  select.value=options.some(([key])=>key===value)?value:'';
  select.disabled=!canWrite;
  select.onchange=()=>{const next=select.value;select.value=value || '';onChange(next);};
  return select;
}

function savePaymentClassification(project,work,index,field,value,refresh){
  if(work.reconciledFundingBalance && index != null){
    const previous = work.paymentPlan[index];
    const saved = saveCostPaymentPlan(project.id,work.id,current => {
      const forecast = costlineWorksForSource(current,'actual').find(item => String(item.id) === String(work.id));
      const live = forecast?.paymentPlan[index];
      if(!forecast?.reconciledFundingBalance || !live ||
        live.date !== previous.date || live.amount !== previous.amount || live[field] !== previous[field])return null;
      return forecast.paymentPlan.map((payment,i) => i === index ? {...payment,[field]:value} : payment);
    });
    if(!saved)window.KarhaUI?.showToast?.('برنامهٔ پرداخت تغییر کرده است. مقدار را دوباره انتخاب کنید.');
    refresh();
    return;
  }
  let saved=false;
  const patch=task=>{
    if(index==null){
      const key=field==='route'?'costFundingRoute':'costPaymentMethod';
      return {...task,[key]:value,updatedAt:Date.now()};
    }
    const live=task.costPaymentPlan?.[index];
    const previous=work.paymentPlan?.[index];
    if(!live || !previous || live.date!==previous.date || live.amount!==previous.amount || live[field]!==previous[field])return task;
    const costPaymentPlan=task.costPaymentPlan.map((payment,i)=>i===index?{...payment,[field]:value}:payment);
    return {...task,costPaymentPlan,updatedAt:Date.now()};
  };
  projectRepository.updateProject(project.id,current=>{
    function update(nodes){
      return (nodes||[]).map(node=>{
        if(!node || node.trashed)return node;
        if(String(node.id)!==String(work.itemId)){
          return Array.isArray(node.subtasks)?{...node,subtasks:update(node.subtasks)}:node;
        }
        const apply=task=>{
          if(!task || task.trashed || String(task.id)!==String(work.id))return task;
          const next=patch(task);
          saved=next!==task;
          return next;
        };
        const next=apply(node);
        return Array.isArray(next.workTasks)?{...next,workTasks:next.workTasks.map(apply)}:next;
      });
    }
    const tasks=update(current.tasks);
    return saved?{...current,tasks}:current;
  });
  if(saved){markDirty(project.id);persist({local:false});}
  else window.KarhaUI?.showToast?.('برنامهٔ پرداخت تغییر کرده است. مقدار را دوباره انتخاب کنید.');
  refresh();
}

function addEstimatePaymentCells(row,project,work,bucket,access,refresh){
  const payments=scheduledPayments(work,{withIndex:true}).filter(payment=>payment.day>=bucket.startDay && payment.day<=bucket.endDay);
  const remainder=work.sliceAmount-payments.reduce((sum,payment)=>sum+payment.amount,0);
  if(remainder>0 || (bucket.whole && !work.amount))payments.push({amount:remainder,route:work.fundingRoute,method:work.paymentMethod});
  for(const [field,options,label] of [['route',FUNDING_ROUTES,'مسیر تأمین'],['method',PAYMENT_METHODS,'روش پرداخت']]){
    const cell=row.insertCell();
    for(const payment of payments){
      const title=payment.index==null?'بخش زمان‌بندی‌شدهٔ کار':slashDate(jalaliFromDay(payment.day));
      const control=estimateSelect(options,payment[field]||'',label+' '+work.text+' '+title,access.canWrite,
        value=>savePaymentClassification(project,work,payment.index,field,value,refresh));
      cell.append(control);
      if(payments.length>1){
        const note=document.createElement('small');
        note.textContent=title+' · '+money(payment.amount);
        cell.append(note);
      }
    }
  }
}

function renderEstimateTable(project, buckets, access, refresh, coverage, source){
  const frame = document.createElement('section');
  frame.className = 'wbs-costline-frame wbs-costline-results';
  const allocations=allocationTotals(project);
  const visible = buckets.filter(bucket => bucket.works.length);
  const table = document.createElement('table');
  const head = table.createTHead().insertRow();
  const headers=['کار','برآورد (تومان)','زمان تأمین','تأمین‌شده (تومان)','مسیر تأمین','روش پرداخت','مبلغ تخصیص (تومان)','نوع کار'];
  const editable=visible.flatMap(group=>group.whole?group.works.filter(w=>w.editable):[]);
  const nextIds=new Map(editable.slice(1).map((w,i)=>[editable[i].id,String(w.id)]));
  for(const title of headers){
    const cell = document.createElement('th');
    cell.scope = 'col';
    cell.textContent = title;
    head.append(cell);
  }
  const body = table.createTBody();
  if(!visible.length){
    const empty = body.insertRow().insertCell();
    empty.colSpan = headers.length;
    empty.textContent = 'کاری با این فیلترها پیدا نشد.';
  }
  for(const bucket of visible){
    const group = body.insertRow();
    group.className = 'wbs-costline-result-period';
    const heading = document.createElement('th');
    heading.colSpan = headers.length;
    heading.textContent = (bucket.whole?bucket.label:rangeText(bucket))+' · جمع '+money(bucket.total)+' تومان';
    const groupLabel=heading.textContent;
    const items=[];
    const toggle=budgetButtonFor('⌄ '+groupLabel,()=>{
      const open=toggle.getAttribute('aria-expanded')==='true';
      for(const row of items)row.hidden=open;
      toggle.setAttribute('aria-expanded',String(!open));
      toggle.textContent=(open?'‹ ':'⌄ ')+groupLabel;
    });
    toggle.setAttribute('aria-expanded','true');
    heading.replaceChildren(toggle);
    group.append(heading);
    const works = bucket.whole?bucket.works:[...bucket.works].sort((a,b) => a.path.localeCompare(b.path,'fa'));
    for(const work of works){
      const row = body.insertRow();
      items.push(row);
      const title = document.createElement('button');
      title.type = 'button';
      title.className = 'wbs-costline-mode';
      title.textContent = work.text || work.path || '—';
      title.onclick = () => openBucketSheet(project, {...bucket, works:[work], total:work.sliceAmount}, refresh, access, source);
      if(bucket.whole){
        title.disabled=!access.canWrite || !work.amount;
        title.onclick=()=>openCostPaymentPlan(project,work,refresh);
      }
      const name = row.insertCell();
      name.append(title);
      if(work.path && work.path !== work.text && work.path!==bucket.label){
        const path = document.createElement('small');
        path.textContent = work.path;
        name.append(path);
      }
      const price=row.insertCell();
      if(bucket.whole && work.editable && access.canWrite){
        const nextId=nextIds.get(work.id);
        const edit=budgetButtonFor(work.unpriced?'+ ثبت مبلغ':money(work.amount),
          ()=>editEstimate(project.id,work.itemId,work.id,refresh,nextId?{id:nextId}:null));
        edit.className='estimate-amount';
        edit.dataset.id=work.id;
        edit.setAttribute('aria-label','ویرایش برآورد '+work.text);
        price.append(edit);
      }else price.textContent=work.unpriced?'—':money(work.sliceAmount);
      row.insertCell().append(estimateSelect(FUNDING_ACCRUAL,work.accrual,'زمان تأمین '+work.text,access.canWrite,
        value=>changeAccrual(project,work,value,refresh)));
      const fundingBucket=bucket.whole || work.paymentPlan?.length || work.accrual==='spread'?null:bucket;
      const assigned=allocations.get(String(work.id))||0;
      row.insertCell().textContent=money(bucket.whole?assigned:Math.min(work.sliceAmount,coverage(work.id,bucket)));
      addEstimatePaymentCells(row,project,work,bucket,access,refresh);
      const allocation=document.createElement('button');
      allocation.type='button';
      allocation.className='wbs-input';
      allocation.disabled=!access.canWrite || !work.amount || (!work.start && !scheduledPayments(work).length);
      const amount=fundingBucket?allocatedForBucket(project,work.id,bucket):assigned;
      allocation.textContent=amount?money(amount):'وارد کردن مبلغ';
      allocation.setAttribute('aria-label','مبلغ تخصیص '+work.text+(fundingBucket?' در این دوره':' برای کل کار'));
      allocation.onclick=()=>openEstimateAllocation(project,work,fundingBucket,refresh);
      row.insertCell().append(allocation);
      row.insertCell().textContent=work.type || "—";
    }
  }
  const totals = {estimate:0,owner:0,petty:0,check:0};
  for(const bucket of visible){
    totals.estimate += bucket.total;
    for(const work of bucket.works){
      totals.owner+=sliceShare(work,bucket,'owner');
      totals.petty+=sliceShare(work,bucket,'petty');
      if(bucket.whole && !work.start){
        const undated=work.amount-scheduledPayments(work).reduce((sum,p)=>sum+p.amount,0);
        if(work.fundingRoute==='owner')totals.owner+=undated;
        if(work.fundingRoute==='petty')totals.petty+=undated;
      }
      let installments=0;
      for(const payment of scheduledPayments(work)){
        if(payment.day < bucket.startDay || payment.day > bucket.endDay)continue;
        installments+=payment.amount;
        if(payment.method === 'check')totals.check += payment.amount;
      }
      if(work.paymentMethod==='check')totals.check+=work.sliceAmount-installments;
    }
  }
  const summary = document.createElement('div');
  summary.className = 'wbs-costline-results-summary';
  for(const [label,value] of [
    ['جمع برآورد',totals.estimate],['مستقیم کارفرما',totals.owner],
    ['شارژ تنخواه',totals.petty],['مسیر تأمین مشخص نشده',totals.estimate-totals.owner-totals.petty],
    ['از جمع برآورد، چک',totals.check],
  ])summary.append(costlineDetailRow(label,money(value)+' تومان'));
  frame.append(budgetDisclosure('جمع برآورد · '+money(totals.estimate)+' تومان',summary),table);
  return frame;
}

function materialIcon(path){
  return `<svg class="wbs-timescale-icon" viewBox="0 -960 960 960" aria-hidden="true" focusable="false"><path d="${path}"/></svg>`;
}

function cycleButton({ label, ariaLabel, shade, icon, onClick }){
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'wbs-timescale-toggle wbs-costline-cycle' + (shade >= .4 ? ' is-past-midpoint' : '');
  button.setAttribute('aria-label', ariaLabel);
  button.setAttribute('title', label);
  button.innerHTML = `<svg class="wbs-timescale-shade" viewBox="0 0 1 1" preserveAspectRatio="none" aria-hidden="true" focusable="false"><rect width="1" height="1" fill="currentColor" opacity="${shade}"/></svg>${materialIcon(icon)}<span class="wbs-timescale-label">${label}</span>`;
  button.addEventListener('click', onClick);
  return button;
}

function renderToolbar(project,refresh){
  const filters=estimateFilters.get(project.id);
  const controls = document.createElement('div');
  controls.className = 'wbs-costline-controls wbs-view-actions';
  const {range,originWeekday}=projectPeriod(project);
  controls.append(
    cycleButton({
      label: range.label,
      ariaLabel: `نمای ${range.label}`,
      shade: range.shade,
      icon: TIMESCALE_ICON,
      onClick: () => {
        filters.rangeIndex=((filters.rangeIndex??1)+1)%periods.length;
        refresh();
      },
    }),
    cycleButton({
      label: WEEKDAYS[originWeekday],
      ariaLabel: `مبدأ دوره ${WEEKDAYS[originWeekday]}`,
      shade: (originWeekday + 1) / WEEKDAYS.length,
      icon: ORIGIN_ICON,
      onClick: () => {
        filters.originWeekday=(originWeekday+1)%WEEKDAYS.length;
        refresh();
      },
    }),
  );
  const toolbar = createViewToolbar(document, {
    className:'wbs-costline-toolbar',
    ariaLabel:'ابزارهای برآورد هزینه',
    controls:[...controls.children],
  });
  const title = document.createElement('strong');
  title.className = 'wbs-costline-title';
  title.textContent = 'نمودار میله‌ای';
  toolbar.prepend(title);
  return toolbar;
}

function budgetButton(project, refresh){
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'wbs-timescale-toggle wbs-funding-add';
  button.setAttribute('aria-label', 'دریافتی');
  button.setAttribute('title', 'دریافتی');
  button.innerHTML = '<span aria-hidden="true">+</span><span class="wbs-timescale-label">دریافتی</span>';
  button.addEventListener('click', () => openDepositSheet(project, refresh));
  return button;
}

function contactName(contact){
  return [contact?.type, contact?.firstName, contact?.lastName].filter(Boolean).join(' ').trim()
    || contact?.name || 'مخاطب';
}

function numericJalaliDate(value){
  const parts = String(value || '').split(/[\/-]/).map(part => Number(part));
  if(parts.length < 3 || parts.some(part => !Number.isFinite(part))) return String(value || '');
  const digits = new Intl.NumberFormat('fa-IR', { useGrouping:false });
  return `${digits.format(parts[0])}/${digits.format(parts[1])}/${digits.format(parts[2])}`;
}

function dateButton(name, value){
  const button = document.createElement('button');
  button.type = 'button';
  button.name = name;
  button.className = 'wbs-input wbs-date-input';
  button.dataset.value = value || '';
  const paint = () => { button.textContent = button.dataset.value ? formatJalaliDisplay(button.dataset.value) : 'انتخاب تاریخ'; };
  button.addEventListener('click', () => window.KarhaUI?.openJalaliPicker?.(button.dataset.value, next => { button.dataset.value = next || ''; paint(); }));
  paint();
  return button;
}

function depositRow(label, control){
  const row = document.createElement('div');
  row.className = 'wbs-deposit-row';
  const caption = document.createElement('span');
  caption.textContent = label;
  row.append(caption, control);
  return row;
}

function openDepositSheet(project, refresh, receipt = null, access = {}){
  const editing = Boolean(receipt);
  const readOnly = access.canWrite === false;
  openWbsSheet({
    title: editing ? 'ویرایش دریافتی' : 'ثبت دریافتی',
    saveLabel: 'ذخیره',
    showSave: !readOnly,
    presentation: 'stage-create',
    autoFocus: false,
    historyKey: 'funding-deposit-sheet',
    body(host){
      host.classList.add('wbs-deposit-body');
      const fields = document.createElement('div');
      fields.className = 'wbs-deposit-fields';
      const amount = document.createElement('button');
      amount.type = 'button';
      amount.className = 'wbs-input';
      amount.name = 'amount';
      amount.dataset.value = receipt?.amount ? String(receipt.amount) : '';
      amount.textContent = amount.dataset.value ? `${money(amount.dataset.value)} تومان` : 'مبلغ را وارد کنید';
      amount.addEventListener('click', () => openNumpadGeneric(amount.dataset.value, value => {
        amount.dataset.value = String(value || '');
        amount.textContent = amount.dataset.value ? new Intl.NumberFormat('fa-IR').format(Number(amount.dataset.value)) + ' تومان' : 'مبلغ را وارد کنید';
      }, { suffix: ' تومان' }));
      amount.disabled = readOnly;
      fields.appendChild(depositRow('مبلغ', amount));
      const depositDate = dateButton('depositDate', receipt?.depositDate || '');
      depositDate.disabled = readOnly;
      fields.appendChild(depositRow('تاریخ دریافت', depositDate));
      const contacts = contactRepository.list(project.id).filter(contact => contact && !contact.trashed);
      const party = document.createElement('button');
      party.type = 'button';
      party.className = 'wbs-input';
      party.name = 'party';
      party.dataset.value = receipt?.partyContactId ? String(receipt.partyContactId) : '';
      const paintParty = () => {
        const selected = contacts.find(contact => String(contact.id) === String(party.dataset.value));
        party.textContent = selected ? contactName(selected) : (editing && party.dataset.value ? receipt.party : 'انتخاب واریزکننده');
      };
      party.addEventListener('click', () => openSearchPicker({
        title:'انتخاب واریزکننده', listTitle:'مخاطبین', selectedTitle:'واریزکننده منتخب',
        contextKey:`wbs-funding-party:${project.id}`,
        items:contacts.map(contact => ({ id:contact.id, name:contactName(contact) })),
        showStar:false, showAdd:false,
        onSelect:selected => { party.dataset.value = String(selected.id); paintParty(); },
      }));
      party.disabled = readOnly;
      paintParty();
      fields.appendChild(depositRow('واریزکننده', party));
      host.appendChild(fields);
      const note = document.createElement('textarea');
      note.className = 'wbs-inline-description';
      note.name = 'description';
      note.value = receipt?.description || '';
      note.rows = 2;
      note.readOnly = readOnly;
      host.appendChild(fieldRow('توضیح اختیاری', note));
      if(editing && access.canDelete){
        const remove = document.createElement('button');
        remove.type = 'button';
        remove.className = 'wbs-info-row is-danger';
        remove.textContent = 'حذف واریزی';
        remove.addEventListener('click', () => {
          const perform = () => {
            const current = projectRepository.getActiveProject(project.id) || project;
            const nextReceived = poolReceived(current) - (Number(receipt.amount) || 0);
            if(!receiptTotalAllowed(current, nextReceived)){
              window.KarhaUI?.showToast?.(RECEIPT_BLOCKED);
              return;
            }
            projectRepository.updateProject(project.id, row => ({
              ...row,
              fundingReceipts:(row.fundingReceipts || []).map(item => String(item.id) === String(receipt.id)
                ? { ...item, trashed:true, updatedAt:Date.now() }
                : item),
            }));
            markDirty(project.id);
            persist({ local:false });
            closeWbsSheet();
            refresh();
          };
          if(typeof window.KarhaUI?.openConfirm === 'function') window.KarhaUI.openConfirm('این واریزی حذف شود؟', perform, 'حذف');
          else if(window.confirm?.('این واریزی حذف شود؟')) perform();
        });
        host.appendChild(remove);
      }
    },
    onSave(host){
      const amount = Number(host.querySelector('[name="amount"]').dataset.value || 0);
      const depositDate = host.querySelector('[name="depositDate"]').dataset.value;
      const partyButton = host.querySelector('[name="party"]');
      const partyId = partyButton.dataset.value;
      if(!amount || !depositDate || !partyId){
        window.KarhaUI?.showToast?.('مبلغ، تاریخ دریافت و واریزکننده لازم است');
        return false;
      }
      const partyContact = contactRepository.get(project.id, partyId);
      let blocked = false;
      projectRepository.updateProject(project.id, current => {
        const without = (current.fundingReceipts || []).filter(row => !editing || String(row.id) !== String(receipt.id));
        const nextReceived = without.filter(row => row && !row.trashed).reduce((sum, row) => sum + (Number(row.amount) || 0), 0) + amount;
        if(!receiptTotalAllowed(current, nextReceived)){
          blocked = true;
          return current;
        }
        const nextReceipt = {
          ...(receipt || {}),
          id: receipt?.id || uid(),
          amount,
          depositDate,
          partyContactId: partyId,
          party: contactName(partyContact),
          description: host.querySelector('[name="description"]').value.trim(),
          allocations: (current.fundingReceipts || []).find(row => String(row.id) === String(receipt?.id))?.allocations || [],
          createdAt: receipt?.createdAt || Date.now(),
          updatedAt: Date.now(),
        };
        return {
          ...current,
          fundingAllocations: !editing && fundingReceiptsOf(current).length === 0 ? [] : (current.fundingAllocations || []),
          fundingReceipts: editing
            ? (current.fundingReceipts || []).map(row => String(row.id) === String(receipt.id) ? nextReceipt : row)
            : [...(current.fundingReceipts || []), nextReceipt],
        };
      });
      if(blocked){
        window.KarhaUI?.showToast?.(RECEIPT_BLOCKED);
        return false;
      }
      markDirty(project.id);
      persist({ local:false });
      refresh();
      return true;
    },
  });
}

function renderFundingPanel(project, refresh, access){
  const frame = document.createElement('section');
  frame.className = 'wbs-funding-frame wbs-view-frame';
  const header = document.createElement('div');
  header.className = 'wbs-view-header wbs-view-toolbar wbs-frame-header wbs-funding-toolbar';
  const title = document.createElement('strong');
  title.className = 'wbs-funding-title';
  title.textContent = 'دریافتی‌ها';
  header.appendChild(title);
  if(access.canWrite) header.appendChild(budgetButton(project, refresh));

  const body = document.createElement('div');
  body.className = 'wbs-funding-list wbs-view-body';
  const receipts = fundingReceiptsOf(project);
  body.append(
    fundingRow('مجموع دریافتی:', `${money(receipts.reduce((sum, row) => sum + (Number(row.amount) || 0), 0))} تومان`, 'is-summary'),
    fundingRow('مانده:', `${money(poolRemaining(project))} تومان`, 'is-summary'),
  );
  receipts
    .map((receipt, index) => ({ receipt, number:index + 1 }))
    .sort((a, b) => String(b.receipt.depositDate || '').localeCompare(String(a.receipt.depositDate || '')) || Number(b.receipt.createdAt || 0) - Number(a.receipt.createdAt || 0))
    .forEach(({ receipt, number }) => {
      body.appendChild(fundingRow(
        `دریافتی شماره ${new Intl.NumberFormat('fa-IR').format(number)} | ${numericJalaliDate(receipt.depositDate)}`,
        `${money(receipt.amount)} تومان`,
        'is-action',
        () => openDepositSheet(project, refresh, receipt, access),
      ));
    });
  frame.append(header, body);
  return frame;
}

function fundingRow(label, value, className = '', onClick = null){
  const row = document.createElement(onClick ? 'button' : 'div');
  row.className = `wbs-funding-row${className ? ` ${className}` : ''}`;
  if(onClick){
    row.type = 'button';
    row.addEventListener('click', onClick);
  }
  const labelEl = document.createElement('span');
  labelEl.textContent = label;
  const valueEl = document.createElement('span');
  valueEl.className = 'wbs-funding-amount';
  valueEl.textContent = value;
  row.append(labelEl, valueEl);
  return row;
}

function barPath(height){
  const safeHeight = Math.max(0, Math.min(BAR_HEIGHT, height));
  const top = BAR_HEIGHT - safeHeight;
  const radius = Math.min(BAR_RADIUS, safeHeight, BAR_WIDTH / 2);
  return `M0 ${BAR_HEIGHT}V${top + radius}Q0 ${top} ${radius} ${top}H${BAR_WIDTH - radius}Q${BAR_WIDTH} ${top} ${BAR_WIDTH} ${top + radius}V${BAR_HEIGHT}Z`;
}

function renderBar(bucket, max, allocated){
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.classList.add('wbs-costline-bar');
  svg.setAttribute('viewBox', `0 0 ${BAR_WIDTH} ${BAR_HEIGHT}`);
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('focusable', 'false');
  const height = Math.max(4, (bucket.total / max) * BAR_HEIGHT);
  const planned = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  planned.classList.add('wbs-costline-bar-planned');
  planned.setAttribute('d', barPath(height));
  svg.appendChild(planned);
  if(allocated > 0){
    const funded = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    funded.classList.add('wbs-costline-bar-funded');
    funded.setAttribute('d', barPath(Math.min(height, (allocated / max) * BAR_HEIGHT)));
    svg.appendChild(funded);
  }
  return svg;
}

function renderMoney(value, { className = '', negative = false } = {}){
  const line = document.createElement('span');
  line.className = `wbs-costline-value${className ? ` ${className}` : ''}`;
  const amount = document.createElement('span');
  amount.textContent = `${money(chartMoney(value))}${negative ? '-' : ''}`;
  const unit = document.createElement('small');
  unit.textContent = 'تومان';
  line.append(amount, unit);
  return line;
}

function bucketFundingBreakdown(project, bucket, source){
  const coveredIn = fundingCoverage(project, source === 'actual' ? bucket.works : undefined);
  const cards = bucket.works.map(work => ({
    work,
    allocated: coveredIn(work.id, bucket),
  }));
  return {
    cards,
    total: cards.reduce((sum, card) => sum + card.allocated, 0),
  };
}

function renderChart(model, coveredIn, onSelect){
  const wrap = document.createElement('div');
  wrap.className = 'wbs-costline-chart wbs-view-body';
  const scroll = document.createElement('div');
  scroll.className = 'wbs-costline-scroll';
  const axis = document.createElement('div');
  axis.className = 'wbs-costline-axis';
  const max = Math.max(1, ...model.buckets.map(bucket => bucket.total));
  if(!model.buckets.length){
    wrap.innerHTML = '<div class="empty-state">کاری با تاریخ شروع و برآورد ثبت نشده است.</div>';
    return wrap;
  }
  model.buckets.forEach(bucket => {
    const col = document.createElement('button');
    col.type = 'button';
    col.className = 'wbs-costline-col';
    const allocated = bucket.works.reduce((sum,work)=>sum+Math.min(work.sliceAmount,coveredIn(work.id,bucket)),0);
    const shortage = Math.max(0, bucket.total - allocated);
    col.setAttribute('aria-label', `${bucket.label}، مورد نیاز ${money(chartMoney(bucket.total))} تومان، تأمین شده ${money(chartMoney(allocated))} تومان، کسری ${money(chartMoney(shortage))} تومان`);
    const values = document.createElement('span');
    values.className = 'wbs-costline-values';
    values.append(
      renderMoney(bucket.total),
      renderMoney(allocated, { className:'is-funded' }),
      renderMoney(shortage, { className:'is-shortage', negative:shortage > 0 }),
    );
    const label = document.createElement('span');
    label.className = 'wbs-costline-label';
    label.textContent = bucket.label;
    col.append(values, renderBar(bucket, max, allocated), label);
    col.addEventListener('click', () => onSelect(bucket));
    axis.appendChild(col);
  });
  scroll.appendChild(axis);
  wrap.appendChild(scroll);
  return wrap;
}

function receiptRemaining(receipt){
  const used = (receipt.allocations || []).reduce((sum, item) => sum + (Number(item.amount) || 0), 0);
  return Math.max(0, (Number(receipt.amount) || 0) - used);
}

function bucketFundingLimit(project, work, bucket){
  const covered = bucket ? allocatedForBucket(project, work.id, bucket) : allocatedForTask(project, work.id);
  return Math.min(Number(bucket ? work.sliceAmount : work.amount) || 0, covered + poolRemaining(project));
}

function costlineDetailRow(label, value, className = ''){
  const row = document.createElement('div');
  row.className = `wbs-costline-detail-row${className ? ` ${className}` : ''}`;
  const labelEl = document.createElement('span');
  labelEl.textContent = label;
  const valueEl = document.createElement('span');
  valueEl.textContent = value;
  row.append(labelEl, valueEl);
  return row;
}

function openBucketSheet(project, initialBucket, refresh, access, source){
  let bucket = initialBucket;
  openWbsSheet({
    title: `برآورد هزینه ${bucket.label}`,
    historyKey: 'costline-bucket-sheet',
    showSave: false,
    closeOnBackdrop: false,
    presentation: 'stage-create',
    body(host){
      host.classList.add('wbs-costline-sheet');
      const paint = () => {
        host.replaceChildren();
      const current = projectRepository.getActiveProject(project.id) || project;
      const pool = document.createElement('div');
      pool.className = 'wbs-costline-balance';
      pool.append(
        Object.assign(document.createElement('span'), { textContent:'مانده دریافتی' }),
        Object.assign(document.createElement('span'), { textContent:`${money(poolRemaining(current))} تومان` }),
      );
      host.appendChild(pool);
      const { cards, total } = bucketFundingBreakdown(current, bucket, source);
      host.appendChild(costlineDetailRow('جمع وجه اختصاص داده شده در این بازه', `${money(total)} تومان`));
      if(!bucket.works.length){
        const empty = document.createElement('p');
        empty.className = 'wbs-costline-empty';
        empty.textContent = 'کاری در این بازه نیست';
        host.append(empty);
        return;
      }
      cards.sort((a, b) => Number(b.allocated > 0) - Number(a.allocated > 0));
      cards.forEach(({ work, allocated }) => {
        const slice = Number(work.sliceAmount) || 0;
        const card = document.createElement('article');
        card.className = 'wbs-costline-work';
        const heading = document.createElement('div');
        heading.className = 'wbs-costline-work-heading';
        const parent = document.createElement('strong');
        parent.textContent = work.path || work.text || '—';
        const stage = document.createElement('span');
        stage.textContent = `مرحله ${work.text || '—'}`;
        heading.append(parent, stage);
        const dateRow = costlineDetailRow('تاریخ', `${slashDate(work.start)} تا ${slashDate(work.end)}`);
        const totalRow = costlineDetailRow('برآورد کل', `${money(work.amount)} تومان`);
        const needRow = costlineDetailRow(sliceNeedLabel(project), `${money(slice)} تومان`);
        const accrualOptions = FUNDING_ACCRUAL.map(([id,name])=>({id,name}));
        const modeRow = document.createElement('div');
        modeRow.className = 'wbs-costline-control-row';
        const modeLabel = document.createElement('span');
        modeLabel.textContent = 'نحوه تأمین';
        const mode = document.createElement('button');
        mode.type = 'button';
        mode.className = 'wbs-costline-mode';
        mode.dataset.value = work.accrual || 'spread';
        mode.disabled = !access.canWrite;
        const paintMode = () => {
          mode.textContent = accrualOptions.find(option => option.id === mode.dataset.value)?.name || accrualOptions[0].name;
        };
        const modeMenu = document.createElement('div');
        modeMenu.className = 'wbs-costline-mode-menu';
        modeMenu.hidden = true;
        accrualOptions.forEach(option => {
          const item = document.createElement('button');
          item.type = 'button';
          item.textContent = option.name;
          item.addEventListener('click', () => {
            modeMenu.hidden = true;
            changeAccrual(project,work,option.id,()=>{
              const updated = projectRepository.getActiveProject(project.id) || project;
              const {range,originWeekday}=projectPeriod(project);
              const model = plannedCostline(updated.tasks || [], {
                rangeId:range.id, originWeekday, works:costlineWorksForSource(updated, source),
              });
              const ids = new Set(initialBucket.works.map(item => String(item.id)));
              const works = model.works.filter(item => ids.has(String(item.id)))
                .map(item => ({...item,sliceAmount:sliceShare(item,initialBucket)})).filter(item => item.sliceAmount > 0);
              bucket = {...initialBucket,works,total:works.reduce((sum,item) => sum+item.sliceAmount,0)};
              refresh();
              paint();
            });
          });
          modeMenu.appendChild(item);
        });
        mode.addEventListener('click', event => {
          event.stopPropagation();
          modeMenu.hidden = !modeMenu.hidden;
          if(!modeMenu.hidden) queueMicrotask(() => document.addEventListener('click', () => { modeMenu.hidden = true; }, { once:true }));
        });
        paintMode();
        modeRow.append(modeLabel, mode, modeMenu);
        card.append(heading, modeRow, dateRow, totalRow, needRow);
        const owner=findInTree(current.tasks||[],work.itemId)?.item;
        const task=owner?.workTasks?.find(item=>!item.trashed && String(item.id)===String(work.id));
        if(task && access.canWrite){
          const edit=document.createElement('button');
          edit.type='button';
          edit.className='wbs-costline-manual';
          edit.textContent='ویرایش برآورد کل';
          edit.onclick=()=>{
            closeWbsSheet();
            editEstimate(project.id,owner.id,task.id,refresh);
          };
          card.append(edit);
        }
        if(access.canWrite){
          const plan = document.createElement('button');
          plan.type = 'button';
          plan.className = 'wbs-costline-manual';
          plan.textContent = 'برنامهٔ پرداخت';
          plan.onclick = () => openCostPaymentPlan(current,work,refresh);
          card.append(plan);
          if(allocatedForTask(current,work.id)<work.amount){
            const move = document.createElement('button');
            move.type = 'button';
            move.className = 'wbs-costline-manual';
            move.textContent = 'انتقال ماندهٔ تأمین‌نشده';
            move.onclick = () => openFundingBalanceDate(current,work,refresh);
            card.append(move);
          }
        }
        const assignLabel = document.createElement('span');
        assignLabel.className = 'wbs-costline-fund-slice';
        const spread = !!work.paymentPlan?.length || work.accrual !== 'start' && work.accrual !== 'end';
        const fundingBucket = spread ? null : bucket;
        const editableAmount = spread ? allocatedForTask(projectRepository.getActiveProject(project.id) || project, work.id) : allocated;
        if(spread){
          card.appendChild(costlineDetailRow('پوشش بودجه در این دوره', `${money(allocated)} تومان`));
          const shortageDay = firstFundingShortage(work, bucket, allocated);
          if(shortageDay != null) card.appendChild(costlineDetailRow('اولین روز کسری در این دوره', formatJalaliDisplay(jalaliFromDay(shortageDay))));
        }
        assignLabel.textContent = spread ? 'کل بودجهٔ اختصاص‌یافته به کار' : 'وجه اختصاص داده شده';
        const manual = document.createElement('button');
        manual.type = 'button';
        manual.className = 'wbs-costline-manual';
        manual.disabled = !access.canWrite;
        manual.textContent = editableAmount > 0 ? `${money(editableAmount)} تومان` : 'وارد کردن مبلغ';
        manual.addEventListener('click',()=>openEstimateAllocation(project,work,fundingBucket,()=>{refresh();paint();}));
        const allocationRow = document.createElement('div');
        allocationRow.className = 'wbs-costline-allocation-row';
        allocationRow.append(assignLabel, manual);
        card.appendChild(allocationRow);
        host.appendChild(card);
      });
      };
      paint();
    },
  });
}




function slashDate(value){
  const parts = String(value || '').split(/[\/\-]/);
  if(parts.length < 3) return value || '—';
  return parts.slice(0, 3).map(part => toPersianDigits(String(Number(part)))).join('/');
}

function sliceNeedLabel(project){
  const {range}=projectPeriod(project);
  const period = { day:'این تاریخ', week:'این هفته', week2:'این دوهفته', month:'این ماه', quarter:'این فصل', year:'این سال' }[range.id] || 'این بازه';
  return `وجه مورد نیاز ${period}`;
}

function accrualChangeCopy(from, to, amount, work){
  const funded = `${money(amount)} تومان`;
  const range = `${formatJalaliDisplay(work.start) || work.start || '—'} تا ${formatJalaliDisplay(work.end) || work.end || '—'}`;
  const share = 'سهم بازه‌ها از نو حساب می‌شود.';
  const copy = {
    'start->end': [`${funded} از ابتدای کار برداشته می‌شود و یکجا به انتهای کار منتقل می‌شود. ${share}`, 'انتقال به انتها'],
    'end->start': [`${funded} از انتهای کار برداشته می‌شود و یکجا به ابتدای کار منتقل می‌شود. ${share}`, 'انتقال به ابتدا'],
    'start->spread': [`${funded} به‌ترتیب نیاز روزهای ${range} را پوشش می‌دهد. ${share}`, 'پخش روی مدت'],
    'spread->start': [`${funded} از پخش روزانه جمع می‌شود و یکجا به ابتدای کار منتقل می‌شود. ${share}`, 'انتقال به ابتدا'],
    'end->spread': [`${funded} به‌ترتیب نیاز روزهای ${range} را پوشش می‌دهد. ${share}`, 'پخش روی مدت'],
    'spread->end': [`${funded} از پخش روزانه جمع می‌شود و یکجا به انتهای کار منتقل می‌شود. ${share}`, 'انتقال به انتها'],
  };
  return copy[`${from}->${to}`] || [`زمان تأمین عوض می‌شود. ${share}`, 'تأیید'];
}

function openEstimateAllocation(project,work,bucket,refresh){
  const live=()=>projectRepository.getActiveProject(project.id) || project;
  const limit=()=>bucketFundingLimit(live(),work,bucket);
  const visible=bucket?allocatedForBucket(live(),work.id,bucket):allocatedForTask(live(),work.id);
  openNumpadGeneric(visible || '',value=>{
    const next=Number(value)||0;
    const allowed=limit();
    if(next>allowed){
      window.KarhaUI?.showToast?.('حداکثر مبلغ مجاز '+money(allowed)+' تومان است');
      return false;
    }
    if(!saveBucketFunding(project.id,work.id,bucket,next))return false;
    refresh();
    return true;
  },{suffix:' تومان',validate:value=>{
    const allowed=limit();
    return Number(value||0)<=allowed?'':'حداکثر مبلغ مجاز '+money(allowed)+' تومان است';
  }});
}

function changeAccrual(project,work,value,onChanged){
  if(value===work.accrual)return;
  const live=projectRepository.getActiveProject(project.id) || project;
  const funded=allocatedForTask(live,work.id);
  const apply=()=>{
    projectRepository.updateProject(project.id,row=>setAccrual(row,work.id,value));
    markDirty(project.id);
    persist({local:false});
    onChanged();
  };
  if(funded && typeof window.KarhaUI?.openConfirm==='function'){
    const [message,label]=accrualChangeCopy(work.accrual,value,funded,work);
    window.KarhaUI.openConfirm(message,apply,label);
  }else apply();
}

function saveBucketFunding(projectId, taskId, bucket, amount){
  const result = { ok:true };
  projectRepository.updateProject(projectId, row => {
    const saved = bucket ? setBucketFunding(row, taskId, bucket, amount) : setTaskFunding(row, taskId, amount);
    if(!saved.ok){
      result.ok = false;
      result.reason = saved.reason;
      return row;
    }
    return saved.project;
  });
  if(!result.ok){
    window.KarhaUI?.showToast?.(result.reason === 'budget' ? 'مانده بودجه کافی نیست' : 'مبلغ از سقف برآورد بیشتر است یا زمان کار تغییر کرده');
    return false;
  }
  markDirty(projectId);
  persist({ local:false });
  return true;
}

function setAccrual(project, taskId, accrual){
  const walk = nodes => (nodes || []).map(node => {
    if(!node) return node;
    const workTasks = (node.workTasks || []).map(task => String(task.id) === String(taskId) ? { ...task, fundingAccrual: accrual, updatedAt:Date.now() } : task);
    const self = String(node.id) === String(taskId) ? { ...node, fundingAccrual: accrual, updatedAt:Date.now() } : node;
    return { ...self, workTasks, subtasks: walk(node.subtasks) };
  });
  return placeCardFunding({ ...project, tasks: walk(project.tasks) }, taskId);
}

export function resetCostlineState(){
  estimateFilters.clear();
  closeWbsSheet();
}

function budgetButtonFor(label,action){
  const button=document.createElement('button');
  button.type='button';
  button.textContent=label;
  if(action)button.onclick=action;
  return button;
}

function budgetDisclosure(label,content){
  const panel=document.createElement('details');
  panel.className='estimate-panel';
  const heading=document.createElement('summary');
  heading.textContent=label;
  panel.append(heading,content);
  return panel;
}

function renderRequest(host,need,scoped){
  host.classList.add('estimate-request');
  const table=document.createElement('table');
  const head=table.createTHead().insertRow();
  for(const name of ['کار','کسری قبل','این دوره','تأمین دوره','مانده']){
    const th=document.createElement('th');
    th.textContent=name;
    head.append(th);
  }
  const body=table.createTBody();
  for(const line of need.lines){
    const row=body.insertRow();
    const cell=row.insertCell();
    cell.textContent=line.work.text;
    cell.title=line.work.path;
    for(const key of ['overdue','scheduled','covered','remaining'])row.insertCell().textContent=money(line[key]);
  }
  host.append(costlineDetailRow('نیاز به تأمین بودجه','تومان'));
  if(need.lines.length)host.append(table);
  for(const [label,value] of [['کسری دوره‌های قبل',need.overdue],['برآورد این دوره',need.scheduled],
    ['تأمین‌شدهٔ این دوره',need.covered],['موجودی آزاد قابل کسر',need.free],['درخواست از کارفرما',need.total]]){
    host.append(costlineDetailRow(label,money(value)));
  }
  if(scoped)host.append('مانده آزاد کل پروژه از گزارش فیلترشده کم نشده است.');
  for(const [title,items] of [['بدون تاریخ تأمین',need.undated],['تکمیل‌شده با مانده تخصیص · نیازمند بررسی',need.review]]){
    if(!items.length)continue;
    const list=document.createElement('div');
    for(const work of items)list.append(costlineDetailRow(work.text,work.path));
    host.append(budgetDisclosure(title+' ('+money(items.length)+')',list));
  }
}

function downloadEstimate(groups,project,coverage,request,period){
  if(request){
    const rows=[[rangeText(period),'تومان'],['کار','کسری قبل','این دوره','تأمین دوره','مانده']];
    for(const line of request.lines)rows.push([line.work.text,line.overdue,line.scheduled,line.covered,line.remaining]);
    rows.push(['کسری قبل',request.overdue],['برآورد دوره',request.scheduled],['تأمین دوره',request.covered],
      ['موجودی آزاد قابل کسر',request.free],['درخواست از کارفرما',request.total]);
    return saveCsv(rows,project);
  }
  const allocations=allocationTotals(project);
  const rows=[['مرحله','کار','نوع','شروع','پایان','برآورد (تومان)','تخصیص (تومان)','مسیر تأمین','روش پرداخت','زمان تأمین']];
  const label=(options,key)=>options.find(([value])=>value===key)?.[1]||'';
  for(const group of groups)for(const w of group.works)rows.push([
    w.path,w.text,w.type,group.whole?w.start:jalaliFromDay(group.startDay),group.whole?w.end:jalaliFromDay(group.endDay),
    w.unpriced?'':w.sliceAmount,group.whole?(allocations.get(String(w.id))||0):Math.min(w.sliceAmount,coverage(w.id,group)),
    label(FUNDING_ROUTES,w.fundingRoute),label(PAYMENT_METHODS,w.paymentMethod),label(FUNDING_ACCRUAL,w.accrual)]);
  saveCsv(rows,project);
}

function saveCsv(rows,project){
  const quote=value=>'"'+String(value??'').replace(/^\s*[=+@-]/,"'$&").replaceAll('"','""')+'"';
  const csv=rows.map(row=>row.map(quote).join(',')).join('\r\n');
  const link=document.createElement('a');
  link.href=URL.createObjectURL(new Blob(['\uFEFF',csv],{type:'text/csv;charset=utf-8'}));
  link.download='برآورد '+project.name+'.csv';
  link.click();
  setTimeout(()=>URL.revokeObjectURL(link.href),1000);
}
