import {visibleCatalog,recycle,checkDirectoryChange,blockedProduct} from '../../src/domain/wbs/catalogTrash.js';
import {simpleDirectory,withSteel,organizeSteel} from '../../src/domain/wbs/steelItems.js';
import {availableUnits,changeDirectory,directoryOf} from '../../src/domain/wbs/catalogDirectory.js';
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
  const modules=modulesFor(permissions);
  const rights=catalogRights(isOwner,permissions,modules);
  const canRemove=isOwner||modules?.['project-settings']==='full';
  const directoryOnly=url.searchParams.has('directory');
  const id=url.searchParams.get('id');
  if(!rights.read)return send(403,{error:'access'});
  if(request.method==='GET'){
    const result=await pool.query(
      `SELECT payload->'summary' AS summary,payload->'directory' AS directory, CASE WHEN scope=$2 THEN payload->'product' END AS product
       FROM app_snapshots WHERE account_id=$1 AND scope LIKE 'goods.%' AND NOT (payload ? 'archived') AND ($2::text IS NULL OR scope=$2 OR scope='goods.directory')
       ORDER BY updated_at DESC`,[owner,id?'goods.'+id:null]);
    const meta=result.rows.find(r=>r.directory)?.directory;
    if(id){
      const product=result.rows.find(r=>r.product)?.product;
      return product&&(!meta||!blockedProduct(meta,product))?send(200,product):send(404,{error:'missing'});
    }
    const products=result.rows.map(r=>r.summary).filter(Boolean);
    if(directoryOnly){
      const directory=simpleDirectory(directoryOf(result.rows.find(r=>r.directory)?.directory,products));
      return send(200,visibleCatalog(directory,withSteel(directory,products),canRemove));
    }
    return send(200,products.filter(p=>!meta||!blockedProduct(meta,p)));
  }
  if(request.method!=='POST'||!rights.add|| ((id||directoryOnly)&&!rights.manage))return send(403,{error:'access'});
  const input=await readJson(request);
  const archive=!!id&&!directoryOnly&&input?.archive===true;
  if((archive||input?.kind==='restore'||input?.remove||(input?.kind==='unit'&&input.previous))&&!canRemove)return send(403,{error:'access'});
  if(!directoryOnly&&!archive&&!validProduct(input))return send(400,{error:'product'});
  const client=await pool.connect();
  try{
    await client.query('BEGIN');
    await client.query('SELECT id FROM accounts WHERE id=$1 FOR UPDATE',[owner]);
    const existing=await client.query("SELECT payload->'summary' AS item,payload->'directory' AS directory FROM app_snapshots WHERE account_id=$1 AND scope LIKE 'goods.%' AND NOT (payload ? 'archived')",[owner]);
    const saved=existing.rows.map(r=>r.item).filter(Boolean);
    const stored=simpleDirectory(directoryOf(existing.rows.find(r=>r.directory)?.directory,saved));
    const rows=withSteel(stored,saved);
    if(directoryOnly||archive){
      let directory,changed=[];
      if(archive||input?.kind==='restore'||(input?.kind==='category'&&input.remove)){
        const action=archive?{kind:'product',id,itemVersion:input.version,version:input.directoryVersion}:input;
        directory=recycle(stored,rows,action,row=>isOwner||row.starter||row.origin===projectId);
        if(archive&&!rows.find(row=>row.id===id).starter){
          // Invalidate edits opened before the item was moved to the bin.
          await client.query(
            `UPDATE app_snapshots SET payload=jsonb_set(jsonb_set(payload,'{summary,version}',to_jsonb($3::int)),
              '{product,version}',to_jsonb($3::int)),revision=revision+1,updated_at=now()
              WHERE account_id=$1 AND scope=$2`,[owner,'goods.'+id,input.version+1]);
        }
      }else if(input?.remove===true&&input.kind==='legacy'){
        if(input.version!==stored.version||typeof input.previous!=='string'||!input.previous||input.previous.length>500){
          await client.query('ROLLBACK');return send(409,{error:'فهرست تغییر کرده است'});
        }
        directory={...stored,version:stored.version+1,retired:[...(stored.retired||[]),[projectId,input.previous]]};
      }else{
        checkDirectoryChange(stored,input);
        ({directory,changed}=changeDirectory(stored,rows,input));
      }
      if(!isOwner&&changed.some(row=>row.origin!==projectId)){
        await client.query('ROLLBACK');return send(403,{error:'access'});
      }
      for(const row of changed){
        const patch={brand:row.brand,category:row.category,version:row.version};
        await client.query(
          `UPDATE app_snapshots SET payload=jsonb_build_object(
            'product',(payload->'product') || $3::jsonb,
            'summary',(payload->'summary') || $3::jsonb),
            revision=revision+1,updated_at=now() WHERE account_id=$1 AND scope=$2`,
          [owner,'goods.'+row.id,JSON.stringify(patch)]);
      }
      await client.query(
        `INSERT INTO app_snapshots(account_id,scope,revision,payload,source)
         VALUES ($1,'goods.directory',1,$2::jsonb,'browser')
         ON CONFLICT(account_id,scope) DO UPDATE SET revision=app_snapshots.revision+1,
         payload=EXCLUDED.payload,updated_at=now()`,[owner,JSON.stringify({directory})]);
      await client.query('COMMIT');
      return send(200,{directory:visibleCatalog(directory,[],canRemove).directory});
    }
    if(input.directoryVersion!==undefined&&input.directoryVersion!==(stored?.version||0)){
      await client.query('ROLLBACK');return send(409,{error:'directory_changed'});
    }
    const old=id&&rows.find(r=>r.id===id);
    if((old&&blockedProduct(stored,old))||blockedProduct(stored,input)){
      await client.query('ROLLBACK');return send(409,{error:'archived'});
    }
    if(id&&(!old||(!isOwner&&!old.starter&&old.origin!==projectId))){
      await client.query('ROLLBACK');return send(403,{error:'access'});
    }
    if(old && input.unit!==old.unit){
      // A catalog is shared by the owner's projects, including archived purchase documents.
      const linked=await client.query(
        `SELECT 1 FROM projects WHERE owner_account_id=$1 AND
          (jsonb_path_exists(payload,'$.**.catalogId ? (@ == $key)',jsonb_build_object('key',$2::text))
           OR (id=$3 AND $4::text IS NOT NULL AND
             jsonb_path_exists(payload,'$.**.catalogId ? (@ == $key)',jsonb_build_object('key',$4::text))))
          LIMIT 1`,[owner,id,old.origin||projectId,old.legacyId||null]);
      if(linked.rowCount){
        await client.query('ROLLBACK');return send(422,{error:'unit_in_use'});
      }
    }
    if((input.category!==old?.category&&input.category.split('/').length>2)||
       (input.directoryVersion===undefined&&stored.version>0&&!old&&
         ((input.category&&!stored.categories.includes(input.category))||(input.brand&&!stored.brands.some(b=>b.name===input.brand))))||
       (input.unit!==old?.unit&&!availableUnits(stored).includes(input.unit))||
       (input.conversions||[]).some(c=>!availableUnits(stored).includes(c.unit))){
      await client.query('ROLLBACK');return send(400,{error:'unit_or_category'});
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
    for(const k of ['attributes','tags','conversions'])if(input[k])summary[k]=input[k];
    summary.colors=input.colors.map(c=>({name:c.name.trim(),factoryCode:c.factoryCode||''}));
    summary.photo=typeof input.thumb==='string' && input.thumb.length<65000 &&
      /^data:image\/webp;base64,UklGR[A-Za-z0-9+/]+=*$/.test(input.thumb)?input.thumb:'';
    summary.category=organizeSteel(summary,stored).category;
    const priorHistory=id?(await client.query(
      "SELECT payload->'product'->'nameHistory' AS history FROM app_snapshots WHERE account_id=$1 AND scope=$2",
      [owner,'goods.'+id])).rows[0]?.history:null;
    const nameHistory=Array.isArray(priorHistory)?priorHistory:[];
    if(old&&old.name!==summary.name)nameHistory.push({from:old.name,to:summary.name,at:Date.now()});
    const product={...summary,nameHistory,photo:input.photo,colors:input.colors.map((c,i)=>({...summary.colors[i],photo:c.photo}))};
    await client.query(
      `INSERT INTO app_snapshots(account_id,scope,revision,payload,source) VALUES ($1,$2,1,$3::jsonb,'browser')
       ON CONFLICT(account_id,scope) DO UPDATE SET revision=app_snapshots.revision+1,payload=EXCLUDED.payload,updated_at=now()`,
      [owner,'goods.'+key,JSON.stringify({summary,product})]);
    await client.query('COMMIT');
    return send(200,summary);
  }catch(error){
    await client.query('ROLLBACK');
    if([400,403,409].includes(error.statusCode))return send(error.statusCode,{error:error.message});
    throw error;
  }
  finally{client.release();}
}
