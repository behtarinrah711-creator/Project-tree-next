import {warehouseSettings} from './warehouseSettings.js';
import {fileToken} from '../files/fileApi.js';
import {catalogSettings} from '../wbs/catalogView.js';
import {purchaseSettings} from './purchaseRules.js';
import { PROJECT_WEEKDAYS, projectClosedWeekdays } from '../../domain/wbs/projectCalendar.js';
import { canWriteProjectModule, projectPermissionState } from '../roleManagement/permissionState.js';
import { STAGE_EXAMPLES } from '../../domain/wbs/stagePresentation.js';
import { projectRepository } from '../../data/projectRepository.js';
import { appRouter } from '../../core/router.js';
import { markDirty, persist } from '../../sync/persistAdapter.js';
import { stageModeOf } from '../../domain/wbs/branchingPolicy.js';

export const PROJECT_STAGE_MODES = Object.freeze(['base','none','single','multiple']);

export function isProjectOwner(projectId, windowRef = globalThis.window){
  const access = windowRef?.KarhaSaosaWorkspaceAccess?.[projectId] || null;
  if(access) return access.role === 'owner' || access.isOwner === true;
  return true;
}

export default {
  id:'project-settings',
  title:'تنظیمات درخت پروژه',
  mount({ projectId }){
    const body = document.getElementById('projectSettingsPageBody');
    if(!body) return { projectId, moduleId:this.id };
    body.replaceChildren();
    document.getElementById('closeProjectSettingsPage').onclick = () => appRouter.navigate(projectId, 'people');
    const project = projectRepository.find(projectId);
    if(!project || !projectPermissionState(projectId,['project-settings']).visible){
      appRouter.navigate(projectId, 'people');
      return { projectId, moduleId:this.id };
    }
    const section=new URLSearchParams(window.location.hash.split('?')[1]).get('section');
    const heading=body.closest?.('#projectSettingsPage')?.querySelector('h2');
    if(heading)heading.textContent=section==='warehouse'?'تنظیمات انبار':section==='contract-finance'?'تنظیمات قرارداد و صورت‌وضعیت‌ها':section==='catalog'?'بانک کالا':section==='purchase'?'تنظیمات خرید':this.title;
    if(section==='catalog'){
      catalogSettings(body,null,projectId);
      return {projectId,moduleId:this.id};
    }
    const list = document.createElement('div');
    list.className = 'workspace-option-list';
    if(section==='warehouse'){
      const editable=()=>isProjectOwner(projectId) && canWriteProjectModule(projectId,'project-settings');
      body.append(warehouseSettings(project,editable,warehouse=>{
        const saved=projectRepository.updateProject(projectId,current=>({...current,settings:{...current.settings,warehouse}}));
        if(!saved)return;
        markDirty(projectId);
        persist();
        window.KarhaWorkspaceChrome?.updateWorkspaceContextBar?.();
        window.KarhaUI?.showToast?.('تنظیمات انبار ذخیره شد');
      }));
      return {projectId,moduleId:this.id};
    }
    if(section==='contract-finance'){
      const editable=()=>isProjectOwner(projectId)&&canWriteProjectModule(projectId,'project-settings');
      const status=document.createElement('p');
      status.setAttribute('role','status');
      const inputs={};
      for(const [key,title] of [['contracts','الزام تأیید مالی قراردادها'],['documents','الزام تأیید مالی اسناد و صورت‌وضعیت‌ها']]){
        const row=document.createElement('label'),input=document.createElement('input');
        row.className='workspace-option';
        input.type='checkbox';
        input.checked=project.settings?.contractFinanceReview?.[key]===true;
        input.disabled=!editable();
        inputs[key]=input;
        input.onchange=async()=>{
          const enabled=input.checked;
          for(const node of Object.values(inputs))node.disabled=true;
          status.textContent='در حال ذخیره…';
          try{
            if(!editable())throw Error('مجوز تغییر ندارید');
            const res=await fetch('/api/v1/projects/'+encodeURIComponent(projectId)+'/contract-finance-review',{
              method:'POST',headers:{authorization:'Bearer '+fileToken(),'content-type':'application/json'},
              body:JSON.stringify({key,enabled}),
            });
            const data=await res.json();
            if(!res.ok||!data.policy)throw Error(data.message||'ذخیره انجام نشد');
            projectRepository.updateProject(projectId,current=>{
              const next={...current,settings:{...current.settings,contractFinanceReview:data.policy}};
              for(const field of ['contracts','contractAddenda','contractStatusReports']){
                const records=new Map((data[field]||[]).map(r=>[r.id,r]));
                if(current[field])next[field]=current[field].map(r=>{
                  const server=records.get(r.id);
                  return server?.accountingStatus==='accepted' && server.handoffVersion>(r.handoffVersion||0)?server:r;
                });
              }
              return next;
            });
            for(const [id,node] of Object.entries(inputs))node.checked=data.policy[id]===true;
            status.textContent='ذخیره شد';
          }catch(error){input.checked=!enabled;status.textContent=error.message||'ذخیره انجام نشد';}
          finally{for(const node of Object.values(inputs))node.disabled=!editable();}
        };
        row.append(title,input);list.append(row);
      }
      const hint=document.createElement('p');
      hint.className='workspace-option-meta';
      hint.textContent='گزینهٔ دوم شامل الحاقیه، صورت‌وضعیت موقت و قطعی، آزادسازی حسن انجام کار، پیش‌پرداخت و علی‌الحساب است. با خاموش کردن هر گزینه، موارد آماده و در انتظار مالی هم بدون تأیید مالی به مرحله بعد می‌روند. پرداخت همچنان باید جداگانه ثبت شود.';
      list.append(hint,status);body.append(list);
      return {projectId,moduleId:this.id};
    }
    const group = document.createElement('fieldset');
    group.className = 'project-stage-modes';
    const legend = document.createElement('legend');
    legend.className = 'workspace-option-title';
    legend.textContent = 'نوع مرحله‌بندی';
    group.appendChild(legend);
    const options = [
      ['base', 'تک‌مرحله‌ای', 'مرحله ← کار'],
      ['none', 'دو‌مرحله‌ای', 'مرحله ← مرحله ← کار'],
      ['single', 'سه‌مرحله‌ای', 'مرحله ← مرحله ← مرحله ← کار'],
      ['multiple', 'چندمرحله‌ای', 'مرحله ← مرحله ← مرحله ← مراحل دلخواه ← کار'],
    ];
    const lockReason = current => !isProjectOwner(projectId)
      ? 'فقط مالک پروژه می‌تواند نوع مرحله‌بندی را تغییر دهد.'
      : (current.tasks||[]).some(item=>item && !item.trashed)
        ? 'تا وقتی در درخت پروژه مرحله یا کار وجود دارد، نوع مرحله‌بندی قابل تغییر نیست.'
        : '';
    const notice = document.createElement('p');
    notice.className = 'workspace-option-meta';
    notice.setAttribute('role','status');
    notice.textContent = lockReason(project);
    notice.hidden = !notice.textContent;
    group.appendChild(notice);
    options.forEach(([value, label, description]) => {
      const row = document.createElement('label');
      row.className = 'workspace-option';
      const main = document.createElement('span');
      main.className = 'workspace-option-main';
      const title = document.createElement('span');
      title.className = 'workspace-option-title';
      title.textContent = label;
      const detail = document.createElement('span');
      detail.className = 'workspace-option-meta';
      detail.textContent = description;
      const exampleLine = document.createElement('span');
      exampleLine.className = 'workspace-option-meta project-stage-example';
      exampleLine.textContent = `مثال: ${[...STAGE_EXAMPLES[value], 'خرید سیم و کابل'].join(' ← ')}`;
      main.append(title, detail, exampleLine);
      const input = document.createElement('input');
      input.type = 'radio';
      input.name = 'project-stage-mode';
      input.value = value;
      input.className = 'project-stage-mode';
      input.setAttribute('aria-label', label);
      input.checked = stageModeOf(project) === value;
      input.disabled = Boolean(notice.textContent);
      input.addEventListener('change', () => {
        if(!input.checked || !isProjectOwner(projectId)) return;
        const saved=projectRepository.updateProject(projectId, current => {
          const reason=lockReason(current);
          if(reason){
            notice.textContent=reason;
            notice.hidden=false;
            for(const radio of group.querySelectorAll('input')){
              radio.checked=radio.value===stageModeOf(current);
              radio.disabled=true;
            }
            return null;
          }
          const { allowNestedStages, ...settings } = current.settings || {};
          return { ...current, settings:{ ...settings, stageMode:value } };
        });
        if(!saved)return;
        markDirty(projectId);
        persist();
      });
      row.append(main, input);
      group.appendChild(row);
    });
    const delays=document.createElement('fieldset');
    delays.className='project-stage-modes';
    const delayTitle=document.createElement('legend');
    delayTitle.className='workspace-option-title';
    delayTitle.textContent='تنظیمات تأخیرات';
    delays.append(delayTitle);
    for(const [key,label] of [['planned_pause','توقف مجاز'],['execution_obstacle','توقف غیرمجاز']]){
      const row=document.createElement('label');
      row.className='workspace-option';
      const text=document.createElement('span');
      text.textContent=label;
      const select=document.createElement('select');
      select.setAttribute('aria-label',label);
      for(const [value,title] of [['consume','از شناوری کم شود'],['protect','شناوری محفوظ بماند']]){
        const option=document.createElement('option');
        option.value=value;option.textContent=title;select.append(option);
      }
      select.value=project.settings?.delayFloatPolicy?.[key]==='protect'?'protect':'consume';
      select.disabled=!isProjectOwner(projectId);
      select.onchange=()=>{
        if(!isProjectOwner(projectId))return;
        const saved=projectRepository.updateProject(projectId,current=>({...current,settings:{...current.settings,
          delayFloatPolicy:{...current.settings?.delayFloatPolicy,[key]:select.value}}}));
        if(saved){markDirty(projectId);persist();}
      };
      row.append(text,select);delays.append(row);
    }
    const calendar=document.createElement('fieldset');
    calendar.className='project-stage-modes';
    const calendarTitle=document.createElement('legend');
    calendarTitle.className='workspace-option-title';
    calendarTitle.textContent='روزهای تعطیل هفتگی کارگاه';
    const calendarNote=document.createElement('p');
    calendarNote.className='workspace-option-meta';
    calendarNote.textContent='روزهای انتخاب‌شده در تقویم اجرا و گانت نشانه‌گذاری می‌شوند. استثنای هر تاریخ در تقویم اجرا ثبت می‌شود.';
    calendar.append(calendarTitle,calendarNote);
    const canEditCalendar=()=>canWriteProjectModule(projectId,'project-settings');
    for(const day of [6,0,1,2,3,4,5]){
      const row=document.createElement('label');
      row.className='workspace-option';
      const input=document.createElement('input');
      input.type='checkbox';
      input.checked=projectClosedWeekdays(project).includes(day);
      input.disabled=!canEditCalendar();
      input.onchange=()=>{
        if(!canEditCalendar())return;
        const saved=projectRepository.updateProject(projectId,current=>{
          const closed=new Set(projectClosedWeekdays(current));
          if(input.checked)closed.add(day);
          else closed.delete(day);
          return {...current,settings:{...current.settings,closedWeekdays:[...closed]}};
        });
        if(saved){markDirty(projectId);persist();}
      };
      row.append(PROJECT_WEEKDAYS[day],input);
      calendar.append(row);
    }
    list.append(group,delays,calendar);
    if(section==='purchase'){
      const panel=purchaseSettings(project,isProjectOwner(projectId) && canEditCalendar(),purchaseRules=>{
        if(!isProjectOwner(projectId) || !canEditCalendar())return;
        const saved=projectRepository.updateProject(projectId,current=>({...current,settings:{...current.settings,purchaseRules}}));
        if(saved){markDirty(projectId);persist();window.KarhaUI?.showToast?.("تنظیمات خرید ذخیره شد");}
      });
      panel.open=true;
      panel.querySelector('summary').hidden=true;
      list.replaceChildren(panel);
      body.append(list);
      return {projectId,moduleId:this.id};
    }
    catalogSettings(body,list,projectId);
    return { projectId, moduleId:this.id };
  },
};
