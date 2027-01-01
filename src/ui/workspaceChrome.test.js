import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { installWorkspaceChrome } from './workspaceChrome.js';
import { getProjectRouteSurface, installProjectRouteSurfaceSync } from '../core/projectRouteSurface.js';

function element(id, initial=[]){
  const classes=new Set(initial);
  return {
    id, hidden:false, textContent:'', attrs:{}, onclick:null, childNodes:[],
    classList:{
      add:value=>classes.add(value), remove:value=>classes.delete(value), contains:value=>classes.has(value),
      toggle(value,force){if(force)classes.add(value);else classes.delete(value);},
    },
    setAttribute(name,value){this.attrs[name]=value;},
    getBoundingClientRect(){return {height:id==='topbar'?50:20};},
    replaceChildren(...children){this.childNodes=children;this.cleared=true;},
    remove(){this.parentNode?.removeChild?.(this);},
    querySelector(selector){return selector==='.app-title-main'?this.main:null;},
  };
}

function harness({hash='',warehouse=false}={}){
  const ids=new Map();
  const make=(id,classes=[])=>{const value=element(id,classes);ids.set(id,value);return value;};
  const footers=['Home','Planning','Execution',...(warehouse?['Warehouse']:[]),'Reports','Financial'].map(key=>make(`bottom${key}Btn`,['bottom-nav-item']));
  const pages=['warehousePage','projectsPage','profilePage','reportsPage','accountingPage','settingsPage','contractsPage','content'];
  pages.forEach(id=>make(id,['hidden']));
  const topbar=make('topbar');
  const title=make('topbarTitle'); title.main=element('main');
  ['topbarProjectName','tabbar','bottomNav','workspaceProjectContext','workspaceProjectName','workspaceContextBack',
    'workspaceContextAction','projectSettingsTrigger','projectRefreshTrigger','drawerOverlay','closeReportsPage','closeAccountingPage','closeSettingsPage'].forEach(id=>make(id));
  ids.get('drawerOverlay').classList.add('hidden');
  const bottomNav=ids.get('bottomNav');
  bottomNav.childNodes.push(...footers);
  footers.forEach(item=>{item.parentNode=bottomNav;});
  bottomNav.insertBefore=function(child,before){
    const current=this.childNodes.indexOf(child);if(current>=0)this.childNodes.splice(current,1);
    const index=before?this.childNodes.indexOf(before):-1;
    this.childNodes.splice(index>=0?index:this.childNodes.length,0,child);child.parentNode=this;
  };
  bottomNav.removeChild=function(child){const index=this.childNodes.indexOf(child);if(index>=0)this.childNodes.splice(index,1);child.parentNode=null;};
  const events=new Map();
  const body=element('body');
  body.childNodes.push(ids.get('bottomNav'));
  body.insertBefore=function(child,before){
    const current=this.childNodes.indexOf(child);if(current>=0)this.childNodes.splice(current,1);
    const index=before?this.childNodes.indexOf(before):-1;
    this.childNodes.splice(index>=0?index:this.childNodes.length,0,child);child.parentNode=this;
  };
  body.removeChild=function(child){const index=this.childNodes.indexOf(child);if(index>=0)this.childNodes.splice(index,1);child.parentNode=null;};
  ids.get('bottomNav').parentNode=body;
  body.childNodes.push(ids.get('projectSettingsTrigger'));
  ids.get('projectSettingsTrigger').parentNode=body;
  body.childNodes.push(ids.get('projectRefreshTrigger'));
  ids.get('projectRefreshTrigger').parentNode=body;
  const documentRef={
    body,
    documentElement:{style:{setProperty(name,value){this[name]=value;}}},
    getElementById:id=>ids.get(id)||null,
    querySelector(selector){return selector==='.bottom-nav-item.active'?footers.find(x=>x.classList.contains('active'))||null:null;},
    querySelectorAll(selector){return selector==='.bottom-nav-item'?footers:[];},
  };
  const windowRef={document:documentRef,location:{hash},KarhaRoute:{projectId:'A',moduleId:'dashboard'},setTimeout:fn=>fn(),addEventListener(type,fn){events.set(type,fn);}};
  windowRef.KarhaProjectWorkspaceControls={element:ids.get('projectSettingsTrigger'),setMounted(mounted){
    for(const id of ['projectSettingsTrigger','projectRefreshTrigger']){
      const trigger=ids.get(id);
      if(mounted){if(!trigger.parentNode)body.insertBefore(trigger,null);}else trigger.remove();
    }
  },setRefreshMounted(mounted){
    const trigger=ids.get('projectRefreshTrigger');
    if(mounted){if(!trigger.parentNode)body.insertBefore(trigger,null);}else trigger.remove();
  },isMounted:()=>!!ids.get('projectSettingsTrigger').parentNode};
  const calls=[];
  let state={workspaceSubpage:null,menuRootMode:null,project:{id:'A',name:'Alpha'}};
  const chrome=installWorkspaceChrome({
    windowRef,documentRef,getPresentationState:()=>state,
    navigateFooter:moduleId=>calls.push(['navigate',moduleId]),
    pushWorkspaceHistory:value=>calls.push(['history',value]),
    goHomeProjects:()=>calls.push(['home']),
    renderDrawerProjectList:()=>calls.push(['drawer']),
    clearWorkspaceSubpage:()=>{state={...state,workspaceSubpage:null};},
  });
  return {ids,footers,events,calls,chrome,windowRef,documentRef,body,get state(){return state;},set state(value){state=value;}};
}

