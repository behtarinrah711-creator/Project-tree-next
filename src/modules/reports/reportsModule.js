import {visibleBaselineVersions,removeBaselineVersion} from '../../domain/wbs/baseline.js';
import {markDirty,persist} from '../../sync/persistAdapter.js';
import {openExecutionDelayReport} from '../wbs/executionInterruption.js';
import {collectTodayItems,collectStandaloneWorks,tehranTodayJalali} from '../../domain/wbs/todayDomain.js';
import {currentExecutionActor} from '../wbs/executionActor.js';
import { projectContext } from '../../core/projectContext.js';
import { projectRepository } from '../../data/projectRepository.js';
import { renderDelayView } from '../wbs/delayView.js';
import { canWriteProjectModule, projectPermissionState } from '../roleManagement/permissionState.js';
import { renderDailyExecutionReports } from './dailyExecutionReportsView.js';
import { renderDoneWorks } from './doneWorksView.js';
import { openProjectFinishSheet } from '../wbs/homeView.js';

export const REPORT_SECTIONS = Object.freeze([
  { id:'contracts', title:'قرارداد پیمانکاران', meta:'ایجاد و مدیریت قراردادهای واقعی پیمانکاران' },
  { id:'contract-addenda', title:'الحاقیه‌ها', meta:'ثبت و پیگیری الحاقیه‌های قرارداد' },
  { id:'daily-execution-reports', title:'گزارش‌های روزانهٔ اجرا', meta:'آمار روزانه و سوابق گزارش هر کار' },
  { id:'done-works', title:'کارهای انجام‌شده', meta:'مشاهده گزارش کارهای تکمیل‌شده پروژه' },
  { id:'baseline-reports', title:'برنامه‌های مبنا', meta:'مشاهده و مدیریت نسخه‌های ثبت‌شده' },
  { id:'work-delays', title:'دیرکردها', meta:'مشاهده کارهای عقب‌افتاده پروژه' },
]);

function getProjectId(explicitProjectId = null){
  return explicitProjectId
    || projectContext.getProjectId?.()
    || projectContext.getActiveProjectId?.()
    || null;
}

function getActiveProject(explicitProjectId = null){
  const projectId = getProjectId(explicitProjectId);
  return projectId ? projectRepository.getActiveProject(projectId) : null;
}

function goToProjectModule(projectId, moduleId){
  if(!projectId) return;
  window.location.hash =
    `#/projects/${encodeURIComponent(String(projectId))}/${encodeURIComponent(moduleId)}`;
}

