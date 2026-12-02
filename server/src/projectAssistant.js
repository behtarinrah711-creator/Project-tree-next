import {createHash, randomBytes, randomUUID} from 'node:crypto';
import {authenticate, bearerToken, hashToken} from './auth.js';
import {readJson, sendJson} from './http.js';
import {stageAddKinds, stageModeOf} from '../../src/domain/wbs/branchingPolicy.js';
import {flattenDependencyCandidates, jalaliDayNumber, requiredScheduleStart, scheduleDate, scheduleRangeOf} from '../../src/domain/wbs/scheduling.js';

const actor={id:'project-assistant',name:'دستیار'};
const keyPattern=/^[a-zA-Z0-9_-]{1,64}$/;
const fail=(code,statusCode=400)=>{throw Object.assign(new Error(code),{statusCode});};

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
  for(const item of input.items){
    const label=typeof item?.title==='string'?item.title.trim():'';
    if(!item || typeof item.key!=='string' || !keyPattern.test(item.key) || resolve(item.key) ||
      !['stage','work'].includes(item.kind) || !label || label.length>160)fail('invalid_assistant_item');
    const parent=item.parent?resolve(item.parent):null;
    if(item.parent && parent?.kind!=='stage')fail('invalid_assistant_parent');
    if(parent && !stageAddKinds(next,parent.id).includes(item.kind))fail('invalid_assistant_stage_depth');
    if(parent?.item.subtasks?.some(node=>!node.trashed && node.kind!==item.kind))fail('mixed_assistant_children');
    if(!parent && (stageModeOf(next)==='base'?item.kind!=='work':item.kind!=='stage'))fail('invalid_assistant_root');
    const node={id:id(),kind:item.kind,text:label,subtasks:[],createdAt:now,updatedAt:now,createdBy:actor,
      formHistory:[{id:id(),action:'work_form_saved',at:now,actor,reason:'ایجاد توسط دستیار'}]};
    let target={id:node.id,kind:item.kind,item:node};
    if(item.kind==='work'){
      const mode=item.mode??'manual';
      const links=item.dependencies??[];
      const duration=item.duration;
      if(!['manual','auto'].includes(mode) || !Number.isSafeInteger(duration) || duration<1 || duration>3650 ||
        !Array.isArray(links) || links.length>20)fail('invalid_assistant_schedule');
      const dependencies=links.map(link=>{
        const predecessor=resolve(link?.predecessor);
        if(!predecessor || predecessor.kind==='stage' || !['FS','SS','FF'].includes(link.type) ||
          !Number.isSafeInteger(link.lagDays) || Math.abs(link.lagDays)>3650)fail('invalid_assistant_dependency');
        return {predecessorId:predecessor.id,type:link.type,lagDays:link.lagDays};
      });
      const predecessorIds=dependencies.map(link=>link.predecessorId);
      if(new Set(predecessorIds).size!==predecessorIds.length)fail('duplicate_assistant_dependency');
      const lookup=key=>{
        const row=[...created.values()].find(record=>record.id===key)||existing.get(key);
        return row?scheduleRangeOf({...row.item,kind:row.kind}):null;
      };
      const bound=requiredScheduleStart({dependencies},duration,lookup);
      const start=mode==='auto'?bound:validDay(item.start);
      if(start===null || dependencies.length && (bound===null || start<bound))fail('invalid_assistant_start');
      const work={id:id(),workId:node.id,title:label,type:'پیگیری',priority:'normal',progress:0,weight:1,
        scheduleMode:mode,scheduleDuration:duration,scheduleStart:scheduleDate(start),scheduleEnd:scheduleDate(start+duration-1),
        dependencies,predecessorIds,createdAt:now,updatedAt:now,createdBy:actor,formHistory:node.formHistory};
      node.workTasks=[work];
      target={id:work.id,kind:'workTask',item:work};
    }
    const siblings=parent?(parent.item.subtasks ||= []):next.tasks;
    siblings.push(node);
    if(parent)parent.item.updatedAt=now;
    created.set(item.key,target);
    added.push({key:item.key,id:target.id,treeId:node.id,kind:item.kind,title:label,
      ...(item.kind==='work'?{start:target.item.scheduleStart,end:target.item.scheduleEnd}:{})});
  }
  return {project:next,added};
}

function planningRows(nodes){
  return (nodes||[]).filter(node=>node && !node.trashed).map(node=>({
    id:node.id,kind:node.kind,title:node.text||node.title||'',
    children:planningRows(node.subtasks),
    work:(node.workTasks||[]).filter(task=>task && !task.trashed).map(task=>({
      id:task.id,title:task.title,start:task.scheduleStart,end:task.scheduleEnd,
      mode:task.scheduleMode,dependencies:task.dependencies||[],
    })),
  }));
}

export function createProjectAssistantHandler({pool,sessionSecret}){
  return async(request,response,url)=>{
    const path=/^\/api\/v1\/projects\/([^/]+)\/assistant\/(access|plan)$/.exec(url.pathname);
    if(!path)return false;
    const projectId=decodeURIComponent(path[1]),operation=path[2],method=request.method;
    const ownerOperation=operation==='access';
    if(!(ownerOperation?['GET','POST','DELETE']:['GET','POST']).includes(method)){
      sendJson(response,405,{error:'method_not_allowed'});return true;
    }
    const owner=ownerOperation?await authenticate(request,pool,sessionSecret):null;
    const token=ownerOperation?null:bearerToken(request);
    if(ownerOperation?!owner:!/^saosa_assistant_[a-f0-9]{64}$/.test(token||'')){
      sendJson(response,401,{error:'authentication_required'});return true;
    }
    const input=method==='POST'&&!ownerOperation?await readJson(request,64*1024):null;
    const client=await pool.connect();
    try{
      await client.query('BEGIN');
      const selected=await client.query('SELECT payload,owner_account_id,revision FROM projects WHERE id=$1 FOR UPDATE',[projectId]);
      const row=selected.rows[0];
      if(!row || row.payload.trashed || row.payload.archived || (ownerOperation && String(row.owner_account_id)!==String(owner)))
        fail('assistant_project_forbidden',403);
      let result;
      if(ownerOperation){
        if(method==='POST'){
          const issued='saosa_assistant_'+randomBytes(32).toString('hex');
          const saved=await client.query(`INSERT INTO project_assistant_access(project_id,token_hash,expires_at)
            VALUES ($1,$2,now()+interval '7 days') ON CONFLICT(project_id) DO UPDATE
            SET token_hash=excluded.token_hash,expires_at=excluded.expires_at RETURNING expires_at`,
          [projectId,hashToken(issued,sessionSecret)]);
          result={active:true,token:issued,expiresAt:saved.rows[0].expires_at};
        }else if(method==='DELETE'){
          await client.query('DELETE FROM project_assistant_access WHERE project_id=$1',[projectId]);
          result={active:false};
        }else{
          const access=await client.query('SELECT expires_at FROM project_assistant_access WHERE project_id=$1 AND expires_at>now()',[projectId]);
          result={active:!!access.rows[0],expiresAt:access.rows[0]?.expires_at};
        }
      }else{
        const permission=await client.query(`SELECT 1 FROM project_assistant_access
          WHERE project_id=$1 AND token_hash=$2 AND expires_at>now()`,[projectId,hashToken(token,sessionSecret)]);
        if(!permission.rows[0])fail('assistant_access_denied',403);
        if(method==='GET'){
          result={projectId,stageMode:stageModeOf(row.payload),revision:Number(row.revision),tasks:planningRows(row.payload.tasks)};
        }else{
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
