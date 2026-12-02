import { baselineRange } from '../../domain/wbs/baseline.js';
import { flattenDependencyCandidates, interruptionImpact, projectWithInterruptionEntity } from '../../domain/wbs/scheduling.js';
import {executionObstacleWindow,interruptionScheduleLookup,jalaliDayNumber,plannedPauseProjection,previewPlannedPause,scheduleDate,scheduleRangeOf} from '../../domain/wbs/scheduling.js';
import {appendReportPhotos} from './dailyExecutionReport.js';
import {openSearchPicker} from '../../ui/searchPickerAdapter.js';
import {openNumpadGeneric} from '../../ui/numpad.js';
import {formatJalaliWithWeekday} from '../../ui/jalali.js';
import {todayApi} from '../../domain/wbs/todayApi.js';
import {INACTIVE_REASONS,tehranTodayJalali} from '../../domain/wbs/todayDomain.js';
import {mountFileUploader} from '../files/fileUploader.js';
import {fieldRow,openWbsSheet} from './wbsSheet.js';
import {predecessorField} from './predecessorField.js';

export const INTERRUPTION_ELIGIBILITY={pending:'در دست بررسی',eligible:'مجاز',ineligible:'غیرمجاز'};
const roles={contractor:'پیمانکار',assignee:'مسئول پیگیری',approver:'مسئول تأیید',client:'کارفرما',supplier:'تأمین‌کننده',other:'مخاطب دیگر',external:'عامل بیرونی',unknown:'در دست بررسی'};
const name=contact=>[contact?.firstName,contact?.lastName].filter(Boolean).join(' ')||contact?.name||contact?.title||'';
const id=contact=>String(contact?.id||'');

export function interruptionTimeline(documentRef,item,project,container,{draft,live=false,lookup}={}){
  container.replaceChildren();
  const entity=item.entity;
  const kind=['task','standalone'].includes(item.kind)?'workTask':item.kind;
  const range=scheduleRangeOf({...entity,kind});
  const history=entity.executionHistory||[];
  const entries=draft?[...history,draft]:history;
  if(!live && !entries.some(entry=>['planned_pause','execution_obstacle'].includes(entry?.type)))return false;
  const projection=plannedPauseProjection({...entity,executionHistory:entries},range,lookup??interruptionScheduleLookup(project.tasks));
  const end=projection.segments.at(-1)?.end;
  if(!range || end===undefined){
    if(live)container.textContent='بازهٔ زمان‌بندی کار مشخص نیست.';
    return false;
  }
  const pauses=[...projection.windows].map(([,window])=>({start:window.stop,end:window.resume,type:'allowed'}));
  for(const entry of entries){
    if(entry?.type!=='execution_obstacle')continue;
    const window=executionObstacleWindow(entry);
    if(window && window.end>window.start && (entry!==draft || Number.isFinite(window.end))){
      pauses.push({start:window.start,end:Math.min(window.end,end+1),type:'unallowed'});
    }
  }
  if(!live && !pauses.length)return false;
  const bounds=[...new Set([range.start,end+1,...pauses.flatMap(pause=>[pause.start,pause.end])
    .filter(day=>day>range.start && day<=end)])].sort((a,b)=>a-b);
  const pieces=[];
  for(let index=0;index<bounds.length-1;index++){
    const start=bounds[index], finish=bounds[index+1];
    const type=pauses.find(pause=>pause.type==='allowed' && pause.start<=start && pause.end>start)?.type
      || pauses.find(pause=>pause.start<=start && pause.end>start)?.type || 'work';
    if(pieces.at(-1)?.type===type)pieces.at(-1).end=finish;
    else pieces.push({start,end:finish,type});
  }
  const strip=documentRef.createElement('div');
  strip.className='today-stop-timeline-strip';
  strip.dir='rtl';
  const counters={work:0,pause:0};
  const number=new Intl.NumberFormat('fa-IR');
  const shortDate=day=>{
    const [,month,date]=scheduleDate(day).split('/').map(Number);
    return number.format(date)+' '+['فروردین','اردیبهشت','خرداد','تیر','مرداد','شهریور','مهر','آبان','آذر','دی','بهمن','اسفند'][month-1];
  };
  if(!live)strip.classList.add('is-compact');
  for(const piece of pieces){
    const part=documentRef.createElement('div');
    part.className='today-stop-timeline-part is-'+piece.type;
    part.dataset.duration=String(piece.end-piece.start);
    const label=documentRef.createElement('span');
    label.textContent=piece.type==='work'?'مرحله '+number.format(++counters.work):'توقف '+number.format(++counters.pause);
    const bar=documentRef.createElement('span');
    bar.className='today-stop-timeline-bar';
    bar.setAttribute('aria-hidden','true');
    const date=documentRef.createElement('small');
    const last=piece.end-Number(piece.type==='work');
    date.textContent=shortDate(piece.start)+' تا '+shortDate(last);
    if(live)part.append(label,bar,date);
    else part.append(bar);
    strip.append(part);
  }
  container.append(strip);
  if(!live){
    const dates=documentRef.createElement('div');
    dates.className='today-stop-timeline-boundaries';
    dates.dir='rtl';
    const stops=pieces.filter(piece=>piece.type!=='work');
    const stopDays=new Set(stops.flatMap(piece=>[piece.start,Math.min(piece.end,end)]));
    const redDays=new Set(stops.filter(piece=>piece.type==='unallowed')
      .flatMap(piece=>[piece.start,Math.min(piece.end,end)]));
    const days=[...new Set([range.start,...stopDays,end])].sort((a,b)=>a-b);
    for(const day of days){
      const date=documentRef.createElement('span');
      if(redDays.has(day))date.className='is-unallowed';
      date.textContent=shortDate(day);
      dates.append(date);
    }
    container.append(dates);
  }
  return true;
}

