import {registerRequest,sendRegisteredRequest,withdrawRequest} from './purchaseRequest.js';
import {purchaseParties,purchaseReviews,reasonsForPurchase} from './purchaseHold.js';
import {purchaseIssue,policyOf} from './purchasePolicy.js';
import {crewAttendance,priorReportProgress,validateCrewAttendance} from './dailyWorkReport.js';
import { baselineRange } from './baseline.js';
import {interruptionImpact,projectWithInterruptionEntity,dependencyRows,flattenDependencyCandidates,interruptionScheduleLookup,jalaliDayNumber,previewPlannedPause,scheduleDate,scheduleRangeOf,validatePredecessors,recordedExecutionStart} from './scheduling.js';
import {toEnglishDigits} from '../../ui/digits.js';
import {projectRepository} from '../../data/projectRepository.js';
import {executionApproverIds,pendingExecutionApproverIds,executionFollowUpIds} from './workTaskModel.js';
import {approveExecutionEntity} from './executionApproval.js';
import { canManageExecutionReports, canWriteProjectModule } from '../../modules/roleManagement/permissionState.js';
import { uid } from '../../data/projectFactories.js';
import { todayRepository } from '../../data/todayRepository.js';
import { markDirty, persist } from '../../sync/persistAdapter.js';
import { workTaskApi } from './workTaskApi.js';
import { contractorForItem, canRecordStartDelay, interruptionReportOf, dailyExecutionStatus, DAILY_EXECUTION_LABELS, INACTIVE_REASONS, executionReportDay, executionInterruption, START_DELAY_REASONS, tehranTodayJalali } from './todayDomain.js';

export function validExecutionDay(value){
  if(typeof value!=='string' || !/^\d{4}\/\d{2}\/\d{2}$/.test(value))return false;
  const day=jalaliDayNumber(value);
  return Number.isFinite(day) && scheduleDate(day)===value;
}

export const REPORT_MIN_LENGTH = 3;
export const COMMENT_MIN_LENGTH = 2;
export const REJECTION_MIN_LENGTH = 5;

function actorValue(actor){
  return { id:String(actor?.id || 'guest'), contactId:String(actor?.contactId || ''), name:String(actor?.name || 'کاربر') };
}

function publish(projectId){
  if(typeof window === 'undefined') return;
  markDirty(projectId);
  persist({ local:false });
}

function event(type, actor, at, extra = {}){
  return { id:uid(), type, actor:actorValue(actor), at, ...extra };
}

function mutate(projectId, ref, updater, { completion, updateProject } = {}){
  const entity = todayRepository.get(projectId, ref);
  if(!entity) return { ok:false, code:'not_found' };
  const scope = entity.type === 'خرید' ? 'execution:shopping' : 'execution:today';
  if(!canWriteProjectModule(projectId, scope)) return { ok:false, code:'forbidden' };
  const saved = todayRepository.update(projectId, ref, updater, updateProject);
  if(!saved) return { ok:false, code:'not_found' };
  const completed = typeof completion==='function' ? completion(saved) : completion;
  if(ref.kind === 'task' && completed !== undefined){
    workTaskApi.setCompleted(projectId, ref.workId, ref.id, completed);
  }else publish(projectId);
  return { ok:true, entity:saved };
}

function recordStopRevision(project,ref,before,after,entry,at,actor){
  if(ref.kind==='standalone' || !project || !entry.multiday)return entry;
  const comparison=entry.purchaseHold && entry.resumedOn
    ? {...before,executionHistory:(before.executionHistory||[]).filter(row=>row.id!==entry.id)} : before;
  const beforeProject=projectWithInterruptionEntity(project,ref,comparison);
  const afterProject=projectWithInterruptionEntity(project,ref,after);
  const snapshot=interruptionImpact(beforeProject,afterProject,ref.id);
  const ids=new Set([String(ref.id),...snapshot.affectedRows.map(row=>row.id)]);
  const previous=flattenDependencyCandidates(project.tasks).flatMap(row=>(row.item.executionHistory||[])
    .filter(stop=>stop.id!==entry.id && stop.baselineNumber===entry.baselineNumber && stop.scheduleImpact?.floatAccount &&
      (ids.has(row.id)||stop.scheduleImpact.affectedRows?.some(value=>ids.has(value.id))))
    .map(stop=>stop.scheduleImpact.floatAccount)).sort((a,b)=>a.at-b.at).at(-1);
  const previousEntry=(before.executionHistory||[]).find(stop=>stop.id===entry.id);
  const previousAccount=previousEntry?.scheduleImpact?.floatAccount;
  const available=previous ? previous.after : Math.max(0,previousAccount?.before??snapshot.float??0);
  const beforeEnd=jalaliDayNumber(snapshot.before?.scheduleEnd),afterEnd=jalaliDayNumber(snapshot.after?.scheduleEnd);
  const shift=beforeEnd!==null && afterEnd!==null?afterEnd-beforeEnd:0;
  const attributableDelay=Math.max(0,(comparison===before ? previousAccount?.delay||0 : 0)+shift);
  const used=entry.floatPolicy==='protect'?0:Math.min(available,attributableDelay);
  const scheduleImpact={...snapshot,at,actor,baselineNumber:entry.baselineNumber,
    floatAccount:{at,before:available,used,after:available-used,delay:attributableDelay}};
  return {...entry,scheduleImpact,scheduleImpactHistory:previousEntry?.scheduleImpact
    ?[...(previousEntry.scheduleImpactHistory||[]),previousEntry.scheduleImpact]:[]};
}

