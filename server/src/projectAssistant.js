import {canHoldWorkTasks} from '../../src/domain/wbs/normalize.js';
import {executionFollowUpIds,executionApproverIds} from '../../src/domain/wbs/workTaskModel.js';
import {canDeleteTask,breaksActiveWorkContract,hasWorkTaskContract} from '../../src/domain/deleteGuard.js';
import {canDeletePermission,canWritePermission} from '../../src/modules/roleManagement/permissionState.js';
import {createHash, randomBytes, randomUUID} from 'node:crypto';
import {authenticate, bearerToken, hashToken} from './auth.js';
import {readJson, sendJson} from './http.js';
import {stageAddKinds, stageModeOf} from '../../src/domain/wbs/branchingPolicy.js';
import {flattenDependencyCandidates, jalaliDayNumber, requiredScheduleStart, scheduleDate, scheduleRangeOf, validatePredecessors, rescheduleAutomaticTasks} from '../../src/domain/wbs/scheduling.js';

const actor={id:'project-assistant',name:'دستیار'};
const responsibilityFields={
  assigneeContactIds:'followUp',executionApproverContactIds:'workApproval',
  contractApproverContactIds:'contractApproval',financeContactIds:'finance',
};
const keyPattern=/^[a-zA-Z0-9_-]{1,64}$/;
const fail=(code,statusCode=400)=>{throw Object.assign(new Error(code),{statusCode});};

function editsSchedule(item){
  return ['start','duration','mode','dependencies'].some(field=>Object.hasOwn(item,field));
}

function resolveDependencies(links,resolve){
  if(!Array.isArray(links) || links.length>20)fail('invalid_assistant_dependency');
  const dependencies=links.map(link=>{
    const predecessor=resolve(link?.predecessor);
    if(!predecessor || predecessor.kind==='stage' || !['FS','SS','FF'].includes(link.type) ||
      !Number.isSafeInteger(link.lagDays) || Math.abs(link.lagDays)>3650)fail('invalid_assistant_dependency');
    return {predecessorId:predecessor.id,type:link.type,lagDays:link.lagDays};
  });
  if(new Set(dependencies.map(link=>link.predecessorId)).size!==dependencies.length)fail('duplicate_assistant_dependency');
  return dependencies;
}

function validDay(value){
  if(typeof value!=='string' || !/^\d{4}\/\d{2}\/\d{2}$/.test(value))return null;
  const day=jalaliDayNumber(value);
  return Number.isFinite(day) && scheduleDate(day)===value?day:null;
}

