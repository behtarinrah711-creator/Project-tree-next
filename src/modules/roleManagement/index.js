import { projectRepository } from '../../data/projectRepository.js';
import { getSession } from '../../core/session.js';
import { appRouter } from '../../core/router.js';
import { markDirty, persist } from '../../sync/persistAdapter.js';
import {
  ACCESS_LEVELS, EDITABLE_MEMBER_STATUSES, MEMBER_STATUSES, canManageProjectRoles,
  createMember, ensureInvitationContact, isValidIranianMobile,
  normalizePermissions, permissionGroups, permissionModules,
} from './roleManagementDomain.js';
import { smsInvitationAdapter } from './smsInvitationAdapter.js';
import { readSaosaSession } from '../../cloud/saosaWorkspaceSync.js';
import { PLANNING_ACCESS_LEVELS } from './planningAccess.js';

export function createRoleManagementModule({
  repository=projectRepository,
  sessionProvider=getSession,
  router=appRouter,
  smsAdapter=smsInvitationAdapter,
  markProjectDirty=markDirty,
  persistProjects=persist,
  documentRef=globalThis.document,
}={}){
  let activeSheet=null;
  let routeCloseBound=false;
  const windowRef=documentRef?.defaultView || globalThis.window;

  function save(projectId, updater){
    const updated=repository.updateProject(projectId,current=>updater({...current,projectMembers:[...(current.projectMembers || [])]}));
    if(updated){ markProjectDirty(projectId);persistProjects(); }
    return updated;
  }

  function closeSheet(){ activeSheet?.remove?.();activeSheet=null; }

  function bindRouteClose(){
    if(routeCloseBound || !windowRef?.addEventListener)return;
    windowRef.addEventListener('karha:workspace-route-synced',event=>{
      if(!activeSheet)return;
      const {projectId,moduleId}=event.detail||{};
      if(activeSheet.dataset.projectId!==String(projectId) || activeSheet.dataset.moduleId!==moduleId)closeSheet();
    });
    routeCloseBound=true;
  }

  async function assistantRequest(projectId,method='GET',body){
    const session=readSaosaSession(windowRef);
    if(!session)throw new Error('assistant_session_required');
    const response=await windowRef.fetch('/api/v1/projects/'+encodeURIComponent(projectId)+'/assistant/access',{
      method,cache:'no-store',headers:{authorization:'Bearer '+session.token,'content-type':'application/json'},
      ...(body?{body:JSON.stringify(body)}:{}),
    });
    if(!response.ok)throw new Error('assistant_access_failed');
    return response.json();
  }

  function openMemberSheet(projectId, registry, existing=null, {admin=false,assistant=false}={}){
    closeSheet();
    bindRouteClose();
    const overlay=documentRef.createElement('div');overlay.className='role-sheet-backdrop';overlay.dataset.roleSheet='';
    overlay.dataset.projectId=String(projectId);
    overlay.dataset.moduleId=admin||assistant?'people':'role-management';
    const sheet=documentRef.createElement('section');sheet.className='role-sheet';sheet.setAttribute('role','dialog');sheet.setAttribute('aria-modal','true');sheet.setAttribute('aria-labelledby','roleSheetTitle');
    const form=documentRef.createElement('form');form.className='role-member-form';form.noValidate=true;
    form.innerHTML=`<header><button type="button" data-close aria-label="بستن">×</button><h2 id="roleSheetTitle">${assistant?'دسترسی دستیار':admin?'دسترسی ادمین':existing?'ویرایش عضو':'افزودن عضو'}</h2><button type="submit">${existing?'ذخیره':'دعوت'}</button></header>`;
    const fields=documentRef.createElement('div');fields.className='role-form-fields';
    const field=(label,name,type='text',required=false)=>{const wrap=documentRef.createElement('label');wrap.textContent=label;wrap.dataset.field=name;const input=documentRef.createElement('input');input.name=name;input.type=type;input.required=required;input.value=existing?.[name] || '';wrap.appendChild(input);fields.appendChild(wrap);return input;};
    const mobile=assistant?null:field('شماره موبایل','mobile','tel',true);if(mobile){mobile.inputMode='numeric';mobile.dir='ltr';mobile.placeholder='09123456789';mobile.readOnly=admin;}

    const popupField=(label,name,items,current)=>{
      const wrap=documentRef.createElement('label');wrap.className='role-popup-field';
      const caption=documentRef.createElement('span');caption.className='role-field-label';caption.textContent=label;wrap.appendChild(caption);
      const root=documentRef.createElement('div');root.className='role-custom-select';
      const input=documentRef.createElement('input');input.type='hidden';input.name=name;input.value=current;
      const trigger=documentRef.createElement('button');trigger.type='button';trigger.className='role-custom-select-trigger';
      const value=documentRef.createElement('span');value.textContent=items.find(item=>item.id===current)?.label || items[0]?.label || '';
      const arrow=documentRef.createElement('span');arrow.className='role-custom-select-arrow';arrow.textContent='⌄';
      trigger.append(value,arrow);
      const menu=documentRef.createElement('div');menu.className='role-custom-select-menu';menu.setAttribute('role','listbox');
      const closeMenu=()=>{menu.classList.remove('open');trigger.classList.remove('open');};
      items.forEach(item=>{
        const option=documentRef.createElement('button');option.type='button';option.className='role-custom-select-option';option.textContent=item.label;option.dataset.value=item.id;
        option.onclick=event=>{event.preventDefault();event.stopPropagation();input.value=item.id;value.textContent=item.label;closeMenu();};
        menu.appendChild(option);
      });
      trigger.onclick=event=>{event.preventDefault();event.stopPropagation();const opening=!menu.classList.contains('open');form.querySelectorAll('.role-custom-select-menu.open').forEach(open=>open.classList.remove('open'));form.querySelectorAll('.role-custom-select-trigger.open').forEach(open=>open.classList.remove('open'));if(opening){menu.classList.add('open');trigger.classList.add('open');}};
      root.append(input,trigger,menu);wrap.appendChild(root);fields.appendChild(wrap);
      return input;
    };

    let duration,token,rotate;
    if(assistant){
      duration=field('مدت اعتبار کلید (روز)','durationDays','number',true);
      duration.min='1';duration.max='365';duration.step='1';
      popupField('وضعیت','enabled',[{id:'yes',label:'فعال'},{id:'no',label:'غیرفعال'}],existing.active?'yes':'no');
      if(existing.active){
        rotate=documentRef.createElement('label');
        const checkbox=documentRef.createElement('input');
        checkbox.type='checkbox';checkbox.name='rotate';
        rotate.append(checkbox,'صدور کلید جدید');fields.appendChild(rotate);
      }
      const contacts=(repository.find(projectId)?.contacts||[]).filter(contact=>contact && !contact.trashed && contact.id!=null);
      const choices=[{id:'',label:'بدون مخاطب'},...contacts.map(contact=>({
        id:String(contact.id),
        label:[contact.firstName,contact.lastName].filter(Boolean).join(' ') || contact.name || String(contact.id),
      }))];
      if(existing.contactId && !choices.some(option=>option.id===existing.contactId))
        choices.push({id:existing.contactId,label:'مخاطب حذف شده'});
      popupField('مخاطب دستیار','assistantContactId',choices,existing.contactId??'');
      token=field('کلید دسترسی دستیار','assistantToken','text');
      token.readOnly=true;token.dir='ltr';token.parentElement.hidden=true;
      token.onclick=()=>token.select();
    }
    if(existing && !admin && !assistant && existing.status !== 'invited'){
      popupField('وضعیت','status',EDITABLE_MEMBER_STATUSES,existing.status === 'inactive' ? 'inactive' : 'active');
    }

    const permissionTitle=documentRef.createElement('h3');permissionTitle.textContent='دسترسی ماژول‌ها';fields.appendChild(permissionTitle);
    const permissions=normalizePermissions(existing?.permissions,registry);
    permissionGroups(registry).forEach(group=>{
      const groupTitle=documentRef.createElement('h4');groupTitle.className='role-permission-group-title';groupTitle.textContent=group.label;fields.appendChild(groupTitle);
      group.modules.filter(module=>admin || assistant || module.id!=='project-settings').forEach(module=>popupField(module.label,`permission:${module.id}`,module.accessProfile==='planning'?PLANNING_ACCESS_LEVELS:ACCESS_LEVELS,permissions[module.id]==='edit'&&module.accessProfile==='planning'?'create':permissions[module.id]));
    });
    const hint=documentRef.createElement('p');hint.className='role-form-hint';hint.textContent='حذف اطلاعات هر ماژول فقط با «دسترسی کامل» مجاز است. مدیریت نقش‌ها قابل واگذاری نیست.';fields.appendChild(hint);
    const error=documentRef.createElement('p');error.className='role-form-error';error.setAttribute('role','alert');fields.appendChild(error);
    form.appendChild(fields);sheet.appendChild(form);overlay.appendChild(sheet);documentRef.body.appendChild(overlay);activeSheet=overlay;
    const close=()=>closeSheet();form.querySelector('[data-close]').onclick=close;
    overlay.addEventListener('click',event=>{if(event.target===overlay)close();});
    form.addEventListener('click',event=>{if(!event.target.closest?.('.role-custom-select')){form.querySelectorAll('.role-custom-select-menu.open').forEach(open=>open.classList.remove('open'));form.querySelectorAll('.role-custom-select-trigger.open').forEach(open=>open.classList.remove('open'));}});
    const setInvalid=(input,message)=>{input.setAttribute('aria-invalid','true');input.closest('label')?.classList.add('role-field-invalid');error.className='role-form-error';error.textContent=message;input.focus?.();};
    const clearInvalid=()=>{form.querySelectorAll('[aria-invalid="true"]').forEach(input=>input.removeAttribute('aria-invalid'));form.querySelectorAll('.role-field-invalid').forEach(field=>field.classList.remove('role-field-invalid'));error.className='role-form-error';error.textContent='';};
    [mobile,duration].filter(Boolean).forEach(input=>input.addEventListener('input',()=>{input.removeAttribute('aria-invalid');input.closest('label')?.classList.remove('role-field-invalid');error.textContent='';}));
    form.addEventListener('submit',async event=>{
      event.preventDefault();
      clearInvalid();
      const data=new FormData(form);const mobileValue=String(data.get('mobile') || '');
      const permissionValues=Object.fromEntries(permissionModules(registry).map(module=>[module.id,data.get(`permission:${module.id}`) ?? permissions[module.id]]));
      if(assistant){
        if(!duration.reportValidity())return;
        const submit=form.querySelector('[type="submit"]');
        if(submit.disabled)return;
        submit.disabled=true;
        try{
          const updated=await assistantRequest(projectId,'PUT',{
            active:data.get('enabled')==='yes',durationDays:Number(duration.value),rotate:data.has('rotate'),
            permissions:normalizePermissions(permissionValues,registry),
            contactId:data.get('assistantContactId')||null,
          });
          if(!updated.token){close();return;}
          token.parentElement.hidden=false;
          token.value=updated.token;
          token.focus();token.select();
          if(rotate)rotate.hidden=true;
          submit.hidden=true;
        }catch{
          error.textContent='ذخیرهٔ دسترسی دستیار انجام نشد.';
        }finally{submit.disabled=false;}
        return;
      }
      if(admin){
        const submit=form.querySelector('[type="submit"]');
        if(submit.disabled)return;
        submit.disabled=true;
        try{
          const {access}=await smsAdapter.updateAdminAccess({projectId,permissions:normalizePermissions(permissionValues,registry)});
          windowRef.KarhaSaosaWorkspaceAccess={...windowRef.KarhaSaosaWorkspaceAccess,[projectId]:access};
          if(activeSheet===overlay)close();
          if(String(windowRef.KarhaRoute?.projectId)===String(projectId))router.sync?.();
        }catch{
          error.textContent='ذخیره دسترسی ادمین انجام نشد. دوباره تلاش کنید.';
          submit.disabled=false;
        }
        return;
      }
      if(!isValidIranianMobile(mobileValue)){setInvalid(mobile,'شماره موبایل را به‌صورت ۱۱ رقمی و با 09 وارد کنید.');return;}
      const project=repository.find(projectId);const session=sessionProvider();const saosaSession=readSaosaSession(windowRef);const ownerPhone=String(saosaSession?.phone || session?.phoneNumber || session?.phone || '').trim();
      if(!existing && ownerPhone===mobileValue){setInvalid(mobile,'این کاربر مالک پروژه است.');return;}
      const duplicate=(project?.projectMembers || []).find(item=>item.id!==existing?.id && item.mobile===mobileValue);
      if(duplicate){
        const message=duplicate.status==='invited'?'این کاربر قبلاً دعوت شده است.':duplicate.status==='active'?'این کاربر قبلاً عضو پروژه شده است.':'این کاربر قبلاً به پروژه اضافه شده و در حال حاضر غیرفعال است.';
        if(duplicate.status==='invited') windowRef?.KarhaToast?.show?.(message);
        else setInvalid(mobile,message);
        return;
      }
      const values={mobile:mobileValue,permissions:permissionValues};
      let member;
      if(existing){
        const status=existing.status === 'invited' ? 'invited' : (data.get('status') || existing.status);
        member={...existing,...values,status,permissions:normalizePermissions(permissionValues,registry)};
      }else member=createMember(values,{registry});
      if(!existing && smsAdapter.configured){
        const submit=form.querySelector('[type="submit"]');submit.disabled=true;
        try{const invitation=await smsAdapter.sendInvitation({projectId,projectName:project?.name || project?.title || 'پروژه',member});member={...member,permissions:normalizePermissions(invitation.permissions || member.permissions,registry),invitationId:invitation.id || invitation.invitationId || null,invitationExpiresAt:invitation.expiresAt || null,smsSent:!!invitation.smsSent,emailSent:!!invitation.emailSent};if(invitation.alreadyInvited)windowRef?.KarhaToast?.show?.('این کاربر قبلاً دعوت شده است.');}
        catch(sendError){submit.disabled=false;const messages={project_owner:'این کاربر مالک پروژه است.',already_member:'این کاربر قبلاً عضو پروژه شده است.',inactive_member:'این کاربر قبلاً به پروژه اضافه شده و در حال حاضر غیرفعال است.',already_invited:'این کاربر قبلاً دعوت شده است.',invalid_phone:'شماره موبایل را به‌صورت ۱۱ رقمی و با 09 وارد کنید.'};setInvalid(mobile,messages[sendError.code] || 'ثبت دعوت‌نامه انجام نشد. دوباره تلاش کنید.');return;}
      }
      if(existing && smsAdapter.configured){
        const submit=form.querySelector('[type="submit"]');submit.disabled=true;
        try{
          const updated=await smsAdapter.updateMember({projectId,member});
          member={...member,...updated.member,permissions:normalizePermissions(updated.member?.permissions || member.permissions,registry)};
        }catch(updateError){
          submit.disabled=false;error.className='role-form-error';error.textContent='ذخیره دسترسی عضو انجام نشد. دوباره تلاش کنید.';return;
        }
      }
      save(projectId,project=>{
        if(existing) return {...project,projectMembers:project.projectMembers.map(item=>item.id===existing.id?member:item)};
        const contact=ensureInvitationContact(project,member.mobile);
        member={...member,contactId:contact.contactId};
        return {...project,contacts:contact.contacts,projectMembers:[...project.projectMembers,member]};
      });
      close();render(projectId,registry);
    });
    if(!admin)mobile.focus?.();
  }

  function replaceMember(projectId,member){
    save(projectId,project=>({...project,projectMembers:project.projectMembers.map(item=>item.id===member.id?member:item)}));
  }

  function removeMember(projectId,member){
    save(projectId,project=>({...project,projectMembers:project.projectMembers.filter(item=>item.mobile!==member.mobile)}));
  }

  async function runMemberAction(projectId,registry,member,action,button){
    const project=repository.find(projectId);
    button.disabled=true;
    try{
      if(action==='resend'){
        await smsAdapter.resendInvitation({projectId,invitationId:member.invitationId});
        windowRef?.KarhaToast?.show?.('دعوت‌نامه مجدداً ارسال شد.');
      }else if(action==='cancel'){
        if(!windowRef?.confirm?.('آیا از حذف این دعوت‌نامه مطمئن هستید؟')) return;
        await smsAdapter.cancelInvitation({projectId,invitationId:member.invitationId,mobile:member.mobile});
        removeMember(projectId,member);
        windowRef?.KarhaToast?.show?.('دعوت‌نامه حذف شد.');
      }else if(action==='delete'){
        if(!windowRef?.confirm?.('آیا از حذف این عضو از پروژه مطمئن هستید؟')) return;
        await smsAdapter.deleteMember({projectId,mobile:member.mobile});
        replaceMember(projectId,{...member,status:'deleted',invitationId:null,invitationExpiresAt:null});
      }else if(action==='activate' || action==='deactivate'){
        const status=action==='activate'?'active':'inactive';
        const updated=await smsAdapter.updateMember({projectId,member:{...member,status}});
        replaceMember(projectId,{...member,...updated.member,status});
      }else if(action==='invite'){
        const invitation=await smsAdapter.sendInvitation({projectId,projectName:project?.name || project?.title || 'پروژه',member});
        replaceMember(projectId,{...member,status:'invited',invitationId:invitation.id || invitation.invitationId || null,invitationExpiresAt:invitation.expiresAt || null});
      }
      render(projectId,registry);
    }catch(error){
      const messages={invitation_recently_sent:'دعوت‌نامه قبلی ارسال شده است؛ چند دقیقه دیگر دوباره تلاش کنید.',already_invited:'این کاربر قبلاً دعوت شده است.'};
      windowRef?.KarhaToast?.show?.(messages[error.code] || 'انجام عملیات ممکن نشد. دوباره تلاش کنید.');
    }finally{button.disabled=false;}
  }

  function memberActions(member){
    if(member.status==='invited') return [['resend','ارسال مجدد دعوت‌نامه'],['cancel','حذف دعوت‌نامه']];
    if(member.status==='active') return [['deactivate','غیرفعال‌سازی'],['delete','حذف']];
    if(member.status==='inactive') return [['activate','فعال‌سازی'],['delete','حذف']];
    if(member.status==='deleted') return [['invite','ارسال دعوت‌نامه']];
    return [];
  }

  function render(projectId,registry){
    const body=documentRef.getElementById('roleManagementPageBody');if(!body)return;
    body.replaceChildren();const project=repository.find(projectId);
    if(!canManageProjectRoles(project,sessionProvider())){
      const denied=documentRef.createElement('div');denied.className='role-access-denied';denied.textContent='مدیریت نقش‌ها فقط برای مالک یا سازنده پروژه در دسترس است.';body.appendChild(denied);return;
    }
    const members=project.projectMembers || [];
    if(!members.length){const empty=documentRef.createElement('div');empty.className='role-empty';empty.textContent='هنوز عضوی به پروژه دعوت نشده است.';body.appendChild(empty);}
    const statusMap=new Map(MEMBER_STATUSES.map(item=>[item.id,item.label]));
    members.forEach(member=>{
      const item=documentRef.createElement('section');item.className='role-member-item';
      const row=documentRef.createElement('button');row.type='button';row.className='role-member-row';
      const contact=(project.contacts || []).find(contactItem=>contactItem.id===member.contactId || (contactItem.phones || [contactItem.phone]).includes(member.mobile));
      const name=[contact?.firstName,contact?.lastName].filter(Boolean).join(' ') || member.mobile;
      row.innerHTML=`<span class="role-member-main"><strong></strong><small></small></span><span class="role-status"></span><span class="workspace-option-arrow"><svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m15 6-6 6 6 6"/></svg></span>`;
      row.querySelector('strong').textContent=name;row.querySelector('small').textContent=member.mobile;row.querySelector('.role-status').textContent=statusMap.get(member.status) || member.status;
      row.onclick=()=>openMemberSheet(projectId,registry,member);
      const actions=documentRef.createElement('div');actions.className='role-member-actions';
      memberActions(member).forEach(([action,label])=>{const button=documentRef.createElement('button');button.type='button';button.dataset.action=action;button.textContent=label;if(['delete','cancel'].includes(action))button.classList.add('is-danger');button.onclick=()=>runMemberAction(projectId,registry,member,action,button);actions.appendChild(button);});
      item.append(row,actions);body.appendChild(item);
    });
  }

  return {
    id:'role-management',title:'مدیریت نقش‌ها',assignablePermission:false,
    mount({projectId,registry}={}){
      const project=repository.find(projectId);
      if(!canManageProjectRoles(project,sessionProvider())){router.navigate(projectId,'people',{replace:true});return {projectId,moduleId:'people',denied:true};}
      const back=documentRef.getElementById('closeRoleManagementPage');if(back)back.onclick=()=>windowRef?.KarhaBrowserHistory?.back?.();
      const add=documentRef.getElementById('addProjectMember');if(add)add.onclick=()=>openMemberSheet(projectId,registry);
      render(projectId,registry);return {projectId,moduleId:'role-management'};
    },
    async openAssistantAccess(projectId,registry){
      const access=windowRef?.KarhaSaosaWorkspaceAccess?.[projectId];
      if(!(access?.isOwner || access?.role==='owner'))return false;
      const route=windowRef.location?.hash;
      try{
        const existing=await assistantRequest(projectId);
        if(windowRef.location?.hash!==route)return false;
        openMemberSheet(projectId,registry,existing,{assistant:true});
        return true;
      }catch{
        windowRef?.KarhaToast?.show?.('دریافت دسترسی دستیار انجام نشد.');
        return false;
      }
    },
    openAdminAccess(projectId,registry){
      const access=windowRef?.KarhaSaosaWorkspaceAccess?.[projectId];
      if(!smsAdapter.configured || !(access?.role==='owner' || access?.isOwner))return false;
      const session=readSaosaSession(windowRef);
      if(!session)return false;
      const permissions=(access.isOwner && access.permissions?.modules) ||
        Object.fromEntries(permissionModules(registry).map(module=>[module.id,'full']));
      openMemberSheet(projectId,registry,{mobile:session.phone,permissions},{admin:true});
      return true;
    },
    render,
    closeSheet,
  };
}

export default createRoleManagementModule();
