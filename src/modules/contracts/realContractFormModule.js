import {contractProjectPath,contractLinks,linkKey,taskTargets} from '../../domain/wbs/taskLinks.js';
import {projectPermissionState} from '../roleManagement/permissionState.js';
import {selectableWbsTree,openExecutionBranchFilter} from '../wbs/executionBranchFilter.js';
import { responsibleContactPicker } from '../../ui/responsibleContactPicker.js';
import { projectResponsibleIds } from '../projectSettings/projectDetailsDomain.js';
import {openContractReasonSheet} from './contractReasonSheet.js';
import {saveContractHandoff} from './contractHandoffApi.js';
import {hasPaidContractDocument,isContractDraftForEdit,reviseContract} from '../../domain/contractRevision.js';
import {contractRepository} from '../../data/contractRepository.js';
import { MANAGEMENT_CONTRACT_TEMPLATE_ID } from '../../data/defaultProjectCatalogue.js';
import { confirmSaosaWorkspaceSave, isSaosaHost } from '../../cloud/saosaWorkspaceSync.js';
import { canWriteProjectModule } from '../roleManagement/permissionState.js';
import { currentExecutionActor } from '../wbs/executionActor.js';
import { closeWbsSheet, openWbsSheet } from '../wbs/wbsSheet.js';
import { ensureOperationRows, renderQuantityRows, syncContractAmount } from './contractPricing.js';
import { contractDocumentMarkup } from './contractDocument.js';
import {mountContractDocumentPreview} from './contractDocumentAttachments.js';
import { projectContext } from '../../core/projectContext.js';
import { projectRepository } from '../../data/projectRepository.js';
import { contractApi } from '../../domain/contractApi.js';
import * as realContractDomain from './realContractDomain.js';
import { saveRealContract } from './realContractPersistence.js';
import { openRetentionBasisPicker } from './retentionBasisPicker.js';
import * as contractPickers from './contractPickers.js';
import * as contractTemplatesDomain from './contractTemplatesDomain.js';
import * as paymentStagesModule from './paymentStagesModule.js';
import * as contractItemInteractions from './contractItemInteractions.js';
import { mountContractPrintPage } from './contractTemplateFormModule.js';

let state = null;
let disposeDocumentPreview=null;
let dirty = false;
let editingId = null;
let inlineAddState = null;
let activeProjectId = null;
let pendingCompletion = null;
let reviewEdit=null;
let originalContract=null;
let confirmingCompletion = false;
// True only while the current browser entry is owned by this mounted form.
// A popstate consumes that entry before requestClose runs, so this is ownership
// of the real stack entry rather than merely a record that open once pushed.

function activeProject(projectId = null) {
  const id =
    projectId ||
    projectContext.getProjectId?.() ||
    projectContext.getActiveProjectId?.();

  if (!id) return null;

  return projectRepository.getActiveProject(id);
}

function legacy(name, ...args) {
  if (typeof window !== 'undefined' && typeof window[name] === 'function') return window[name](...args);
  if (typeof window !== 'undefined' && typeof window.KarhaLegacy?.[name] === 'function') return window.KarhaLegacy[name](...args);
  return undefined;
}

function helper(name, ...args) {
  if (typeof window !== 'undefined' && typeof window.KarhaUI?.[name] === 'function') {
    return window.KarhaUI[name](...args);
  }
  return legacy(name, ...args);
}

function contractShell(name, ...args) {
  if (typeof window !== 'undefined' && typeof window.KarhaContractShell?.[name] === 'function') {
    return window.KarhaContractShell[name](...args);
  }
  return helper(name, ...args);
}

function currentProject() {
  return activeProject(activeProjectId);
}

function openFormShell(projectId) {
  const opened = contractShell('openRealContractFormShell', projectId);
  if (opened !== true) return false;
  window.KarhaContractHistory?.enterForm();
  return true;
}

function closeFormShell(fromPopState = false) {
  contractShell('closeRealContractFormShell', fromPopState);
  window.KarhaContractHistory?.leaveForm(fromPopState);
}

function ftCreateRoot(parent) {
  const root = document.createElement('div');
  root.className = 'form-template';
  parent.appendChild(root);
  return root;
}

function ftTextRow(root, label, value, onChange, opts = {}) {
  const row = document.createElement('div');
  row.className = opts.inline ? 'ft-row contract-inline-text' : 'ft-row ft-stack';

  const lab = document.createElement('div');
  lab.className = 'ft-label';
  lab.textContent = label;

  const input = document.createElement('input');
  input.type = opts.inputType || 'text';
  input.className = 'ft-input';
  input.value = String(value ?? '');
  input.placeholder = opts.placeholder || label;
  if (opts.readonly) input.readOnly = true;
  input.oninput = () => {
    onChange?.(input.value);
    if (opts.dirty !== false) dirty = true;
  };

  row.append(lab, input);
  root.appendChild(row);
  return row;
}

export function ftSelectRow(root, label, displayValue, onOpen, opts = {}) {
  const row = document.createElement('div');
  row.className = 'ft-row ft-tap';

  const lab = document.createElement('div');
  lab.className = 'ft-label';
  lab.textContent = label + (opts.hideColon ? '' : ':');

  const val = document.createElement('div');
  val.className = 'ft-value' + (displayValue ? '' : ' ft-placeholder');
  val.textContent = displayValue || opts.placeholder || 'انتخاب';

  row.append(lab, val);
  row.onclick = event => {
    event.preventDefault();
    onOpen?.();
  };
  root.appendChild(row);
  return row;
}

function ftDateRow(root, label, value, onChange, opts = {}) {
  const display = value ? (helper('formatJalaliDisplay', value) ?? String(value)) : '';
  return ftSelectRow(root, label, display, () => {
    helper('openJalaliPicker', value || helper('todayJalaliStr'), next => {
      onChange?.(next);
      if (opts.dirty !== false) dirty = true;
      renderContractForm();
    }, { maxToday: !!opts.maxToday });
  }, { placeholder: opts.placeholder || 'انتخاب تاریخ' });
}

