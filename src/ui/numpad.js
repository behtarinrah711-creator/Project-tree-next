/** Phase 8.2 — cost/number numpad primitive. */
import { toEnglishDigits, toPersianDigits, groupWithCommas } from './digits.js';

let numpadBuffer = '';
let numpadOnDone = null;
let numpadOpts = { suffix: ' تومان', maxLen: 13, group: true };
let installed = false;

export function openNumpadGeneric(initial, onDone, opts, { documentRef = document, windowRef = window } = {}){
  numpadOnDone = onDone;
  numpadOpts = Object.assign({ suffix: ' تومان', prefix: '', maxLen: 16, group: true }, opts || {});
  const raw = toEnglishDigits(String(initial==null?'':initial)).replaceAll('٫','.').replace(numpadOpts.allowDecimal ? /[^\d.]/g : /[^\d]/g,'');
  numpadBuffer = raw;
  let decimal=documentRef.getElementById('numpadDecimal');
  if(!decimal && numpadOpts.allowDecimal){
    decimal=documentRef.createElement('button');
    decimal.id='numpadDecimal';decimal.type='button';decimal.className='numpad-key';decimal.textContent='٫';
    decimal.setAttribute('aria-label','ممیز');
    documentRef.getElementById('numpadBackspace')?.after(decimal);
    decimal.onclick=()=>{
      if(!numpadOpts.allowDecimal || numpadBuffer.includes('.') || numpadBuffer.length>=numpadOpts.maxLen) return;
      numpadBuffer=(numpadBuffer||'0')+'.';updateNumpadDisplay({documentRef});
    };
  }
  if(decimal) decimal.hidden=!numpadOpts.allowDecimal;
  const paste = documentRef.getElementById('numpadPasteBtn');
  if(paste) paste.style.display=numpadOpts.allowPaste===false?'none':'';
  updateNumpadDisplay({ documentRef });
  showNumpadError('', { documentRef });
  const overlay = documentRef.getElementById('numpadOverlay');
  if(overlay) overlay.classList.remove('hidden');
  let title=documentRef.getElementById('estimateTitle');
  if(numpadOpts.estimateTitle && !title){
    title=documentRef.createElement('div');
    title.id='estimateTitle';
    documentRef.getElementById('numpadDisplay').before(title);
  }
  if(title){
    title.hidden=!numpadOpts.estimateTitle;
    title.textContent=numpadOpts.estimateTitle||'';
  }
  let next=documentRef.getElementById('estimateNext');
  if(numpadOpts.next && !next){
    next=documentRef.createElement('button');
    next.id='estimateNext';
    next.type='button';
    documentRef.getElementById('numpadDoneBtn').closest('.numpad-grid').after(next);
  }
  if(next){
    next.hidden=!numpadOpts.next;
    next.textContent='ذخیره و بعدی';
    next.onclick=()=>submitNumber(documentRef,windowRef,true);
  }
  if(!advancing)windowRef.KarhaChildHistory?.open('numpad');
}

export function closeNumpad(fromPopState=false, { documentRef = document, windowRef = window } = {}){
  const overlay = documentRef.getElementById('numpadOverlay');
  if(overlay) overlay.classList.add('hidden');
  numpadOnDone = null;
  windowRef.KarhaChildHistory?.consume('numpad',{fromPopState});
}

function updateNumpadDisplay({ documentRef = document } = {}){
  const el = documentRef.getElementById('numpadDisplay');
  if(!el) return;
  if(numpadBuffer === ''){
    el.textContent = 'وارد کنید…';
    el.classList.add('empty');
    el.style.direction = '';
  } else {
    const [whole,fraction]=numpadBuffer.split('.');
    const shown=(numpadOpts.group ? groupWithCommas(whole) : whole)+(fraction!==undefined?'٫'+fraction:'');
    el.textContent = (numpadOpts.prefix || '') + toPersianDigits(shown) + (numpadOpts.suffix || '');
    el.classList.remove('empty');
    if(numpadOpts.prefix === '٪' || numpadOpts.strictNumericPaste){
      el.style.direction = 'ltr';
      el.style.unicodeBidi = 'isolate';
    } else {
      el.style.direction = '';
      el.style.unicodeBidi = '';
    }
  }
}

function showNumpadError(message, { documentRef = document } = {}){
  let error = documentRef.getElementById('numpadError');
  if(!error){
    error = documentRef.createElement('div');
    error.id = 'numpadError';
    error.className = 'numpad-error';
    documentRef.getElementById('numpadDisplay')?.after(error);
  }
  error.textContent = message || '';
  error.classList.toggle('is-visible', Boolean(message));
}

