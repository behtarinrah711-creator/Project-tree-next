import {confirmSaosaWorkspaceSave,isSaosaHost,saosaWorkspaceSaveDiagnostic} from '../../cloud/saosaWorkspaceSync.js';
import {TodayRepository} from '../../data/todayRepository.js';
import {isProjectClosed} from '../../domain/wbs/projectCalendar.js';
import {crewAttendance,priorReportProgress} from '../../domain/wbs/dailyWorkReport.js';
import { canManageExecutionReports } from '../roleManagement/permissionState.js';
import { isExecutionAssignee } from './executionActor.js';
import {projectRepository} from '../../data/projectRepository.js';
import { REPORT_MIN_LENGTH, todayApi, validExecutionDay } from '../../domain/wbs/todayApi.js';
import { contractorForItem, collectTodayItems, dailyExecutionStatus, INACTIVE_REASONS, executionReportDay, tehranTodayJalali, executionInterruption, interruptionReportOf, executionStatus } from '../../domain/wbs/todayDomain.js';
import { toPersianDigits } from '../../ui/digits.js';
import { openNumpadGeneric } from '../../ui/numpad.js';
import { fieldRow, openWbsSheet } from './wbsSheet.js';
import { mountFileUploader } from '../files/fileUploader.js';
import { openFileViewer } from '../files/fileViewer.js';

export function todayReportOf(entity, day = tehranTodayJalali()){
  return (entity?.executionReports || []).filter(report => report && !report.trashed && executionReportDay(report) === day).at(-1) || null;
}

function textarea(documentRef, value){
  const field=documentRef.createElement('textarea');
  field.className='wbs-input today-textarea';
  field.name='reportDescription';
  field.value=value || '';
  return field;
}

const toast=message=>window.KarhaUI?.showToast?.(message);

export function appendReportPhotos(root,photos){
  for(const [index,photo] of (photos||[]).entries()){
    const button=root.ownerDocument.createElement('button');
    button.type='button';
    button.className='today-report-photo';
    button.textContent='مشاهدهٔ عکس '+toPersianDigits(index+1);
    button.addEventListener('click',()=>openFileViewer(photo,{onError:toast,compactImageHeader:true,gallery:photos}));
    root.appendChild(button);
  }
}

const reportErrors=new WeakMap();
function clearReportError(control){
  const hint=reportErrors.get(control);
  if(!hint)return;
  hint.remove();
  control.removeAttribute('aria-invalid');
  reportErrors.delete(control);
}

function reportError(control,message){
  clearReportError(control);
  const hint=control.ownerDocument.createElement('small');
  hint.textContent=message;
  hint.className='today-report-field-error';
  hint.setAttribute('role','alert');
  control.setAttribute('aria-invalid','true');
  control.after(hint);
  reportErrors.set(control,hint);
}

function revealReportError(root){
  const first=Array.from(root.querySelectorAll('[aria-invalid="true"]')).find(control=>reportErrors.has(control));
  if(!first)return false;
  first.scrollIntoView({block:'center'});
  return true;
}