export function openExecutionInterruption(project,item,actor,refresh,onReturn,{plannedOnly=false,editing=null}={}){
  if(item.kind!=='standalone' && !editing && (!project.baselineSetAt || !baselineRange(item.entity))){
    window.KarhaUI?.showToast?.('شما هنوز بیس‌لاین این کار را ثبت نکرده‌اید');
    return;
  }
  const current=tehranTodayJalali();
  const draft={multiday:true,day:current,role:'unknown',...editing,
    contactIds:editing?.attributedContacts?.map(person=>String(person.id))||[]};
  const contacts=(project.contacts||[]).filter(contact=>contact && !contact.trashed);
  const ref={kind:item.kind,id:item.id,workId:item.workId};
  const photos=[...(editing?.photos||[])];
  let uploader,feedback,saved=false;
  const errors=new Map();
  function registerField(key,row,control){
    const message=document.createElement('small');
    message.className='today-stop-error';
    message.id='today-stop-error-'+key;
    message.hidden=true;
    row.after(message);
    errors.set(key,{message,control});
  }
  function fieldError(key,text){
    const field=errors.get(key);
    if(!field)return;
    const {message,control}=field;
    message.textContent=text;
    message.hidden=!text;
    if(text){
      control.setAttribute('aria-invalid','true');
      control.setAttribute('aria-describedby',message.id);
    }else{
      control.removeAttribute('aria-invalid');
      control.removeAttribute('aria-describedby');
    }
  }
  function reveal(control){
    control.scrollIntoView({block:'center'});
    control.focus({preventScroll:true});
  }
  const button=(label,onclick)=>{
    const node=document.createElement('button');
    node.className='wbs-input';node.type='button';node.textContent=label;node.onclick=onclick;
    return node;
  };
  const renderForm=(root,planned,title)=>{
    draft.type=planned?'planned_pause':'execution_obstacle';
    const policy=document.createElement('input');
    policy.type='checkbox';
    policy.checked=(editing?.floatPolicy || project.settings?.delayFloatPolicy?.[draft.type])!=='protect';
    draft.floatPolicy=policy.checked?'consume':'protect';
    policy.onchange=()=>{draft.floatPolicy=policy.checked?'consume':'protect';};
    const count=(item.entity.executionHistory||[]).filter(entry=>entry?.type==='planned_pause').length;
    sheet.querySelector('.sheet-caption').textContent=planned&&!editing?title+' '+new Intl.NumberFormat('fa-IR').format(count+1):title;
    sheet.querySelector('.wbs-sheet-save').hidden=false;
    root.replaceChildren();
    const reason=button(draft.reason||'انتخاب دلیل',()=>openSearchPicker({
      title:'دلیل توقف',contextKey:'execution-stop-reason',
      items:Object.entries(INACTIVE_REASONS).map(([id,name])=>({id,name})),
      onSelect:selected=>{draft.reasonId=selected.id;draft.reason=selected.name;reason.textContent=selected.name;fieldError('reason','');},
    }));
    const reasonRow=fieldRow('دلیل توقف',reason);
    root.append(reasonRow);
    registerField('reason',reasonRow,reason);
    let refreshResume=()=>{};
    const date=(label,key)=>{
      const node=button(draft[key]?formatJalaliWithWeekday(draft[key]):'انتخاب تاریخ',()=>
        window.KarhaUI?.openJalaliPicker?.(draft[key]||current,value=>{
          draft[key]=value;
          fieldError('day','');fieldError('resumeOn','');
          if(key==='resumeOn')manualResume=value;
          node.textContent=formatJalaliWithWeekday(value);
          refreshResume();
        }));
      return fieldRow(label,node);
    };
    let manualResume=draft.resumeOn||'';
    const dates=document.createElement('div');
    dates.className='today-report-stop-dates';
    const resumeRow=date(planned?'تاریخ شروع مجدد کار':'تاریخ ادامه','resumeOn');
    const startRow=date('تاریخ شروع توقف','day');
    dates.append(startRow,resumeRow);
    root.append(dates);
    if(editing)startRow.querySelector('button').disabled=true;
    registerField('day',dates,startRow.querySelector('button'));
    registerField('resumeOn',errors.get('day').message,resumeRow.querySelector('button'));
    const forecast=document.createElement('div');
    forecast.className='today-stop-timeline';
    forecast.setAttribute('aria-live','polite');
    const lookup=interruptionScheduleLookup(project.tasks);
    if(planned){
      const resumeButton=resumeRow.querySelector('button');
      const modes=document.createElement('div');modes.className='today-resume-modes';
      const manual=button('دستی',()=>{draft.resumeMode='manual';fieldError('mode','');fieldError('resumeOn','');fieldError('dependency','');refreshResume();});
      const automatic=button('خودکار',()=>{draft.resumeMode='auto';fieldError('mode','');fieldError('resumeOn','');fieldError('dependency','');refreshResume();});
      modes.append(manual,automatic);root.append(modes);
      registerField('mode',modes,manual);
      draft.resumeMode ||= draft.resumePredecessorId?'auto':'manual';
      const range=project.activeBaselineNumber && baselineRange(item.entity) || scheduleRangeOf({...item.entity,kind:item.kind==='task'||item.kind==='standalone'?'workTask':item.kind});
      const schedulingEntity=project.activeBaselineNumber?{...item.entity,executionHistory:(item.entity.executionHistory||[]).filter(event=>event.baselineNumber===project.activeBaselineNumber)}:item.entity;
      const duration=button('',()=>openNumpadGeneric(draft.resumeDurationDays??'',value=>{
        durationOverride=Number(value);
        fieldError('duration','');
        refreshResume();
      },{suffix:' روز',group:false,maxLen:5,validate:value=>/^\d+$/.test(value)&&Number(value)>0?'':'مدت باقی‌مانده را وارد کنید'}));
      let durationOverride=editing?.resumeDurationOverride===false?null:editing?.resumeDurationDays??null;
      const durationRow=fieldRow('مدت باقی‌ماندهٔ اجرا',duration);
      root.append(durationRow);
      registerField('duration',durationRow,duration);
      const dependency=predecessorField({project,consumerId:item.id,single:true,
        initial:draft.resumePredecessorId?[{predecessorId:draft.resumePredecessorId,type:draft.resumeRelationType,lagDays:draft.resumeLagDays}]:[],
        excludeIds:[String(item.workId||'')],allowCandidate:row=>row.kind!=='stage',
        onChange:()=>{fieldError('dependency','');refreshResume();}});
      const scheduleFeedback=document.createElement('p');
      scheduleFeedback.setAttribute('role','status');
      root.append(dependency.element,forecast,scheduleFeedback);
      registerField('dependency',dependency.element,dependency.element.querySelector('button'));
      refreshResume=()=>{
        const relation=dependency.relations()[0];
        draft.resumePredecessorId=relation?.predecessorId||'';
        draft.resumeLagDays=relation?.lagDays||0;
        draft.resumeRelationType=relation?.type||'FS';
        const auto=draft.resumeMode==='auto';
        manual.setAttribute('aria-pressed',String(!auto));
        automatic.setAttribute('aria-pressed',String(auto));
        dependency.element.classList.toggle('today-resume-manual',!auto);
        const stop=jalaliDayNumber(draft.day);
        const pause={...draft,resumeOn:manualResume};
        const baseline=stop===null?null:previewPlannedPause(schedulingEntity,range,{
          ...pause,resumeMode:'manual',resumeOn:scheduleDate(stop+1),resumeDurationDays:null,
        },lookup).window;
        draft.resumeDurationOverride=durationOverride!==null;
        draft.resumeDurationDays=durationOverride??baseline?.remaining??null;
        duration.textContent=draft.resumeDurationDays
          ?new Intl.NumberFormat('fa-IR').format(draft.resumeDurationDays)+' روز':'انتخاب کنید';
        const preview=previewPlannedPause(schedulingEntity,range,{...pause,resumeDurationDays:draft.resumeDurationDays},lookup);
        draft.resumeOn=auto?(relation && preview.window?scheduleDate(preview.window.resume):''):manualResume;
        resumeButton.disabled=auto;
        resumeRow.hidden=auto;
        dates.classList.toggle('today-stop-dates-auto',auto);
        resumeButton.textContent=draft.resumeOn?formatJalaliWithWeekday(draft.resumeOn):'انتخاب تاریخ';
        const valid=!!preview.window && !preview.conflicts && (!auto || !!lookup(draft.resumePredecessorId));
        interruptionTimeline(document,item,project,forecast,{live:true,lookup,
          draft:valid?{...pause,resumeOn:draft.resumeOn,resumeDurationDays:draft.resumeDurationDays}:undefined});
        scheduleFeedback.hidden=valid || (!auto && !manualResume && !!baseline);
        scheduleFeedback.textContent=auto && !relation?'برای محاسبهٔ شروع مجدد، پیش‌نیاز را انتخاب کنید.'
          :preview.conflicts?'این بازه با توقف دیگری تداخل دارد.'
          :!baseline?'تاریخ توقف باید در یکی از بازه‌های اجرای کار باشد.'
          :auto?'تاریخ پیش‌نیاز را بررسی کنید.':'تاریخ شروع مجدد باید بعد از شروع توقف باشد.';
      };
      refreshResume();
    }else{
      root.append(forecast);
      refreshResume=()=>interruptionTimeline(document,item,project,forecast,{live:true,lookup,draft});
      refreshResume();
    }
    const description=document.createElement('textarea');
    description.className='wbs-input';description.rows=3;
    description.required=true;
    description.value=draft.description||'';
    description.addEventListener('input',()=>{draft.description=description.value;fieldError('description','');});
    const descriptionRow=fieldRow('توضیحات (الزامی)',description);
    root.append(descriptionRow,fieldRow('از شناوری کم شود',policy));
    registerField('description',descriptionRow,description);
    {
      const selected=document.createElement('div');
      const paint=()=>{
        selected.replaceChildren();
        for(const contactId of draft.contactIds){
          const row=document.createElement('div');
          row.className='wbs-contract-approver';
          const text=document.createElement('span');
          text.textContent=name(contacts.find(contact=>id(contact)===contactId));
          const remove=button('×',()=>{draft.contactIds=draft.contactIds.filter(value=>value!==contactId);paint();});
          remove.setAttribute('aria-label','برداشتن '+text.textContent);
          row.append(text,remove);selected.append(row);
        }
        const label=draft.contactIds.length?'افزودن شخص':'انتخاب طرف منتسب';
        const picker=button(label,()=>openSearchPicker({
          title:'انتخاب طرف منتسب',resourceType:'contact',contextKey:'execution-stop-contact',
          items:contacts.filter(contact=>!draft.contactIds.includes(id(contact))).map(contact=>({id:id(contact),name:name(contact)})),
          onSelect:contact=>{draft.contactIds.push(String(contact.id));paint();},
        }));
        picker.setAttribute('aria-label',label);
        selected.append(picker);
        if(errors.has('contacts')){errors.get('contacts').control=picker;fieldError('contacts','');}
      };
      paint();
      const contactsRow=fieldRow('طرف‌های منتسب',selected);
      root.append(contactsRow);
      registerField('contacts',contactsRow,selected.lastElementChild);
    }
    const attachments=document.createElement('div');
    const attachmentsRow=fieldRow('مستندات',attachments);
    root.append(attachmentsRow);
    attachments.tabIndex=-1;
    registerField('attachments',attachmentsRow,attachments);
    uploader=mountFileUploader(attachments,{projectId:project.id,recordId:item.id,category:'reports',
      files:photos,label:'افزودن عکس',buttonLabel:true,allowReplace:true});
    const note=document.createElement('small');
    note.textContent='این ثبت، گزارش روزهای توقف است.';
    feedback=document.createElement('p');
    feedback.setAttribute('role','alert');
    feedback.className='today-stop-error';feedback.tabIndex=-1;
    root.prepend(feedback);
    root.append(note);
  };
  let formRoot;
  const sheet=openWbsSheet({
    title:'ثبت توقف',historyKey:'execution-interruption:'+item.id,autoFocus:false,
    keepParent:!!onReturn,
    onClose:()=>{uploader?.destroy();if(saved)onReturn?.();},
    body(root){
      formRoot=root;
      if(plannedOnly)return;
      for(const [planned,title,description] of [
        [true,'توقف مجاز','وقفه‌ای که از قبل هماهنگ شده است.'],
        [false,'توقف غیرمجاز','توقف ناشی از مانع یا تخلف خارج از برنامه.'],
      ]){
        const choice=button(title,()=>renderForm(root,planned,'ثبت '+title));
        const note=document.createElement('small');
        note.textContent=description;
        choice.classList.add('today-report-stop-choice',planned?'is-allowed':'is-unallowed');
        choice.append(note);root.append(choice);
      }
    },
    onSave(){
      if(!draft.type)return false;
      feedback.textContent='';
      for(const key of errors.keys())fieldError(key,'');
      const planned=draft.type==='planned_pause';
      const auto=draft.resumeMode==='auto';
      const issues=[];
      if(!Object.hasOwn(INACTIVE_REASONS,draft.reasonId) && draft.reason!==editing?.reason)issues.push(['reason','دلیل توقف را انتخاب کنید.']);
      if(jalaliDayNumber(draft.day)===null)issues.push(['day','تاریخ شروع توقف را انتخاب کنید.']);
      else if(!planned && jalaliDayNumber(draft.day)>jalaliDayNumber(current))issues.push(['day','تاریخ توقف غیرمجاز نمی‌تواند بعد از امروز باشد.']);
      if(!auto && planned && !draft.resumeOn)issues.push(['resumeOn','تاریخ شروع مجدد کار را انتخاب کنید.']);
      else if(!auto && draft.resumeOn && (planned?jalaliDayNumber(draft.resumeOn)<=jalaliDayNumber(draft.day):jalaliDayNumber(draft.resumeOn)<jalaliDayNumber(draft.day))){
        issues.push(['resumeOn',planned?'تاریخ شروع مجدد باید بعد از تاریخ شروع توقف باشد.':'تاریخ ادامه نمی‌تواند قبل از تاریخ شروع توقف باشد.']);
      }
      if(auto && !draft.resumePredecessorId)issues.push(['dependency','برای محاسبهٔ تاریخ شروع مجدد، یک پیش‌نیاز انتخاب کنید.']);
      if(!draft.description?.trim())issues.push(['description','شرح توقف را وارد کنید.']);
      if(uploader?.isBusy())issues.push(['attachments','صبر کنید تا بارگذاری عکس‌ها کامل شود.']);
      if(issues.length){
        for(const [key,message] of issues)fieldError(key,message);
        reveal(errors.get(issues[0][0]).control);
        return false;
      }
      const result=todayApi.saveInterruption(project.id,ref,{...draft,photos,isDailyReport:editing?.isDailyReport??true},actor);
      if(!result.ok){
        const issue=({
          baseline_required:['day','شما هنوز بیس‌لاین این کار را ثبت نکرده‌اید.'],
          reason_required:['reason','دلیل توقف را دوباره انتخاب کنید.'],
          description_required:['description','شرح توقف را وارد کنید.'],
          invalid_start:['day','تاریخ شروع توقف باید در بازهٔ اجرای کار باشد.'],
          invalid_resume_mode:['mode','روش تعیین تاریخ شروع مجدد را انتخاب کنید.'],
          invalid_resume_relation:['dependency','نوع رابطه باید پایان به شروع، شروع به شروع یا پایان به پایان باشد.'],
          invalid_resume_lag:['dependency','فاصلهٔ پیش‌نیاز باید عدد صحیح و حداکثر ۹۹٬۹۹۹ روز باشد.'],
          invalid_remaining_duration:['duration','مدت باقی‌مانده باید بین ۱ تا ۹۹٬۹۹۹ روز باشد.'],
          invalid_duration:['duration','مدت توقف باید بیشتر از صفر و حداکثر ۲۴ ساعت باشد.'],
          invalid_resume:[auto?'dependency':'resumeOn',auto?'با زمان‌بندی پیش‌نیاز، تاریخ شروع مجدد معتبر به دست نیامد. تاریخ شروع توقف و پیش‌نیاز را بررسی کنید.':'تاریخ شروع مجدد باید بعد از شروع توقف و سازگار با برنامهٔ کار باشد.'],
          invalid_resume_predecessor:['dependency','پیش‌نیاز معتبر نیست یا وابستگی حلقوی دارد. پیش‌نیاز دیگری انتخاب کنید.'],
          unscheduled_resume_predecessor:['dependency','پیش‌نیاز انتخاب‌شده زمان‌بندی ندارد. تاریخ‌های آن را ثبت کنید یا پیش‌نیاز دیگری انتخاب کنید.'],
          contact_required:['contacts','یکی از طرف‌های منتسب دیگر در فهرست مخاطبان پروژه نیست. آن را دوباره انتخاب کنید.'],
          interruption_exists:['day','بازهٔ انتخابی با توقف ثبت‌شدهٔ دیگری هم‌پوشانی دارد. تاریخ توقف یا شروع مجدد را تغییر دهید.'],
        })[result.code];
        if(issue && errors.has(issue[0])){
          fieldError(...issue);
          reveal(errors.get(issue[0]).control);
        }else{
          feedback.textContent=({
            forbidden:'فقط مسئول پیگیریِ دارای دسترسی اجرا می‌تواند توقف ثبت کند.',
            locked:'این کار تکمیل شده یا در انتظار تأیید است و امکان ثبت توقف ندارد.',
            invalid_interruption:'وضعیت توقف تغییر کرده است. فرم را ببندید و دوباره باز کنید.',
            invalid_duration:'مدت توقف باید بیشتر از صفر و حداکثر ۲۴ ساعت باشد.',
          })[result.code]||'توقف ذخیره نشد. دوباره تلاش کنید.';
          reveal(feedback);
        }
        return false;
      }
      refresh?.();
      saved=true;
      return true;
    },
  });
  if(editing)renderForm(formRoot,true,'ویرایش توقف مجاز');
  else if(plannedOnly)renderForm(formRoot,true,'ثبت توقف مجاز');
  else sheet.querySelector('.wbs-sheet-save').hidden=true;
}

