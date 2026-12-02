import {readSaosaSession} from '../../cloud/saosaWorkspaceSync.js';

export function renderProjectAssistant(projectId){
  const access=window.KarhaSaosaWorkspaceAccess?.[projectId];
  const session=readSaosaSession(window);
  if(!session || !(access?.isOwner===true || access?.role==='owner'))return null;

  const box=document.createElement('fieldset');
  box.className='project-stage-modes';
  const heading=document.createElement('legend');
  heading.textContent='دسترسی دستیار';
  heading.className='workspace-option-title';
  const status=document.createElement('p');
  status.setAttribute('role','status');
  const issue=document.createElement('button');
  const revoke=document.createElement('button');
  const copy=document.createElement('button');
  for(const button of [issue,revoke,copy])button.type='button';
  revoke.textContent='لغو دسترسی';
  copy.textContent='کپی کلید';
  const token=document.createElement('input');
  token.type='password';
  token.readOnly=true;
  token.autocomplete='off';
  token.setAttribute('aria-label','کلید دسترسی دستیار');
  token.hidden=copy.hidden=true;
  let active=false;
  copy.onclick=async()=>{
    try{
      await navigator.clipboard.writeText(token.value);
      status.textContent='کلید کپی شد. آن را در محل امن اتصال وارد کنید.';
    }catch{
      token.type='text';
      token.select();
      status.textContent='کلید را از کادر انتخاب‌شده کپی کنید.';
    }
  };
  async function request(method){
    issue.disabled=revoke.disabled=copy.disabled=true;
    token.value='';
    token.type='password';
    token.hidden=copy.hidden=true;
    try{
      const response=await fetch('/api/v1/projects/'+encodeURIComponent(projectId)+'/assistant/access',{
        method,headers:{authorization:'Bearer '+session.token},cache:'no-store',
      });
      if(!response.ok)throw new Error('assistant_access_failed');
      const result=await response.json();
      active=result.active;
      status.textContent=active
        ? 'دسترسی تا '+new Date(result.expiresAt).toLocaleString('fa-IR')+' فعال است.'
        : 'دسترسی دستیار غیرفعال است.';
      if(result.token){
        token.value=result.token;
        token.hidden=copy.hidden=false;
      }
    }catch{
      status.textContent='دریافت یا تغییر دسترسی دستیار انجام نشد.';
    }finally{
      issue.textContent=active?'صدور کلید جدید':'فعال‌سازی دستیار';
      issue.disabled=copy.disabled=false;
      revoke.disabled=!active;
    }
  }
  issue.onclick=()=>request('POST');
  revoke.onclick=()=>request('DELETE');
  box.append(heading,status,issue,revoke,token,copy);
  request('GET');
  return box;
}
