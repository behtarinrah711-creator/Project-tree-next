import { canEditContractAddenda } from '../domain/contractAddenda.js';
import { canViewProjectHome, projectPermissionState, warehouseVisible } from '../modules/roleManagement/permissionState.js';
import { planningPermissionState } from '../modules/roleManagement/planningAccess.js';
import { getGlobalRoute, getGlobalRouteByModule } from '../core/globalRoutes.js';

const WORKSPACE_PAGE_IDS = Object.freeze([
  'projectsPage','profilePage','calendarPage','createPage','warehousePage','reportsPage','accountingPage','settingsPage',
  'projectDetailsPage','projectSettingsPage','projectActivitiesPage','contactsPage','projectTrashPage','contractsPage','contractFormPage','contractPreviewPage',
  'roleManagementPage','financialSettingsPage','notificationsPage',
  'contractTemplateFormPage','contractTemplatesPage','activityFormPage',
]);

const FOOTER_MODULES = Object.freeze({
  bottomHomeBtn: ['dashboard', null],
  bottomPlanningBtn: ['planning', null],
  bottomExecutionBtn: ['execution', null],
  bottomWarehouseBtn: ['warehouse', null],
  bottomReportsBtn: ['reports', 'reports-root'],
  bottomFinancialBtn: ['accounting', 'accounting'],
});

const SECTION_TITLES = Object.freeze({
  Warehouse: 'انبار',
  Reports: 'گزارش',
  Financial: 'مالی',
  Settings: 'تنظیمات',
});

const MENU_TITLES = Object.freeze({
  profile: 'ثبت مشخصات',
  projects: 'مدیریت پروژه‌ها',
});

const ACCOUNTING_SUBPAGE_TITLES = Object.freeze({
  'warehouse-requests': 'درخواست‌های انبار',
  'contract-addenda': 'الحاقیه‌ها',
  'daily-execution-reports': 'گزارش‌های روزانهٔ اجرا',
  'baseline-reports': 'برنامه‌های مبنا',
  'done-works': 'کارهای انجام‌شده',
  'work-delays': 'دیرکردها',
  'accounting-contracts': 'قراردادها',
  'accounting-statements': 'صورت وضعیت‌ها',
  'pending-payments': 'در انتظار پرداخت',
  'account-ledger': 'گردش حساب',
  'party-ledgers': 'گردش حساب اشخاص',
  'petty-cash': 'تنخواه',
  'payment-forecast': 'پیش‌بینی پرداخت‌ها',
});

const INNER_SECTION_SUBPAGES = new Set([
  'statusList','statusForm','collab','projectTrash','contractTemplates','contractTemplateForm',
  'statusTest','contracts','contractForm','projectDetails','projectSettings','roleManagement','financialSettings',
]);
const SETTINGS_MODULES = new Set(['people','project-details','project-settings','role-management','activities','financial-settings','financial-settings-accounts','financial-settings-custodians']);