function statusFields(root,projectId,entity,day,onStatus){
  const current=dailyExecutionStatus(entity,day);
  const state={status:current.type==='daily_status'?current.status:'',reasonId:current.reasonId||''};
  const row=document.createElement('fieldset');
  row.className='today-report-status-row';
  const question=document.createElement('span');
  question.textContent='وضعیت این کار در تاریخ انتخاب‌شده چگونه است؟';
  row.setAttribute('aria-label',question.textContent);
  row.append(question);
  const reasons=new Map(Object.entries(INACTIVE_REASONS));
  const project=projectRepository.find(projectId);
  for(const {entity:work} of collectTodayItems(project,day,{includeApproved:true})){
    for(const entry of work.executionHistory||[]){
      if(entry.type==='daily_status' && entry.reasonId?.startsWith('custom:'))reasons.set(entry.reasonId,entry.reason);
    }
  }
  const reason=document.createElement('button');
  reason.type='button';reason.className='wbs-input';
  const reasonRow=fieldRow('دلیل غیرفعال بودن',reason);
  reason.name='inactiveReason';
  const selectReason=id=>{clearReportError(reason);state.reasonId=id;reason.textContent=reasons.get(id)||'انتخاب کنید';};
  selectReason(state.reasonId);
  reason.onclick=async()=>{
    const {openStaticChoicePicker}=await import("../contracts/contractPickers.js");
    openStaticChoicePicker('دلیل غیرفعال بودن','دلیل‌ها',
    [...reasons].map(([value,label])=>({value,label})),state.reasonId,selectReason,()=>{
      window.KarhaSearchTemplate?.close?.();
      const input=document.createElement('input');
      input.className='wbs-input';input.maxLength=120;
      const add=document.createElement('button');
      add.type='button';add.textContent='افزودن دلیل';
      const field=fieldRow('دلیل جدید',input);
      field.append(add);reasonRow.append(field);
      add.onclick=()=>{
        const label=input.value.trim();
        if(!label)return;
        const id='custom:'+label;
        reasons.set(id,label);selectReason(id);field.remove();
      };
      input.focus();
    },{preserveOrder:true});
  };
  const buttons=document.createElement('div');
  buttons.className='today-report-status-buttons';
  const choices=[];
  const paint=()=>{
    reasonRow.hidden=state.status!=='inactive';
    reasonRow.classList.toggle('hidden',reasonRow.hidden);
    onStatus?.(state.status);
    choices.forEach(button=>button.setAttribute('aria-pressed',String(button.value===state.status)));
  };
  for(const [value,label] of [['active','فعال است'],['inactive','غیرفعال است'],['unknown','هنوز مشخص نیست']]){
    const button=document.createElement('button');
    button.type='button';button.value=value;button.textContent=label;
    button.onclick=()=>{clearReportError(buttons);clearReportError(reason);state.status=value;state.selected=true;paint();};
    choices.push(button);buttons.append(button);
  }
  row.append(buttons);
  root.append(row,reasonRow);paint();
  return state;
}

function reportNumber(documentRef,label,initial,onChange,{max=999999,prefix='',suffix='',padFallback=null}={}){
  const button=documentRef.createElement('button');
  button.type='button';
  button.className='wbs-input';
  if(prefix==='٪')button.dir='ltr';
  const display=value=>{button.textContent=value==null?'وارد کردن مقدار':prefix+toPersianDigits(value)+suffix;};
  let value=initial??null;
  display(value);
  button.onclick=()=>openNumpadGeneric(value??padFallback,raw=>{
    value=raw===''?null:Number(raw);
    clearReportError(button);
    display(value);
    onChange(value);
    return true;
  },{maxLen:10,allowDecimal:false,prefix,suffix,group:false,validate:raw=>{
    const amount=Number(raw);
    return Number.isFinite(amount) && amount<=max && amount>=0?'':'مقدار معتبر وارد کنید';
  }});
  return fieldRow(label,button);
}

function reportHours(documentRef,title,initial,onChange){
  const row=documentRef.createElement('fieldset');
  row.className='today-report-hours';
  const heading=documentRef.createElement('legend');
  heading.textContent=title;
  row.append(heading);
  const fields={};
  for(const [key,label] of [['arrival','ورود'],['departure','خروج']]){
    const input=documentRef.createElement('input');
    input.type='time';input.className='wbs-input';input.value=initial?.[key]||'';
    input.setAttribute('aria-label',title+'، '+label);
    fields[key]=input;
    row.append(fieldRow(label,input));
  }
  const hint=documentRef.createElement('small');
  row.append(hint);
  const read=()=>({arrival:fields.arrival.value,departure:fields.departure.value});
  const paint=()=>{
    const hours=read();
    hint.textContent=hours.arrival && hours.departure && hours.departure<hours.arrival?'خروج در روز بعد':'';
  };
  Object.values(fields).forEach(input=>{input.onchange=()=>{paint();onChange(read());};});
  row.addEventListener('default-report-hours',()=>{
    if(fields.arrival.value || fields.departure.value)return;
    fields.arrival.value='08:00';
    fields.departure.value='17:00';
    paint();
    onChange(read());
  });
  row.addEventListener('reset-report-hours',()=>{
    Object.values(fields).forEach(input=>{input.value='';});
    paint();
  });
  paint();
  return row;
}