export function appendAssistantPlan(project,input,{id=randomUUID,now=Date.now()}={}){
  if(!Array.isArray(input?.items) || !input.items.length || input.items.length>100)fail('invalid_assistant_batch');
  const next=structuredClone(project);
  next.tasks ||= [];
  const existing=new Map(flattenDependencyCandidates(next.tasks).map(row=>[row.id,row]));
  const created=new Map();
  const resolve=key=>created.get(key)||existing.get(key);
  const added=[];
  let editedSchedule=false;
  for(const item of input.items){
    if(item?.action==='delete'){
      const record=flattenDependencyCandidates(next.tasks).find(row=>row.id===item.id);
      if(!record)fail('invalid_assistant_delete');
      if(record.kind==='workTask'){
        if(record.item.subworkChildren?.length || hasWorkTaskContract(next,record.workId,record.id))
          fail('assistant_delete_blocked',409);
      }else if(!canDeleteTask([next],record.id).ok)fail('assistant_delete_blocked',409);
      Object.assign(record.item,{trashed:true,deletedAt:now,deletedType:'task',updatedAt:now});
      record.item.formHistory=[...(record.item.formHistory||[]),{
        id:id(),action:'work_form_deleted',at:now,actor,reason:'حذف توسط دستیار',
      }];
      const liveIds=new Set(flattenDependencyCandidates(next.tasks).map(row=>row.id));
      for(const key of existing.keys())if(!liveIds.has(key))existing.delete(key);
      for(const [key,row] of created)if(!liveIds.has(row.id))created.delete(key);
      added.push({id:record.id,kind:record.kind,deleted:true});
      continue;
    }
    if(item?.action==='edit'){
      const record=existing.get(item.id);
      const responsibilityChanges=Object.entries(responsibilityFields).filter(([field])=>Object.hasOwn(item,field));
      if(!record || (item.title===undefined && !editsSchedule(item) && !responsibilityChanges.length))
        fail('invalid_assistant_edit');
      const target=record.item;
      if(responsibilityChanges.length){
        const contacts=new Set((next.contacts||[]).filter(contact=>contact && !contact.trashed).map(contact=>String(contact.id)));
        if(record.kind!=='workTask' || target.isSubwork)fail('invalid_assistant_assignee');
        const contract=(next.contracts||[]).find(row=>row && !row.trashed && String(row.workTaskId)===record.id);
        const roles=new Set(target.clearedResponsibilityRoles||[]);
        for(const [field,role] of responsibilityChanges){
          const ids=item[field];
          if(!Array.isArray(ids) || ids.some(id=>typeof id!=='string' || !contacts.has(id)) || new Set(ids).size!==ids.length)
            fail('invalid_assistant_assignee');
          if(role==='workApproval' && target.completionState==='pending_approval' &&
            JSON.stringify(executionApproverIds(target))!==JSON.stringify(ids))fail('assistant_approvers_locked',409);
          if(role==='contractApproval' && ['pending','approved'].includes(contract?.approvalStatus) &&
            JSON.stringify([...(target[field]||[])].sort())!==JSON.stringify([...ids].sort()))fail('assistant_approvers_locked',409);
          target[field]=ids;
          if(role==='followUp')target.assigneeContactId=ids[0]||'';
          if(role==='workApproval')target.approvalContactId=ids[0]||'';
          if(role==='contractApproval' && contract && !['pending','approved'].includes(contract.approvalStatus) &&
            !Array.isArray(contract.contractReviewerOverride))contract.contractApproverContactIds=[...ids];
          if(ids.length)roles.delete(role);
          else roles.add(role);
        }
        target.clearedResponsibilityRoles=[...roles];
      }
      if(item.title!==undefined){
        if(typeof item.title!=='string' || !item.title.trim() || item.title.trim().length>160)
          fail('invalid_assistant_item');
        target[record.kind==='workTask'?'title':'text']=item.title.trim();
      }
      if(editsSchedule(item)){
        if(record.kind!=='workTask' || target.updatedSchedule || target.subworkChildren?.length)
          fail('invalid_assistant_schedule');
        const range=scheduleRangeOf({...target,kind:record.kind});
        const duration=item.duration??(range?range.end-range.start+1:null);
        const mode=item.mode??target.scheduleMode??'manual';
        if(!['manual','auto'].includes(mode))fail('invalid_assistant_schedule');
        if(Object.hasOwn(item,'dependencies')){
          const dependencies=resolveDependencies(item.dependencies,resolve);
          const ids=dependencies.map(link=>link.predecessorId);
          if(!validatePredecessors(next.tasks,record.id,ids).ok)fail('invalid_assistant_dependency');
          target.dependencies=dependencies;
          target.predecessorIds=ids;
        }
        target.scheduleMode=mode;
        const links=target.dependencies||[];
        const bound=requiredScheduleStart(target,duration,key=>{
          const row=existing.get(key)||[...created.values()].find(record=>record.id===key);
          return row?scheduleRangeOf({...row.item,kind:row.kind}):null;
        });
        if(target.scheduleMode==='auto' && item.start!==undefined)fail('invalid_assistant_start');
        const start=target.scheduleMode==='auto'?bound:item.start===undefined?range?.start:validDay(item.start);
        if(!Number.isInteger(start) || !Number.isInteger(duration) || duration<1 || duration>3650 ||
          (links.length && (bound===null || start<bound)))fail('invalid_assistant_schedule');
        editedSchedule=true;
        target.scheduleDuration=duration;
        target.scheduleStart=scheduleDate(start);
        target.scheduleEnd=scheduleDate(start+duration-1);
      }
      target.updatedAt=now;
      target.formHistory=[...(target.formHistory||[]),{id:id(),action:'work_form_saved',at:now,actor,reason:'ویرایش توسط دستیار'}];
      added.push({id:record.id,kind:record.kind,title:target.title||target.text,start:target.scheduleStart,end:target.scheduleEnd});
      continue;
    }
    const label=typeof item?.title==='string'?item.title.trim():'';
    if(!item || typeof item.key!=='string' || !keyPattern.test(item.key) || resolve(item.key) ||
      !['stage','work'].includes(item.kind) || !label || label.length>160)fail('invalid_assistant_item');
    const holder=item.workParent?resolve(item.workParent):null;
    const section=item.section===true;
    if((item.workParent && (item.parent || item.kind!=='work' || section ||
      !holder || holder.kind==='workTask' || !canHoldWorkTasks(holder.item) ||
      (holder.kind==='stage' && !stageAddKinds(next,holder.id,{strict:true}).includes('work')))) ||
      (section && (item.kind!=='work' || stageModeOf(next)!=='base' || item.parent)))
      fail('invalid_assistant_parent');
    const parent=item.parent?resolve(item.parent):null;
    if(item.parent && parent?.kind!=='stage')fail('invalid_assistant_parent');
    if(parent && !stageAddKinds(next,parent.id).includes(item.kind))fail('invalid_assistant_stage_depth');
    if(parent?.item.subtasks?.some(node=>!node.trashed && node.kind!==item.kind))fail('mixed_assistant_children');
    if(!holder && !parent && (stageModeOf(next)==='base'?item.kind!=='work':item.kind!=='stage'))fail('invalid_assistant_root');
    const node={id:id(),kind:item.kind,text:label,subtasks:[],createdAt:now,updatedAt:now,createdBy:actor,
      formHistory:[{id:id(),action:'work_form_saved',at:now,actor,reason:'ایجاد توسط دستیار'}]};
    let target={id:node.id,kind:item.kind,item:node};
    if(item.kind==='work' && !section){
      const mode=item.mode??'manual';
      const links=item.dependencies??[];
      const duration=item.duration;
      const unscheduled=mode==='manual' && duration===undefined && item.start===undefined && !links.length;
      if(!['manual','auto'].includes(mode) || (!unscheduled && (!Number.isSafeInteger(duration) || duration<1 || duration>3650)) ||
        !Array.isArray(links) || links.length>20)fail('invalid_assistant_schedule');
      const dependencies=resolveDependencies(links,resolve);
      const predecessorIds=dependencies.map(link=>link.predecessorId);
      const lookup=key=>{
        const row=[...created.values()].find(record=>record.id===key)||existing.get(key);
        return row?scheduleRangeOf({...row.item,kind:row.kind}):null;
      };
      const bound=requiredScheduleStart({dependencies},duration,lookup);
      const start=mode==='auto'?bound:validDay(item.start);
      if(!unscheduled && (start===null || dependencies.length && (bound===null || start<bound)))fail('invalid_assistant_start');
      const work={id:id(),workId:holder?.id??node.id,title:label,type:'پیگیری',priority:'normal',progress:0,weight:1,
        scheduleMode:mode,...(unscheduled?{scheduleStart:'',scheduleEnd:''}:{scheduleDuration:duration,scheduleStart:scheduleDate(start),scheduleEnd:scheduleDate(start+duration-1)}),
        dependencies,predecessorIds,createdAt:now,updatedAt:now,createdBy:actor,formHistory:node.formHistory};
      const container=holder?.item??node;
      (container.workTasks ||= []).push(work);
      if(holder){
        if(!validatePredecessors(next.tasks,work.id,predecessorIds).ok || predecessorIds.includes(holder.id))
          fail('invalid_assistant_dependency');
        container.updatedAt=now;
      }
      target={id:work.id,kind:'workTask',item:work};
    }
    const siblings=parent?(parent.item.subtasks ||= []):next.tasks;
    if(!holder)siblings.push(node);
    if(parent)parent.item.updatedAt=now;
    created.set(item.key,target);
    if(!holder)existing.set(node.id,{id:node.id,kind:node.kind,item:node});
    added.push({key:item.key,id:target.id,treeId:holder?.id??node.id,kind:item.kind,title:label,
      ...(item.kind==='work'?{start:target.item.scheduleStart,end:target.item.scheduleEnd}:{})});
  }
  if(breaksActiveWorkContract(project,next))fail('assistant_delete_blocked',409);
  return {project:editedSchedule?rescheduleAutomaticTasks(next,()=>now):next,added};
}

