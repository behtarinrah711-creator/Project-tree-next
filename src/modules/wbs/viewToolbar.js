import { openWbsSheet } from './wbsSheet.js';
import { currentExecutionActor } from './executionActor.js';
import { projectContext } from '../../core/projectContext.js';
import { projectRepository } from '../../data/projectRepository.js';
import { visibleBaselineVersions, captureBaseline, hasComparableBaseline } from '../../domain/wbs/baseline.js';
import { isStage } from '../../domain/wbs/normalize.js';
import {
  advanceExpansionLevel,
  getExpansionProgress,
} from './wbsExpandState.js';
import { setTimelineDependenciesVisible } from './timelineDependencies.js';
import {
  ganttConfig,
  ganttLevelOptions,
  ganttLevelState,
  GANTT_ORDER_MODES,
  ganttOrderMode,
  setGanttConfig,
  setGanttLevelVisible,
  setGanttOrderMode,
  isGanttLevelVisible,
} from './timelineViewOptions.js';
import { expandIconMarkup, materialIconMarkup } from '../../ui/materialIcons.js';
import { ganttMenuPosition } from './ganttMenuGeometry.js';
import { createViewToolbar } from './viewHeader.js';
import { timelineByElement } from './timelineRows.js';

const CONFIG_ICON = 'M120-840h320v320H120v-320Zm400 0h320v320H520v-320ZM120-440h320v320H120v-320Zm520 0h80v120h120v80H720v120h-80v-120H520v-80h120v-120Zm-40-320v160h160v-160H600Zm-400 0v160h160v-160H200Zm0 400v160h160v-160H200Z';
const LEVEL_ICON = 'M80-200v-80h240v-240h240v-240h320v80H640v240H400v240H80Z';
const DATE_ORDER_ICON = 'M200-80q-33 0-56.5-23.5T120-160v-560q0-33 23.5-56.5T200-800h40v-80h80v80h320v-80h80v80h40q33 0 56.5 23.5T840-720v560q0 33-23.5 56.5T760-80H200Zm0-80h560v-400H200v400Zm0-480h560v-80H200v80Z';
const WBS_ORDER_ICON = 'M600-120v-120H440v-400H320v120H80v-320h240v120h280v-120h240v320H600v-120h-80v320h80v-120h240v320H600ZM160-760v160-160Zm520 0v160-160Zm0 520v80-160 80Z';

const CONFIG_ITEMS = [
  ['dates','تاریخ'],
  ['title','عنوان'],
  ['actualProgress','درصد پیشرفت'],
  ['plannedProgress','پیشرفت برنامه‌ریزی‌شده'],
  ['dependencies','خطوط پیش‌نیاز'],
  ['float','شناوری'],
  ['criticalPath','مسیر بحرانی'],
  ['baseline','مقایسه با برنامهٔ مصوب'],
  ['actualDates','نوار اجرای واقعی'],
];

function activeProject(){
  const id = projectContext.getProjectId?.() || projectContext.getActiveProjectId?.() || null;
  return id ? projectRepository.getActiveProject(id) : null;
}

const comparisonByProject=new Map();
export function selectedGanttBaselines(project){
  const versions=visibleBaselineVersions(project);
  const selected=comparisonByProject.get(String(project.id));
  return selected?versions.filter(version=>selected.has(version.number)):versions.slice(-1);
}

function baselinePicker(documentRef,project){
  const button=documentRef.createElement('button');
  button.type='button';
  button.className='wbs-tree-mode-tab wbs-gantt-baseline-picker';
  button.textContent='بیس‌لاین‌ها';
  button.addEventListener('click',()=>{
    const current=activeProject()||project;
    const versions=visibleBaselineVersions(current);
    const selected=new Set(selectedGanttBaselines(current).map(version=>version.number));
    const numbers=new Intl.NumberFormat('fa-IR');
    openWbsSheet({title:'بیس‌لاین‌های مقایسه',autoFocus:false,showSave:versions.length>0,body(root){
      if(!versions.length){
        const notice=documentRef.createElement('p');
        notice.textContent='شما هنوز بیس‌لاین ثبت نکرده‌اید.';
        root.append(notice);
      }
      for(const version of versions.slice().reverse()){
        const row=checkboxRow(documentRef,'بیس‌لاین '+numbers.format(version.number)+
          (version.number===(current.activeBaselineNumber||versions.at(-1)?.number)?' · فعال':''),selected.has(version.number),
          checked=>checked?selected.add(version.number):selected.delete(version.number));
        root.append(row);
      }
    },onSave(){
      comparisonByProject.set(String(current.id),selected);
      if(selected.size)setGanttConfig('baseline',true);
      else setGanttConfig('baseline',false);
      refreshWbs();
      return true;
    }});
  });
  return button;
}

