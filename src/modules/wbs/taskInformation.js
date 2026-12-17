import {contractLinks} from '../../domain/wbs/taskLinks.js';
import {taskCostOf} from '../../domain/wbs/normalize.js';
import {allocatedForTask} from '../../domain/wbs/fundingReceipts.js';
import {dailyExecutionStatus,executionReportDay,tehranTodayJalali} from '../../domain/wbs/todayDomain.js';
import {flattenDependencyCandidates,jalaliDayNumber} from '../../domain/wbs/scheduling.js';
import {formatJalaliWithWeekday} from '../../ui/jalali.js';

const number=value=>new Intl.NumberFormat('fa-IR').format(value);
const money=value=>number(value)+' تومان';

export function appendTaskPanel(root,title,fields){
  const doc=root.ownerDocument;
  const details=doc.createElement('details');
  details.className='task-info';
  const summary=doc.createElement('summary');
  const label=doc.createElement('span');
  label.textContent=title;
  summary.append(label,doc.createElement('span'));
  const body=doc.createElement('section');
  body.className='task-panel-fields';
  body.append(...fields);
  details.append(summary,body);
  root.append(details);
  return details;
}


export function appendTaskInformation(root,{project,work,task,projected,contacts,canSee,includeSchedule=true}){
  const doc=root.ownerDocument;
  function panel(title,brief,rows){
    const details=doc.createElement('details');
    details.className='task-info';
    const summary=doc.createElement('summary');
    function pair(container,label,value){
      const key=doc.createElement('span');
      key.textContent=label;
      const text=doc.createElement('span');
      text.textContent=value || '—';
      container.append(key,text);
    }
    pair(summary,title,brief);
    details.append(summary);
    for(const [label,value] of rows){
      const line=doc.createElement('div');
      pair(line,label,value);
      details.append(line);
    }
    root.append(details);
  }
  if(includeSchedule && canSee('planning:timeline')){
    const {scheduleStart:start,scheduleEnd:end}=projected||task;
    const days=start && end?jalaliDayNumber(end)-jalaliDayNumber(start)+1:0;
    const ids=task.dependencies?.length?task.dependencies.map(d=>d.predecessorId):task.predecessorIds||[];
    const titles=new Map(flattenDependencyCandidates(project.tasks).map(({id,item})=>[String(id),item.title||item.text]));
    panel('زمان‌بندی',days>0?number(days)+' روز':'بدون زمان‌بندی',[
      ['شروع',start && formatJalaliWithWeekday(start)],['پایان',end && formatJalaliWithWeekday(end)],
      ['پیش‌نیاز',ids.map(id=>titles.get(String(id))).filter(Boolean).join('، ')],
    ]);
  }
  if(canSee('planning:costline')){
    const total=taskCostOf(task);
    const funded=allocatedForTask(project,task.id);
    panel('برآورد هزینه',money(total),[['تخصیص‌یافته',money(funded)],['کسری',money(Math.max(0,total-funded))]]);
  }
  if(canSee('execution:today')){
    const status=dailyExecutionStatus(task,tehranTodayJalali()).status;
    const last=(task.executionReports||[]).filter(r=>r && !r.trashed)
      .reduce((a,b)=>!a || executionReportDay(b)>=executionReportDay(a)?b:a,null);
    panel('اجرای کار',number(task.progress||0)+'٪',[
      ['امروز',({active:'فعال',inactive:'غیرفعال'})[status]||'ثبت نشده'],
      ['آخرین گزارش',last?[executionReportDay(last),last.description].filter(Boolean).join(' · '):'بدون گزارش'],
    ]);
  }
  if(canSee('contracts') && canSee('planning:tree')){
    const rows=(project.contracts||[]).filter(c=>c && !c.trashed && contractLinks(c).some(link=>
      link.workId===String(work.id) && link.taskId===String(task.id))).map(c=>{
      const person=contacts.find(p=>String(p.id)===String(c.contractorId||c.contactId));
      const name=person?.name||[person?.firstName,person?.lastName].filter(Boolean).join(' ')||c.contractorName;
      return [c.contractNo||'بدون شماره',[c.title,name].filter(Boolean).join(' · ')];
    });
    panel('قراردادها',number(rows.length)+' قرارداد',rows.length?rows:[['وضعیت','قراردادی متصل نیست']]);
  }
}