export function ftNumberRow(root, label, value, onChange, opts = {}) {
  let display = '';
  if (value !== '' && value != null && String(value).length) {
    const normalized = helper('toEnglishDigits', String(value)) ?? value;
    const raw = String(normalized).replace(/[^\d.]/g, '');
    const shown = opts.group === false
      ? (helper('toPersianDigits', raw) ?? raw).replace('.', '٫')
      : (helper('formatCost', raw) ?? raw);
    display = (opts.prefix || '') + shown + (opts.suffix ? ` ${opts.suffix}` : '');
  }

  return ftSelectRow(root, label, display, () => {
    helper('openNumpadGeneric', value || '', raw => {
      onChange?.(raw);
      if(opts.onCommit) opts.onCommit();
      else {
        if (opts.dirty !== false) dirty = true;
        renderContractForm();
      }
    }, {
      suffix: opts.suffix || '',
      maxLen: opts.maxLen || 16,
      group: opts.group !== false,
      allowDecimal: !!opts.allowDecimal,
      validate: opts.validate,
      prefix: opts.prefix || ''
    });
  }, { placeholder: opts.placeholder || 'وارد کنید' });
}

function ftCalcRow(root, text) {
  const row = document.createElement('div');
  row.className = 'ft-calc';
  row.textContent = text;
  root.appendChild(row);
  return row;
}

export function renderContractSavebar({onSave,onComplete,onCancel}){
  const bar = document.createElement('div');
  bar.className = 'real-contract-savebar';

  const save = document.createElement('button');
  save.className = 'if-save';
  save.textContent = 'ذخیره';
  save.onclick = onSave;

  const cancel = document.createElement('button');
  cancel.className = 'if-cancel';
  cancel.textContent = 'انصراف';
  cancel.onclick = onCancel;

  const complete=document.createElement('button');complete.className='if-complete';complete.textContent='اعلام تکمیل';
  complete.onclick=onComplete;
  bar.append(save);
  if(onComplete)bar.append(complete);
  bar.append(cancel);
  return bar;
}

export function ftAmountSummary(root,label,amount){
  const display=(helper('formatCost',amount) ?? String(amount||0))+' تومان';
  const row=ftSelectRow(root,label,display,null);
  row.onclick=null;
  row.classList.remove('ft-tap');
  row.classList.add('contract-amount-summary');
  return row;
}

function contactDisplayName(contact) {
  if (!contact) return 'مخاطب';
  return [contact.firstName, contact.lastName].filter(Boolean).join(' ') || contact.name || 'مخاطب';
}

function pickerChanged() {
  dirty = true;
  renderContractForm();
}

function openContractPicker(kind) {
  const project = currentProject();
  if (!project || !state) return false;

  const closePicker = () => {
    if (typeof window?.KarhaSearchTemplate?.close === 'function') window.KarhaSearchTemplate.close(false);
    else helper('closeSearchTemplate', false);
  };
  const addContact = () => {
    closePicker();
    const people = window?.KarhaApp?.modules?.get('people');
    if (typeof people?.openContactForm === 'function') {
      people.openContactForm(null, {
        pickerMode:true,
        ...(kind === 'contractor' ? { activityId: state.activityId } : {}),
        onCreated: created => {
          const item={id:created.id};
          if(kind==='contractor') contractPickers.selectContractor(project.id,state,item);
          else contractPickers.selectEmployer(project.id,state,item);
          pickerChanged();
        }
      });
    } else helper('showToast', 'افزودن مخاطب در دسترس نیست');
  };
  const addActivity = () => {
    closePicker();
    const activities=window?.KarhaApp?.modules?.get('activities');
    activities?.openActivityForm?.({pickerMode:true,onCreated:created=>{
      contractPickers.selectActivity(project.id,state,{id:created.id});
      pickerChanged();
    }});
  };

  if (kind === 'contractor') return contractPickers.openContractorPicker(project.id, state, pickerChanged, addContact);
  if (kind === 'employer') return contractPickers.openEmployerPicker(project.id, state, pickerChanged, addContact);
  if (kind === 'activity') return contractPickers.openActivityPicker(project.id, state, pickerChanged, addActivity);
  return contractPickers.openProjectItemPicker(project.id, state, pickerChanged);
}

function makeInlineContractItem(text) {
  return {
    id: 'rc_' + Date.now() + '_' + Math.random().toString(36).slice(2, 8),
    text: String(text || '').trim(),
    number: '',
    children: []
  };
}

function focusInlineAdd() {
  setTimeout(() => {
    document.querySelector('#realContractRootInlineAddInput, .real-contract-inline-add-input')?.focus();
  }, 0);
}

function commitContractInlineAdd(kind, parentId, input, keepFocus) {
  if (kind !== 'real' || !state) return false;
  const value = String(input?.value || '').trim();
  if (!value) return false;

  if (parentId) {
    const parent = contractItemInteractions.findItem(state.items, parentId);
    if (!parent) return false;
    if (!Array.isArray(parent.children)) parent.children = [];
    parent.children.push(makeInlineContractItem(value));
  } else {
    state.items.push(makeInlineContractItem(value));
  }

  realContractDomain.renumberRealContractItems(state.items);
  dirty = true;
  input.value = '';
  inlineAddState = keepFocus ? { parentId: parentId ?? null } : null;
  renderContractForm();
  if (keepFocus) focusInlineAdd();
  return true;
}

