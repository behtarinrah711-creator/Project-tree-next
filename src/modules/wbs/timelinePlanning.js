import { projectRepository } from '../../data/projectRepository.js';
import { canChainTask, previewTimelineChain, saveTimelineChain, timelineChainRelation, timelineChainGroups, reorderTimelineChain } from '../../domain/wbs/timelineChain.js';
import { dependencyRows, flattenDependencyCandidates, scheduleRangeOf } from '../../domain/wbs/scheduling.js';
import { openNumpadGeneric } from '../../ui/numpad.js';
import { toEnglishDigits, toPersianDigits } from '../../ui/digits.js';
import { bindRowDrag } from './wbsDrag.js';
import { openWbsSheet } from './wbsSheet.js';
import { openCreateWorkTaskSheet } from './workTaskView.js';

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
    return {id:String(item.id),duration,durationEdited:false};
  });
  let refresh;
  const reviewKey = 'saosa:gantt-reviewed:'+projectId;
  let reviewed = new Set();
  try{
    const saved = JSON.parse(window.localStorage.getItem(reviewKey) || '[]');
    if(Array.isArray(saved)) reviewed = new Set(saved);
  }catch{}
  const sheet = openWbsSheet({
    title:'پیش‌نمایش اتصال کارها',
    saveLabel:'ثبت پیش‌نیاز',
    autoFocus:false,
    body(root){
      const table = document.createElement('table');
      table.className = 'wbs-chain-preview-table';
      const columns = document.createElement('colgroup');
      for(const name of ['number','title','days','relation','review','drag']){
        const column = document.createElement('col');
        column.className = 'wbs-chain-column-'+name;
        columns.append(column);
      }
      table.append(columns);
      const headings = table.createTHead().insertRow();
      for(const label of ['#','کار','روز','رابطه','تیک','درگ']){
        const cell = document.createElement('th');
        cell.scope = 'col';
        cell.textContent = label;
        if(label === 'رابطه') cell.title = 'رابطه با ردیف بالا';
        headings.append(cell);
      }
      root.append(table);
      const status = document.createElement('p');
      status.className = 'wbs-sheet-hint';
      status.setAttribute('role','status');
      root.append(status);
      root.showChainError = error => { status.textContent = error || ''; };
      refresh = (anchorId) => {
        const previousScroll = root.scrollTop;
        const anchor = [...table.rows].find(row => row.dataset.wbsId === anchorId && anchorId);
        const anchorTop = anchor?.getBoundingClientRect().top;
        const project = projectRepository.find(projectId);
        const candidates = new Map(flattenDependencyCandidates(project?.tasks).map(row => [row.id,row]));
        const preview = project ? previewTimelineChain(project,drafts,'') : {error:'پروژه در دسترس نیست.'};
        table.querySelectorAll('tbody').forEach(group => group.remove());
        const rows = [];
        const groups = timelineChainGroups(drafts,candidates);
        const firstIds = new Set(groups.map(group => group[0]));
        let group;
        drafts.forEach((draft,index) => {
          const source = candidates.get(draft.id);
          const title = source?.title || items.find(item => String(item.id) === draft.id)?.title || '';
          const previousId = drafts[index - 1]?.id;
          const relation = timelineChainRelation(draft,source?.item,previousId);
          if(firstIds.has(draft.id)) group = table.createTBody();
          const row = group.insertRow();
          row.className = 'wbs-chain-preview-row';
          rows.push(row);
          row.insertCell().textContent = toPersianDigits(index+1);
          const titleButton = control(title,() => {
            const work = candidates.get(source?.workId)?.item;
            if(work)openCreateWorkTaskSheet({projectId,work,task:source.item,keepParent:true,canDelete:false,onChanged:refresh});
          });
          titleButton.disabled = !source?.workId;
          titleButton.classList.add('wbs-chain-task-title');
          row.insertCell().append(titleButton);
          const scheduled = preview.items?.[index];
          if(scheduled?.scheduleStart && scheduled.scheduleEnd){
            const range = document.createElement('small');
            range.textContent = toPersianDigits(scheduled.scheduleStart)+' تا '+toPersianDigits(scheduled.scheduleEnd);
            titleButton.parentElement.append(range);
          }
          const otherLinks = dependencyRows(scheduled || source?.item).filter(link => link.predecessorId !== previousId);
          if(otherLinks.length){
            const details = document.createElement('small');
            details.className = 'wbs-chain-existing-links';
            details.textContent = otherLinks.map(link => {
              const name = candidates.get(link.predecessorId)?.title || link.predecessorId;
              return link.type+' · '+name;
            }).join('، ');
            titleButton.parentElement.append(details);
          }
          const duration = control(toPersianDigits(draft.duration),() => openNumpadGeneric(String(draft.duration),raw => {
            const value = Number(toEnglishDigits(String(raw)));
            if(!Number.isInteger(value) || value < 1) return;
            draft.duration = value;
            draft.durationEdited = true;
            refresh();
          },{suffix:' روز',maxLen:5}));
          duration.setAttribute('aria-label','مدت '+title);
          row.insertCell().append(duration);
          const relationCell = row.insertCell();
          if(relation){
            const select = document.createElement('select');
            select.setAttribute('aria-label','رابطهٔ '+title+' با کار قبلی');
            const options = ['none','FS','SS'];
            if(!options.includes(relation)) options.push(relation);
            for(const type of options){
              const option = document.createElement('option');
              option.value = type;
              option.textContent = type === 'none' ? '—' : type;
              if(type === 'none') option.label = 'بدون رابطه';
              select.append(option);
            }
            select.value = relation;
            select.onchange = () => {
              draft.relation = select.value;
              draft.relationPredecessorId = previousId;
              delete draft.replacePredecessorId;
              refresh(draft.id);
            };
            relationCell.append(select);
          }else relationCell.textContent = '—';
          const check = document.createElement('input');
          check.type = 'checkbox';
          check.checked = reviewed.has(draft.id);
          check.setAttribute('aria-label','ترتیب بررسی شد: '+title);
          row.classList.toggle('is-reviewed',check.checked);
          check.onchange = () => {
            if(check.checked) reviewed.add(draft.id);
            else reviewed.delete(draft.id);
            row.classList.toggle('is-reviewed',check.checked);
            try{ window.localStorage.setItem(reviewKey,JSON.stringify([...reviewed])); }catch{}
          };
          row.insertCell().append(check);
          row.insertCell().append(timelineGrip(title));
          bindRowDrag(row,{
            id:draft.id,
            directSiblings:() => rows,
            onReorder(ids){
              const reordered = reorderTimelineChain(drafts,ids,groups,candidates,draft.id);
              drafts.splice(0,drafts.length,...reordered);
              refresh(draft.id);
            },
          });
        });
        root.showChainError(preview.error);
        root.scrollTop = previousScroll;
        const updated = rows.find(row => row.dataset.wbsId === anchorId);
        if(updated && anchorTop !== undefined){
          root.scrollTop += updated.getBoundingClientRect().top - anchorTop;
          updated.querySelector('select')?.focus({preventScroll:true});
        }
      };
      refresh();
    },
    onSave(root){
      const result = saveTimelineChain(projectId,drafts,'');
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
  if(!mode){
    const visual=control('چیدمان گرافیکی',async()=>{
      visual.disabled=true;
      try{
        const {openVisualPlanner}=await import('./visualPlanner.js');
        if(visual.isConnected)openVisualPlanner(projectId,onSaved);
      }catch(error){
        console.error(error);
        window.KarhaUI?.showToast?.('چیدمان گرافیکی باز نشد. دوباره تلاش کنید.');
      }finally{visual.disabled=false;}
    });
    visual.className='vp-launch';
    actions.append(visual);
    const react=control('ری اکت',async()=>{
      react.disabled=true;
      try{
        const {openReactGantt}=await import('./reactGantt.js');
        if(react.isConnected)await openReactGantt(projectId,onSaved);
      }catch(error){
        console.error(error);
        window.KarhaUI?.showToast?.('ری اکت بارگذاری نشد. دوباره تلاش کنید.');
      }finally{react.disabled=false;}
    });
    react.className='vp-launch';
    actions.append(react);
  }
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