function dailyWorkFields(root,{project,item,day,current}){
  const doc=root.ownerDocument;
  const contractor=contractorForItem(project,item).contact;
  const existing=crewAttendance(project,current?.production?.crewContactId || contractor?.id,day);
  const attendance={...(existing?.attendance||current?.production?.attendance||{})};
  const data={
    // Retain historical measurements on edit without collecting new ones.
    ...(current?.production?.quantity!=null?{quantity:current.production.quantity,unit:current.production.unit}:{}),
    progressTotal:current?.production?.progressTotal??null,attendance,attendanceRevision:existing?.updatedAt??null};
  const previous=priorReportProgress(item.entity,day,tehranTodayJalali()).previous;
  const initial=JSON.stringify(data);
  const presence=doc.createElement('select');
  presence.className='wbs-input';
  for(const [value,title] of [['','ثبت نشده'],['yes','حاضر بود'],['no','حاضر نبود']]){
    const option=doc.createElement('option');
    option.value=value;option.textContent=title;presence.append(option);
  }
  presence.value=attendance.principal==null?'':attendance.principal?'yes':'no';
  const crew=doc.createElement('fieldset');
  crew.className='today-report-crew';
  const legend=doc.createElement('legend');
  legend.textContent='حضور پیمانکار و نیروها';
  const contractorName=[contractor?.firstName,contractor?.lastName].filter(Boolean).join(' ') || contractor?.name;
  if(contractorName)legend.textContent+=' · '+contractorName;
  const principalHours=reportHours(doc,'ساعت پیمانکار',attendance.principalHours,value=>{attendance.principalHours=value;});
  const crewHours=reportHours(doc,'ساعت نیروها',attendance.crewHours,value=>{attendance.crewHours=value;});
  const paintHours=()=>{
    principalHours.hidden=attendance.principal!==true;
    crewHours.hidden=!(attendance.workers>0);
    if(!principalHours.hidden && !attendance.principalHours)
      principalHours.dispatchEvent(new Event('default-report-hours'));
    if(!crewHours.hidden && !attendance.crewHours)
      crewHours.dispatchEvent(new Event('default-report-hours'));
  };
  presence.onchange=()=>{
    attendance.principal=presence.value===''?null:presence.value==='yes';
    if(attendance.principal!==true){
      attendance.principalHours=null;
      principalHours.dispatchEvent(new Event('reset-report-hours'));
    }
    paintHours();
  };
  crew.append(legend,fieldRow('حضور پیمانکار اصلی',presence),
    reportNumber(doc,'تعداد نیروهای حاضر',attendance.workers,value=>{
      attendance.workers=value;
      if(!(value>0)){
        attendance.crewHours=null;
        crewHours.dispatchEvent(new Event('reset-report-hours'));
      }
      paintHours();
    },{max:999,suffix:' نفر'}),principalHours,crewHours);
  paintHours();

  const production=doc.createElement('fieldset');
  production.className='today-report-crew';
  const daily=doc.createElement('p');
  daily.className='workspace-option-meta';
  const paintProgress=()=>{
    daily.textContent='پیشرفت قبل از این روز: ٪'+toPersianDigits(previous)+' · پیشرفت این روز: '+
      (data.progressTotal==null?'—':toPersianDigits(Math.max(0,data.progressTotal-previous))+' درصد');
  };
  const progressRow=reportNumber(doc,'درصد پیشرفت تا پایان روز',data.progressTotal,value=>{
    data.progressTotal=value;
    paintProgress();
  },{max:100,prefix:'٪',padFallback:current?(current.progress??previous):null});
  production.append(progressRow,daily);
  const inactiveProgress=doc.createElement('p');
  inactiveProgress.className='workspace-option-meta';
  inactiveProgress.textContent='پیشرفت این روز: ۰ درصد';
  root.append(crew,production,inactiveProgress);
  paintProgress();
  const progressButton=progressRow.querySelector('button');
  return {data,previous,progressButton,dirty:()=>JSON.stringify(data)!==initial,setStatus(status){
    production.hidden=status!=='active';
    if(production.hidden)clearReportError(progressButton);
    inactiveProgress.hidden=status!=='inactive';
  }};
}

function reportWasSaved(snapshot,projectId,ref,day,expected,statusOnly,checkStatus){
  const project=snapshot?.projects?.find(row=>String(row.id)===String(projectId));
  if(!project)return false;
  const actual=new TodayRepository({find:()=>project}).get(projectId,ref);
  if(!actual)return false;
  if(checkStatus){
    const status=dailyExecutionStatus(actual,day);
    const wanted=dailyExecutionStatus(expected,day);
    if(!wanted.id || status.id!==wanted.id || status.status!==wanted.status || status.reasonId!==wanted.reasonId)return false;
  }
  if(statusOnly)return true;
  const report=todayReportOf(actual,day);
  const wanted=todayReportOf(expected,day);
  return Boolean(report && wanted && report.id===wanted.id && report.description===wanted.description &&
    report.updatedAt===wanted.updatedAt && report.createdAt===wanted.createdAt);
}

