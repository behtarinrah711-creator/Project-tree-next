export const PROJECT_ROUTE_SURFACES = Object.freeze({
  dashboard: Object.freeze({ pageId:null, footer:'Home', subpage:null }),
  planning: Object.freeze({ pageId:null, footer:'Planning', subpage:null }),
  execution: Object.freeze({ pageId:null, footer:'Execution', subpage:null }),
  tasks: Object.freeze({ pageId:null, footer:'Execution', subpage:null }),
  warehouse: Object.freeze({ pageId:'warehousePage', footer:'Warehouse', subpage:null }),
  'warehouse-requests': Object.freeze({ pageId:'warehousePage', footer:'Warehouse', subpage:'warehouse-requests' }),
  reports: Object.freeze({ pageId:'reportsPage', footer:'Reports', subpage:null }),
  'contract-addenda': Object.freeze({ pageId:'reportsPage', footer:'Reports', subpage:'contract-addenda' }),
  'daily-execution-reports': Object.freeze({ pageId:'reportsPage', footer:'Reports', subpage:'daily-execution-reports' }),
  'done-works': Object.freeze({ pageId:'reportsPage', footer:'Reports', subpage:'done-works' }),
  'baseline-reports': Object.freeze({ pageId:'reportsPage', footer:'Reports', subpage:'baseline-reports' }),
  'work-delays': Object.freeze({ pageId:'reportsPage', footer:'Reports', subpage:'work-delays' }),
  contracts: Object.freeze({ pageId:'contractsPage', footer:'Reports', subpage:'contracts' }),
  accounting: Object.freeze({ pageId:'accountingPage', footer:'Financial', subpage:null }),
  'accounting-contracts': Object.freeze({ pageId:'accountingPage', footer:'Financial', subpage:'accounting-contracts' }),
  'accounting-statements': Object.freeze({ pageId:'accountingPage', footer:'Financial', subpage:'accounting-statements' }),
  'pending-payments': Object.freeze({ pageId:'accountingPage', footer:'Financial', subpage:'pending-payments' }),
  'account-ledger': Object.freeze({ pageId:'accountingPage', footer:'Financial', subpage:'account-ledger' }),
  'party-ledgers': Object.freeze({ pageId:'accountingPage', footer:'Financial', subpage:'party-ledgers' }),
  'petty-cash': Object.freeze({ pageId:'accountingPage', footer:'Financial', subpage:'petty-cash' }),
  'payment-forecast': Object.freeze({ pageId:'accountingPage', footer:'Financial', subpage:'payment-forecast' }),
  people: Object.freeze({ pageId:'settingsPage', footer:'Settings', subpage:null }),
  'project-details': Object.freeze({ pageId:'projectDetailsPage', footer:'Settings', subpage:'projectDetails' }),
  'project-settings': Object.freeze({ pageId:'projectSettingsPage', footer:'Settings', subpage:'projectSettings' }),
  'financial-settings': Object.freeze({ pageId:'financialSettingsPage', footer:'Settings', subpage:'financialSettings' }),
  'financial-settings-accounts': Object.freeze({ pageId:'financialSettingsPage', footer:'Settings', subpage:'financialSettings' }),
  'financial-settings-custodians': Object.freeze({ pageId:'financialSettingsPage', footer:'Settings', subpage:'financialSettings' }),
  'role-management': Object.freeze({ pageId:'roleManagementPage', footer:'Settings', subpage:'roleManagement' }),
  activities: Object.freeze({ pageId:'projectActivitiesPage', footer:'Settings', subpage:'activities' }),
});

export function getProjectRouteSurface(moduleId){
  return PROJECT_ROUTE_SURFACES[moduleId] || PROJECT_ROUTE_SURFACES.dashboard;
}

export function applyProjectRouteSurface(moduleId, {
  windowRef = globalThis.window,
  documentRef = windowRef?.document || globalThis.document,
} = {}){
  if(!documentRef) return false;
  const surface = getProjectRouteSurface(moduleId);
  windowRef?.KarhaWorkspaceChrome?.applyRoute?.(moduleId, surface);
  return surface;
}

export function showProjectsDashboardSurface({
  windowRef = globalThis.window,
  documentRef = windowRef?.document || globalThis.document,
} = {}){
  if(!documentRef) return false;
  windowRef?.KarhaWorkspaceChrome?.applyRoute?.('dashboard', getProjectRouteSurface('dashboard'));
  return true;
}

export function installProjectRouteSurfaceSync({
  windowRef = globalThis.window,
  documentRef = windowRef?.document || globalThis.document,
} = {}){
  if(!windowRef?.addEventListener || !documentRef) return false;
  if(windowRef.__karhaProjectRouteSurfaceSyncInstalled) return false;
  windowRef.__karhaProjectRouteSurfaceSyncInstalled = true;
  windowRef.addEventListener('karha:workspace-route-synced', event => {
    const routeDetail = event?.detail || {};
    if(routeDetail.surface === 'public'){
      const surface = getProjectRouteSurface('dashboard');
      windowRef.KarhaWorkspaceChrome?.applyRoute?.('dashboard', surface);
      windowRef.KarhaLegacy?.applyRoutedSurface?.({
        projectId:null,moduleId:'dashboard',surface,
      });
      windowRef.KarhaLegacy?.renderAll?.();
      return;
    }
    // Global menu destinations own independent page shells. Applying a
    // project surface here would hide the page that their route just restored.
    if(routeDetail.surface === 'global') return;
    const moduleId = routeDetail.moduleId;
    const surface = getProjectRouteSurface(moduleId);
    windowRef.KarhaWorkspaceChrome?.applyRoute?.(moduleId, surface);
    windowRef.KarhaLegacy?.applyRoutedSurface?.({ ...routeDetail, surface });
  });
  return true;
}