function renderContractInlineAddRow(parentId = null) {
  const row = document.createElement('div');
  row.className = 'ctf-add-input-row contract-inline-add-row';

  const input = document.createElement('textarea');
  input.className = 'ctf-inline-input real-contract-inline-add-input';
  input.placeholder = parentId ? 'بند را وارد کنید…' : 'ماده را وارد کنید…';
  input.rows = 1;
  input.wrap = 'soft';
  input.enterKeyHint = 'enter';
  const grow = () => {
    input.style.height = 'auto';
    input.style.height = Math.max(42, input.scrollHeight) + 'px';
  };
  input.addEventListener('input', grow);
  input.onkeydown = event => {
    if (event.key === 'Escape') {
      inlineAddState = null;
      renderContractForm();
    }
  };
  setTimeout(grow, 0);

  const confirm = document.createElement('button');
  confirm.type = 'button';
  confirm.className = 'ctf-inline-confirm';
  confirm.textContent = 'ثبت';
  confirm.onclick = event => {
    event.preventDefault();
    event.stopPropagation();
    commitContractInlineAdd('real', parentId, input, false);
  };

  const cancel = document.createElement('button');
  cancel.type = 'button';
  cancel.className = 'ctf-inline-cancel';
  cancel.textContent = 'لغو';
  cancel.onclick = () => {
    inlineAddState = null;
    renderContractForm();
  };

  row.append(input, confirm, cancel);
  return row;
}

function renderContractRootInlineAddRow() {
  if (inlineAddState?.parentId === null) {
    const row = renderContractInlineAddRow(null);
    const input = row.querySelector('textarea');
    if (input) input.id = 'realContractRootInlineAddInput';
    setTimeout(() => input?.focus(), 0);
    return row;
  }

  const add = document.createElement('button');
  add.type = 'button';
  add.className = 'ctf-add-band';
  add.textContent = '+ افزودن ماده';
  add.onclick = () => {
    inlineAddState = { parentId: null };
    renderContractForm();
    focusInlineAdd();
  };
  return add;
}

function renderRealContractRow(item, list, index, isChild) {
  const row = document.createElement('div');
  row.className = isChild ? 'ctf-row ctf-material-row' : 'ctf-row ctf-band-row';
  if (isChild) {
    row.dataset.realContractDragId = item.id;
    row.dataset.contractDragId = item.id;
  }

  const grip = document.createElement('button');
  grip.type = 'button';
  grip.className = 'ctf-grip';
  grip.innerHTML = helper('svgGrip') || '⋮⋮';
  grip.title = isChild ? 'جابه‌جایی بند' : 'جابه‌جایی ماده';
  grip.onpointerdown = event => contractItemInteractions.attachPointerDrag({
    handle: event.currentTarget,
    list,
    id: item.id,
    kind: 'real',
    state: { items: state.items },
    onDirty: () => { dirty = true; },
    onRender: () => renderContractForm()
  });

  const number = document.createElement('span');
  number.className = 'ctf-num';
  number.textContent = helper('toPersianDigits', item.number || '') ?? item.number ?? '';

  const input = document.createElement('textarea');
  input.className = 'ctf-text';
  input.value = item.text || '';
  input.placeholder = isChild ? 'متن بند را وارد کنید…' : 'عنوان ماده را وارد کنید…';
  input.rows = 1;
  input.wrap = 'soft';
  const grow = () => {
    input.style.height = 'auto';
    input.style.height = Math.max(isChild ? 44 : 40, input.scrollHeight) + 'px';
  };
  input.oninput = () => {
    contractItemInteractions.updateItemText(item, input.value, { dirty: true });
    dirty = true;
    grow();
  };
  setTimeout(grow, 0);

  const remove = document.createElement('input');
  remove.type = 'checkbox';
  remove.className = 'contract-clause-check';
  remove.checked = item.included !== false;
  remove.setAttribute('aria-label', (isChild ? 'انتخاب بند ' : 'انتخاب ماده ') + (item.number || index + 1));
  remove.onchange = () => {
    item.included = remove.checked;
    if(!isChild) (item.children || []).forEach(child => { child.included = remove.checked; });
    dirty = true;
    renderContractForm();
  };

  const actions = document.createElement('div');
  actions.className = isChild ? 'ctf-row-actions ctf-material-actions' : 'ctf-row-actions';
  actions.append(grip, remove);
  row.append(number, input, actions);
  return row;
}

function renderRealContractItem(item, list, index, isChild = false) {
  if (isChild) return renderRealContractRow(item, list, index, true);

  const group = document.createElement('div');
  group.className = 'ctf-group ' + (index % 2 === 0 ? 'ctf-even' : 'ctf-odd');
  group.dataset.realContractDragId = item.id;
  group.dataset.contractDragId = item.id;
  group.appendChild(renderRealContractRow(item, list, index, false));

  const children = item.children || [];
  children.forEach((child, childIndex) => {
    group.appendChild(renderRealContractItem(child, children, childIndex, true));
  });

  if (inlineAddState?.parentId === item.id) {
    group.appendChild(renderContractInlineAddRow(item.id));
  } else {
    const addChild = document.createElement('button');
    addChild.type = 'button';
    addChild.className = 'ctf-add-material';
    addChild.title = 'افزودن بند';
    addChild.innerHTML = '<span>افزودن بند</span><span class="ctf-add-plus">+</span>';
    addChild.onclick = event => {
      event.preventDefault();
      event.stopPropagation();
      inlineAddState = { parentId: item.id };
      renderContractForm();
      focusInlineAdd();
    };
    group.appendChild(addChild);
  }

  return group;
}

const manualCompletionFields = draft => [
  ['contractDate','تاریخ تنظیم قرارداد'], ['employerId','کارفرما'],
  ['startDate','تاریخ شروع'], ['endDate','تاریخ پایان'],
  ...(Number(draft.retentionPercent)>0 ? [['retentionDuration','مدت نگهداری حسن انجام کار']] : []),
].filter(([key])=>!String(draft[key]??'').trim());