export function planningRows(nodes){
  return (nodes||[]).filter(node=>node && !node.trashed).map(node=>({
    id:node.id,kind:node.kind,title:node.text||node.title||'',
    children:planningRows(node.subtasks),
    work:(node.workTasks||[]).filter(task=>task && !task.trashed).map(task=>({
      id:task.id,title:task.title,start:task.scheduleStart,end:task.scheduleEnd,
      mode:task.scheduleMode,dependencies:task.dependencies||[],assigneeContactIds:executionFollowUpIds(task),
      executionApproverContactIds:executionApproverIds(task),contractApproverContactIds:task.contractApproverContactIds||[],
      financeContactIds:task.financeContactIds||[],
    })),
  }));
}

export function createProjectAssistantHandler({pool,sessionSecret}){
  return async(request,response,url)=>{
    const path=/^\/api\/v1\/projects\/([^/]+)\/assistant\/(access|plan)$/.exec(url.pathname);
    if(!path)return false;
    const projectId=decodeURIComponent(path[1]),operation=path[2],method=request.method;
    const ownerOperation=operation==='access';
    if(!(ownerOperation?['GET','PUT','DELETE']:['GET','POST']).includes(method)){
      sendJson(response,405,{error:'method_not_allowed'});return true;
    }
    const owner=ownerOperation?await authenticate(request,pool,sessionSecret):null;
    const token=ownerOperation?null:bearerToken(request);
    if(ownerOperation?!owner:!/^saosa_assistant_[a-f0-9]{64}$/.test(token||'')){
      sendJson(response,401,{error:'authentication_required'});return true;
    }
    const input=['POST','PUT'].includes(method)?await readJson(request,64*1024):null;
    const client=await pool.connect();
    try{
      await client.query('BEGIN');
      const selected=await client.query('SELECT payload,owner_account_id,revision FROM projects WHERE id=$1 FOR UPDATE',[projectId]);
      const row=selected.rows[0];
      if(!row || row.payload.trashed || row.payload.archived || (ownerOperation && String(row.owner_account_id)!==String(owner)))
        fail('assistant_project_forbidden',403);
      let result;
      if(ownerOperation){
        const current=(await client.query(
          'SELECT enabled,expires_at,permissions,duration_days,contact_id,expires_at>now() AS valid FROM project_assistant_access WHERE project_id=$1',[projectId]
        )).rows[0];
        const settings=row=>({active:Boolean(row?.enabled && row?.valid),expiresAt:row?.expires_at,
          durationDays:row?.duration_days??7,permissions:row?.permissions??{},contactId:row?.contact_id??null});
        if(method==='PUT'){
          const {active,durationDays,permissions,rotate=false}=input||{};
          if(typeof active!=='boolean' || !Number.isInteger(durationDays) || durationDays<1 || durationDays>365 ||
            !permissions || typeof permissions!=='object' || Array.isArray(permissions) ||
            Object.entries(permissions).length>100 || Object.entries(permissions).some(([key,value])=>
             !/^[a-z][a-z0-9:-]{0,80}$/.test(key) || !['none','view','edit','create','full'].includes(value)))
            fail('invalid_assistant_access_settings');
          const contactId=input.contactId===undefined?(current?.contact_id??null):input.contactId;
          if(input.contactId!==undefined && contactId!==null && (typeof contactId!=='string' ||
            !(row.payload.contacts||[]).some(contact=>contact && !contact.trashed && String(contact.id)===contactId)))
            fail('invalid_assistant_contact');
          const issue=active && (rotate || !current?.enabled || !current.valid || current.duration_days!==durationDays);
          const issued=issue?'saosa_assistant_'+randomBytes(32).toString('hex'):null;
          const hash=issued || !current?hashToken(issued??randomUUID(),sessionSecret):null;
          const saved=await client.query(`INSERT INTO project_assistant_access(project_id,token_hash,expires_at,enabled,duration_days,permissions,contact_id)
            VALUES ($1,COALESCE($2::text,''),now()+make_interval(days=>$3),$4,$3,$5::jsonb,$6)
            ON CONFLICT(project_id) DO UPDATE SET token_hash=COALESCE($2,project_assistant_access.token_hash),
            expires_at=CASE WHEN $2 IS NULL THEN project_assistant_access.expires_at ELSE excluded.expires_at END,
            enabled=excluded.enabled,duration_days=excluded.duration_days,permissions=excluded.permissions,contact_id=excluded.contact_id
            RETURNING enabled,expires_at,expires_at>now() AS valid,duration_days,permissions,contact_id`,
          [projectId,hash,durationDays,active,JSON.stringify(permissions),contactId]);
          result={...settings(saved.rows[0]),...(issued?{token:issued}:{})};
        }else if(method==='DELETE'){
          await client.query('UPDATE project_assistant_access SET enabled=false WHERE project_id=$1',[projectId]);
          result={...settings(current),active:false};
        }else{
          result=settings(current);
        }
      }else{
        const permission=await client.query(`SELECT permissions FROM project_assistant_access
          WHERE project_id=$1 AND token_hash=$2 AND enabled AND expires_at>now()`,[projectId,hashToken(token,sessionSecret)]);
        if(!permission.rows[0])fail('assistant_access_denied',403);
        const levels=permission.rows[0].permissions||{};
        const tree=levels['planning:tree'], timeline=levels['planning:timeline'];
        const canWrite=canWritePermission;
        if(![tree,timeline].some(level=>level && level!=='none'))fail('assistant_access_denied',403);
        if(method==='GET'){
          result={projectId,stageMode:stageModeOf(row.payload),revision:Number(row.revision),tasks:planningRows(row.payload.tasks)};
        }else{
          if(!Array.isArray(input?.items) || input.items.some(item=>item?.action==='delete' ? !canDeletePermission(tree) : item?.action==='edit'
            ? ((item.title!==undefined||Object.keys(responsibilityFields).some(field=>Object.hasOwn(item,field)))&&!canWrite(tree)) ||
              (editsSchedule(item)&&!canWrite(timeline))
            : !['create','full'].includes(tree) || (item?.kind==='work'&&!canWrite(timeline))))
            fail('assistant_access_denied',403);
          const key=input?.requestId;
          if(typeof key!=='string' || !keyPattern.test(key))fail('invalid_assistant_request_id');
          const digest=createHash('sha256').update(JSON.stringify(input.items??null)).digest('hex');
          const prior=await client.query('SELECT body_hash,result FROM project_assistant_batches WHERE project_id=$1 AND request_id=$2',[projectId,key]);
          if(prior.rows[0]){
            if(prior.rows[0].body_hash!==digest)fail('assistant_request_id_reused',409);
            result=prior.rows[0].result;
          }else{
            if(input.expectedRevision!==Number(row.revision))fail('assistant_revision_conflict',409);
            const change=appendAssistantPlan(row.payload,input);
            const saved=await client.query('UPDATE projects SET payload=$2::jsonb,revision=revision+1,updated_at=now() WHERE id=$1 RETURNING revision',
              [projectId,JSON.stringify({...change.project,assistantPlanVersion:randomUUID()})]);
            result={projectId,revision:Number(saved.rows[0].revision),added:change.added};
            await client.query('INSERT INTO project_assistant_batches(project_id,request_id,body_hash,result) VALUES ($1,$2,$3,$4::jsonb)',
              [projectId,key,digest,JSON.stringify(result)]);
          }
        }
      }
      await client.query('COMMIT');
      sendJson(response,200,result);
      return true;
    }catch(error){
      await client.query('ROLLBACK');
      throw error;
    }finally{
      client.release();
    }
  };
}