function refreshWbs(){
  import('./homeView.js').then(module => module.render?.());
}

function closeMenus(root, except = null){
  root.querySelectorAll('.wbs-gantt-header-menu.is-open').forEach(menu => {
    if(menu !== except) menu.classList.remove('is-open');
  });
  root.querySelectorAll('.wbs-gantt-header-tool[aria-expanded="true"]').forEach(button => {
    if(!except || button.getAttribute('aria-controls') !== except.id) button.setAttribute('aria-expanded','false');
  });
}

function positionMenu(button, menu){
  const windowRef = button.ownerDocument.defaultView;
  if(!windowRef) return;
  const rect = button.getBoundingClientRect();
  // Keep the popup inside the planning workspace, clear of the desktop rail.
  const workspace = button.closest('.wbs-home-root[data-scope="planning"]');
  const width = workspace && windowRef.innerWidth >= 1024
    ? Math.min(windowRef.innerWidth, workspace.getBoundingClientRect().right)
    : windowRef.innerWidth;
  const {left, top} = ganttMenuPosition(
    rect,
    {width:menu.offsetWidth, height:menu.offsetHeight},
    {width, height:windowRef.innerHeight},
  );
  menu.dataset.menuLeft = String(left);
  menu.dataset.menuTop = String(top);
}

function checkboxRow(documentRef, labelText, checked, onChange, { disabled = false } = {}){
  const label = documentRef.createElement('label');
  label.className = 'wbs-gantt-menu-row' + (disabled ? ' is-disabled' : '');
  const input = documentRef.createElement('input');
  input.type = 'checkbox';
  input.checked = Boolean(checked);
  input.disabled = disabled;
  const text = documentRef.createElement('span');
  text.textContent = labelText;
  input.addEventListener('change', () => onChange(input.checked));
  label.append(input, text);
  return label;
}

function createMenuTool(documentRef, { className, ariaLabel, iconPath, menuId, buildMenu, root }){
  const wrap = documentRef.createElement('div');
  wrap.className = 'wbs-gantt-header-tool-wrap';

  const button = documentRef.createElement('button');
  button.type = 'button';
  button.className = `wbs-gantt-header-tool ${className}`;
  button.setAttribute('aria-label', ariaLabel);
  button.setAttribute('title', ariaLabel);
  button.setAttribute('aria-expanded','false');
  button.setAttribute('aria-controls', menuId);
  button.innerHTML = materialIconMarkup(iconPath);

  const menu = documentRef.createElement('div');
  menu.id = menuId;
  menu.className = 'wbs-gantt-header-menu';
  menu.setAttribute('role','menu');
  buildMenu(menu);

  button.addEventListener('click', event => {
    event.stopPropagation();
    const next = !menu.classList.contains('is-open');
    closeMenus(root, next ? menu : null);
    menu.classList.toggle('is-open', next);
    button.setAttribute('aria-expanded', next ? 'true' : 'false');
    if(next){
      menu.textContent = '';
      buildMenu(menu);
      positionMenu(button, menu);
    }
  });

  wrap.append(button, menu);
  return wrap;
}

function createConfigTool(documentRef, root){
  return createMenuTool(documentRef, {
    className:'wbs-gantt-config-toggle',
    ariaLabel:'کانفیگور نمودار گانت',
    iconPath:CONFIG_ICON,
    menuId:'wbsGanttConfigMenu',
    root,
    buildMenu(menu){
      const title = documentRef.createElement('div');
      title.className = 'wbs-gantt-menu-title';
      title.textContent = 'نمایش در نمودار';
      menu.appendChild(title);
      const state = ganttConfig();
      const hasBaseline = (visibleBaselineVersions(activeProject()).length>0 || hasComparableBaseline(timelineByElement.get(root.querySelector('.wbs-gantt'))?.entries));
      CONFIG_ITEMS.forEach(([key, label]) => {
        menu.appendChild(checkboxRow(documentRef, label, state[key], checked => {
          setGanttConfig(key, checked);
          if(key === 'dependencies') setTimelineDependenciesVisible(checked);
          refreshWbs();
        }, { disabled:key === 'baseline' && !hasBaseline }));
      });
    },
  });
}