function renderContractForm() {
  disposeDocumentPreview?.();
  const body = document.getElementById('contractFormBody');
  if (!body || !state) return false;

  const project = currentProject();
  if (!project) return false;

  realContractDomain.syncContractPartyData(state,project);
  const scrollHost = body.closest('.page-body') || body;
  const savedScroll = scrollHost.scrollTop || 0;
  body.innerHTML = '';

  const contacts = (helper('getContacts', project) || project.contacts || []).filter(contact => !contact.trashed);
  const findContact = id => contacts.find(contact => String(contact.id) === String(id)) || null;
  const activity = helper('findActivityTemplate', state.activityId, project);
  const activityName = activity?.name || activity?.title || '';
  const form = ftCreateRoot(body);
  const highlightMissing=Boolean(editingId && (state.isDraft || state.status==='draft'));
  body.classList.toggle('contract-highlight-empty',highlightMissing);
  const retentionOff=String(state.retentionPercent??'').trim()!=='' && Number(state.retentionPercent)===0;
  const disableRetentionRow=row=>{
    if(!retentionOff)return;
    row.onclick=null;
    row.setAttribute('aria-disabled','true');
  };
  const missingFields=new Set(highlightMissing ? manualCompletionFields(state).map(([key])=>key) : []);
  const markMissing=(row,missing)=>{if(highlightMissing && missing)row.classList.add('contract-field-incomplete');};

  const numberRow=ftTextRow(form, 'شماره قرارداد', state.contractNo || '', null, {
    dirty: false,
    inline: true,
    readonly: true,
    placeholder: state.contractNo ? '' : 'پس از ثبت در سرور تولید می‌شود'
  });
  const numberInput=numberRow.querySelector('input');
  numberInput.id='contractNumberDisplay';
  numberInput.dir='ltr';

  if(projectPermissionState(project.id,['planning:tree']).visible){
    const choices=taskTargets(project);
    const links=contractLinks(state);
    const paths=links.map(link=>choices.get(linkKey(link))?.path || state.projectItemPath || 'کار بایگانی‌شده');
    const display=paths.length>1?new Intl.NumberFormat('fa-IR').format(paths.length)+' کار':paths[0];
    if(reviewEdit)ftTextRow(form,'آیتم پروژه',paths.join('، '),()=>{},{inline:true,readonly:true});
    else ftSelectRow(form,'آیتم پروژه',display,()=>{
      const tree=selectableWbsTree(project);
      tree.title='کارهای مرتبط با قرارداد';
      openExecutionBranchFilter(project,tree,ids=>{
        state.wbsLinks=ids.map(id=>choices.get(id)?.link).filter(Boolean);
        const previous=new Set(links.map(linkKey));
        if(!state.projectItemPath || previous.size!==state.wbsLinks.length || state.wbsLinks.some(link=>!previous.has(linkKey(link)))){
          state.projectItemPath=contractProjectPath(state,project);
        }
        dirty=true;
        renderContractForm();
      },null,{selectionMode:true,multiple:true,selectedIds:links.map(linkKey),canSelect:node=>choices.has(node.id)});
    },{placeholder:'انتخاب کارها (اختیاری)'});
  }

  if(!reviewEdit){
    for(const [key,label,fallback] of [
      ['contractReviewerOverride','مسئول تأیید قرارداد',state.contractApproverContactIds ?? projectResponsibleIds(project,'contractApproval')],
      ['financeContactIds','مسئول مالی',projectResponsibleIds(project,'finance')],
    ]){
      const row=document.createElement('div');row.className='ft-row';
      const title=document.createElement('span');title.className='ft-label';title.textContent=label;
      row.append(title,responsibleContactPicker({contacts,ids:state[key]??fallback,label,
        contextKey:'contract-responsibility:'+key,onChange:ids=>{state[key]=ids;dirty=true;}}));
      form.append(row);
    }
  }
  const projectPlace = realContractDomain.projectContractPlace(project);
  if (!state.contractPlace) state.contractPlace = projectPlace;
  ftTextRow(form, 'محل انعقاد قرارداد', state.contractPlace || '', value => { state.contractPlace = value; }, { inline: true, placeholder: 'پیش‌فرض: محل پروژه' });
  const templates = contractTemplatesDomain.getContractTemplates(project).filter(template => !template.trashed);
  const selectedTemplate=templates.find(template=>String(template.id)===String(state.templateId));
  ftSelectRow(form, 'قالب قرارداد', selectedTemplate?.title || '', () => {
    contractPickers.openContractTemplatePicker(project.id,state,pickerChanged);
  }, { placeholder: 'انتخاب' });

  markMissing(ftDateRow(form, 'تاریخ تنظیم قرارداد', state.contractDate || '', value => { state.contractDate = value; }, { maxToday: true }),missingFields.has('contractDate'));

  markMissing(ftSelectRow(form, 'کارفرما', state.employerId ? contactDisplayName(findContact(state.employerId)) : '', () => openContractPicker('employer'), { placeholder: 'انتخاب' }),missingFields.has('employerId'));
  ftTextRow(form,'نام پدر کارفرما',state.employerFatherName||'',()=>{},{readonly:true,placeholder:'از مشخصات مخاطب'});
  ftTextRow(form,state.employerIsForeign?'کد اختصاصی کارفرما':'کد ملی کارفرما',state.employerNationalId||'',()=>{},{readonly:true,placeholder:'از مشخصات مخاطب'});
  ftTextRow(form,'شماره تماس کارفرما',state.employerPhone||'',()=>{},{readonly:true,placeholder:'از مشخصات مخاطب'});
  markMissing(ftSelectRow(form, 'پیمانکار', state.contractorId ? contactDisplayName(findContact(state.contractorId)) : '', () => openContractPicker('contractor'), { placeholder: 'انتخاب' }),!state.contractorId);
  ftTextRow(form,'نام پدر پیمانکار',state.contractorFatherName||'',()=>{},{readonly:true,placeholder:'از مشخصات مخاطب'});
  ftTextRow(form,state.contractorIsForeign?'کد اختصاصی پیمانکار':'کد ملی پیمانکار',state.contractorNationalId||'',()=>{},{readonly:true,placeholder:'از مشخصات مخاطب'});
  ftTextRow(form,'شماره تماس پیمانکار',state.contractorPhone||'',()=>{},{readonly:true,placeholder:'از مشخصات مخاطب'});
  markMissing(ftSelectRow(form, 'فعالیت', activityName, () => openContractPicker('activity'), { placeholder: 'انتخاب' }),!state.activityId);

  markMissing(ftDateRow(form, 'تاریخ شروع قرارداد', state.startDate || '', value => { state.startDate = value; }),missingFields.has('startDate'));
  markMissing(ftDateRow(form, 'تاریخ پایان قرارداد', state.endDate || '', value => { state.endDate = value; }),missingFields.has('endDate'));
  const pickFixed=(title,listTitle,options,current,onPick)=>contractPickers.openStaticChoicePicker(
    title,listTitle,options,current,onPick,null,{preserveOrder:true});
  const renderRows=(root,rows,options={})=>renderQuantityRows(root,rows,{
    ...options,
    selectRow:ftSelectRow,pick:pickFixed,onDirty:()=>{dirty=true;},onChange:pickerChanged,
    numberRow:(parent,label,value,onChange,opts)=>ftNumberRow(parent,label,value,onChange,opts)
  });
  const isManagement=state.templateId===MANAGEMENT_CONTRACT_TEMPLATE_ID;
  const operationRows=ensureOperationRows(state);
  syncContractAmount(state);
  if(isManagement){
    const scopeHeading=document.createElement('div');
    scopeHeading.className='real-contract-section';
    scopeHeading.textContent='کارهای تحت مدیریت پیمان';
    form.appendChild(scopeHeading);
    renderRows(form,operationRows,{operations:true,scopeOnly:true,highlightMissing});
    ftTextRow(form,'مبلغ قرارداد','بر اساس هزینه‌های واقعی بعداً مشخص می‌شود',null,{readonly:true});
  }else{
    renderRows(form,operationRows,{operations:true,mixed:true,highlightMissing});
    if(state.remeasurement)ftAmountSummary(form,'جمع ردیف‌های با مبلغ مشخص',state.knownAmount);
    if(state.remeasurement)ftTextRow(form,'مبلغ کل قرارداد','پس از متره مشخص می‌شود',null,{readonly:true});
    else ftAmountSummary(form,'مبلغ کل قرارداد',state.amount);
    ftNumberRow(form, 'درصد حسن انجام کار', state.retentionPercent, value => {
      state.retentionPercent = value===''?'':String(Number(value));
    }, { prefix:'٪', maxLen:7, group:false, allowDecimal:true,
      validate:raw=>raw!=='' && (!Number.isFinite(Number(raw)) || Number(raw)>100)?'درصد حسن انجام کار باید بین صفر تا صد باشد':'',
      placeholder:'وارد کنید' });

    const retentionAmount = (Number(state.amount) || 0) * (Number(state.retentionPercent) || 0) / 100;
    const netAmount = Math.max(0, (Number(state.amount) || 0) - retentionAmount);
    state.retentionAmount = state.remeasurement ? null : String(Math.round(retentionAmount || 0));
    state.amountAfterRetention = state.remeasurement ? null : String(Math.round(netAmount || 0));
    if(state.remeasurement)ftTextRow(form,'مبلغ حسن انجام کار','بر اساس صورت‌وضعیت تأییدشده محاسبه می‌شود',null,{readonly:true});
    else ftAmountSummary(form,'مبلغ حسن انجام کار',retentionAmount);

    const durationOptions = ['یک هفته', 'دو هفته', 'سه هفته', 'چهار هفته', 'یک ماه', 'یک ماه و نیم', 'دو ماه', 'دو ماه و نیم', 'سه ماه', 'چهار ماه', 'پنج ماه', 'شش ماه']
      .map(value => ({ value, label: value }));
    const durationRow=ftSelectRow(form, 'مدت نگهداری حسن انجام کار', state.retentionDuration || '', () => {
      contractPickers.openStaticChoicePicker('مدت نگهداری', 'مدت‌ها', durationOptions, state.retentionDuration, value => {
        state.retentionDuration = value;
        dirty = true;
        renderContractForm();
      });
    }, { placeholder: 'انتخاب' });

    disableRetentionRow(durationRow);

    const basisRow=ftSelectRow(form, 'مبنای شروع مدت نگهداری حسن انجام کار', state.retentionBasis || '', () => {
      openRetentionBasisPicker(activeProjectId, state.retentionBasis, value => {
        state.retentionBasis = value;
        dirty = true;
        renderContractForm();
      });
    }, { placeholder: 'انتخاب' });


    disableRetentionRow(basisRow);
    const methods = paymentStagesModule.retentionMethods.filter(method=>!state.remeasurement || method.value==='all');
    if(state.remeasurement)state.retentionMethod='all';
    const methodRow=ftSelectRow(form, 'نحوه کسر حسن انجام کار', methods.find(x=>x.value===(state.retentionMethod||'first')).label, () => {
      contractPickers.openStaticChoicePicker('نحوه کسر حسن انجام کار', 'روش‌ها', methods, state.retentionMethod||'first', value => {
        state.retentionMethod=value;
        pickerChanged();
      });
    });
    disableRetentionRow(methodRow);
  }
  const advanceHeading=document.createElement('div');
  advanceHeading.className='real-contract-section';
  advanceHeading.textContent='پیش‌پرداخت (اختیاری)';
  body.appendChild(advanceHeading);
  state.advanceRows ||= [];
  renderRows(ftCreateRoot(body),state.advanceRows,{
    mixed:true,advance:true,newPricingMode:'agreed',highlightMissing,textRow:ftTextRow,
  });

  if(!isManagement){
    const heading=document.createElement('div');heading.className='real-contract-section';heading.textContent='مراحل پرداخت (اختیاری)';
    body.appendChild(heading);
    const paymentForm=ftCreateRoot(body);
    const paymentRows=paymentStagesModule.ensurePaymentRows(state);
    renderRows(paymentForm,paymentRows,{mixed:true,highlightMissing});
    if(!state.remeasurement){
    const paymentSummary=paymentStagesModule.paymentBalanceSummary(state);
    ftAmountSummary(paymentForm,'مبلغ قرارداد پس از کسر حسن انجام کار',paymentSummary.netAmount);
    paymentSummary.payments.forEach(payment=>{
      const number=helper('toPersianDigits',String(payment.number)) ?? payment.number;
      ftAmountSummary(paymentForm,'مرحله '+number+' پرداخت',payment.amount);
    });
    ftAmountSummary(paymentForm,'مانده مبلغ قرارداد',paymentSummary.remaining).classList.add('contract-payment-balance');

    }
  }

  const clausesHeading = document.createElement('div');
  clausesHeading.className = 'real-contract-section contract-clause-heading';
  clausesHeading.textContent = 'مواد قرارداد';
  const allItems = state.items.flatMap(item => [item, ...(item.children || [])]);
  const selectAll = document.createElement('input');
  selectAll.type = 'checkbox';
  selectAll.className = 'contract-clause-check';
  selectAll.setAttribute('aria-label', 'انتخاب همه مواد و بندها');
  selectAll.checked = allItems.every(item => item.included !== false);
  selectAll.indeterminate = allItems.some(item => item.included !== false) && !selectAll.checked;
  selectAll.disabled = !allItems.length;
  selectAll.onchange = () => {
    allItems.forEach(item => { item.included = selectAll.checked; });
    dirty = true;
    renderContractForm();
  };
  clausesHeading.appendChild(selectAll);
  body.appendChild(clausesHeading);

  if (!state.items.length) {
    const note = document.createElement('div');
    note.className = 'contract-form-note';
    note.textContent = 'قالب قرارداد را جداگانه انتخاب کنید تا مواد آن خوانده شوند.';
    body.appendChild(note);
  } else {
    realContractDomain.renumberRealContractItems(state.items);
    const items = document.createElement('div');
    items.className = 'ctf-groups real-contract-items';
    state.items.forEach((item, index) => items.appendChild(renderRealContractItem(item, state.items, index, false)));
    items.appendChild(renderContractRootInlineAddRow());
    body.appendChild(items);
  }

  const previewHeading = document.createElement('div');
  previewHeading.className = 'real-contract-section';
  previewHeading.textContent = 'پیش‌نمایش متن قرارداد';
  body.appendChild(previewHeading);

  const preview=document.createElement('div');
  preview.className = 'ctf-preview contract-doc-preview contract-real-print-preview';
  preview.innerHTML=contractDocumentMarkup(state,activityName);
  disposeDocumentPreview=mountContractDocumentPreview(body,preview,state,project.id,{mountPrintPage:mountContractPrintPage,activityName,onError:message=>helper('showToast',message)});

  const actions = document.getElementById('contractFormActions');
  if (actions) {
    actions.innerHTML = '';
    actions.appendChild(renderContractSavebar({
      onSave:()=>realContractFormModule.save(activeProjectId,false),
      onComplete:reviewEdit || (originalContract && !originalContract.isDraft && originalContract.status!=='draft')?null:()=>realContractFormModule.declareComplete(),
      onCancel:()=>reviewEdit?realContractFormModule.close(false):realContractFormModule.requestClose(),
    }));
  }

  const raf = helper('requestAnimationFrame', () => {
    try { scrollHost.scrollTop = savedScroll; } catch {}
  });
  if (raf === undefined && typeof window !== 'undefined') {
    window.requestAnimationFrame?.(() => {
      try { scrollHost.scrollTop = savedScroll; } catch {}
    });
  }
  setTimeout(() => {
    try { scrollHost.scrollTop = savedScroll; } catch {}
  }, 0);

  return true;
}

