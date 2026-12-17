import { openSearchPicker } from '../../ui/searchPickerAdapter.js';

let releaseSheetViewport = null;
let releaseSheetContent = null;
let sheetHistoryKey = '';
let reuseHistoryOnReplacement = false;

export function fitPageAboveKeyboard(page){
  const documentRef = page?.ownerDocument;
  const viewport = documentRef?.defaultView?.visualViewport;
  if(!viewport) return;
  const syncViewport = () => {
    const inset = Math.max(0, documentRef.documentElement.clientHeight - viewport.height - viewport.offsetTop);
    page.style.setProperty('bottom', `${inset}px`, 'important');
  };
  viewport.addEventListener('resize', syncViewport);
  viewport.addEventListener('scroll', syncViewport);
  syncViewport();
  return () => {
    viewport.removeEventListener('resize', syncViewport);
    viewport.removeEventListener('scroll', syncViewport);
    page.style.removeProperty('bottom');
  };
}

export function closeWbsSheet(fromPopState = false){
  reuseHistoryOnReplacement = false;
  const release = releaseSheetContent;
  releaseSheetContent = null;
  release?.();
  releaseSheetViewport?.();
  releaseSheetViewport = null;
  document.getElementById('wbsSheetOverlay')?.remove();
  if(sheetHistoryKey){
    const key = sheetHistoryKey;
    sheetHistoryKey = '';
    globalThis.window?.KarhaChildHistory?.consume(key, { fromPopState });
  }
}

export function openWbsSheet({ title, body, onSave, onClose, saveLabel = 'ذخیره', presentation = '', autoFocus = true, readOnly = false, showSave = true, closeOnBackdrop = true, historyKey = '', header, footer, requestClose, hasUnsavedChanges, reuseHistoryOnReplace = false, keepParent = false } = {}){
  const parent = keepParent ? document.getElementById('wbsSheetOverlay') : null;
  const replacementKey = !parent && reuseHistoryOnReplacement && historyKey && globalThis.window?.KarhaChildHistory?.isOpen(sheetHistoryKey)
    ? sheetHistoryKey : '';
  if(replacementKey) sheetHistoryKey = '';
  if(!parent){
    closeWbsSheet();
    releaseSheetContent = onClose;
    reuseHistoryOnReplacement = reuseHistoryOnReplace;
  }
  const history=globalThis.window?.KarhaChildHistory;
  const previousFocus=parent ? document.activeElement : null;
  const overlay = document.createElement('div');
  overlay.id = parent ? 'wbsNestedSheetOverlay' : 'wbsSheetOverlay';
  overlay.className = 'overlay wbs-sheet-overlay';
  if(!header) overlay.classList.add('wbs-sheet-centered-header');
  if(!parent && (presentation === 'stage-create' || presentation === 'work-create')){
    overlay.classList.add(presentation === 'work-create' ? 'wbs-work-create-overlay' : 'wbs-stage-create-overlay');
    // Anchor the sheet to the visible area above the mobile keyboard.
    const viewport = document.defaultView?.visualViewport;
    if(viewport){
      const syncViewport = () => {
        overlay.style.top = `${viewport.offsetTop}px`;
        overlay.style.height = `${viewport.height}px`;
      };
      syncViewport();
      viewport.addEventListener('resize', syncViewport);
      viewport.addEventListener('scroll', syncViewport);
      releaseSheetViewport = () => {
        viewport.removeEventListener('resize', syncViewport);
        viewport.removeEventListener('scroll', syncViewport);
      };
    }
  }
  overlay.setAttribute('role', 'dialog');
  overlay.setAttribute('aria-label', title || 'جزئیات');
  overlay.innerHTML = `
    <div class="sheet wbs-sheet">
      <div class="sheet-head">
        <button type="button" class="close-btn" aria-label="بستن">×</button>
        <span class="sheet-caption"></span>
        <button type="button" class="wbs-sheet-save">${saveLabel}</button>
      </div>
      <div class="sheet-body"></div>
    </div>
  `;
  overlay.querySelector('.sheet-caption').textContent = title || '';
  overlay.querySelector('.wbs-sheet-save').hidden = !showSave;
  if(header) overlay.querySelector('.sheet-head').replaceWith(header);
  const bodyEl = overlay.querySelector('.sheet-body');
  if(footer) bodyEl.after(footer);
  const restoreParent=()=>{
    overlay.remove();
    parent.inert=false;
    previousFocus?.focus({preventScroll:true});
    onClose?.();
  };
  const dismiss=()=>{
    if(!parent){closeWbsSheet();return;}
    if(history?.dismissTransient)history.dismissTransient(historyKey,{after:restoreParent});
    else restoreParent();
  };
  if(typeof body === 'function') body(bodyEl,dismiss);
  else if(body) bodyEl.append(body);
  if(readOnly){
    overlay.classList.add('is-read-only');
    overlay.querySelector('.wbs-sheet-save').hidden=true;
    bodyEl.querySelectorAll('input,textarea,select,button').forEach(control=>{control.disabled=true;});
  }
  const close = requestClose || dismiss;
  overlay.querySelector('.close-btn')?.addEventListener('click', close);
  overlay.addEventListener('click', ev => { if(closeOnBackdrop && ev.target === overlay) close(); });
  overlay.querySelector('.wbs-sheet-save')?.addEventListener('click', () => {
    const ok = onSave ? onSave(bodyEl) : true;
    if(ok !== false) dismiss();
  });
  document.body.appendChild(overlay);
  if(parent){
    parent.inert=true;
    history?.presentTransient(historyKey,{onDismiss:restoreParent});
  }else if(historyKey){
    sheetHistoryKey = replacementKey || String(historyKey);
    const onPop=()=>closeWbsSheet(true);
    if(hasUnsavedChanges && history?.registerGuardedForm){
      history.registerGuardedForm(sheetHistoryKey,{shouldIntercept:hasUnsavedChanges,requestExit:close,onPop});
    }else history?.register(sheetHistoryKey,{onPop});
    if(!replacementKey) history?.open(sheetHistoryKey);
  }
  if(autoFocus && !readOnly) bodyEl.querySelector('input,textarea,select')?.focus();
  else overlay.querySelector('.close-btn')?.focus?.();
  return overlay;
}