export const reportsModule = {
  id: 'reports',
  title: 'گزارش‌ها',
  route: 'reports',

  mount({ projectId } = {}){
    this.render(projectId, 'reports');
    return { projectId: getProjectId(projectId), moduleId: 'reports' };
  },

  render(projectId = null, viewId = window.KarhaRoute?.moduleId || 'reports'){
    const body = document.getElementById('reportsPageBody');
    if(!body) return;

    body.innerHTML = '';

    const activeProjectId = getProjectId(projectId);
    const canViewDailyReports = projectPermissionState(activeProjectId,['reports:reports']).visible;
    if(viewId==='daily-execution-reports' && !canViewDailyReports) return;
    const project = getActiveProject(activeProjectId);

    // Reports is project-scoped. No project means no report data.
    if(!project){
      body.innerHTML =
        '<div class="mgmt-empty">برای نمایش گزارش، یک پروژه را انتخاب کنید.</div>';
      return;
    }

    const baselineAccess=projectPermissionState(activeProjectId,['planning:timeline']);
    if(viewId==='baseline-reports'){
      if(!baselineAccess.visible)return;
      const list=document.createElement('div');
      list.className='workspace-option-list';
      const versions=visibleBaselineVersions(project);
      const latest=versions.at(-1)?.number;
      const formatter=new Intl.NumberFormat('fa-IR');
      for(const version of versions.slice().reverse()){
        const row=document.createElement('section');
        row.className='workspace-option';
        const details=document.createElement('span');
        details.className='workspace-option-main';
        const title=document.createElement('span');
        title.className='workspace-option-title';
        const name='برنامهٔ مبنا '+formatter.format(version.number);
        title.textContent=name+(version.number===latest?' · مبنای فعال':'');
        const meta=document.createElement('span');
        meta.className='workspace-option-meta';
        meta.textContent=[
          version.at?'ثبت '+new Intl.DateTimeFormat('fa-IR',{timeZone:'Asia/Tehran'}).format(version.at):'',
          version.finish?'پایان '+version.finish:'',
        ].filter(Boolean).join(' · ');
        details.append(title,meta);
        row.append(details);
        if(baselineAccess.levels['planning:timeline']==='full'){
          const remove=document.createElement('button');
          remove.type='button';
          remove.textContent='حذف';
          remove.setAttribute('aria-label','حذف '+name);
          remove.disabled=version.number===latest;
          if(remove.disabled){
            const hint=document.createElement('span');
            hint.className='workspace-option-meta';
            hint.textContent='برای حذف این نسخه، ابتدا یک برنامهٔ مبنای جدید ثبت کنید.';
            details.append(hint);
          }
          remove.onclick=()=>{
            if(projectPermissionState(activeProjectId,['planning:timeline']).levels['planning:timeline']!=='full')return;
            if(!window.confirm(name+' حذف شود؟'))return;
            const saved=projectRepository.updateProject(activeProjectId,current=>removeBaselineVersion(current,version.number));
            if(saved){markDirty(activeProjectId);persist();}
            this.render(activeProjectId,viewId);
          };
          row.append(remove);
        }
        list.append(row);
      }
      if(!versions.length){
        const empty=document.createElement('div');
        empty.className='mgmt-empty';
        empty.textContent='هنوز برنامهٔ مبنایی ثبت نشده است.';
        list.append(empty);
      }
      body.append(list);
      return;
    }
    if(viewId === 'contract-addenda'){
      import('../contracts/contractAddendaView.js').then(({renderContractAddenda})=>{
        if(window.KarhaRoute?.moduleId==='contract-addenda' && String(window.KarhaRoute.projectId)===String(activeProjectId))renderContractAddenda(body,activeProjectId);
      });
      return;
    }
    if(viewId === 'daily-execution-reports'){
      const params = new URLSearchParams(window.location.hash.split('?')[1]);
      body.appendChild(renderDailyExecutionReports(project,document,params.get('work')));
      return;
    }
    if(viewId === 'work-delays'){
      body.appendChild(renderDelayView(project, document, openProjectFinishSheet));
      return;
    }
    if(viewId === 'done-works'){
      body.appendChild(renderDoneWorks(project, document, () => this.render(activeProjectId, viewId)));
      return;
    }

    const wrap = document.createElement('div');
    wrap.className = 'workspace-option-list';

    const sections=[...REPORT_SECTIONS];
    if(canViewDailyReports)sections.push({id:'execution-delays',title:'گزارش تغییرات',meta:'توقف‌ها، تغییرات زمان‌بندی و اثر بر موعد پروژه'});
    sections.forEach(section => {
      if(section.id==='contract-addenda' || section.id==='baseline-reports' && !baselineAccess.visible) return;
      if(section.id==='daily-execution-reports' && !canViewDailyReports) return;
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
        if(section.id==='execution-delays'){
          if(!projectPermissionState(activeProjectId,['reports:reports']).visible)return;
          const current=getActiveProject(activeProjectId);
          if(!current)return;
          const today=tehranTodayJalali();
          openExecutionDelayReport(current,[...collectTodayItems(current,today,{includeApproved:true}),...collectStandaloneWorks(current,today)],{
            actor:currentExecutionActor(current),canReview:canWriteProjectModule(current.id,'execution:today'),
          });
          return;
        }
        if(!window.KarhaApp?.projectWorkspace?.selectProject?.(activeProjectId,{moduleId:section.id}))
          goToProjectModule(activeProjectId, section.id);
      });

      wrap.appendChild(row);
    });
    body.appendChild(wrap);
  },
};

export const reportSectionModules = REPORT_SECTIONS.filter(section => section.id !== 'contracts').map(section => ({
  id: section.id,
  title: section.title,
  route: section.id,
  mount({ projectId } = {}){
    reportsModule.render(projectId, section.id);
    return { projectId: getProjectId(projectId), moduleId: section.id };
  },
}));

export default reportsModule;