function saveRevision(project){
  if(confirmingCompletion)return false;
  const original=originalContract;
  const changes=structuredClone(state);
  syncContractAmount(changes);
  const key='contract-edit-reason:'+original.id;
  const submit=async reason=>{
    if(confirmingCompletion)return false;
    confirmingCompletion=true;
    try{
      if(isSaosaHost(window)){
        await saveContractHandoff(project.id,original,'edit_contract',{changes,reason});
      }else{
        const current=contractRepository.get(project.id,original.id);
        if(!current || current.updatedAt!==original.updatedAt || current.handoffVersion!==original.handoffVersion)
          throw new Error('قرارداد تغییر کرده است؛ صفحه را به‌روز کنید');
        const result=reviseContract(activeProject(project.id),current,changes,reason,currentExecutionActor(project));
        if(!result.ok)throw new Error(result.message);
        contractRepository.save(project.id,result.contract);
      }
      const finish=()=>{
        if(originalContract!==original)return;
        dirty=false;
        realContractFormModule.close(false);
        helper('showToast','ویرایش ذخیره شد؛ قرارداد در مرحله نخست است');
      };
      const history=window.KarhaChildHistory;
      if(history?.isOpen(key) && history.afterNextPop)history.afterNextPop(finish);
      else setTimeout(finish,0);
      return true;
    }catch(error){helper('showToast',error.message);return false;}
    finally{confirmingCompletion=false;}
  };
  if(isContractDraftForEdit(original))submit('');
  else{
    openContractReasonSheet({title:'دلیل ویرایش قرارداد',fieldLabel:'دلیل ویرایش',historyKey:key,submit});
  }
  return false;
}