export function openDailyExecutionReport({ projectId, item, actor, onChanged, onSubmitted, onReturn, statusControls=false, day=tehranTodayJalali(), subject='کار',purchaseNote=false }){
  let current=todayReportOf(item.entity,day);
  let photos=[...(current?.photos||[])];
  const purchaseReport=item.entity.type==='خرید';
  const ref={kind:item.kind,id:item.id,workId:item.workId};
  let uploader,dailyStatus,workFields;
  let saved=false,closeReport;
  const manager=canManageExecutionReports(projectId,purchaseReport?'execution:shopping':'execution:today');
  const finalized=['approved','pending_approval'].includes(executionStatus(item.entity));
  const isNote=()=>{
    if(purchaseNote && purchaseReport)return true;
    if(day>tehranTodayJalali() || manager && (finalized || !purchaseReport && !statusControls && !isExecutionAssignee(item.entity,actor)))return true;
    if(!statusControls)return false;
    const stop=interruptionReportOf(item.entity,day);
    return finalized ||
      Boolean(executionInterruption(item.entity,day) || stop && stop.resumedOn!==day);
  };
  const sheet=openWbsSheet({
    title:purchaseNote?'یادداشت خرید':statusControls?`ثبت گزارش ${item.entity.title || item.entity.text || subject}`:`ثبت گزارش:\n${item.entity.title || item.entity.text || subject}`,
    saveLabel:'ذخیره', presentation:'stage-create', autoFocus:false,
    historyKey:`execution-report:${projectId}:${item.id}:${day}`,
    reuseHistoryOnReplace:true,
    keepParent:!!onReturn,
    onClose:()=>{if(saved)onReturn?.();},
    body(root,dismiss){
      closeReport=dismiss;
      root.addEventListener('input',event=>clearReportError(event.target));
      const date=document.createElement('button');
      date.type='button';
      date.className='wbs-input';
      date.setAttribute('aria-label','انتخاب تاریخ گزارش');
      const fields=document.createElement('div');
      root.append(fieldRow('تاریخ گزارش',date),fields);
      const paint=()=>{
        date.textContent=toPersianDigits(day);
        fields.replaceChildren();
        if(isProjectClosed(projectRepository.find(projectId),day)){
          const closed=document.createElement('p');
          closed.className='workspace-option-meta';
          closed.textContent='این تاریخ در تقویم پروژه تعطیل کارگاه است.';
          fields.append(closed);
        }
        workFields=null;
        if(statusControls && !isNote())dailyStatus=statusFields(fields,projectId,item.entity,day,status=>workFields?.setStatus(status));
        const description=textarea(document,current?.description||'');
        description.rows=2;
        const descriptionRow=fieldRow(purchaseNote?'یادداشت پیگیری':'شرح گزارش (الزامی):',description);
        const minimum=document.createElement('small');
        minimum.className='workspace-option-meta';
        minimum.textContent='حداقل '+toPersianDigits(REPORT_MIN_LENGTH)+' کاراکتر';
        descriptionRow.append(minimum);
        fields.append(descriptionRow);
        if(statusControls && !purchaseReport && !isNote()){
          workFields=dailyWorkFields(fields,{project:projectRepository.find(projectId),item,day,current});
          workFields.setStatus(dailyStatus.status);
        }
        if(manager && finalized && current){
          const reason=textarea(document,'');
          reason.name='reportCorrectionReason';
          reason.rows=2;
          fields.append(fieldRow('دلیل اصلاح گزارش نهایی',reason));
        }
        if(purchaseReport && !isNote()){
          const finish=document.createElement('input');
          finish.type='checkbox';finish.name='finishPurchase';
          finish.checked=current?.progress===100;
          fields.append(fieldRow('اعلام اتمام خرید',finish));
        }
        const attachments=document.createElement('div');
        const note=document.createElement('div');
        note.className='today-upload-note';
        note.innerHTML='<span>پیوست‌ها</span>';
        note.appendChild(attachments);
        fields.appendChild(note);
        uploader=mountFileUploader(attachments,{projectId,recordId:item.id,category:'reports',files:photos,
          label:'افزودن عکس',buttonLabel:true,allowReplace:true,onError:toast});
      };
      date.onclick=()=>window.KarhaUI?.openJalaliPicker?.(day,value=>{
        if(!validExecutionDay(value) || value===day || uploader?.isBusy())return;
        if((fields.querySelector('[name="reportDescription"]').value!==(current?.description||'') ||
          JSON.stringify(photos)!==JSON.stringify(current?.photos||[]) || workFields?.dirty()) && !window.confirm('تغییرات ذخیره‌نشده کنار گذاشته شود؟'))return;
        uploader?.destroy();
        day=value;
        current=todayReportOf(item.entity,day);
        photos=[...(current?.photos||[])];
        paint();
      });
      paint();
    },
    onSave(root){
      if(uploader?.isBusy()){
        toast('ابتدا بارگذاری عکس‌ها را تمام کنید');
        return false;
      }
      const noteOnly=Boolean(isNote());
      const progress=purchaseReport && !noteOnly
        ? (root.querySelector('[name="finishPurchase"]').checked?100:Number(current?.progress ?? item.entity.progress)||0)
        : Number(item.entity.progress)||0;
      const description=root.querySelector('[name="reportDescription"]').value;
      const correctionReason=root.querySelector('[name="reportCorrectionReason"]')?.value || '';
      const statusOnly=statusControls && !noteOnly && !current && (purchaseReport || dailyStatus.selected) &&
        !workFields?.dirty() &&
        dailyStatus.status!=='inactive' && !description.trim() && !photos.length;
      root.querySelectorAll('[aria-invalid="true"]').forEach(clearReportError);
      const descriptionField=root.querySelector('[name="reportDescription"]');
      const reasonField=root.querySelector('[name="reportCorrectionReason"]');
      if(statusControls && !noteOnly){
        if(!dailyStatus.status)reportError(root.querySelector('.today-report-status-buttons'),'وضعیت کار را مشخص کنید');
        if(dailyStatus.status==='inactive' && !dailyStatus.reasonId)
          reportError(root.querySelector('[name="inactiveReason"]'),'دلیل غیرفعال بودن را انتخاب کنید');
      }
      if(!statusOnly && description.trim().length<REPORT_MIN_LENGTH)
        reportError(descriptionField,(purchaseNote?'یادداشت':'شرح گزارش')+' باید حداقل '+toPersianDigits(REPORT_MIN_LENGTH)+' کاراکتر باشد');
      if(reasonField && !correctionReason.trim())reportError(reasonField,'دلیل اصلاح گزارش نهایی را وارد کنید');
      for(const row of root.querySelectorAll('.today-report-hours')){
        if(row.hidden)continue;
        const [arrival,departure]=row.querySelectorAll('input');
        if(!arrival.value && departure.value)reportError(arrival,'ساعت ورود را وارد کنید');
        if(arrival.value && !departure.value)reportError(departure,'ساعت خروج را وارد کنید');
        if(arrival.value && arrival.value===departure.value)reportError(departure,'ساعت خروج و ورود نباید یکسان باشد');
      }
      if(workFields && dailyStatus.status==='active' && workFields.data.progressTotal!=null &&
          (workFields.data.progressTotal<workFields.previous || workFields.data.progressTotal>100))
        reportError(workFields.progressButton,'درصد پیشرفت باید بین '+toPersianDigits(workFields.previous)+' و ۱۰۰ باشد');
      if(revealReportError(root))return false;
      const reportedProgress=workFields?workFields.data.progressTotal:progress;
      const result=statusOnly
        ? todayApi.setDailyStatus(projectId,ref,dailyStatus.status,dailyStatus.reasonId,'',actor,Date.now,day)
        : todayApi.saveReport(projectId,ref,description,actor,Date.now,progress,{files:photos,completeAt100:!noteOnly && (!statusControls || dailyStatus.status==='active'),dailyStatus:noteOnly?undefined:dailyStatus,day,noteOnly,correctionReason,dailyWork:workFields?.data});
      if(!result.ok){
        if(result.code==='purchase_required'){toast(result.message);return false;}
        const invalid={
          daily_progress:[workFields?.progressButton,'درصد پایان روز باید بین پیشرفت قبلی و ۱۰۰ باشد'],
          invalid_status:[root.querySelector('.today-report-status-buttons'),'وضعیت کار را مشخص کنید'],
          invalid_reason:[root.querySelector('[name="inactiveReason"]'),'دلیل غیرفعال بودن را انتخاب کنید'],
          correction_reason:[reasonField,'دلیل اصلاح گزارش نهایی را وارد کنید'],
          invalid_date:[root.querySelector('[aria-label="انتخاب تاریخ گزارش"]'),'تاریخ گزارش معتبر نیست'],
        }[result.code];
        if(invalid){
          const [control,message]=invalid;
          if(control){reportError(control,message);revealReportError(root);}
          else toast(message);
          return false;
        }
        if(result.code==='daily_quantity'){toast('اطلاعات مقدار کار در گزارش قبلی معتبر نیست');return false;}
        if(result.code==='forbidden'){toast('اجازه ثبت گزارش برای این کار را ندارید');return false;}
        if(result.code==='not_found'){toast('کار موردنظر پیدا نشد');return false;}
        if(result.code==='interruption_exists'){toast('برای این تاریخ توقف کار ثبت شده است');return false;}
        if(result.code==='daily_attendance'){toast('برای هر بازه، ساعت ورود و خروج معتبر وارد کنید');return false;}
        if(result.code==='attendance_conflict'){toast('حضور این اکیپ در گزارش دیگری تغییر کرده است. گزارش را دوباره باز کنید');return false;}
        if(result.code==='report_author'){toast('فقط ثبت‌کننده یا مدیر گزارش می‌تواند این گزارش را ویرایش کند');return false;}
        if(result.code==='locked'){toast('ویرایش گزارش نهایی به مجوز مدیریت گزارش نیاز دارد');return false;}
        toast(result.code==='report_too_short' ? `شرح گزارش حداقل ${toPersianDigits(REPORT_MIN_LENGTH)} حرف باشد` : 'ذخیرهٔ گزارش انجام نشد');
        return false;
      }
      const finish=()=>{
        if(!noteOnly && !statusOnly && (!statusControls || dailyStatus.status==='active') && reportedProgress===100 && ['approved','pending_approval'].includes(result.entity.completionState)) onSubmitted?.(result.entity);
        if(statusOnly)toast('فقط وضعیت کار ذخیره شد؛ گزارشی ثبت نشد');
        onChanged?.();
        saved=true;
        return true;
      };
      if(!isSaosaHost() || !statusControls && !purchaseReport)return finish();
      const save=sheet.querySelector('.wbs-sheet-save');
      save.disabled=true;
      save.textContent='در حال ذخیره…';
      root.inert=true;
      confirmSaosaWorkspaceSave().then(snapshot=>{
        if(!sheet.isConnected)return;
        if(!reportWasSaved(snapshot,projectId,ref,day,result.entity,statusOnly,statusControls && !noteOnly)){
          const reason=saosaWorkspaceSaveDiagnostic();
          toast('ثبت گزارش روی سرور تأیید نشد. دوباره تلاش کنید.'+(reason?' '+reason:''));
          return;
        }
        finish();
        closeReport();
      }).catch(()=>toast('تأیید ذخیره گزارش انجام نشد. دوباره تلاش کنید.')).finally(()=>{
        root.inert=false;
        save.disabled=false;
        save.textContent='ذخیره';
      });
      return false;
    },
  });
  sheet.classList.add('today-report-sheet');
  const observer=new MutationObserver(()=>{
    if(!sheet.isConnected){
      uploader?.destroy();
      observer.disconnect();
    }
  });
  observer.observe(document.body,{childList:true});
}