function createLevelTool(documentRef, root, project){
  const options = ganttLevelOptions(project.tasks || []);
  const state = ganttLevelState();
  return createMenuTool(documentRef, {
    className:'wbs-gantt-level-toggle',
    ariaLabel:'لول‌های WBS',
    iconPath:LEVEL_ICON,
    menuId:'wbsGanttLevelMenu',
    root,
    buildMenu(menu){
      const title = documentRef.createElement('div');
      title.className = 'wbs-gantt-menu-title';
      title.textContent = 'لول‌های WBS';
      menu.appendChild(title);
      options.forEach(option => {
        menu.appendChild(checkboxRow(documentRef, option.label, state.get(option.key) !== false, checked => {
          setGanttLevelVisible(option.key, checked);
          refreshWbs();
        }));
      });
    },
  });
}

function createExpandButton(documentRef, project){
  const button = documentRef.createElement('button');
  const expansionOptions = {
    nodeVisible:(item, depth) => isGanttLevelVisible({ item, kind:isStage(item) ? 'stage' : 'work', depth }),
    tasksVisible:(_item, depth) => isGanttLevelVisible({ item:{kind:'workTask'}, kind:'workTask', depth:depth + 1 }),
  };
  const expansionProgress = getExpansionProgress(project.id, project.tasks || [], expansionOptions);
  const isTreeOpen = expansionProgress.expandedLevels > 0;
  button.type = 'button';
  button.className = 'wbs-tree-toggle' + (isTreeOpen ? ' is-active' : '') + (expansionProgress.ratio >= .5 ? ' is-past-midpoint' : '');
  button.setAttribute('aria-label', 'تغییر سطح بازشدگی نمودار');
  button.setAttribute('aria-pressed', isTreeOpen ? 'true' : 'false');
  button.dataset.expandedLevels = String(expansionProgress.expandedLevels);
  button.dataset.totalLevels = String(expansionProgress.totalLevels);
  button.innerHTML = `<svg class="wbs-expand-shade" viewBox="0 0 1 1" preserveAspectRatio="none" aria-hidden="true" focusable="false"><rect width="1" height="1" fill="currentColor" opacity="${expansionProgress.ratio}"/></svg>${expandIconMarkup()}`;
  button.addEventListener('click', () => {
    advanceExpansionLevel(project.id, project.tasks || [], expansionOptions);
    refreshWbs();
  });
  return button;
}

function createOrderButton(documentRef){
  const button = documentRef.createElement('button');
  button.type = 'button';
  button.className = 'wbs-gantt-header-tool wbs-gantt-order-toggle';

  const paint = () => {
    const mode = ganttOrderMode();
    const isDate = mode === 'date';
    const caption = {date:'زمانی',wbs:'WBS',saved:'ثبت‌شده'}[mode];
    const label = 'ترتیب '+caption;
    button.classList.toggle('is-active', isDate);
    button.setAttribute('aria-label', label);
    button.setAttribute('title', label);
    button.dataset.orderMode = mode;
    button.innerHTML = `${materialIconMarkup(isDate ? DATE_ORDER_ICON : WBS_ORDER_ICON)}<span>${caption}</span>`;
  };

  paint();
  button.addEventListener('click', () => {
    const index = GANTT_ORDER_MODES.indexOf(ganttOrderMode());
    setGanttOrderMode(GANTT_ORDER_MODES[(index + 1) % GANTT_ORDER_MODES.length]);
    refreshWbs();
  });
  return button;
}


function createBaselineComparisonButton(documentRef, root){
  const button = documentRef.createElement('button');
  button.type = 'button';
  button.className = 'wbs-gantt-header-tool wbs-gantt-baseline-compare';
  button.setAttribute('aria-label', 'مقایسه با برنامهٔ مصوب');
  button.innerHTML = `${materialIconMarkup(WBS_ORDER_ICON)}<span>مقایسه</span>`;
  button.addEventListener('click', () => {
    if(!(visibleBaselineVersions(activeProject()).length>0 || hasComparableBaseline(timelineByElement.get(root.querySelector('.wbs-gantt'))?.entries))){
      window.alert('شما برنامه مبنایی جهت مقایسه نداری.');
      return;
    }
    const enabling=!ganttConfig().baseline;
    const project=activeProject();
    if(enabling && project && !selectedGanttBaselines(project).length){
      comparisonByProject.delete(String(project.id));
    }
    setGanttConfig('baseline',enabling);
    refreshWbs();
  });
  return button;
}