function saveDraft() {
  const project=activeProject(activeProjectId);
  if(!project || !state) return false;
  if(reviewEdit){
    if(confirmingCompletion)return false;
    const edit=reviewEdit;
    confirmingCompletion=true;
    const changes=structuredClone(state);
    syncContractAmount(changes);
    Promise.resolve().then(()=>edit.save({...changes,revisionReason:edit.revisionReason})).then(record=>{
      if(reviewEdit!==edit)return;
      edit.record=record;
      dirty=false;
      realContractFormModule.close(false);
    }).catch(error=>helper('showToast',error.message)).finally(()=>{confirmingCompletion=false;});
    return false;
  }
  if(originalContract)return saveRevision(project);
  const saosa=!!globalThis.window && isSaosaHost(window);
  if(saosa && confirmingCompletion)return false;
  const finish=()=>{
    dirty=false;
    realContractFormModule.close(false);
    helper('showToast','قرارداد ذخیره شد؛ در انتظار تکمیل');
  };
  try {
    const result=contractApi.saveDraft(project.id,state);
    if(!result.ok){
      helper('showToast',result.message || 'قرارداد ذخیره نشد');
      return false;
    }
    if(!saosa){finish();return true;}

    const formState=state;
    confirmingCompletion=true;
    helper('showToast','در حال ثبت قرارداد در سرور…');
    void confirmSaosaWorkspaceSave().then(snapshot=>{
      confirmingCompletion=false;
      if(state!==formState)return;
      const saved=snapshot?.projects?.find(row=>String(row.id)===String(project.id))?.contracts?.find(row=>
        String(row.id)===String(result.contract.id));
      if(!saved || saved.trashed || Number(saved.updatedAt)<Number(result.contract.updatedAt)){
        dirty=true;
        helper('showToast','ذخیره قرارداد در سرور تأیید نشد. دوباره تلاش کنید.');
        return;
      }
      finish();
    });
    return false;
  } catch {
    helper('showToast','قرارداد ذخیره نشد');
    return false;
  }
}