function completeExecution(entity,ref,by,at,day){
  const immediate = (entity.type==='خرید' && entity.purchaseRecord?.review===false) || !executionApproverIds(entity).length;
  const status = immediate ? 'approved' : 'pending_approval';
  const workProgress = immediate
    ? {progress:100,status:'completed'}
    : {progressBeforeApproval:Number(entity.progress)||0,status:'in_progress'};
  return {
    ...entity, completed:immediate, done:immediate, completionState:status, workflowStatus:status,
    completionSubmittedAt:at, completionSubmittedBy:by, actualFinishDay:immediate ? day : null,
    ...(immediate ? { completedAt:at } : {}),
    ...(ref.kind==='work' ? workProgress : {}),
    executionHistory:[...(entity.executionHistory||[]),event('marked_complete',by,at,{day}),
      event(immediate?'completed_without_approval':'sent_for_approval',by,at,{day})],
    updatedAt:at,
  };
}

function dailyStatusChange(entity,status,reasonId,note,actor,at,day){
  if(!Object.hasOwn(DAILY_EXECUTION_LABELS,status))return {ok:false,code:'invalid_status'};
  const key=String(reasonId||'');
  const reason=Object.hasOwn(INACTIVE_REASONS,key)?INACTIVE_REASONS[key]:key.startsWith('custom:')?key.slice(7).trim():'';
  if(status==='inactive' && !reason)return {ok:false,code:'invalid_reason'};
  const previous=dailyExecutionStatus(entity,day);
  const details=status==='inactive'?{reasonId:key,reason,description:String(note||'').trim()}:{};
  if(previous.type==='daily_status' && previous.status===status && previous.reasonId===details.reasonId && previous.description===details.description)return {ok:true};
  return {ok:true,entry:event('daily_status',actor,at,{day,status,...details})};
}

function changePurchaseRequest(projectId,ref,updatedAt,action){
  if(!canWriteProjectModule(projectId,'execution:shopping'))return {ok:false,code:'forbidden'};
  const task=todayRepository.get(projectId,ref);
  if(!task || task.updatedAt!==updatedAt)return {ok:false};
  const next=action(task,policyOf(projectRepository.find(projectId)?.settings),Date.now());
  return next?mutate(projectId,ref,()=>next):{ok:false};
}

