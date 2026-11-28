import {readSaosaSession} from '../../cloud/saosaWorkspaceSync.js';

export function canManageFinancialSettings(projectId, windowRef=window){
  const access=windowRef.KarhaSaosaWorkspaceAccess?.[projectId];
  return (access?.isOwner===true||access?.role==='owner')&&!!readSaosaSession(windowRef);
}
export async function requestFinancialSettings(projectId, mutation, windowRef=window){
  const session=readSaosaSession(windowRef);
  if(!canManageFinancialSettings(projectId,windowRef)||!session)throw new Error('forbidden_project_financial_settings');
  const response=await windowRef.fetch('/api/v1/projects/'+encodeURIComponent(projectId)+'/financial-settings',{
    method:mutation?'POST':'GET',
    headers:{authorization:'Bearer '+session.token,'content-type':'application/json'},
    cache:'no-store',
    ...(mutation?{body:JSON.stringify(mutation)}:{}),
  });
  const result=await response.json();
  if(!response.ok)throw new Error(result.error||'financial_settings_failed');
  return result.data;
}