test('child workspace pages start at the topbar while the parent context keeps its measured height',async()=>{
  const h=harness();
  h.state={...h.state,workspaceSubpage:'contract-addenda'};
  h.chrome.setBottomNavActive('Reports');
  const style=h.documentRef.documentElement.style;
  assert.equal(style['--workspace-topbar-height'],'50px');
  assert.equal(style['--workspace-page-top'],'70px');
  const css=await readFile(new URL('../styles/workspace/workspace.css',import.meta.url),'utf8');
  assert.match(css,/\.workspace-page--own-section-bar\{top:var\(--workspace-topbar-height/);
  assert.match(css,/body:has\(> \.workspace-page--own-section-bar:not\(\.hidden\)\) #workspaceProjectContext\{visibility:hidden;\}/);
});

test('route presentation preserves mounted dashboard content while switching page shells',()=>{
  const h=harness();
  assert.equal(installProjectRouteSurfaceSync({windowRef:h.windowRef,documentRef:h.documentRef}),true);
  const syncRoute=moduleId=>h.events.get('karha:workspace-route-synced')({detail:{projectId:'A',moduleId}});
  const content=h.ids.get('content');
  const mountedDashboard={textContent:'sentinel task for project A'};
  content.replaceChildren(mountedDashboard);
  content.cleared=false;

  syncRoute('dashboard');
  assert.deepEqual(content.childNodes,[mountedDashboard]);
  assert.equal(content.cleared,false);
  assert.equal(h.ids.get('bottomHomeBtn').classList.contains('active'),true);
  assert.equal(h.ids.get('topbarTitle').main.textContent,'Alpha');

  syncRoute('reports');
  assert.equal(h.ids.get('reportsPage').classList.contains('hidden'),false);
  syncRoute('people');
  assert.equal(h.ids.get('reportsPage').classList.contains('hidden'),true);
  assert.equal(h.ids.get('settingsPage').classList.contains('hidden'),false);

  const remountedDashboard={textContent:'sentinel task for project A after returning'};
  content.replaceChildren(remountedDashboard);
  content.cleared=false;
  syncRoute('dashboard');
  assert.deepEqual(content.childNodes,[remountedDashboard]);
  assert.equal(content.cleared,false);
  assert.equal(h.ids.get('settingsPage').classList.contains('hidden'),true);
  assert.equal(h.ids.get('bottomHomeBtn').classList.contains('active'),true);
});

test('footer binding delegates navigation and routed surfaces own active state and visibility',()=>{
  const h=harness();
  h.ids.get('bottomReportsBtn').onclick();
  assert.deepEqual(h.calls,[['navigate','reports']]);
  h.chrome.applyRoute('reports',getProjectRouteSurface('reports'));
  assert.equal(h.ids.get('bottomReportsBtn').classList.contains('active'),true);
  assert.equal(h.ids.get('reportsPage').classList.contains('hidden'),false);
  assert.equal(h.ids.get('accountingPage').classList.contains('hidden'),true);
  h.chrome.applyRoute('accounting',getProjectRouteSurface('accounting'));
  assert.equal(h.ids.get('bottomFinancialBtn').classList.contains('active'),true);
  h.chrome.applyRoute('people',getProjectRouteSurface('people'));
  assert.equal(h.ids.get('settingsPage').classList.contains('hidden'),false);
  assert.equal(h.ids.get('projectSettingsTrigger').classList.contains('active'),true);
  h.chrome.applyRoute('dashboard',getProjectRouteSurface('dashboard'));
  assert.equal(h.ids.get('bottomHomeBtn').classList.contains('active'),true);
  assert.equal(h.ids.get('settingsPage').classList.contains('hidden'),true);
  assert.equal(h.ids.get('projectSettingsTrigger').classList.contains('active'),false);
});

test('Home visibility follows the active project and restores when permission is granted',async()=>{
  const h=harness();
  const home=h.ids.get('bottomHomeBtn');
  const modules={dashboard:'none','planning:tree':'view'};
  h.windowRef.KarhaSaosaWorkspaceAccess={
    A:{role:'invite',permissions:{modules}},
    B:{role:'owner',permissions:{modules:{dashboard:'none'}}},
  };
  h.chrome.setBottomNavActive('Planning');
  assert.equal(home.hidden,true);
  assert.ok(h.footers.slice(1).every(tab=>!tab.hidden && tab.parentNode===h.ids.get('bottomNav')));

  h.windowRef.KarhaRoute={moduleId:'notifications'};
  h.chrome.updateWorkspaceContextBar();
  assert.equal(home.hidden,true);

  modules.dashboard='view';
  h.chrome.updateWorkspaceContextBar();
  assert.equal(home.hidden,false);

  modules.dashboard='none';
  h.windowRef.KarhaRoute={projectId:'B',moduleId:'dashboard'};
  h.state={...h.state,project:{id:'B',name:'Beta'}};
  h.chrome.setBottomNavActive('Home');
  assert.equal(home.hidden,false);

  h.windowRef.KarhaSaosaWorkspaceAccess.B.permissions.adminAccess=true;
  h.chrome.updateWorkspaceContextBar();
  assert.equal(home.hidden,true);

  const css=await readFile(new URL('../styles/workspace/chrome.css',import.meta.url),'utf8');
  assert.match(css,/grid-auto-flow:column;grid-auto-columns:minmax\(0,1fr\)/);
  assert.match(css,/\.bottom-nav-item\[hidden\]\{display:none;\}/);
});

test('planning footer item is removed from DOM only when all planning modules are denied',()=>{
  const h=harness();
  h.windowRef.KarhaSaosaWorkspaceAccess={A:{role:'invite',permissions:{modules:{
    'planning:tree':'none','planning:timeline':'none','planning:costline':'none',
  }}}};
  h.chrome.updateWorkspaceContextBar();
  assert.equal(h.ids.get('bottomPlanningBtn').parentNode,null);

  h.windowRef.KarhaSaosaWorkspaceAccess.A.permissions.modules['planning:timeline']='view';
  h.chrome.updateWorkspaceContextBar();
  assert.equal(h.ids.get('bottomPlanningBtn').parentNode,h.ids.get('bottomNav'));
});

test('drawer event opens chrome and refreshes drawer/context presentation',()=>{
  const h=harness();
  h.chrome.setBottomNavActive('Reports');
  h.events.get('karha:drawer-open')();
  assert.equal(h.ids.get('drawerOverlay').classList.contains('hidden'),false);
  assert.ok(h.calls.some(call=>call[0]==='drawer'));
  assert.equal(h.ids.get('topbarTitle').main.textContent,'Alpha');
  assert.equal(h.ids.get('topbarProjectName').textContent,'');
  h.chrome.closeDrawer();
  assert.equal(h.ids.get('drawerOverlay').classList.contains('hidden'),true);
});

test('header stays empty until the route project matches the resolved context',()=>{
  const h=harness();
  h.windowRef.KarhaRoute={projectId:null,moduleId:null};
  h.chrome.updateWorkspaceContextBar();
  assert.equal(h.ids.get('topbarTitle').main.textContent,'');
  assert.equal(h.ids.get('topbarTitle').classList.contains('has-active-project'),false);
  assert.equal(h.ids.get('projectSettingsTrigger').parentNode,null);

  h.windowRef.KarhaRoute={projectId:'B',moduleId:'dashboard'};
  h.chrome.updateWorkspaceContextBar();
  assert.equal(h.ids.get('topbarTitle').main.textContent,'');

  h.windowRef.KarhaRoute={projectId:'A',moduleId:'dashboard'};
  h.chrome.updateWorkspaceContextBar();
  assert.equal(h.ids.get('topbarTitle').main.textContent,'Alpha');
  assert.equal(h.ids.get('topbarTitle').classList.contains('has-active-project'),true);
  assert.equal(h.ids.get('projectSettingsTrigger').parentNode,h.body);
});

test('global menu destinations keep one header and do not mount the project footer',()=>{
  const h=harness();
  h.windowRef.KarhaRoute={moduleId:'notebook'};
  h.chrome.openDrawer();
  assert.equal(h.ids.get('topbarTitle').main.textContent,'دفترچه یادداشت');
  assert.equal(h.body.classList.contains('global-surface'),true);
  assert.equal(h.ids.get('bottomNav').parentNode,null);
  assert.equal(h.ids.get('topbar').classList.contains('workspace-context'),false);
  assert.equal(h.ids.get('topbarTitle').classList.contains('global-menu-context'),true);
  assert.equal(h.ids.get('projectSettingsTrigger').parentNode,null);
  assert.equal(h.ids.get('projectRefreshTrigger').parentNode,h.body);
  assert.equal(h.ids.get('projectRefreshTrigger').hidden,false);

  // The just-clicked menu item must supersede a route value that has not synced yet.
  h.state={...h.state,menuRootMode:'profile'};
  h.chrome.setBottomNavActive('Home');
  assert.equal(h.ids.get('topbarTitle').main.textContent,'ثبت مشخصات');
  assert.equal(h.body.classList.contains('global-surface'),true);

  h.state={...h.state,menuRootMode:'projects'};
  h.chrome.setBottomNavActive('Home');
  assert.equal(h.ids.get('topbarTitle').main.textContent,'مدیریت پروژه‌ها');
  assert.equal(h.ids.get('projectSettingsTrigger').parentNode,null);
  assert.equal(h.ids.get('projectRefreshTrigger').parentNode,null);

  h.state={...h.state,menuRootMode:null};
  h.windowRef.KarhaRoute={projectId:'A',moduleId:'dashboard'};
  h.chrome.applyRoute('dashboard',getProjectRouteSurface('dashboard'));
  assert.equal(h.body.classList.contains('global-surface'),false);
  assert.equal(h.ids.get('bottomNav').parentNode,h.body);
  assert.equal(h.ids.get('topbarTitle').classList.contains('global-menu-context'),false);
  assert.equal(h.ids.get('projectSettingsTrigger').parentNode,h.body);
});

test('global route gets its final compact header during chrome installation',()=>{
  const h=harness({hash:'#/notebook'});
  assert.equal(h.ids.get('topbarTitle').main.textContent,'دفترچه یادداشت');
  assert.equal(h.ids.get('topbarTitle').classList.contains('global-menu-context'),true);
  assert.equal(h.ids.get('bottomNav').parentNode,null);
});

test('project switches and repeated route application never leave stale footer or context',()=>{
  const h=harness();
  h.chrome.applyRoute('reports',getProjectRouteSurface('reports'));
  assert.equal(h.ids.get('topbarTitle').main.textContent,'Alpha');
  assert.equal(h.ids.get('workspaceProjectName').textContent,'گزارش');
  assert.equal(h.ids.get('workspaceProjectContext').hidden,true);
  h.state={...h.state,project:{id:'B',name:'Beta'}};
  h.windowRef.KarhaRoute={projectId:'B',moduleId:'people'};
  h.chrome.applyRoute('people',getProjectRouteSurface('people'));
  assert.equal(h.ids.get('topbarTitle').main.textContent,'Beta');
  assert.equal(h.ids.get('topbarProjectName').textContent,'');
  assert.equal(h.ids.get('bottomReportsBtn').classList.contains('active'),false);
  assert.equal(h.footers.some(item=>item.classList.contains('active')),false);
  h.chrome.applyRoute('reports',getProjectRouteSurface('reports'));
  assert.equal(h.ids.get('topbarTitle').main.textContent,'Beta');
  assert.equal(h.ids.get('bottomReportsBtn').classList.contains('active'),true);
});

test('route-sync events refresh drawer and context presentation for Back/Forward routes',()=>{
  const h=harness();
  // The Router adapter is intentionally installed against the same window-like
  // event target used by Workspace Chrome.
  const listeners=new Map();
  const windowRef={
    document:h.ids,
    KarhaWorkspaceChrome:h.chrome,
    addEventListener(type,listener){listeners.set(type,listener);},
  };
  assert.equal(installProjectRouteSurfaceSync({windowRef,documentRef:{}}),true);
  const before=h.calls.filter(call=>call[0]==='drawer').length;
  listeners.get('karha:workspace-route-synced')({detail:{projectId:'B',moduleId:'reports'}});
  assert.equal(h.ids.get('bottomReportsBtn').classList.contains('active'),true);
  assert.equal(h.calls.filter(call=>call[0]==='drawer').length,before+1);
});

test('legacy retains only thin chrome delegates and keeps contract back policy callback',async()=>{
  const source=await readFile(new URL('./workspacePresentationRuntime.js',import.meta.url),'utf8');
  assert.doesNotMatch(source,/function updateWorkspaceContextBar\(\)\{\s*const context/);
  assert.doesNotMatch(source,/getElementById\('bottomProjectsBtn'\)\.onclick/);
  assert.doesNotMatch(source,/addEventListener\('karha:drawer-open'/);
  assert.match(source,/function updateWorkspaceContextBar\(\)\{ return window\.KarhaWorkspaceChrome/);
  assert.match(source,/function isSaosaWorkspaceHost\(\)/);
  assert.match(source,/const isLoggedOut = isSaosaWorkspaceHost\(\) && \(/);
  assert.match(source,/signinButton\?\.dataset\?\.authAction === 'signin'/);
  assert.match(source,/if\(isLoggedOut\)\{/);
  assert.doesNotMatch(source,/setActiveTab\(null\);\s*content\.innerHTML = '';\s*return;/);
  assert.match(source,/function renderWorkspaceLoginPrompt\(content\)/);
  assert.doesNotMatch(source,/برای ورود به Workspace/);
  assert.match(source,/if\(workspaceSubpage === 'contractForm'\)\{ requestCloseContractForm\(\); return; \}/);
});

test('warehouse tab, requests header and return follow independent project access',()=>{
  const h=harness({warehouse:true});
  const modules={warehouse:'none','execution:shopping':'full'};
  h.windowRef.KarhaSaosaWorkspaceAccess={A:{role:'member',permissions:{modules}}};
  const calls=[];
  h.windowRef.KarhaApp={projectWorkspace:{selectProject:(id,options)=>calls.push([id,options.moduleId])}};
  const tab=h.ids.get('bottomWarehouseBtn');
  h.chrome.updateWorkspaceContextBar();
  assert.equal(tab.hidden,true);
  tab.onclick();
  assert.deepEqual(calls,[]);
  modules.warehouse='view';
  modules['warehouse:requests']='full';
  h.chrome.updateWorkspaceContextBar();
  assert.equal(tab.hidden,true);
  h.state.project.settings={warehouse:{enabled:true,managerId:'c'}};
  modules['execution:shopping']='none';
  h.chrome.updateWorkspaceContextBar();
  assert.equal(tab.hidden,false);
  assert.equal(h.ids.get('bottomExecutionBtn').hidden,true);
  tab.onclick();
  assert.deepEqual(calls,[['A','warehouse']]);
  h.windowRef.KarhaRoute.moduleId='warehouse-requests';
  h.chrome.applyRoute('warehouse-requests',getProjectRouteSurface('warehouse-requests'));
  assert.equal(tab.classList.contains('active'),true);
  assert.equal(h.ids.get('warehousePage').classList.contains('hidden'),false);
  assert.equal(h.ids.get('workspaceProjectName').textContent,'درخواست‌های انبار');
  h.ids.get('workspaceContextBack').onclick();
  assert.deepEqual(calls[1],['A','warehouse']);
  h.chrome.applyRoute('reports',getProjectRouteSurface('reports'));
  assert.equal(h.ids.get('warehousePage').classList.contains('hidden'),true);
});

test('warehouse footer reads current project settings when chrome only supplies id and name',()=>{
  const h=harness({warehouse:true});
  const project={id:'A',settings:{warehouse:{enabled:true,managerId:'contact'}}};
  const calls=[];
  h.windowRef.KarhaApp={
    projectRepository:{find:id=>id===project.id?project:null},
    projectWorkspace:{selectProject:(id,options)=>calls.push([id,options.moduleId])},
  };
  const modules={warehouse:'full','warehouse:requests':'full'};
  h.windowRef.KarhaSaosaWorkspaceAccess={A:{role:'member',permissions:{modules}}};
  const tab=h.ids.get('bottomWarehouseBtn');
  h.chrome.updateWorkspaceContextBar();
  assert.equal(tab.hidden,false);
  tab.onclick();
  assert.deepEqual(calls,[['A','warehouse']]);
  project.settings.warehouse.enabled=false;
  h.chrome.updateWorkspaceContextBar();
  assert.equal(tab.hidden,true);
  tab.onclick();
  assert.equal(calls.length,1);
  project.settings.warehouse.enabled=true;
  modules.warehouse='none';
  h.chrome.updateWorkspaceContextBar();
  assert.equal(tab.hidden,true);
  tab.onclick();
  assert.equal(calls.length,1);
});
