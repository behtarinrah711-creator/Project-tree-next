import {purchaseParties,purchaseReviews,reasonsForPurchase} from '../../domain/wbs/purchaseHold.js';
import {todayApi} from '../../domain/wbs/todayApi.js';
import {tehranTodayJalali} from '../../domain/wbs/todayDomain.js';
import {jalaliDayNumber} from '../../domain/wbs/scheduling.js';
import {fieldRow,openWbsSheet,closeWbsSheet} from './wbsSheet.js';
import {mountFileUploader} from '../files/fileUploader.js';
import {appendReportPhotos} from './dailyExecutionReport.js';

export function holdDuration(stop){
  return Math.max(0,jalaliDayNumber(stop.resumedOn||tehranTodayJalali())-jalaliDayNumber(stop.day)).toLocaleString('fa-IR')+' روز';
}
function select(options){
  const node=document.createElement('select');
  node.className='wbs-input';
  for(const [key,value] of options)node.add(new Option(value,key));
  return node;
}
export function openPurchaseStop(project,item,actor,refresh){
  const ref={kind:item.kind,id:item.id,workId:item.workId};
  const draft={day:tehranTodayJalali(),type:'execution_obstacle',multiday:true,isDailyReport:true,role:'unknown',photos:[]};
  const reason=select([['','انتخاب دلیل'],...reasonsForPurchase(project.settings).map(text=>[text,text])]);
  const party=select(purchaseParties.map(text=>[text,text]));
  const people=select([['','انتخاب شخص (اختیاری)'],...(project.contacts||[]).filter(c=>!c.trashed)
    .map(c=>[c.id,[c.firstName,c.lastName].filter(Boolean).join(' ')||c.name||c.title])]);
  const note=document.createElement('textarea');
  note.className='wbs-input';note.rows=2;
  const error=document.createElement('p');error.setAttribute('role','alert');
  let uploader;
  function date(key,label){
    const button=document.createElement('button');
    button.type='button';button.className='wbs-input';
    const paint=()=>{button.textContent=draft[key]||'نامشخص';};
    button.onclick=()=>window.KarhaUI.openJalaliPicker(draft[key]||draft.day,value=>{draft[key]=value;paint();});
    paint();
    return fieldRow(label,button);
  }
  openWbsSheet({title:'ثبت توقف خرید',historyKey:'purchase-stop:'+item.id,autoFocus:false,
    body(root){
      const files=document.createElement('div');
      root.append(error,date('day','شروع توقف'),fieldRow('دلیل توقف',reason),fieldRow('طرف منتسب',party),
        fieldRow('شخص',people),date('expectedOn','رفع احتمالی (اختیاری)'),fieldRow('توضیحات (اختیاری)',note),
        fieldRow('مستندات',files),'توقف تا ثبت ازسرگیری ادامه دارد.');
      uploader=mountFileUploader(files,{projectId:project.id,recordId:item.id,category:'reports',files:draft.photos,label:'افزودن عکس',buttonLabel:true,allowReplace:true});
    },
    onClose:()=>uploader?.destroy(),
    onSave(){
      if(uploader?.isBusy()){error.textContent='بارگذاری عکس تمام نشده است';return false;}
      const result=todayApi.saveInterruption(project.id,ref,{...draft,reason:reason.value,reasonId:'purchase',
        party:party.value,contactIds:people.value?[people.value]:[],description:note.value.trim()},actor);
      if(!result.ok){
        error.textContent=({baseline_required:'ابتدا بیس‌لاین کار را ثبت کنید',reason_required:'دلیل توقف را انتخاب کنید',
          interruption_exists:'این بازه با توقف قبلی تداخل دارد',invalid_interruption:'تاریخ شروع و رفع احتمالی را بررسی کنید',
          forbidden:'ثبت توقف فقط برای مسئول پیگیری مجاز است'})[result.code]||'ثبت توقف ممکن نشد';
        return false;
      }
      refresh?.();return true;
    }
  });
}

export function showPurchaseStops(host,entries,project,item,actor,manager,refresh){
  for(const stop of entries){
    const box=document.createElement('section');
    const info=document.createElement('p');
    info.textContent=[stop.reason,stop.party,...(stop.attributedContacts||[]).map(c=>c.name),
      stop.day+' تا '+(stop.resumedOn||'امروز'),holdDuration(stop),!stop.resumedOn && stop.expectedOn && 'رفع احتمالی '+stop.expectedOn,
      stop.description,purchaseReviews[stop.eligibility]||purchaseReviews.pending,stop.eligibilityBy?.name].filter(Boolean).join(' · ');
    box.append(info);
    appendReportPhotos(box,stop.photos);
    if(manager && stop.purchaseHold){
      const status=select(Object.entries(purchaseReviews));status.value=stop.eligibility||'pending';
      const save=document.createElement('button');save.type='button';save.className='wbs-input';save.textContent='ثبت نتیجه بررسی';
      save.onclick=()=>{
        if(status.value===stop.eligibility)return;
        const result=todayApi.saveInterruption(project.id,{kind:item.kind,id:item.id,workId:item.workId},
          {id:stop.id,eligibility:status.value},actor);
        if(!result.ok)return window.KarhaUI?.showToast?.('ثبت نتیجه ممکن نشد');
        closeWbsSheet();refresh?.();
      };
      box.append(fieldRow('وضعیت تأخیر',status),save);
    }
    host.append(box);
  }
}