export function installWorkspaceChrome({
  windowRef = globalThis.window,
  documentRef = windowRef?.document || globalThis.document,
  getPresentationState = () => ({}),
  navigateFooter = () => {},
  goHomeProjects = () => {},
  renderDrawerProjectList = () => {},
  clearWorkspaceSubpage = () => {},
  clearMenuRoot = () => {},
  renderProjectsSurface = () => {},
  handleContextBack = () => {},
  handleContextAction = () => {},
} = {}){
  if(!windowRef || !documentRef) return null;
  if(windowRef.KarhaWorkspaceChrome) return windowRef.KarhaWorkspaceChrome;

  const get = id => documentRef.getElementById?.(id);
  const footer = get('bottomNav');
  const homeButton = get('bottomHomeBtn');
  const footerParent = footer?.parentNode || null;
  const footerNextSibling = footer?.nextSibling || null;
  const planningButton=get('bottomPlanningBtn');
  const planningButtonParent=planningButton?.parentNode || footer;
  const planningButtonNextSibling=planningButton?.nextSibling || null;

  function setPlanningFooterMounted(mounted){
    if(!planningButton || !planningButtonParent) return;
    if(mounted){
      if(!planningButton.parentNode) planningButtonParent.insertBefore?.(planningButton,planningButtonNextSibling);
    }else if(planningButton.parentNode) planningButton.remove?.();
  }

  function setProjectFooterMounted(mounted){
    if(!footer || !footerParent) return;
    if(mounted){
      if(!footer.parentNode) footerParent.insertBefore?.(footer, footerNextSibling);
      return;
    }
    if(footer.parentNode) footer.remove?.();
  }

  function setProjectChromeMounted(mounted){
    setProjectFooterMounted(mounted);
    windowRef.KarhaProjectWorkspaceControls?.setMounted?.(mounted);
  }

  function hideAllWorkspacePages(){
    WORKSPACE_PAGE_IDS.forEach(id => get(id)?.classList?.add?.('hidden'));
  }

  function showOnlyWorkspacePage(pageId){
    get('content')?.replaceChildren?.();
    hideAllWorkspacePages();
    if(pageId) get(pageId)?.classList?.remove?.('hidden');
  }

  function closeBottomPages(){
    clearWorkspaceSubpage();
    hideAllWorkspacePages();
  }

  function activeFooter(){
    const active = documentRef.querySelector?.('.bottom-nav-item.active');
    return active?.id?.replace(/^bottom/,'').replace(/Btn$/,'') || 'Home';
  }

  function syncWorkspacePageTop(){
    const topbar = get('topbar');
    const context = get('workspaceProjectContext');
    if(!topbar) return;
    const topbarHeight = Math.ceil(topbar.getBoundingClientRect().height);
    const contextVisible = !!context && !context.hidden && context.classList.contains('subpage-context');
    const contextHeight = contextVisible ? Math.ceil(context.getBoundingClientRect().height) : 0;
    const style = documentRef.documentElement?.style;
    style?.setProperty?.('--workspace-topbar-height', `${topbarHeight}px`);
    style?.setProperty?.('--workspace-page-top', `${topbarHeight + contextHeight}px`);
  }

  function canOpenWarehouse(projectId,summary){
    if(!projectId || String(summary?.id)!==String(projectId))return false;
    // The chrome summary contains only the project id and name.
    const repository=windowRef.KarhaApp?.projectRepository;
    const project=repository?.find ? repository.find(projectId) : summary;
    return warehouseVisible(project,'warehouse',windowRef);
  }

  function updateWorkspaceContextBar(routeModuleOverride){
    const state = getPresentationState() || {};
    const context = get('workspaceProjectContext');
    const contextName = get('workspaceProjectName');
    const backBtn = get('workspaceContextBack');
    const actionBtn = get('workspaceContextAction');
    const topbar = get('topbar');
    const topbarMain = get('topbarTitle')?.querySelector?.('.app-title-main');
    const topbarProject = get('topbarProjectName');
    const settingsTrigger = get('projectSettingsTrigger') || windowRef.KarhaProjectWorkspaceControls?.element;
    if(!context || !contextName) return;

    const key = activeFooter();
    const profileVisible = !get('profilePage')?.classList?.contains?.('hidden');
    const managementVisible = !get('projectsPage')?.classList?.contains?.('hidden');
    const routeModuleId = routeModuleOverride || windowRef.KarhaRoute?.moduleId;
    const routeProjectId = windowRef.KarhaRoute?.projectId;
    const homeProjectId = routeProjectId || state.project?.id;
    const warehouse=get('bottomWarehouseBtn');
    if(warehouse)warehouse.hidden=!canOpenWarehouse(homeProjectId,state.project);
    const permissions=windowRef.KarhaSaosaWorkspaceAccess?.[homeProjectId]?.permissions?.modules;
    const warehouseMember=permissions && Object.hasOwn(permissions,'warehouse') && permissions.warehouse!=='none';
    for(const [id,keys] of [
      ['bottomExecutionBtn',['execution:today','execution:shopping']],
      ['bottomReportsBtn',['reports:reports','reports:delay','contracts','planning:timeline']],
      ['bottomFinancialBtn',['accounting','accounting-contracts','accounting-statements','pending-payments','account-ledger','party-ledgers','petty-cash','payment-forecast']],
    ]){
      const button=get(id);
      if(button)button.hidden=!!warehouseMember && !projectPermissionState(homeProjectId,keys,windowRef).visible;
    }
    if(homeButton) homeButton.hidden = !!homeProjectId && !canViewProjectHome(homeProjectId,windowRef);
    setPlanningFooterMounted(!state.project || planningPermissionState(state.project.id,windowRef).visible);
    settingsTrigger?.classList?.toggle?.('active',SETTINGS_MODULES.has(routeModuleId));
    settingsTrigger?.setAttribute?.('aria-pressed',SETTINGS_MODULES.has(routeModuleId)?'true':'false');
    const globalRouteTitle = getGlobalRouteByModule(routeModuleId)?.title
      || getGlobalRoute(windowRef.location)?.title
      || '';
    // A freshly selected drawer destination must win over a stale global route.
    const menuTitle = MENU_TITLES[state.menuRootMode] || (profileVisible ? MENU_TITLES.profile : managementVisible ? MENU_TITLES.projects : '');
    const rootTitle = menuTitle || globalRouteTitle;
    documentRef.body?.classList?.toggle?.('global-surface', !!rootTitle);
    documentRef.documentElement?.classList?.toggle?.('saosa-notebook-route', routeModuleId === 'notebook' || routeModuleId === 'notebook-export' || /^#\/notebook/i.test(windowRef.location?.hash || ''));
    if(rootTitle){
      setProjectChromeMounted(false);
      const notebookRoute = !menuTitle && (routeModuleId === 'notebook' || routeModuleId === 'notebook-export');
      windowRef.KarhaProjectWorkspaceControls?.setRefreshMounted?.(notebookRoute);
      const refreshTrigger = get('projectRefreshTrigger');
      if(refreshTrigger) refreshTrigger.hidden = !notebookRoute;
      topbar?.classList?.remove?.('workspace-context');
      topbar?.classList?.remove?.('root-workspace-context');
      get('topbarTitle')?.classList?.add?.('global-menu-context');
      get('topbarTitle')?.classList?.remove?.('notebook-context');
      get('topbarTitle')?.classList?.remove?.('has-active-project');
      if(topbarMain) topbarMain.textContent = rootTitle;
      if(topbarProject) topbarProject.textContent = '';
      contextName.textContent = '';
      context.hidden = true;
      context.classList.remove('subpage-context');
      context.setAttribute('aria-hidden','true');
      if(backBtn) backBtn.hidden = true;
      if(actionBtn) actionBtn.hidden = true;
      syncWorkspacePageTop();
      return;
    }

    const isWorkspace = !['Home','Planning','Execution'].includes(key);
    topbar?.classList?.remove?.('workspace-context');
    topbar?.classList?.remove?.('root-workspace-context');
    get('topbarTitle')?.classList?.remove?.('global-menu-context');
    get('topbarTitle')?.classList?.remove?.('notebook-context');
    const subpage = key==='Warehouse' ? (routeModuleId==='warehouse-requests'?'warehouse-requests':null) : state.workspaceSubpage || null;
    const sectionTitle = SECTION_TITLES[key] || (key === 'Home' && subpage === 'archive' ? 'آرشیو شده ها' : '');
    const routeProject = routeProjectId && String(routeProjectId) === String(state.project?.id)
      ? state.project
      : null;
    setProjectChromeMounted(!!routeProject);
    // Project settings belongs to the same project workspace as the footer.
    // A stale selected project must not expose it on the root or an empty route.
    if(settingsTrigger) settingsTrigger.hidden = false;
    if(topbarMain) topbarMain.textContent = routeProject?.name || '';
    if(topbarProject) topbarProject.textContent = '';
    get('topbarTitle')?.classList?.toggle?.('has-active-project', !!routeProject?.name);

    if(!isWorkspace){
      contextName.textContent = '';
      context.hidden = true;
      context.classList.remove('subpage-context');
      context.setAttribute('aria-hidden','true');
      topbar?.classList?.remove?.('root-workspace-context');
      if(backBtn) backBtn.hidden = true;
      if(actionBtn) actionBtn.hidden = true;
      syncWorkspacePageTop();
      return;
    }

    let subTitle = ACCOUNTING_SUBPAGE_TITLES[subpage]
      || (INNER_SECTION_SUBPAGES.has(subpage) ? '' : sectionTitle);
    if(!INNER_SECTION_SUBPAGES.has(subpage)){
      if(key === 'Financial' && (subpage === 'statusList' || subpage === 'statusForm')) subTitle = 'صورت وضعیت';
      else if(key === 'Settings' && subpage === 'collab') subTitle = 'همکاران پروژه';
    }
    const showSubpageBar = !!subpage && !!subTitle;
    context.hidden = !showSubpageBar;
    context.classList.toggle('subpage-context', showSubpageBar);
    context.setAttribute('aria-hidden', showSubpageBar ? 'false' : 'true');
    contextName.textContent = subTitle;
    if(backBtn){
      backBtn.hidden = false;
      backBtn.onclick = subpage==='warehouse-requests' ? ()=>openWarehouse(routeProjectId,true) : handleContextBack;
    }
    if(actionBtn){
      const isAddenda = subpage === 'contract-addenda';
      const hasAction = (!INNER_SECTION_SUBPAGES.has(subpage) && subpage === 'contracts')
        || (isAddenda && !!routeProject && canEditContractAddenda(windowRef.KarhaSaosaWorkspaceAccess?.[routeProject.id]));
      actionBtn.hidden = !hasAction;
      actionBtn.title = isAddenda ? 'افزودن الحاقیه' : 'ایجاد قرارداد';
      actionBtn.setAttribute('aria-label', actionBtn.title);
      actionBtn.onclick = handleContextAction;
    }
    syncWorkspacePageTop();
  }

  function setBottomNavActive(requestedKey){
    const state = getPresentationState() || {};
    const key = state.menuRootMode ? 'Home' : requestedKey;
    // Re-mount first so project footer controls participate in this update.
    // Global destinations are detached again by updateWorkspaceContextBar().
    setProjectFooterMounted(true);
    documentRef.querySelectorAll?.('.bottom-nav-item')?.forEach?.(item => item.classList?.remove?.('active'));
    get(`bottom${key}Btn`)?.classList?.add?.('active');
    const isWorkspace = !['Home','Planning','Execution'].includes(key);
    get('topbar')?.classList?.remove?.('workspace-context');
    get('tabbar')?.setAttribute?.('aria-hidden', isWorkspace ? 'true' : 'false');
    get('bottomNav')?.classList?.remove?.('starred-disabled');
    updateWorkspaceContextBar();
  }

  function applyRoute(moduleId, surface){
    if(surface?.pageId) showOnlyWorkspacePage(surface.pageId);
    else hideAllWorkspacePages();
    setBottomNavActive(surface?.footer || 'Home');
    renderDrawerProjectList();
    updateWorkspaceContextBar(moduleId);
    return surface;
  }

  function openDrawer(){
    get('drawerOverlay')?.classList?.remove?.('hidden');
    renderDrawerProjectList();
    updateWorkspaceContextBar();
  }

  function closeDrawer(){ get('drawerOverlay')?.classList?.add?.('hidden'); }
  function enterWorkspaceSurface(){ get('content')?.replaceChildren?.(); }
  function enterProjectsSurface(){ clearMenuRoot(); closeBottomPages(); renderProjectsSurface(); }

  function openWarehouse(projectId,replace=false){
    const project=getPresentationState()?.project;
    if(!canOpenWarehouse(projectId,project))return;
    windowRef.KarhaApp?.projectWorkspace?.selectProject?.(projectId,{moduleId:'warehouse',replace});
  }

  Object.entries(FOOTER_MODULES).forEach(([id, [moduleId]]) => {
    const button = get(id);
    if(!button) return;
    button.onclick = () => {
      if(moduleId==='warehouse')return openWarehouse(windowRef.KarhaRoute?.projectId);
      navigateFooter(moduleId);
    };
  });
  ['closeReportsPage','closeAccountingPage','closeSettingsPage'].forEach(id => {
    const button = get(id);
    if(button) button.onclick = () => windowRef.KarhaBrowserHistory?.back();
  });
  windowRef.addEventListener?.('karha:drawer-open', openDrawer);
  windowRef.addEventListener?.('resize', syncWorkspacePageTop);
  windowRef.addEventListener?.('orientationchange', () => windowRef.setTimeout(syncWorkspacePageTop, 50));
  // Resolve global chrome from the URL immediately. This prevents the base
  // 18px project-title style from painting before the final 15px menu title.
  updateWorkspaceContextBar(getGlobalRoute(windowRef.location)?.moduleId);

  const api = Object.freeze({
    WORKSPACE_PAGE_IDS, activeFooter, applyRoute, closeBottomPages, closeDrawer, enterProjectsSurface,
    enterWorkspaceSurface, hideAllWorkspacePages, openDrawer, setBottomNavActive, showOnlyWorkspacePage,
    setProjectFooterMounted, syncWorkspacePageTop, updateWorkspaceContextBar,
  });
  windowRef.KarhaWorkspaceChrome = api;
  windowRef.KarhaWorkspaceSurface = api;
  return api;
}

export default { installWorkspaceChrome };