function applyPastedText(text, { documentRef = document } = {}){
  if(!text) return;
  let raw=toEnglishDigits(String(text)).replaceAll('٫','.');
  if(numpadOpts.strictNumericPaste){
    raw=raw.replace(/[\s\-‐‑–\u200e\u200f\u200c\u200d\u202a-\u202e\u2066-\u2069]/g,'');
    if(numpadOpts.prefix==='IR')raw=raw.replace(/^IR/i,'');
    if(!/^\d+$/.test(raw)){
      showNumpadError('فقط شمارهٔ بانکی را بچسبانید.',{documentRef});
      return;
    }
  }
  const cleaned = raw.replace(numpadOpts.allowDecimal ? /[^\d.]/g : /[^\d]/g, '');
  if(!cleaned){
    showNumpadError('محتوای قابل‌چسباندن عددی یافت نشد', { documentRef });
    return;
  }
  const max = numpadOpts.maxLen || 16;
  let next = cleaned;
  if(numpadOpts.allowDecimal){
    const parts = next.split('.');
    next = parts[0] + (parts.length > 1 ? '.' + parts.slice(1).join('') : '');
  }
  if(next.length>max&&numpadOpts.rejectOverflowPaste){
    showNumpadError('تعداد ارقام بیشتر از حد مجاز است.',{documentRef});
    return;
  }
  if(next.length > max) next = next.slice(0, max);
  numpadBuffer = next;
  updateNumpadDisplay({ documentRef });
  showNumpadError('', { documentRef });
}

export function installNumpadBindings({ documentRef, windowRef = globalThis } = {}){
  if(!documentRef) return;
  if(installed) return;
  const overlay = documentRef.getElementById('numpadOverlay');
  if(!overlay) return;
  installed = true;
  documentRef.querySelectorAll('.numpad-key[data-d]').forEach(btn=>{
    btn.onclick = ()=>{
      if(numpadBuffer.length >= (numpadOpts.maxLen||13)) return;
      numpadBuffer += btn.dataset.d;
      updateNumpadDisplay({ documentRef });
      showNumpadError('', { documentRef });
    };
  });
  const backspace = documentRef.getElementById('numpadBackspace');
  if(backspace) backspace.onclick = ()=>{
    numpadBuffer = numpadBuffer.slice(0, -1);
    updateNumpadDisplay({ documentRef });
    showNumpadError('', { documentRef });
  };
  const pasteBtn = documentRef.getElementById('numpadPasteBtn');
  if(pasteBtn){
    pasteBtn.onclick = async ()=>{
      try{
        const text = await windowRef.navigator.clipboard?.readText?.();
        if(text) applyPastedText(text, { documentRef });
        else showNumpadError('دسترسی به کلیپ‌بورد ممکن نشد. از Ctrl+V استفاده کنید.', { documentRef });
      }catch(_err){
        showNumpadError('دسترسی به کلیپ‌بورد ممکن نشد. از Ctrl+V استفاده کنید.', { documentRef });
      }
    };
  }
  documentRef.addEventListener('paste', event=>{
    if(overlay.classList.contains('hidden') || numpadOpts.allowPaste===false) return;
    const text = event.clipboardData?.getData('text') || '';
    if(!text) return;
    event.preventDefault();
    applyPastedText(text, { documentRef });
  });
  const done = documentRef.getElementById('numpadDoneBtn');
  if(done) done.onclick = ()=>submitNumber(documentRef,windowRef,false);
  const cancel = documentRef.getElementById('numpadCancelBtn');
  if(cancel) cancel.onclick = () => closeNumpad(false, { documentRef, windowRef });
  overlay.onclick = (e)=>{
    if(e.target && e.target.id === 'numpadOverlay') closeNumpad(false, { documentRef, windowRef });
  };
  windowRef.KarhaChildHistory?.register('numpad',{onPop:()=>closeNumpad(true,{documentRef,windowRef})});
}

let advancing=false;
function submitNumber(documentRef,windowRef,advance){
  const error=typeof numpadOpts.validate==='function'?numpadOpts.validate(numpadBuffer):'';
  if(error)return showNumpadError(error,{documentRef});
  const save=numpadOnDone;
  if(save && save(numpadBuffer)===false)return;
  if(advance && numpadOpts.next){
    advancing=true;
    try{numpadOpts.next();}finally{advancing=false;}
    if(numpadOnDone!==save)return;
  }
  closeNumpad(false,{documentRef,windowRef});
}