export const realContractFormModule = {
  commitContractInlineAdd,
  focusInlineAdd,

  open(id = null, projectId = null, options = null) {
    const project = activeProject(projectId);
    if (!project || !canWriteProjectModule(project.id,'contracts')) return false;

    const existing=id && realContractDomain.findProjectContract(id,project);
    if(existing && hasPaidContractDocument(project,existing)){
      helper('showToast','این قرارداد سند پرداخت‌شده دارد و قابل ویرایش نیست');return false;
    }
    if(options?.save && !options.revisionReason){
      const key='contract-review-reason:'+id;
      openContractReasonSheet({title:'دلیل ویرایش قرارداد',fieldLabel:'دلیل ویرایش',saveLabel:'ادامه',historyKey:key,
        async submit(reason){
          const open=()=>realContractFormModule.open(id,project.id,{...options,revisionReason:reason});
          const history=window.KarhaChildHistory;
          if(history?.isOpen?.(key) && history.afterNextPop)history.afterNextPop(open);
          else setTimeout(open,0);
          return true;
        }});
      return true;
    }
    activeProjectId = project.id;
    if (!openFormShell(project.id)) {
      activeProjectId = null;
      return false;
    }

    reviewEdit=options;
    originalContract=existing && !options ? structuredClone(existing) : null;
    editingId = id || null;
    state = realContractDomain.resolveContractDocumentDraft(
      id ? realContractDomain.findProjectContract(id, project) : null,
      project,
      helper('todayJalaliStr')
    );
    state.wbsLinks=contractLinks(state);
    if(!existing){
      state.contractReviewerOverride=projectResponsibleIds(project,'contractApproval');
      state.financeContactIds=projectResponsibleIds(project,'finance');
    }
    dirty = false;
    inlineAddState = null;

    const title = document.getElementById('contractFormTitle');
    if (title) title.textContent = id ? 'ویرایش قرارداد' : 'قرارداد جدید';

    return renderContractForm();
  },

  render() {
    return !!state && renderContractForm();
  },

  declareComplete(){
    if(!state)return false;
    if(originalContract && dirty)return saveDraft();
    const manualFields=manualCompletionFields(state);
    const retentionEmpty=!String(state.retentionPercent??'').trim();
    const form=document.getElementById('contractFormBody');
    const labels=form?.classList.contains('contract-highlight-empty')
      ? Array.from(form.querySelectorAll('.contract-field-incomplete, .ft-row:not([aria-disabled="true"]):has(> .ft-placeholder, > .ft-input:not([readonly]):placeholder-shown)'),row=>{
          const label=row.querySelector(':scope > .ft-label, :scope > span').textContent.trim().replace(/:$/,'');
          const section=row.closest('.contract-quantity-row')?.querySelector('.contract-quantity-heading > span');
          return section ? section.textContent+' — '+label : label;
        })
      : manualFields.map(([,label])=>label);
    const isManagement=state.templateId===MANAGEMENT_CONTRACT_TEMPLATE_ID;
    if(!state.operationRows?.length)labels.push(isManagement?'کارهای تحت مدیریت پیمان':'ردیف عملیات');
    if(!isManagement && retentionEmpty){
      for(const label of ['درصد حسن انجام کار','مدت نگهداری حسن انجام کار','مبنای شروع مدت نگهداری حسن انجام کار','نحوه کسر حسن انجام کار']){
        if(!labels.includes(label))labels.push(label);
      }
    }
    const checks=[];
    if(!labels.length)return this.save(activeProjectId,false,true,[]);
    const feedback=document.createElement('p');
    feedback.className='wbs-note';
    feedback.setAttribute('role','status');
    feedback.hidden=true;
    const report=message=>{
      feedback.textContent=message;
      feedback.hidden=!message;
    };
    const sheet=openWbsSheet({title:'تکمیل دستی پس از چاپ',saveLabel:'اعلام تکمیل',historyKey:'contract-manual-completion',
      body(root){
        const note=document.createElement('p');note.textContent='برای هر مورد خالی تأیید کنید که پس از چاپ دستی تکمیل می‌شود؛ یا انصراف بزنید و آن را در فرم وارد کنید.';root.appendChild(note);
        const grid=document.createElement('div');
        grid.className='contract-manual-completion-grid';
        labels.forEach(label=>{
          const item=document.createElement('label');
          const title=document.createElement('span');
          title.textContent=label;
          const check=document.createElement('input');
          check.type='checkbox';
          const field=manualFields.find(([,name])=>label===name || label===name+' قرارداد');
          if(field)check.name=field[0];
          checks.push(check);
          item.append(title,check);
          grid.appendChild(item);
        });
        root.appendChild(grid);
        root.appendChild(feedback);
      },
      onSave:()=>{
        report('');
        if(checks.some(check=>!check.checked)){
          report('تکمیل دستی تمام موارد را تأیید کنید یا به فرم برگردید');
          return false;
        }
        return this.save(activeProjectId,false,true,manualFields.map(([key])=>key),{sheet,report});
      }
    });
    return false;
  },
  save(projectId = null, silent = false, declareCompletion=false, manualFields=[], manualConfirmation=null) {
    if(!declareCompletion)return this.saveDraft();
    const project = activeProject(projectId || activeProjectId);
    if (!project || !state) return false;

    const report=manualConfirmation?.report || (message=>helper('showToast',message));
    const saveButton=manualConfirmation?.sheet.querySelector('.wbs-sheet-save');
    const saosa = !!globalThis.window && isSaosaHost(window);
    if(saosa && confirmingCompletion)return false;
    const result = (saosa && pendingCompletion) || saveRealContract(project.id, state, {
      showToast: report,
      declareCompletion,manualFields,confirmedEmptyFields:!!manualConfirmation,actor:currentExecutionActor(project),
      todayJalaliStr: () => helper('todayJalaliStr'),
      findActivityTemplate: (id, current) => helper('findActivityTemplate', id, current),
      syncContractPartyData: (draft, current) => realContractDomain.syncContractPartyData(draft, current),
      toEnglishDigits: value => helper('toEnglishDigits', value)
    });

    if (!result.ok) {
      if(result.incomplete) return false;
      report(result.message || 'قرارداد ذخیره نشد');
      return false;
    }
    const finish=contract=>{
      state=contract;
      dirty=false;
      this.close(false);
      if(!silent)helper('showToast',contract.approvalStatus==='pending'?'قرارداد برای تأیید ارسال شد':'قرارداد ذخیره شد');
    };
    const formState=state;
    const finishAfterSheet=contract=>{
      if(!manualConfirmation?.sheet.isConnected){finish(contract);return;}
      const closeForm=()=>{if(state===formState)finish(contract);};
      const history=window.KarhaChildHistory;
      if(history?.isOpen('contract-manual-completion')){
        history.afterNextPop(closeForm);
        closeWbsSheet();
      }else{
        closeWbsSheet();
        closeForm();
      }
    };
    if(!saosa){finishAfterSheet(result.contract);return !manualConfirmation;}
    pendingCompletion=result;
    confirmingCompletion=true;
    if(saveButton){
      saveButton.disabled=true;
      report('در حال ثبت تکمیل قرارداد…');
    }
    void confirmSaosaWorkspaceSave().then(snapshot=>{
      confirmingCompletion=false;
      if(saveButton)saveButton.disabled=false;
      if(state!==formState)return;
      const saved=snapshot?.projects?.find(row=>String(row.id)===String(project.id))?.contracts?.find(row=>
        String(row.id)===String(result.contract.id));
      if(saved?.completionDeclarationId!==result.contract.completionDeclarationId
        || !['pending','approved'].includes(saved?.approvalStatus)){
        if(snapshot)pendingCompletion=null;
        report('ثبت تکمیل در سرور تأیید نشد. دوباره تلاش کنید.');
        return;
      }
      finishAfterSheet(saved);
    });
    return false;
  },

  requestClose(fromPopState = false, transition = null) {
    // The browser already consumed the form entry before dispatching popstate.
    const formHistoryOwned = window.KarhaContractHistory?.formOwned?.() ?? false;
    if (!dirty) return this.close(fromPopState);

    const restoreHistory = () => {
      if (!fromPopState || formHistoryOwned) return;
      window.KarhaContractHistory?.restoreConsumedForm?.(transition);
    };

    const showExitChoice = (opts) => {
      const fn =
        (typeof window !== 'undefined' && window.KarhaUI?.showIncompleteFormExitChoice) ||
        (typeof window !== 'undefined' && window.showIncompleteFormExitChoice) ||
        (typeof window !== 'undefined' && window.KarhaLegacy?.showIncompleteFormExitChoice);
      if (typeof fn === 'function') return fn(opts);
      return helper('showIncompleteFormExitChoice', opts);
    };

    showExitChoice({
      onYes: () => {
        const saved=this.save();
        if(!saved) restoreHistory();
      },
      onNo: () => this.close(fromPopState),
      onStay: restoreHistory
    });
    return false;
  },

  saveDraft,

  close(fromPopState = false) {
    const edit=reviewEdit;
    reviewEdit=null;
    originalContract=null;
    const history=edit && window.KarhaContractHistory;
    const afterPop=edit && !fromPopState && history?.formOwned() && window.KarhaChildHistory?.afterNextPop;
    if(afterPop)window.KarhaChildHistory.afterNextPop(()=>edit.onReturn(edit.record));
    disposeDocumentPreview?.();disposeDocumentPreview=null;
    pendingCompletion=null;
    state = null;
    dirty = false;
    editingId = null;
    inlineAddState = null;
    activeProjectId = null;
    closeFormShell(fromPopState);
    if(edit && !afterPop)edit.onReturn(edit.record);
    return true;
  },

  getState() { return state; },
  isDirty() { return dirty; },
  setDirty(value = true) { dirty = !!value; },
  setState(value) { state = value; }
};

export default realContractFormModule;

if (typeof window !== 'undefined') window.KarhaRealContractForm = realContractFormModule;

// Server-issued identity can arrive after the form has opened. Refresh only
// those immutable fields, without replacing the user's in-progress edits.
globalThis.window?.addEventListener?.('karha:projects-recovered',()=>{
  if(!state || !activeProjectId)return;
  const saved=realContractDomain.findProjectContract(state.id,activeProject(activeProjectId));
  if(!saved?.contractNo)return;
  state.contractNo=saved.contractNo;
  state.contractUid=saved.contractUid;
  state.contractSerial=saved.contractSerial;
  const input=globalThis.document?.getElementById('contractNumberDisplay');
  if(input)input.value=saved.contractNo;
});
