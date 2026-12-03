import { projectRepository } from '../../data/projectRepository.js';
import { canChainTask, previewTimelineChain, saveTimelineChain } from '../../domain/wbs/timelineChain.js';
import { scheduleRangeOf } from '../../domain/wbs/scheduling.js';
import { openNumpadGeneric } from '../../ui/numpad.js';
import { toEnglishDigits, toPersianDigits } from '../../ui/digits.js';
import { fieldRow, openWbsSheet } from './wbsSheet.js';

function control(label, action){
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'wbs-tree-mode-tab today-task-filter';
  button.textContent = label;
  button.onclick = action;
  return button;
}

function openChainPreview(projectId, items, onSaved){
  const drafts = items.map(item => {
    const range = scheduleRangeOf(item);
    const duration = item.scheduleDuration || (range ? range.end - range.start + 1 : 2);
    return {id:String(item.id),duration};
  });
  let start = items[0].scheduleStart || '';
  let refresh;
  openWbsSheet({
    title:'اجرای پشت‌سرهم',
    saveLabel:'ثبت پیش‌نیاز',
    autoFocus:false,
    body(root){
      const date = control('',() => window.KarhaUI?.openJalaliPicker?.(start, next => {
        start = next;
        refresh();
      }));
      root.append(fieldRow('شروع کار اول',date));
      const ranges = items.map((item,index) => {
        const draft = drafts[index];
        const duration = control('',() => openNumpadGeneric(String(draft.duration), raw => {
          const value = Number(toEnglishDigits(String(raw)));
          if(!Number.isInteger(value) || value < 1) return;
          draft.duration = value;
          refresh();
        },{suffix:' روز',maxLen:5}));
        const range = document.createElement('div');
        root.append(fieldRow(item.title,duration),range);
        return {duration,range};
      });
      const status = document.createElement('p');
      status.className = 'wbs-sheet-hint';
      status.setAttribute('role','status');
      root.append(status);
      root.showChainError = error => { status.textContent = error || ''; };
      refresh = () => {
        date.textContent = start ? toPersianDigits(start) : 'انتخاب تاریخ';
        const project = projectRepository.find(projectId);
        const preview = project ? previewTimelineChain(project,drafts,start) : {error:'پروژه در دسترس نیست.'};
        ranges.forEach(({duration,range},index) => {
          duration.textContent = toPersianDigits(drafts[index].duration)+' روز';
          const item = preview.items?.[index];
          range.textContent = item ? toPersianDigits(item.scheduleStart)+' تا '+toPersianDigits(item.scheduleEnd) : '';
        });
        root.showChainError(preview.error);
      };
      refresh();
    },
    onSave(root){
      const result = saveTimelineChain(projectId,drafts,start);
      if(result.error){
        root.showChainError(result.error);
        return false;
      }
      onSaved();
      return true;
    },
  });
}

export function mountTimelinePlanning({toolbar,gantt,projectId,entries,mode,setMode,onSaved}){
  const actions = document.createElement('div');
  actions.className = 'wbs-gantt-planning-actions today-task-secondary';
  toolbar.parentElement.insertBefore(actions,gantt);
  actions.append(
    control(mode === 'order' ? 'پایان چیدن ترتیب' : 'چیدن ترتیب',() => setMode(mode === 'order' ? '' : 'order')),
    control(mode === 'chain' ? 'لغو انتخاب' : 'اتصال کارها',() => setMode(mode === 'chain' ? '' : 'chain')),
  );
  if(mode !== 'chain') return;
  const rows = [...gantt.querySelectorAll('.wbs-gantt-name')];
  const selected = entries.flatMap(({originalTask,item},index) => {
    const task = {...(originalTask || item),kind:item.kind};
    if(!canChainTask(task)) return [];
    const checkbox = document.createElement('input');
    checkbox.type = 'checkbox';
    checkbox.setAttribute('aria-label','انتخاب '+item.text);
    checkbox.addEventListener('change',() => paint());
    rows[index].prepend(checkbox);
    return [{checkbox,task}];
  });
  const all = control('انتخاب همه',() => {
    const checked = !selected.every(row => row.checkbox.checked);
    selected.forEach(row => {row.checkbox.checked = checked;});
    paint();
  });
  const preview = control('پیش‌نمایش اتصال',() => {
    openChainPreview(projectId,selected.filter(row => row.checkbox.checked).map(row => row.task),onSaved);
  });
  function paint(){
    const count = selected.filter(row => row.checkbox.checked).length;
    all.textContent = count && count === selected.length ? 'لغو انتخاب همه' : 'انتخاب همه';
    all.disabled = !selected.length;
    preview.disabled = count < 2;
  }
  actions.append(all,preview);
  paint();
}
