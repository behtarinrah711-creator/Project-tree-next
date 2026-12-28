import {authenticate,assistantProjectIdentity} from './auth.js';
import {readJson,sendJson} from './http.js';
import {routeFinance} from '../../src/domain/financeRouting.js';
export {routeFinance};

export function createFinanceReviewHandler({pool,sessionSecret}){
  return async(request,response,url)=>{
    const match=/^\/api\/v1\/projects\/([^/]+)\/contract-finance-review$/.exec(url.pathname);
    if(!match)return false;
    if(request.method!=='POST'){sendJson(response,405,{error:'method_not_allowed'});return true;}
    const projectId=decodeURIComponent(match[1]);
    const assistant=assistantProjectIdentity(request,projectId);
    const accountId=await authenticate(request,pool,sessionSecret);
    if(!accountId){sendJson(response,401,{error:'unauthorized'});return true;}
    const body=await readJson(request,1024);
    const client=await pool.connect();let committed=false;
    try{
      await client.query('BEGIN');
      const result=await client.query('SELECT owner_account_id,payload FROM projects WHERE id=$1 FOR UPDATE',[projectId]);
      const row=result.rows[0];
      if(!row){sendJson(response,404,{message:'پروژه پیدا نشد'});return true;}
      if(assistant || String(row.owner_account_id)!==String(accountId)){
        sendJson(response,403,{message:'فقط مالک پروژه می‌تواند این تنظیمات را تغییر دهد'});return true;
      }
      if(!['contracts','documents'].includes(body?.key)||typeof body.enabled!=='boolean'){
        sendJson(response,400,{message:'تنظیم نامعتبر است'});return true;
      }
      const project=routeFinance(row.payload);
      project.settings??={};
      const policy=project.settings.contractFinanceReview={...project.settings.contractFinanceReview,[body.key]:body.enabled};
      routeFinance(project);
      await client.query('UPDATE projects SET payload=$2::jsonb,revision=revision+1,updated_at=now() WHERE id=$1',[projectId,JSON.stringify(project)]);
      await client.query('COMMIT');committed=true;
      sendJson(response,200,{policy,contracts:project.contracts,contractAddenda:project.contractAddenda,contractStatusReports:project.contractStatusReports});
      return true;
    }finally{if(!committed)await client.query('ROLLBACK');client.release();}
  };
}