export const todayApi = {
  registerPurchaseRequest(projectId,ref,ids,updatedAt){
    return changePurchaseRequest(projectId,ref,updatedAt,(task,rules,at)=>registerRequest(task,rules,ids,at));
  },
  withdrawPurchaseRequest(projectId,ref,updatedAt){
    return changePurchaseRequest(projectId,ref,updatedAt,withdrawRequest);
  },
  submitPurchaseRequest(projectId,ref,updatedAt){
    return changePurchaseRequest(projectId,ref,updatedAt,sendRegisteredRequest);
  },
  saveInterruption(projectId,ref,draft,actor,clock=Date.now){
    const entity=todayRepository.get(projectId,ref);
    const by=actorValue(actor);
    const buying=entity?.type==='خرید';
    const reviewHold=buying && draft.eligibility && !draft.resume && !draft.review;
    if(buying && (!canWriteProjectModule(projectId,'execution:shopping') || draft.type==='planned_pause' ||
      (reviewHold && !canManageExecutionReports(projectId,'execution:shopping'))))return {ok:false,code:'forbidden'};
    if(!entity || entity.trashed || (!reviewHold && (!by.contactId || String(entity.assigneeContactId)!==by.contactId)))return {ok:false,code:'forbidden'};
    if(!draft.review && !draft.eligibility && (entity.completed || ['approved','pending_approval'].includes(entity.completionState)))return {ok:false,code:'locked'};
    const at=clock(), day=tehranTodayJalali(new Date(at));
    const project=projectRepository.find(projectId);
    const items=project?.tasks;
    const required=ref.kind!=='standalone' && !draft.id && !draft.resume && !draft.review && !draft.eligibility;
    const base=baselineRange(entity);
    if(required && (!project?.baselineSetAt || !base))return {ok:false,code:'baseline_required'};
    const version=project?.activeBaselineNumber;
    const range=version && base?base:scheduleRangeOf({...entity,kind:ref.kind==='task'||ref.kind==='standalone'?'workTask':ref.kind});
    const schedulingEntity=version?{...entity,executionHistory:(entity.executionHistory||[]).filter(entry=>entry.baselineNumber===version)}:entity;
    const lookup=interruptionScheduleLookup(items);
    const entries=entity.executionHistory||[];
    const previous=entries.find(entry=>entry?.id && entry.id===draft.id && ['planned_pause','execution_obstacle'].includes(entry.type));
    const date=value=>typeof value==='string' && /^\d{4}\/\d{2}\/\d{2}$/.test(value);
    if(reviewHold){
      if(!previous?.purchaseHold || !Object.hasOwn(purchaseReviews,draft.eligibility))return {ok:false,code:'invalid_interruption'};
      return mutate(projectId,ref,current=>({...current,updatedAt:at,executionHistory:current.executionHistory.map(entry=>
        entry.id===previous.id?{...entry,eligibility:draft.eligibility,eligibilityBy:by,eligibilityAt:at}:entry)}));
    }
    if(draft.resume){
      if(!previous || previous.resumedOn || previous.day>day)return {ok:false,code:'invalid_interruption'};
      if(previous.type==='planned_pause' && previous.resumePredecessorId){
        const source=flattenDependencyCandidates(items)
          .find(row=>row.id===previous.resumePredecessorId);
        const predecessor=source?.item;
        const auto=previous.resumeMode==='auto';
        const type=previous.resumeRelationType||'FS';
        const forecast=auto?previewPlannedPause(schedulingEntity,range,previous,lookup).window:null;
        const earliest=auto&&forecast?forecast.resume:jalaliDayNumber(previous.resumeOn);
        const needsCompletion=type==='FS' && (!auto || previous.resumeLagDays>=0);
        const needsStart=type==='SS' && previous.resumeLagDays>=0;
        const complete=predecessor?.completed || predecessor?.done || predecessor?.completionState==='approved';
        const started=predecessor?.actualStart || Number(predecessor?.progress)>0 || complete;
        const reason=!predecessor?'missing'
          :earliest===null?'date_missing'
          :jalaliDayNumber(day)<earliest?'date_pending'
          :needsCompletion&&!complete?'completion_pending'
          :needsStart&&!started?'start_pending':'';
        if(reason)return {ok:false,code:'resume_predecessor_pending',reason,
          resumeOn:earliest===null?'':scheduleDate(earliest)};
      }
      if(previous.type==='planned_pause' && previous.resumeRequiresConfirmation &&
        !previous.resumePredecessorId && previous.resumeOn>day){
        return {ok:false,code:'resume_predecessor_pending',reason:'date_pending',resumeOn:previous.resumeOn};
      }
      return mutate(projectId,ref,current=>{
        const resumed={...previous,resumedOn:day,resumedBy:by};
        const updated={...current,returnedToTodayOn:day,updatedAt:at,
          executionHistory:current.executionHistory.map(entry=>entry.id===previous.id?resumed:entry)};
        const revision=recordStopRevision(project,ref,current,updated,resumed,at,by);
        updated.executionHistory=updated.executionHistory.map(entry=>entry.id===previous.id?revision:entry);
        return updated;
      });
    }
    if(draft.eligibility){
      if(!previous || previous.isDailyReport || previous.type!=='execution_obstacle' || !['pending','eligible','ineligible'].includes(draft.eligibility))
        return {ok:false,code:'invalid_interruption'};
      return mutate(projectId,ref,current=>({...current,updatedAt:at,executionHistory:current.executionHistory.map(entry=>
        entry.id===previous.id?{...entry,eligibility:draft.eligibility,eligibilityBy:by,eligibilityAt:at}:entry)}));
    }
    if(draft.review){
      if(!previous || !Number.isInteger(draft.impactDays) || draft.impactDays<0)
        return {ok:false,code:'invalid_interruption'};
      return mutate(projectId,ref,current=>({...current,updatedAt:at,executionHistory:current.executionHistory.map(entry=>
        entry.id===previous.id?{...entry,reviewed:true,impactDays:draft.impactDays,reviewedBy:by,reviewedAt:at}:entry)}));
    }
    const planned=draft.type==='planned_pause';
    if(previous?.resumedOn || (!planned && draft.type!=='execution_obstacle'))return {ok:false,code:'invalid_interruption'};
    const normalizeDate=value=>toEnglishDigits(String(value||'').trim())
      .replace(/^(\d{4})\/(\d{1,2})\/(\d{1,2})$/,(_,year,month,date)=>[year,month.padStart(2,'0'),date.padStart(2,'0')].join('/'));
    const start=previous?.day||normalizeDate(draft.day)||day;
    let resumeOn=normalizeDate(draft.resumeOn);
    const resumePredecessorId=planned?String(draft.resumePredecessorId??previous?.resumePredecessorId??''):'';
    const resumeMode=planned?(draft.resumeMode??previous?.resumeMode??''):'';
    const resumeLagDays=resumeMode==='auto'?Number(draft.resumeLagDays??previous?.resumeLagDays??0):0;
    if(!date(start))return {ok:false,code:'invalid_start'};
    if(resumeMode && !['manual','auto'].includes(resumeMode))return {ok:false,code:'invalid_resume_mode'};
    const resumeRelationType=planned?(draft.resumeRelationType??previous?.resumeRelationType??'FS'):'';
    const resumeDurationDays=planned?(draft.resumeDurationDays??previous?.resumeDurationDays??null):null;
    if(planned && !['FS','SS','FF'].includes(resumeRelationType))return {ok:false,code:'invalid_resume_relation'};
    if(planned && (!Number.isInteger(resumeLagDays) || Math.abs(resumeLagDays)>99999))return {ok:false,code:'invalid_resume_lag'};
    if(resumeDurationDays!==null && (!Number.isInteger(resumeDurationDays)||resumeDurationDays<1||resumeDurationDays>99999))
      return {ok:false,code:'invalid_remaining_duration'};
    if(resumePredecessorId){
      const links=[...new Set([...dependencyRows(entity).map(link=>link.predecessorId),
        ...entries.filter(entry=>entry!==previous && entry?.type==='planned_pause' && !entry.resumedOn)
          .map(entry=>entry.resumePredecessorId).filter(Boolean),resumePredecessorId])];
      if(resumePredecessorId===String(ref.workId) || !validatePredecessors(items,ref.id,links).ok)return {ok:false,code:'invalid_resume_predecessor'};
    }
    if(resumeMode==='auto' && !resumePredecessorId)return {ok:false,code:'invalid_resume_predecessor'};
    if(resumeMode==='auto' && !lookup(resumePredecessorId))return {ok:false,code:'unscheduled_resume_predecessor'};
    const stopDay=jalaliDayNumber(start);
    const historicalStop=previous && resumeMode==='manual' && (!range || stopDay<range.start || stopDay>range.end);
    if(planned && draft.multiday && !historicalStop && (range || draft.resumeDurationDays!=null || resumeMode==='auto')){
      const preview=previewPlannedPause(schedulingEntity,range,{
        id:previous?.id,type:'planned_pause',multiday:true,day:start,resumeOn,
        resumeMode,resumePredecessorId,resumeLagDays,resumeRelationType,resumeDurationDays,
      },lookup);
      if(preview.conflicts)return {ok:false,code:'interruption_exists'};
      if(!preview.window){
        const stop=jalaliDayNumber(start);
        const baseline=stop===null?null:previewPlannedPause(schedulingEntity,range,{
          id:previous?.id,type:'planned_pause',multiday:true,day:start,
          resumeMode:'manual',resumeOn:scheduleDate(stop+1),
        },lookup).window;
        return {ok:false,code:baseline?'invalid_resume':'invalid_start'};
      }
      resumeOn=scheduleDate(preview.window.resume);
    }
    const reason=String(draft.reason||'').trim(),description=String(draft.description||'').trim();
    const contact=(projectRepository.find(projectId)?.contacts||[]).find(person=>person && !person.trashed && String(person.id)===draft.contactId);
    if(!reason)return {ok:false,code:'reason_required'};
    if(buying){
      if(draft.id || planned || !draft.isDailyReport || !draft.multiday || resumeOn || !validExecutionDay(start) || start>day ||
        (draft.expectedOn && (!validExecutionDay(draft.expectedOn) || draft.expectedOn<start)) ||
        !purchaseParties.includes(draft.party) || !reasonsForPurchase(project.settings).includes(reason))
        return {ok:false,code:'invalid_interruption'};
      if(entries.some(entry=>entry.purchaseHold && (!entry.resumedOn || entry.resumedOn>start)))return {ok:false,code:'interruption_exists'};
    }else if(!description)return {ok:false,code:'description_required'};
    if((planned && !date(resumeOn)) || (resumeOn && (!date(resumeOn)||resumeOn<start||planned && resumeOn===start)))
      return {ok:false,code:'invalid_resume'};
    if(draft.durationHours!=null && !(Number.isFinite(draft.durationHours)&&draft.durationHours>0&&draft.durationHours<=24))
      return {ok:false,code:'invalid_duration'};
    if(!planned && !['external','unknown'].includes(draft.role) && !contact)return {ok:false,code:'contact_required'};
    const contacts=(projectRepository.find(projectId)?.contacts||[]).filter(person=>person && !person.trashed);
    const contactIds=[...new Set(draft.contactIds||[])];
    if(draft.isDailyReport && contactIds.some(id=>!contacts.some(person=>String(person.id)===id)))return {ok:false,code:'contact_required'};
    if(!buying && draft.isDailyReport && !(previous?.reason===reason && previous.reasonId===draft.reasonId) && (!Object.hasOwn(INACTIVE_REASONS,draft.reasonId) || INACTIVE_REASONS[draft.reasonId]!==reason))
      return {ok:false,code:'reason_required'};
    const existingReport=interruptionReportOf(entity,start);
    if(!previous && draft.isDailyReport && (!planned || !range) && (executionInterruption(entity,day) || (existingReport && !existingReport.resumedOn)
      || entries.some(entry=>entry.isDailyReport && !entry.resumedOn && entry.day>=start && (!planned || entry.day<resumeOn))))
      return {ok:false,code:'interruption_exists'};
    const attributedContacts=contactIds.map(id=>{
      const person=contacts.find(contact=>String(contact.id)===id);
      return {id,name:[person.firstName,person.lastName].filter(Boolean).join(' ')||person.name||person.title||''};
    });
    const policyKey=planned?'planned_pause':'execution_obstacle';
    const floatPolicy=['consume','protect'].includes(draft.floatPolicy)?draft.floatPolicy:
      previous?.floatPolicy || (project?.settings?.delayFloatPolicy?.[policyKey]==='protect'?'protect':'consume');
    const details={day:start,reason,description,resumeOn,floatPolicy,
      ...(buying?{purchaseHold:true,party:draft.party,expectedOn:draft.expectedOn||'',eligibility:'pending'}:{}),baselineNumber:previous?.baselineNumber??version,...(planned?{resumePredecessorId,resumeMode,resumeLagDays,resumeRelationType,resumeDurationDays,resumeDurationOverride:draft.resumeDurationOverride!==false}:{}),multiday:!!draft.multiday,
      ...(draft.isDailyReport?{isDailyReport:true,reasonId:draft.reasonId,attributedContacts}:{}),
      role:planned?'':draft.role,contactId:planned?'':String(contact?.id||''),
      contactName:planned?'':String(contact?.name||contact?.title||''),
      durationHours:draft.durationHours ?? null,photos:draft.photos||[],baselineResume:previous?.baselineResume||resumeOn,baselineEnd:previous?.baselineEnd||entity.scheduleEnd||''};
    if(historicalStop && entries.some(entry=>entry!==previous && entry?.multiday &&
      ['planned_pause','execution_obstacle'].includes(entry.type) && entry.day<resumeOn &&
      (!(entry.resumedOn || entry.resumeOn) || (entry.resumedOn || entry.resumeOn)>start))){
      return {ok:false,code:'interruption_exists'};
    }
    const entry=previous?{...previous,...details,...(planned?{resumeRequiresConfirmation:true}:{}),updatedAt:at,updatedBy:by}:event(planned?'planned_pause':'execution_obstacle',by,at,details);
    return mutate(projectId,ref,current=>{
      const history=current.executionHistory||[];
      const updated={...current,updatedAt:at,executionHistory:previous
        ?history.map(value=>value.id===previous.id?entry:value):[...history,entry]};
      const revision=recordStopRevision(project,ref,current,updated,entry,at,by);
      updated.executionHistory=updated.executionHistory.map(value=>value.id===entry.id?revision:value);
      return updated;
    });
  },
  finishPurchase(projectId,ref,actor,clock=Date.now){
    const scope='execution:shopping';
    if(!canWriteProjectModule(projectId,scope))return {ok:false,code:'forbidden'};
    const entity=todayRepository.get(projectId,ref);
    const by=actorValue(actor);
    if(entity?.type!=='خرید' || entity.trashed ||
      (!executionFollowUpIds(entity).includes(by.contactId) && !canManageExecutionReports(projectId,scope)))
      return {ok:false,code:'forbidden'};
    if(entity.completed || ['approved','pending_approval'].includes(entity.completionState))return {ok:false,code:'locked'};
    const at=clock(),day=tehranTodayJalali(new Date(at));
    if(executionInterruption(entity,day))return {ok:false,code:'interruption_exists'};
    const message=purchaseIssue(entity,policyOf(projectRepository.find(projectId)?.settings),true);
    if(message)return {ok:false,code:'purchase_required',message};
    return mutate(projectId,ref,current=>completeExecution({...current,progress:100},ref,by,at,day),
      {completion:saved=>saved.completed||undefined});
  },
  setProgress(projectId,ref,value,actor,clock=Date.now,selectedDay){
    const by=actorValue(actor);
    const entity=todayRepository.get(projectId,ref);
    const progress=Number(value);
    if(progress===100 && entity?.type==='خرید' && purchaseIssue(entity,policyOf(projectRepository.find(projectId)?.settings),true))return {ok:false,code:'purchase_required'};
    if(!Number.isInteger(progress)||progress<0||progress>100)return {ok:false,code:'invalid_progress'};
    if(!entity || entity.trashed)return {ok:false,code:'forbidden'};
    const scope=entity.type==='خرید'?'execution:shopping':'execution:today';
    if(!executionFollowUpIds(entity).includes(by.contactId) && !canManageExecutionReports(projectId,scope))
      return {ok:false,code:'forbidden'};
    if(entity.completed || ['approved','pending_approval'].includes(entity.completionState))return {ok:false,code:'locked'};
    const at=clock(),day=selectedDay??tehranTodayJalali(new Date(at));
    if(!validExecutionDay(day))return {ok:false,code:'invalid_date'};
    return mutate(projectId,ref,current=>{
      const updated={...current,progress,
        workflowStatus:'in_progress',updatedAt:at,
        executionHistory:[...(current.executionHistory||[]),event('progress_updated',by,at,{day,progress})]};
      return progress===100?completeExecution(updated,ref,by,at,day):updated;
    },{completion:ref.kind==='task' && progress===100 ? saved=>saved.completed || undefined:undefined});
  },
  setDailyStatus(projectId,ref,status,reasonId,note,actor,clock=Date.now,selectedDay){
    const entity=todayRepository.get(projectId,ref);
    const by=actorValue(actor);
    if(!entity || entity.trashed)return {ok:false,code:'forbidden'};
    const scope=entity.type==='خرید'?'execution:shopping':'execution:today';
    if(!executionFollowUpIds(entity).includes(by.contactId) && !canManageExecutionReports(projectId,scope))
      return {ok:false,code:'forbidden'};
    if(entity.completed || ['approved','pending_approval'].includes(entity.completionState))return {ok:false,code:'locked'};
    const at=clock(),day=selectedDay??tehranTodayJalali(new Date(at));
    if(!validExecutionDay(day))return {ok:false,code:'invalid_date'};
    if(interruptionReportOf(entity,day) || executionInterruption(entity,day))return {ok:false,code:'interruption_exists'};
    const change=dailyStatusChange(entity,status,reasonId,note,by,at,day);
    if(!change.ok)return change;
    if(!change.entry)return {ok:true,entity};
    return mutate(projectId,ref,current=>({
      ...current,executionHistory:[...(current.executionHistory||[]),change.entry],updatedAt:at,
    }));
  },

  saveReport(projectId, ref, description, actor, clock = Date.now, progress = null, {files, completeAt100=false, dailyStatus, day, noteOnly=false, correctionReason='', dailyWork}={}){
    const text = String(description || '').trim();
    if(text.length < REPORT_MIN_LENGTH) return { ok:false, code:'report_too_short' };
    const at = clock(); const by = actorValue(actor); const reportDay = day??tehranTodayJalali(new Date(at));
    if(!validExecutionDay(reportDay))return {ok:false,code:'invalid_date'};
    const entity = todayRepository.get(projectId, ref);
    if(!entity || entity.trashed)return {ok:false,code:'not_found'};
    const scope=entity.type==='خرید'?'execution:shopping':'execution:today';
    if(!canWriteProjectModule(projectId,scope))return {ok:false,code:'forbidden'};
    const manager=canManageExecutionReports(projectId,scope);
    const assigned=executionFollowUpIds(entity).includes(by.contactId);
    const enforceAssignment=typeof window!=='undefined' || completeAt100 || dailyStatus || noteOnly;
    if(enforceAssignment && !manager && !assigned)return {ok:false,code:'forbidden'};
    const existing=(entity.executionReports || []).findLast(report=>report && !report.trashed && executionReportDay(report)===reportDay);
    const author=existing?.createdBy;
    if(typeof window!=='undefined' && !manager && author &&
      !(author.contactId ? author.contactId===by.contactId : author.id===by.id))return {ok:false,code:'report_author'};
    const locked=entity.completed || entity.done || ['approved','pending_approval'].includes(entity.completionState);
    const reason=String(correctionReason||'').trim();
    if(locked && existing && (!manager || !reason))return {ok:false,code:manager?'correction_reason':'locked'};
    const today=tehranTodayJalali(new Date(at));
    const isNote=noteOnly || manager && ((!assigned && !dailyWork && entity.type!=='خرید') || locked) || reportDay>today;
    const project=projectRepository.find(projectId);
    const previousProgress=priorReportProgress(entity,reportDay,today);
    let production,attendance,contactId;
    if(dailyWork && !isNote){
      const active=dailyStatus?.status==='active';
      const progressTotal=active?dailyWork.progressTotal??null:null;
      const quantity=active?dailyWork.quantity??null:null;
      const unit=String(dailyWork.unit??'').trim();
      if(progressTotal!==null && (!Number.isInteger(progressTotal) || progressTotal<previousProgress.previous || progressTotal>100))
        return {ok:false,code:'daily_progress'};
      if(quantity!==null && (!Number.isFinite(quantity) || quantity<=0 || !unit || unit.length>40))
        return {ok:false,code:'daily_quantity'};
      const checked=validateCrewAttendance(dailyWork.attendance);
      if(!checked.ok)return {ok:false,code:'daily_attendance'};
      attendance=checked.value;
      contactId=existing?.production?.crewContactId || contractorForItem(project,{...ref,entity}).contact?.id;
      if(attendance && contactId){
        const prior=crewAttendance(project,contactId,reportDay);
        if((prior?.updatedAt??null)!==(dailyWork.attendanceRevision??null) &&
          JSON.stringify(attendance)!==JSON.stringify(prior?.attendance))return {ok:false,code:'attendance_conflict'};
      }
      production={status:dailyStatus?.status,quantity,unit:quantity===null?'':unit,progressTotal,
        previousProgress:previousProgress.previous,
        ...(attendance && !contactId?{attendance}:{}),...(contactId?{crewContactId:String(contactId)}:{})};
    }
    if(locked && !isNote)return {ok:false,code:'locked'};
    if(completeAt100 && !isNote && Number(progress)===100 && entity?.type==='خرید'){
      const issue=purchaseIssue(entity,policyOf(projectRepository.find(projectId)?.settings),true);
      if(issue)return {ok:false,code:'purchase_required',message:issue};
    }
    const purchaseProgress=entity?.type==='خرید' && completeAt100 && !dailyStatus;
    if(!purchaseProgress && !isNote){
      const stopReport=interruptionReportOf(entity,reportDay);
      if((stopReport && stopReport.resumedOn!==reportDay) || executionInterruption(entity||{},reportDay))return {ok:false,code:'interruption_exists'};
    }
    const change=dailyStatus&&!isNote?dailyStatusChange(entity,dailyStatus.status,dailyStatus.reasonId,text,by,at,reportDay):{ok:true};
    if(!change.ok)return change;
    const attachments = Array.isArray(files) ? { photos:[...files] } : {};
    return mutate(projectId, ref, entity => {
      const reports = [...(entity.executionReports || []).filter(report => report && !report.trashed)];
      const history = [...(entity.executionHistory || [])];
      if(change.entry)history.push(change.entry);
      const reportIndex = reports.findLastIndex(report => (
        executionReportDay(report) === reportDay
      ));
      const nextProgress = isNote || production || progress === null || progress === undefined
        ? Number(entity.progress) || 0
        : Math.min(100, Math.max(0, Number(progress) || 0));
      if(reportIndex >= 0){
        const current = reports[reportIndex];
        reports[reportIndex] = { ...current, ...attachments, description:text,
          ...(!isNote?{progress:production?.progressTotal??nextProgress,noteOnly:false}:{}), ...(production?{production}:{}), reportDay, updatedBy:by, updatedAt:at };
        history.push(event('report_edited', by, at, { reportId:current.id, day:reportDay,
          ...(locked?{reason}:{}), ...(manager?{previousDescription:current.description}:{}),
          ...(entity.type==='خرید'?{previousDescription:current.description,description:text,
            previousProgress:current.progress,progress:isNote?current.progress:nextProgress,
            previousPhotos:(current.photos||[]).map(file=>file.id),photos:(reports[reportIndex].photos||[]).map(file=>file.id)}:{}),
        }));
      }else{
        const report = { id:uid(), ...attachments, description:text, progress:isNote?0:production?.progressTotal??nextProgress, noteOnly:isNote, ...(production?{production}:{}), reportDay, createdBy:by, createdAt:at, updatedAt:null, updatedBy:null };
        reports.push(report);
        history.push(event('report_created', by, at, { reportId:report.id, day:reportDay,
          ...(entity.type==='خرید'?{description:text,progress:report.progress}:{} ) }));
      }
      const updated = { ...entity, executionReports:reports, executionHistory:history, updatedAt:at };
      if(isNote || purchaseProgress && previousProgress.hasLater || production && (production.progressTotal===null || previousProgress.hasLater))return updated;
      updated.progress=production?.progressTotal??nextProgress;
      if(updated.progress>0)updated.workflowStatus='in_progress';
      return completeAt100 && updated.progress===100 ? completeExecution(updated,ref,by,at,reportDay) : updated;
    },{
      completion:completeAt100 && !isNote ? saved=>saved.completed || undefined : undefined,
      updateProject:contactId && attendance ? current=>{
        const attendanceByDay=current.executionCrewAttendance||{};
        const crews=attendanceByDay[reportDay]||{};
        return {...current,executionCrewAttendance:{...attendanceByDay,
          [reportDay]:{...crews,[contactId]:{attendance,updatedBy:by,updatedAt:at}},
        }};
      }:undefined,
    });
  },

  editComment(projectId,ref,id,text,actor,clock=Date.now){
    const entity=todayRepository.get(projectId,ref);
    const comment=entity?.executionComments?.find(item=>item.id===id && !item.trashed);
    const by=actorValue(actor);
    const value=String(text||'').trim();
    if(!comment || comment.type==='approval_rejected' || by.id==='guest' || comment.createdBy?.id!==by.id)return {ok:false,code:'forbidden'};
    if(value.length<COMMENT_MIN_LENGTH)return {ok:false,code:'comment_too_short'};
    if(value===comment.text)return {ok:true,entity};
    const at=clock();
    return mutate(projectId,ref,current=>({...current,
      executionComments:current.executionComments.map(item=>item.id===id?{...item,text:value,updatedAt:at}:item),
      executionHistory:[...(current.executionHistory||[]),event('comment_edited',by,at,{commentId:id})],updatedAt:at,
    }));
  },

  addComment(projectId, ref, text, actor, clock = Date.now, type = 'comment_added'){
    const description = String(text || '').trim();
    if(description.length < COMMENT_MIN_LENGTH) return { ok:false, code:'comment_too_short' };
    const at = clock(); const by = actorValue(actor); const commentId = uid();
    return mutate(projectId, ref, entity => ({
      ...entity,
      executionComments:[...(entity.executionComments || []), { id:commentId, text:description, createdBy:by, createdAt:at, type }],
      executionHistory:[...(entity.executionHistory || []), event(type, by, at, { commentId })],
      updatedAt:at,
    }));
  },

  recordStartDelay(projectId, ref, reason, note, actor, clock = Date.now){
    const entity = todayRepository.get(projectId, ref);
    if(!entity) return { ok:false, code:'not_found' };
    if(!canWriteProjectModule(projectId,'execution:today') || entity.type === 'خرید'
      || !entity.assigneeContactId || String(entity.assigneeContactId) !== String(actor?.contactId || '')){
      return { ok:false, code:'forbidden' };
    }
    const at = clock();
    const day = tehranTodayJalali(new Date(at));
    if(!canRecordStartDelay(entity, day)) return { ok:false, code:'not_due_or_started' };
    const description = typeof note === 'string' ? note.trim() : '';
    if(!START_DELAY_REASONS.includes(reason) || (reason === 'سایر' && !description)){
      return { ok:false, code:'invalid_reason' };
    }
    return mutate(projectId, ref, current => ({
      ...current,
      executionHistory:[...(current.executionHistory || []),event('start_delayed', actor, at, { day, reason, description })],
      updatedAt:at,
    }));
  },

  start(projectId, ref, actor, clock = Date.now, selectedDay){
    const at=clock(),by=actorValue(actor);
    const today=tehranTodayJalali(new Date(at)),day=selectedDay??today;
    if(!validExecutionDay(day) || day>today)return {ok:false,code:'invalid_date'};
    const current=todayRepository.get(projectId,ref);
    const assignees=executionFollowUpIds(current);
    if(!current || current.trashed || assignees.length && !assignees.includes(by.contactId))
      return {ok:false,code:'forbidden'};
    if(current.completed || current.done || ['approved','pending_approval'].includes(current.completionState))
      return {ok:false,code:'locked'};
    return mutate(projectId, ref, entity => {
      if(recordedExecutionStart(entity)!==null)return entity;
      return {
        ...entity,
        actualStart: day,
        workflowStatus: entity.workflowStatus === 'approved' ? entity.workflowStatus : 'in_progress',
        executionHistory: [...(entity.executionHistory || []), event('started', by, at, { actualStart: day })],
        updatedAt: at,
      };
    });
  },

  markComplete(projectId, ref, actor, clock = Date.now){
    const at = clock(); const by = actorValue(actor);
    const day = tehranTodayJalali(new Date(at));
    const result = mutate(projectId, ref, entity => recordedExecutionStart(entity)!==null
      ? completeExecution(entity,ref,by,at,day) : entity);
    if(result.ok && ref.kind === 'task') workTaskApi.setCompleted(projectId, ref.workId, ref.id, Boolean(result.entity.actualStart && !executionApproverIds(result.entity).length));
    return result;
  },

  approve(projectId, ref, actor, clock = Date.now){
    const at = clock(); const by = actorValue(actor);
    const entity=todayRepository.get(projectId,ref);
    if(ref.kind==='standalone' && entity?.oddJobType && (entity.expenseApprovalStatus!=='pending' || !by.contactId || entity.expenseApproverContactId!==by.contactId))return {ok:false,code:'forbidden'};
    if(executionApproverIds(entity).length>1 && (entity.completionState!=='pending_approval'
      || !pendingExecutionApproverIds(entity).includes(by.contactId)))return {ok:false,code:'forbidden'};
    return mutate(projectId,ref,entity=>approveExecutionEntity(entity,ref.kind,by,at),{completion:saved=>saved.completed||undefined});
  },

  cancelApproval(projectId, ref, actor, clock = Date.now){
    const at = clock(); const by = actorValue(actor);
    let code = null;
    const result = mutate(projectId, ref, entity => {
      if(entity.completionState !== 'approved' && !entity.completed){ code = 'not_approved'; return entity; }
      code = 'ok';
      return {
        ...entity,
        completed:false,
        done:false,
        completionState:'incomplete',
        workflowStatus:entity.actualStart ? 'in_progress' : 'not_started',
        completedAt:null,
        completionSubmittedAt:null,
        completionSubmittedBy:null,
        actualFinishDay:null,
        approvedAt:null,
        approvedBy:null,
        returnedToTodayOn:tehranTodayJalali(new Date(at)),
        ...(ref.kind === 'work' ? { progress:Number(entity.progressBeforeApproval) || 0, status:'in_progress' } : {}),
        executionHistory:[...(entity.executionHistory || []), event('approval_cancelled', by, at), event('returned_to_active', by, at)],
        updatedAt:at,
      };
    }, { completion:false });
    if(!result.ok) return result;
    return code === 'ok' ? result : { ok:false, code };
  },


  cancelStart(projectId, ref, actor, clock = Date.now){
    const at = clock(); const by = actorValue(actor);
    let code = null;
    const result = mutate(projectId, ref, entity => {
      if(entity.completionState === 'pending_approval' || entity.completionState === 'approved' || entity.completed){ code = 'locked'; return entity; }
      if(!entity.actualStart){ code = 'not_started'; return entity; }
      code = 'ok';
      const reports = (entity.executionReports || []).some(report => report && !report.trashed);
      return {
        ...entity,
        actualStart:null,
        workflowStatus: reports || Number(entity.progress) > 0 ? 'in_progress' : 'not_started',
        executionHistory:[...(entity.executionHistory || []), event('start_cancelled', by, at)],
        updatedAt:at,
      };
    });
    if(!result.ok) return result;
    return code === 'ok' ? result : { ok:false, code };
  },

  withdrawCompletion(projectId, ref, actor, clock = Date.now){
    const at = clock(); const by = actorValue(actor);
    let code = null;
    const result = mutate(projectId, ref, entity => {
      if(entity.completionState !== 'pending_approval'){ code = 'not_pending'; return entity; }
      const submitter = entity.completionSubmittedBy?.id;
      if(submitter && String(submitter) !== by.id){ code = 'not_submitter'; return entity; }
      code = 'ok';
      return {
        ...entity,
        completed:false,
        done:false,
        completionState:'incomplete',
        workflowStatus: entity.actualStart ? 'in_progress' : 'not_started',
        completionSubmittedAt:null,
        completionSubmittedBy:null,
        actualFinishDay:null,
        approvedAt:null,
        returnedToTodayOn:null,
        ...(ref.kind === 'work' ? { progress:Number(entity.progressBeforeApproval) || 0, status:'in_progress' } : {}),
        executionHistory:[...(entity.executionHistory || []), event('completion_withdrawn', by, at), event('returned_to_previous', by, at)],
        updatedAt:at,
      };
    }, { completion:false });
    if(!result.ok) return result;
    return code === 'ok' ? result : { ok:false, code };
  },

  reject(projectId, ref, reason, actor, clock = Date.now){
    const text = String(reason || '').trim();
    if(text.length < REJECTION_MIN_LENGTH) return { ok:false, code:'rejection_too_short' };
    const at = clock(); const by = actorValue(actor); const commentId = uid();
    return mutate(projectId, ref, entity => ({
      ...entity, completed:false, done:false, completionState:'incomplete', workflowStatus:'in_progress', completedAt:null,
      completionSubmittedAt:null, actualFinishDay:null, approvedAt:null,
      returnedToTodayOn:tehranTodayJalali(new Date(at)),
      ...(ref.kind === 'work' ? { progress:Number(entity.progressBeforeApproval) || 0, status:'in_progress' } : {}),
      executionComments:[...(entity.executionComments || []), { id:commentId, text, createdBy:by, createdAt:at, type:'approval_rejected' }],
      executionHistory:[...(entity.executionHistory || []), event('approval_rejected', by, at, { commentId }), event('returned_to_active', by, at)],
      updatedAt:at,
    })); // Rejection already reopens the task. setCompleted(false) also resets its reported progress.
  },
};
