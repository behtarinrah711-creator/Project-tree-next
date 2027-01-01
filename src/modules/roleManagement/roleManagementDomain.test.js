import test from 'node:test';
import assert from 'node:assert/strict';
import { ModuleRegistry } from '../../core/moduleRegistry.js';
import {
  ACCESS_LEVELS, MEMBER_STATUSES, PROJECT_ROLES, canDeleteWithAccess, canManageProjectRoles,
  createMember, ensureInvitationContact, isValidIranianMobile, normalizeMobile, permissionGroups, permissionModules,
} from './roleManagementDomain.js';

function registry(){
  const value=new ModuleRegistry();
  value.register({id:'dashboard',title:'خانه'});
  value.register({id:'planning',title:'برنامه'});
  value.register({id:'people',title:'مخاطبین'});
  value.register({id:'activities',title:'فعالیت‌ها'});
  value.register({id:'contracts',title:'قراردادها'});
  value.register({id:'role-management',title:'مدیریت نقش‌ها',assignablePermission:false});
  return value;
}

test('roles and access levels expose the complete product vocabulary',()=>{
  assert.deepEqual(PROJECT_ROLES.map(item=>item.label),['کارفرما','حسابدار','سرپرست کارگاه','مدیر کارگاه','رئیس کارگاه','انباردار','پیمانکار']);
  assert.deepEqual(ACCESS_LEVELS.map(item=>item.id),['none','view','edit','create','full']);
  assert.equal(canDeleteWithAccess('create'),false);
  assert.equal(canDeleteWithAccess('full'),true);
  assert.deepEqual(MEMBER_STATUSES.map(item=>item.id),['invited','active','inactive','deleted']);
});

test('permission list comes from registry and never delegates role management',()=>{
  assert.deepEqual(permissionModules(registry()).map(module=>module.id),[
    'dashboard',
    'planning:tree','planning:timeline','planning:costline',
    'execution:today','execution:shopping',
    'warehouse','warehouse:requests','warehouse:stock','warehouse:receipts',
    'warehouse:issues','warehouse:transfers','warehouse:loans','warehouse:counts',
    'reports:reports','reports:delay',
    'people','activities','contracts',
  ]);
  assert.deepEqual(permissionGroups(registry()).map(group=>[group.label,group.modules.map(module=>module.label)]),[
    ['خانه',['خانه']],
    ['برنامه',['درخت پروژه','نمودار گانت','برآورد هزینه']],
    ['اجرا',['کارها','خریدها']],
    ['انبار',['تب انبار','درخواست‌ها','موجودی','ورود','خروج','انتقال','امانات','انبارگردانی']],
    ['گزارش',['گزارش‌ها','دیرکردها']],
    ['تنظیمات',['مخاطبین','فعالیت‌ها','قراردادها']],
  ]);
});

test('only owner or local creator can manage roles',()=>{
  assert.equal(canManageProjectRoles({ownerUid:'owner'},{uid:'owner'}),true);
  assert.equal(canManageProjectRoles({ownerUid:'owner'},{uid:'other'}),false);
  assert.equal(canManageProjectRoles({creatorUid:'creator'},{uid:'creator'}),true);
  assert.equal(canManageProjectRoles({id:'local'},{uid:null}),true);
});

test('member creation accepts only the exact 09xxxxxxxxx mobile format',()=>{
  const member=createMember({mobile:'09123456789',permissions:{dashboard:'view'}},{registry:registry(),now:()=>10,random:()=>0.5});
  assert.equal(normalizeMobile('09123456789'),'09123456789');
  assert.equal(member.mobile,'09123456789');
  assert.equal(member.role,'member');
  assert.equal(member.status,'invited');
  assert.deepEqual(member.permissions,{
    dashboard:'view',
    'planning:tree':'none','planning:timeline':'none','planning:costline':'none',
    'execution:today':'none','execution:shopping':'none',
    warehouse:'none','warehouse:requests':'none','warehouse:stock':'none','warehouse:receipts':'none',
    'warehouse:issues':'none','warehouse:transfers':'none','warehouse:loans':'none','warehouse:counts':'none',
    'reports:reports':'none','reports:delay':'none',
    people:'none',activities:'none',contracts:'none',
  });
  assert.throws(()=>createMember({mobile:'123'},{registry:registry()}),/معتبر/);
  assert.equal(isValidIranianMobile('+989123456789'),false);
  assert.equal(isValidIranianMobile('9123456789'),false);
  assert.equal(isValidIranianMobile('۰۹۱۲۳۴۵۶۷۸۹'),false);
});

test('inviting a member creates one incomplete contact and reuses a real contact with the same mobile',()=>{
  const created=ensureInvitationContact({contacts:[]},'09123456789',{now:()=>10,random:()=>0.5});
  assert.equal(created.created,true);
  assert.equal(created.contacts[0].phone,'09123456789');
  assert.equal(created.contacts[0].pending,true);
  assert.equal(created.contacts[0].source,'member-invitation');

  const real={id:'contact-real',firstName:'علی',phones:['09123456789']};
  const reused=ensureInvitationContact({contacts:[real]},'09123456789');
  assert.equal(reused.created,false);
  assert.equal(reused.contactId,'contact-real');
  assert.deepEqual(reused.contacts,[real]);
});
