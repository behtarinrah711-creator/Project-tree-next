import {createHash, timingSafeEqual} from 'node:crypto';

export function hashToken(token, secret){
  return createHash('sha256').update(`${secret}:${token}`).digest('hex');
}

export function bearerToken(request){
  const header = String(request.headers.authorization || '');
  const match = /^Bearer\s+(.+)$/i.exec(header);
  return match?.[1]?.trim() || null;
}

export function constantTimeEqual(left, right){
  const a = Buffer.from(String(left));
  const b = Buffer.from(String(right));
  return a.length === b.length && timingSafeEqual(a, b);
}

export async function authenticate(request, pool, secret){
  const token = bearerToken(request);
  if(!token) return null;
  const tokenHash = hashToken(token, secret);
  const result = await pool.query(
    `SELECT account_id FROM sessions
       WHERE token_hash = $1 AND expires_at > now()
       LIMIT 1`,
    [tokenHash],
  );
  return result.rows[0]?.account_id || null;
}

export function assistantProjectIdentity(request,projectId){
  const token=bearerToken(request);
  return /^saosa_assistant_[a-f0-9]{64}$/.test(token||'')
    ? {id:'project-assistant:'+projectId,token}
    : null;
}

export async function readAssistantProjectMembership(db,projectId,identity,secret){
  const result=await db.query(
    'SELECT permissions,contact_id FROM project_assistant_access WHERE project_id=$1 AND token_hash=$2 AND enabled AND expires_at>now()',
    [projectId,hashToken(identity.token,secret)]);
  return result.rows[0]?{
    assistantAccountId:identity.id,assistantContactId:result.rows[0].contact_id??null,membership_status:'active',permissions:{modules:result.rows[0].permissions||{}},
  }:null;
}
