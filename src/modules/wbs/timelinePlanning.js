import { projectRepository } from '../../data/projectRepository.js';
import { canChainTask, previewTimelineChain, saveTimelineChain } from '../../domain/wbs/timelineChain.js';
import { scheduleRangeOf } from '../../domain/wbs/scheduling.js';
import { openNumpadGeneric } from '../../ui/numpad.js';
import { toEnglishDigits, toPersianDigits } from '../../ui/digits.js';
import { bindRowDrag } from './wbsDrag.js';
import { fieldRow, openWbsSheet } from './wbsSheet.js';

function control(label, action){
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'wbs-tree-mode-tab today-task-filter';
  button.textContent = label;
  button.onclick = action;
  return button;
}

const actionIcons = {
  order:'M120-720h720v80H120zm120 200h600v80H240zm120 200h480v80H360z',
  done:'m382-220-220-220 57-57 163 163 359-359 57 57z',
  link:'M440-280H280a200 200 0 0 1 0-400h160v80H280a120 120 0 0 0 0 240h160zm-120-160v-80h320v80zm200 160v-80h160a120 120 0 0 0 0-240H520v-80h160a200 200 0 0 1 0 400z',
  cancel:'m256-199-57-57 224-224-224-224 57-57 224 224 224-224 57 57-224 224 224 224-57 57-224-224z',
  all:'M120-120v-720h720v720zm80-80h560v-560H200zm230-100 270-270-57-57-213 213-113-113-57 57z',
  preview:'M160-120v-720h640v720zm80-80h480v-560H240zm80-120v-80h320v80zm0-160v-80h320v80z',
};

function actionButton(label, icon, action){
  const button = control('',action);
  button.className = 'wbs-gantt-header-tool wbs-gantt-planning-action';
  button.innerHTML = `<svg viewBox="0 -960 960 960" aria-hidden="true"><path d="${actionIcons[icon]}"/></svg><span></span>`;
  button.lastElementChild.textContent = label;
  return button;
}

export function timelineGrip(label){
  const grip = document.createElement('button');
  grip.type = 'button';
  grip.className = 'wbs-grip wbs-gantt-grip';
  grip.textContent = '⠿';
  grip.setAttribute('aria-label','جابه‌جایی '+label);
  return grip;
}

function openChainPreview(projectId, items, onSaved){
  const drafts = items.map(item => {
    const range = scheduleRangeOf(item);
    const duration = item.scheduleDuration || (range ? range.end - range.start + 1 : 2);
    return {id:String(item.id),duration};
  });
  let start = items[0].scheduleStart || '';
  let refresh;
  const sheet = openWbsSheet({
    title:'اجرای پشت‌سرهم',
    saveLabel:'ثبت پیش‌نیاز',
    autoFocus:false,
    body(root){
      const date = control('',() => window.KarhaUI?.openJalaliPicker?.(start, next => {
        start = next;
        refresh();
      }));
      root.append(fieldRow('شروع کار اول',date));
      const list = document.createElement('div');
      list.className = 'wbs-chain-preview-list';
      root.append(list);
      const ranges = new Map(items.map((item,index) => {
        const draft = drafts[index];
        const duration = control('',() => openNumpadGeneric(String(draft.duration), raw => {
          const value = Number(toEnglishDigits(String(raw)));
          if(!Number.isInteger(value) || value < 1) return;
          draft.duration = value;
          refresh();
        },{suffix:' روز',maxLen:5}));
        const range = document.createElement('div');
        const row = document.createElement('div');
        row.className = 'wbs-chain-preview-row';
        const content = document.createElement('div');
        content.append(fieldRow(item.title,duration),range);
        row.append(content,timelineGrip(item.title));
        list.append(row);
        bindRowDrag(row,{
          id:draft.id,
          directSiblings:() => [...list.children],
          onReorder(ids){
            drafts.splice(0,drafts.length,...ids.map(id => ranges.get(id).draft));
            ids.forEach(id => list.append(ranges.get(id).row));
            refresh();
          },
        });
        return [draft.id,{duration,range,row,draft}];
      }));
      const status = document.createElement('p');
      status.className = 'wbs-sheet-hint';
      status.setAttribute('role','status');
      root.append(status);
      root.showChainError = error => { status.textContent = error || ''; };
      refresh = () => {
        date.textContent = start ? toPersianDigits(start) : 'انتخاب تاریخ';
        const project = projectRepository.find(projectId);
        const preview = project ? previewTimelineChain(project,drafts,start) : {error:'پروژه در دسترس نیست.'};
        drafts.forEach((draft,index) => {
          const {duration,range} = ranges.get(draft.id);
          duration.textContent = toPersianDigits(draft.duration)+' روز';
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
  sheet.classList.add('wbs-chain-preview-overlay');
}

export function mountTimelinePlanning({toolbar,gantt,projectId,entries,mode,setMode,onSaved}){
  const actions = document.createElement('div');
  actions.className = 'wbs-gantt-planning-actions';
  toolbar.parentElement.insertBefore(actions,gantt);
  actions.append(
    actionButton(mode === 'order' ? 'پایان چیدن' : 'چیدن ترتیب',mode === 'order' ? 'done' : 'order',() => setMode(mode === 'order' ? '' : 'order')),
    actionButton(mode === 'chain' ? 'لغو انتخاب' : 'اتصال کارها',mode === 'chain' ? 'cancel' : 'link',() => setMode(mode === 'chain' ? '' : 'chain')),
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
  const all = actionButton('انتخاب همه','all',() => {
    const checked = !selected.every(row => row.checkbox.checked);
    selected.forEach(row => {row.checkbox.checked = checked;});
    paint();
  });
  const preview = actionButton('پیش‌نمایش اتصال','preview',() => {
    openChainPreview(projectId,selected.filter(row => row.checkbox.checked).map(row => row.task),onSaved);
  });
  function paint(){
    const count = selected.filter(row => row.checkbox.checked).length;
    all.lastElementChild.textContent = count && count === selected.length ? 'لغو انتخاب همه' : 'انتخاب همه';
    all.disabled = !selected.length;
    preview.disabled = count < 2;
  }
  actions.append(all,preview);
  paint();
}