export function fieldRow(label, control){
  const wrap = document.createElement('label');
  wrap.className = 'wbs-field';
  const cap = document.createElement('span');
  cap.className = 'wbs-field-label';
  cap.textContent = label;
  wrap.append(cap, control);
  return wrap;
}

export function appendSheetPath(overlay,path){
  if(!path)return;
  const caption=overlay.querySelector('.sheet-caption');
  const line=overlay.ownerDocument.createElement('span');
  line.className='wbs-sheet-path';
  line.textContent=line.title=path;
  line.dir='rtl';
  caption.append(line);
}


export function workPathRow(path){
  const row = document.createElement('div');
  row.className = 'wbs-field';
  const label = document.createElement('span');
  label.className = 'wbs-field-label';
  label.textContent = 'مسیر کار';
  const value = document.createElement('span');
  value.dir = 'rtl';
  value.style.overflowWrap = 'anywhere';
  value.textContent = path;
  row.append(label, value);
  return row;
}

export function textInput(value = '', attrs = {}){
  const input = document.createElement('input');
  input.type = attrs.type || 'text';
  input.className = 'wbs-input';
  input.value = value ?? '';
  if(attrs.placeholder) input.placeholder = attrs.placeholder;
  if(attrs.name) input.name = attrs.name;
  if(attrs.min !== undefined) input.min = attrs.min;
  if(attrs.max !== undefined) input.max = attrs.max;
  if(attrs.step !== undefined) input.step = attrs.step;
  if(attrs.required) input.required = true;
  return input;
}

export function liveLineTotal(quantity, unitCost){
  return (Number(quantity) || 0) * (Number(unitCost) || 0);
}

export function bindLiveTotal(qtyInput, costInput, totalEl, prefix = 'جمع: '){
  const paint = () => {
    if(totalEl) totalEl.textContent = prefix + liveLineTotal(qtyInput?.value, costInput?.value);
  };
  qtyInput?.addEventListener('input', paint);
  costInput?.addEventListener('input', paint);
  paint();
  return paint;
}

export function activityDisplayName(activity){
  if(!activity) return '';
  return activity.name || activity.title || activity.text || activity.id;
}

export function openActivitySearchPicker(items, onSelect){
  return openSearchPicker({
    title: 'انتخاب فعالیت',
    listTitle: 'فعالیت‌ها',
    selectedTitle: 'فعالیت‌های منتخب',
    contextKey: 'wbs-work-activity',
    items: (items || []).map(item => ({
      id: item.id,
      name: activityDisplayName(item),
    })),
    showStar: false,
    showAdd: false,
    onSelect: item => onSelect?.(item.id),
  });
}

export function renderAttachedActivities(host, {
  attached = [],
  catalog = [],
  onDetach,
  onAdd,
} = {}){
  host.replaceChildren();
  host.className = 'wbs-field wbs-activity-editor';
  const label = document.createElement('span');
  label.className = 'wbs-field-label';
  label.textContent = 'فعالیت‌ها';
  host.appendChild(label);
  if(!attached.length){
    const empty = document.createElement('div');
    empty.className = 'wbs-note';
    empty.textContent = 'فعالیتی متصل نیست';
    host.appendChild(empty);
  }
  attached.forEach(id => {
    const row = document.createElement('div');
    row.className = 'wbs-activity-row';
    const name = document.createElement('span');
    name.textContent = activityDisplayName(catalog.find(item => String(item.id) === String(id))) || String(id);
    const remove = document.createElement('button');
    remove.type = 'button';
    remove.className = 'wbs-activity-remove';
    remove.setAttribute('aria-label', 'حذف فعالیت');
    remove.textContent = 'حذف';
    remove.addEventListener('click', () => onDetach?.(id));
    row.append(name, remove);
    host.appendChild(row);
  });
  const add = document.createElement('button');
  add.type = 'button';
  add.className = 'wbs-choice';
  add.textContent = '+ افزودن فعالیت';
  add.addEventListener('click', () => onAdd?.());
  host.appendChild(add);
  return host;
}

export function selectInput(options, value = ''){
  const select = document.createElement('select');
  select.className = 'wbs-input';
  options.forEach(opt => {
    const option = document.createElement('option');
    option.value = opt.value;
    option.textContent = opt.label;
    if(String(opt.value) === String(value)) option.selected = true;
    select.appendChild(option);
  });
  return select;
}