const eligibilityOf=entry=>entry.type==='planned_pause'?'eligible':entry.isDailyReport?'ineligible':entry.eligibility||'pending';
const attributedContacts=entry=>entry.attributedContacts || (entry.contactId?[{id:entry.contactId,name:entry.contactName}]:[]);

export function obstacleRole(role){return roles[role]||'در دست بررسی';}

export function openExecutionDelayReport(project,items,{actor,canReview,refresh}={}){
  const rows=items.flatMap(item=>(item.entity.executionHistory||[])
    .filter(entry=>['execution_obstacle','planned_pause'].includes(entry.type))
    .map(entry=>({entry,source:item,path:[...(item.path||[]),item.entity.title||item.entity.text].filter(Boolean).join(' / ')})));
  for(const source of items){
    const path=[...(source.path||[]),source.entity.title||source.entity.text].filter(Boolean).join(' / ');
    for(const event of source.entity.formHistory||[]){
      if(event.action!=='work_form_saved' || !/زمان‌بندی|شروع برنامه‌ای|پایان برنامه‌ای|مدت از|پیش‌نیازها/.test(event.reason||''))continue;
      rows.push({source,path,entry:{id:event.id,type:'schedule_change',at:event.at,
        day:tehranTodayJalali(new Date(event.at)),reason:'ویرایش زمان‌بندی',description:event.reason,
        attributedContacts:event.actor?.contactId?[{id:event.actor.contactId,name:event.actor.name}]:[]}});
    }
  }
  const originalItems=new Map(flattenDependencyCandidates(project.tasks).map(row=>[row.id,row.item]));
  for(const row of rows){
    const {entry,source}=row;
    if(entry.scheduleImpact){row.effect=entry.scheduleImpact;continue;}
    if(source.kind==='standalone' || !entry.id || entry.type==='schedule_change')continue;
    const entity=originalItems.get(String(source.id));
    if(!entity)continue;
    const without=projectWithInterruptionEntity(project,source,{...entity,
      executionHistory:(entity.executionHistory||[]).filter(event=>event.id!==entry.id)});
    row.effect=interruptionImpact(without,project,source.id);
  }
  const filters={role:'',contactId:'',from:'',to:'',cause:'',review:'',eligibility:'',work:'',type:''};
  openWbsSheet({
    title:'گزارش تغییرات',saveLabel:'خروجی CSV',historyKey:'execution-delay-report:'+project.id,
    body(root){
      const results=document.createElement('div');
      const pick=(label,key,items)=>{
        const button=document.createElement('button');
        button.type='button';button.className='wbs-input';button.textContent='همه';
        button.onclick=()=>openSearchPicker({title:label,contextKey:'delay-report-'+key,items:[{id:'',name:'همه'},...items],
          onSelect:selected=>{filters[key]=String(selected.id);button.textContent=selected.name;paint();}});
        root.append(fieldRow(label,button));
      };
      pick('کار یا مسیر','work',[...new Set(rows.map(row=>row.path))].map(name=>({id:name,name})));
      pick('نوع تغییر','type',[{id:'planned_pause',name:'توقف مجاز'},{id:'execution_obstacle',name:'توقف غیرمجاز'},{id:'schedule_change',name:'ویرایش زمان‌بندی'}]);
      pick('نقش','role',Object.entries(roles).map(([id,name])=>({id,name})));
      pick('شخص یا شرکت','contactId',[...new Map(rows.flatMap(({entry})=>attributedContacts(entry).map(contact=>[contact.id,contact]))).values()]);
      pick('علت','cause',[...new Set(rows.map(({entry})=>entry.reason))].map(name=>({id:name,name})));
      pick('وضعیت توقف','eligibility',Object.entries(INTERRUPTION_ELIGIBILITY).map(([id,name])=>({id,name})));
      pick('وضعیت بررسی','review',[{id:'pending',name:'در دست بررسی'},{id:'confirmed',name:'بررسی‌شده'}]);
      for(const [key,label] of [['from','از تاریخ'],['to','تا تاریخ']]){
        const button=document.createElement('button');
        button.type='button';button.className='wbs-input';button.textContent='انتخاب تاریخ';
        button.onclick=()=>window.KarhaUI?.openJalaliPicker?.(filters[key]||tehranTodayJalali(),value=>{
          filters[key]=value;button.textContent=formatJalaliWithWeekday(value);paint();
        });
        root.append(fieldRow(label,button));
      }
      function paint(){
        results.replaceChildren();
        for(const row of filtered()){
          const {entry,path,source,effect}=row;
          const item=document.createElement('div');
          item.className='today-detail-card';
          const title=document.createElement('strong');title.textContent=path;
          const summary=document.createElement('p');
          summary.textContent=[formatJalaliWithWeekday(entry.day),entry.reason,obstacleRole(entry.role),attributedContacts(entry).map(contact=>contact.name).join('، '),
            entry.resumedOn?'رفع مانع '+formatJalaliWithWeekday(entry.resumedOn):'',
            entry.multiday?'چندروزه':entry.durationHours==null?'تمام‌روز':entry.durationHours+' ساعت',
            INTERRUPTION_ELIGIBILITY[eligibilityOf(entry)],
            entry.reviewed?'اثر بر موعد: '+entry.impactDays+' روز':''].filter(Boolean).join(' · ');
          item.append(title,summary);
          if(entry.type==='schedule_change'){
            const change=document.createElement('p');
            change.textContent=entry.description;
            item.append(change);results.append(item);continue;
          }
          const detail=document.createElement('p');
          const stop=jalaliDayNumber(entry.day),resume=jalaliDayNumber(entry.resumedOn||entry.resumeOn);
          detail.textContent=[entry.type==='planned_pause'?'توقف مجاز':'توقف غیرمجاز',entry.reviewed?'بررسی‌شده':'در انتظار بررسی',
            resume!==null && stop!==null?'مدت توقف: '+Math.max(0,resume-stop)+' روز':'',
            entry.floatPolicy==='protect'?'قاعده: شناوری محفوظ':'قاعده: کسر از شناوری',
            effect?.floatAccount?'شناوری قراردادی: '+effect.floatAccount.before+' ← '+effect.floatAccount.after+' روز · مصرف '+effect.floatAccount.used+' روز':'',
            effect?.before?.scheduleEnd && effect?.after?.scheduleEnd?'پایان کار: '+effect.before.scheduleEnd+' ← '+effect.after.scheduleEnd:'',
            effect?.projectDelay!=null?'اثر پیش‌بینی‌شده بر پایان پروژه: '+effect.projectDelay+' روز':'',
            Number.isFinite(effect?.float)&&Number.isFinite(effect?.afterFloat)?'شناوری برنامه قبل و بعد: '+effect.float+' ← '+effect.afterFloat+' روز':'',
            effect?.affected.length?'کارهای متأثر: '+effect.affected.filter(Boolean).join('، '):'',
            entry.reviewedBy?.name?'بررسی‌کننده: '+entry.reviewedBy.name:''].filter(Boolean).join(' · ');
          item.append(detail);
          appendReportPhotos(item,entry.photos);
          if(canReview && actor?.contactId && String(source.entity.assigneeContactId)===actor.contactId){
            const review=document.createElement('button');
            review.type='button';review.className='today-report-link';review.textContent='ثبت اثر بر موعد';
            const error=document.createElement('p');error.setAttribute('role','alert');
            review.onclick=()=>openNumpadGeneric(entry.impactDays??'',value=>{
              const result=todayApi.saveInterruption(project.id,{kind:source.kind,id:source.id,workId:source.workId},
                {id:entry.id,review:true,impactDays:Number(value)},actor);
              if(!result.ok){error.textContent='ثبت نتیجهٔ بررسی انجام نشد';return false;}
              row.entry=result.entity.executionHistory.find(value=>value.id===entry.id);
              refresh?.();paint();
            },{suffix:' روز',group:false,maxLen:4,validate:value=>/^\d+$/.test(value)?'':'تعداد روز را وارد کنید'});
            const eligibility=document.createElement('button');
            eligibility.type='button';eligibility.className='today-report-link';eligibility.textContent='تعیین وضعیت توقف';
            eligibility.onclick=()=>openSearchPicker({title:'وضعیت توقف',contextKey:'execution-stop-eligibility',
              items:Object.entries(INTERRUPTION_ELIGIBILITY).map(([id,name])=>({id,name})),onSelect:selected=>{
                const result=todayApi.saveInterruption(project.id,{kind:source.kind,id:source.id,workId:source.workId},
                  {id:entry.id,eligibility:selected.id},actor);
                if(!result.ok){error.textContent='وضعیت توقف ذخیره نشد.';return;}
                row.entry=result.entity.executionHistory.find(value=>value.id===entry.id);
                refresh?.();paint();
              }});
            item.append(review);
            if(entry.type==='execution_obstacle' && !entry.isDailyReport)item.append(eligibility);
            item.append(error);
          }
          results.append(item);
        }
        if(!results.childElementCount)results.textContent='مانعی در این بازه ثبت نشده است';
      }
      root.append(results);paint();
    },
    onSave(){
      const escape=value=>'"'+String(value??'').replace(/^[=+@\-\t\r\n]/,first=>"'"+first).replaceAll('"','""')+'"';
      const data=[['مسیر کار','تاریخ شروع','تاریخ ادامهٔ پیش‌بینی‌شده','تاریخ رفع مانع','علت','شرح','نقش','مخاطب','نوع بازه','ساعت','اثر بر موعد (روز)','وضعیت توقف','وضعیت بررسی'],
        ...filtered().map(({entry,path})=>[path,entry.day,entry.resumeOn,entry.resumedOn,entry.reason,entry.description,
          obstacleRole(entry.role),attributedContacts(entry).map(contact=>contact.name).join('، '),entry.multiday?'چندروزه':entry.durationHours==null?'تمام‌روز':'ساعتی',
          entry.durationHours,entry.impactDays,INTERRUPTION_ELIGIBILITY[eligibilityOf(entry)],entry.reviewed?'بررسی‌شده':'در دست بررسی'])];
      const url=URL.createObjectURL(new Blob(['\uFEFF',data.map(row=>row.map(escape).join(',')).join('\r\n')],{type:'text/csv;charset=utf-8'}));
      const link=document.createElement('a');link.href=url;link.download='execution-delays.csv';link.click();
      setTimeout(()=>URL.revokeObjectURL(url),1000);
      return false;
    },
  });
  function filtered(){
    return rows.filter(({entry,path})=>(!filters.work||path===filters.work) && (!filters.type||entry.type===filters.type) && (!filters.role||entry.role===filters.role)
      && (!filters.contactId||attributedContacts(entry).some(contact=>contact.id===filters.contactId))
      && (!filters.cause||entry.reason===filters.cause)
      && (!filters.eligibility||eligibilityOf(entry)===filters.eligibility)
      && (!filters.review||(entry.reviewed?'confirmed':'pending')===filters.review)
      && (!filters.from||(entry.resumedOn||(entry.multiday?tehranTodayJalali():entry.day))>=filters.from)
      && (!filters.to||entry.day<=filters.to)).sort((a,b)=>b.entry.day.localeCompare(a.entry.day));
  }
}