export function progressCircle(documentRef, entity, { pending=false, disabled=false, onClick, summary } = {}){
  const progress=Math.min(100,Math.max(0,Number(entity?.progress)||0));
  const button=documentRef.createElement(summary && !onClick?'span':'button');
  button.className='today-progress-circle';
  if(!summary || onClick){button.type='button';button.disabled=disabled;}
  const ring=`<svg class="today-progress-ring" viewBox="0 0 42 42" aria-hidden="true"><circle class="today-progress-track" cx="21" cy="21" r="18" pathLength="100"/><circle class="today-progress-value" cx="21" cy="21" r="18" pathLength="100" stroke-dasharray="${progress} 100"/></svg>`;
  if(summary){
    button.innerHTML=ring;
    const value=documentRef.createElement('span');
    value.textContent=summary.value ?? (toPersianDigits(progress)+'٪');
    button.appendChild(value);
    if(!onClick)button.setAttribute('role','img');
    else button.setAttribute('aria-haspopup','dialog');
    button.setAttribute('aria-label',summary.label ?? ('پیشرفت '+value.textContent));
    if(summary.label)button.title=summary.label;
  }else if(pending){
    button.classList.add('is-pending'); button.innerHTML=`${ring}<span class="today-progress-symbol">◷</span>`;
    button.setAttribute('aria-label','در انتظار تأیید');
  }else{
    button.innerHTML=`${ring}<span>${toPersianDigits(progress)}٪</span>`;
    button.setAttribute('aria-label',`ثبت گزارش روزانه؛ پیشرفت ${progress} درصد`);
  }
  if(onClick) button.addEventListener('click',onClick);
  return button;
}
