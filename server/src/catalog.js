import {randomUUID} from 'node:crypto';
import {acceptedMembership} from './acceptedMembership.js';
import {readJson,sendJson} from './http.js';
import {validProduct,productKey,productCode} from '../../src/domain/wbs/catalogProduct.js';

export function catalogRights(owner,permissions,modules){
  const level=k=>owner?'full':modules?modules[k]:permissions?.edit?'edit':permissions?.view?'view':'none';
  const levels=['project-settings','execution:shopping'].map(level);
  const write=v=>['full','create','edit'].includes(v);
  return {read:levels.some(v=>v==='view'||write(v)),add:levels.some(write),manage:write(levels[0])};
}

// Owner scope outlives projects. Keep full-size photos out of list and workspace responses.
export async function catalogRequest(pool,request,response,account,projectId,modulesFor,url){
  const send=(status,value)=>sendJson(response,status,value);
  const {rows:[membership]}=await pool.query(
    `SELECT p.owner_account_id, r.permissions FROM project_memberships m
      JOIN projects p ON p.id=m.project_id JOIN accounts a ON a.id=m.account_id
      JOIN project_roles r ON r.id=m.role_id AND r.project_id=m.project_id
      WHERE m.account_id=$1 AND m.project_id=$2 AND m.status='active'
      AND (p.owner_account_id=m.account_id OR (${acceptedMembership} AND EXISTS (
        SELECT 1 FROM jsonb_array_elements(COALESCE(p.payload->'projectMembers','[]'::jsonb)) listed
        WHERE listed->>'mobile'=a.phone AND listed->>'status'='active')))`,[account,projectId]);
  if(!membership)return send(403,{error:'access'});
  const {owner_account_id:owner,permissions}=membership;
  const isOwner=String(owner)===String(account)&&!permissions?.adminAccess;
  const rights=catalogRights(isOwner,permissions,modulesFor(permissions));
  const id=url.searchParams.get('id');
  if(!rights.read)return send(403,{error:'access'});
  if(request.method==='GET'){
    const result=await pool.query(
      `SELECT payload->'summary' AS summary, CASE WHEN scope=$2 THEN payload->'product' END AS product
       FROM app_snapshots WHERE account_id=$1 AND scope LIKE 'goods.%' AND ($2::text IS NULL OR scope=$2)
       ORDER BY updated_at DESC`,[owner,id?'goods.'+id:null]);
    if(id)return result.rows[0]?.product?send(200,result.rows[0].product):send(404,{error:'missing'});
    return send(200,result.rows.map(r=>r.summary).filter(Boolean));
  }
  if(request.method!=='POST'||!rights.add|| (id&&!rights.manage))return send(403,{error:'access'});
  const input=await readJson(request);
  if(!validProduct(input))return send(400,{error:'product'});
  const client=await pool.connect();
  try{
    await client.query('BEGIN');
    await client.query('SELECT id FROM accounts WHERE id=$1 FOR UPDATE',[owner]);
    const existing=await client.query("SELECT payload->'summary' AS item FROM app_snapshots WHERE account_id=$1 AND scope LIKE 'goods.%'",[owner]);
    const rows=existing.rows.map(r=>r.item).filter(Boolean);
    const old=id&&rows.find(r=>r.id===id);
    if(id&&(!old||(!isOwner&&old.origin!==projectId))){
      await client.query('ROLLBACK');return send(403,{error:'access'});
    }
    if((old&&old.version!==input.version)||rows.some(r=>r.id!==id&&productKey(r)===productKey(input))){
      await client.query('ROLLBACK');return send(409,{error:'duplicate_or_changed'});
    }
    const key=id||randomUUID();
    const summary={id:key,code:old?.code||productCode(key).slice(0,14),version:(old?.version||0)+1,
      origin:old?.origin||projectId};
    if(old?.legacyId)summary.legacyId=old.legacyId;
    if(!old && rights.manage && typeof input.legacyId==='string' && input.legacyId.length<=500)
      summary.legacyId=input.legacyId;
    if(rows.some(r=>r.id!==key&&r.code===summary.code))summary.code=productCode(key);
    for(const k of ['name','unit','category','brand','specification','aliases','factoryCode'])summary[k]=input[k].trim();
    summary.colors=input.colors.map(c=>({name:c.name.trim()}));
    summary.photo=typeof input.thumb==='string' && input.thumb.length<65000 &&
      /^data:image\/webp;base64,UklGR[A-Za-z0-9+/]+=*$/.test(input.thumb)?input.thumb:'';
    const product={...summary,photo:input.photo,colors:input.colors.map(c=>({name:c.name.trim(),photo:c.photo}))};
    await client.query(
      `INSERT INTO app_snapshots(account_id,scope,revision,payload,source) VALUES ($1,$2,1,$3::jsonb,'browser')
       ON CONFLICT(account_id,scope) DO UPDATE SET revision=app_snapshots.revision+1,payload=EXCLUDED.payload,updated_at=now()`,
      [owner,'goods.'+key,JSON.stringify({summary,product})]);
    await client.query('COMMIT');
    return send(200,summary);
  }catch(error){await client.query('ROLLBACK');throw error;}
  finally{client.release();}
}