function createBaselineButton(documentRef){
  const button = documentRef.createElement('button');
  button.type = 'button';
  button.className = 'wbs-gantt-header-tool wbs-gantt-baseline-set';
  const hasBaseline = Boolean(activeProject()?.baselineFinish);
  button.setAttribute('aria-label', 'ثبت بیس‌لاین');
  button.setAttribute('title', hasBaseline ? 'بیس‌لاین ثبت شده؛ ثبت دوباره نسخهٔ جدید می‌سازد' : 'ثبت بیس‌لاین از برنامه فعلی');
  button.innerHTML = `${materialIconMarkup(DATE_ORDER_ICON)}<span>بیس‌لاین</span>`;
  button.addEventListener('click', () => {
    const project = activeProject();
    if(!project) return;
    const apply = () => {
      const captured = captureBaseline(project,{actor:currentExecutionActor(project)});
      if(!captured.ok){
        window.KarhaUI?.openConfirm?.('برای ثبت بیس‌لاین اول باید کارها تاریخ داشته باشند.', () => {}, 'باشه');
        return;
      }
      projectRepository.updateProject(project.id, () => captured.project);
      setGanttConfig('baseline', true);
      refreshWbs();
    };
    if(project.baselineFinish){
      const message = 'بیس‌لاین جدید ثبت شود؟ نسخهٔ قبلی در تاریخچه می‌ماند.';
      if(typeof window.KarhaUI?.openConfirm === 'function') window.KarhaUI.openConfirm(message, apply, 'جایگزین');
      else if(window.confirm(message)) apply();
      return;
    }
    apply();
  });
  return button;
}

export function ensureViewToolbar(root, viewId){
  if(viewId !== 'timeline') return;
  const project = activeProject();
  const gantt = root.querySelector('.wbs-gantt');
  const corner = gantt?.querySelector('.wbs-gantt-corner');
  const timescale = root.querySelector('.wbs-timescale-toggle');
  if(!project || !gantt || !corner || !timescale) return;

  setTimelineDependenciesVisible(ganttConfig().dependencies);

  let header = root.querySelector('.wbs-timeline-view-header');
  if(!header){
    header = createViewToolbar(root.ownerDocument, {
      className:'wbs-timeline-view-header',
      ariaLabel:'ابزارهای نمودار گانت',
    });
    gantt.parentElement?.insertBefore(header, gantt);
  }

  const actions = header.querySelector('.wbs-view-actions');
  if(!actions) return;
  const exportButton=actions.querySelector('.wbs-export-tool');
  const openExport=timelineByElement.get(gantt)?.openExport;
  if(exportButton){
    exportButton.disabled=!openExport;
    exportButton.onclick=openExport?()=>openExport(exportButton):null;
  }

  let expand = root.querySelector('.wbs-tree-toggle');
  if(!expand) expand = createExpandButton(root.ownerDocument, project);

  let baseline = root.querySelector('.wbs-gantt-baseline-set');
  if(!baseline && timelineByElement.get(gantt)?.canCaptureBaseline) baseline = createBaselineButton(root.ownerDocument);

  const compare = root.querySelector('.wbs-gantt-baseline-compare')
    || createBaselineComparisonButton(root.ownerDocument, root);
  const showingBaseline = ganttConfig().baseline && selectedGanttBaselines(project).length>0;
  if(compare.getAttribute('aria-pressed') !== String(showingBaseline)){
    compare.setAttribute('aria-pressed', String(showingBaseline));
  }
  compare.title = 'مقایسه با برنامهٔ مصوب';

  let order = root.querySelector('.wbs-gantt-order-toggle');
  if(!order) order = createOrderButton(root.ownerDocument);

  let levelWrap = root.querySelector('.wbs-gantt-level-toggle')?.closest('.wbs-gantt-header-tool-wrap');
  if(!levelWrap) levelWrap = createLevelTool(root.ownerDocument, root, project);

  let configWrap = root.querySelector('.wbs-gantt-config-toggle')?.closest('.wbs-gantt-header-tool-wrap');
  if(!configWrap) configWrap = createConfigTool(root.ownerDocument, root);

  // Keep toolbar setup idempotent. Timeline enhancement is driven by a
  // MutationObserver; replacing/re-appending the same controls on every pass
  // would create a self-sustaining mutation loop and keep the Gantt unstable.
  const filterBar=root.querySelector('.wbs-gantt-branch-filter');
  if(filterBar){
    if(expand.parentElement!==filterBar)filterBar.append(expand);
    if(!filterBar.querySelector('.wbs-gantt-baseline-picker'))filterBar.append(baselinePicker(root.ownerDocument,project));
  }
  [timescale, baseline, compare, levelWrap, configWrap, order, filterBar?null:expand].filter(Boolean).forEach(control => {
    if(control.parentElement !== actions) actions.appendChild(control);
  });

  if(!root.dataset.ganttMenuDismissInstalled){
    root.dataset.ganttMenuDismissInstalled = '1';
    root.ownerDocument.addEventListener('click', event => {
      if(!event.target.closest('.wbs-gantt-header-tool-wrap')) closeMenus(root);
    });
  }
}
