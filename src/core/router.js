import { projectContext } from './projectContext.js';
import { moduleRegistry } from './moduleRegistry.js';
import { getSession } from './session.js';
import { isProjectVisibleForSession } from './projectVisibility.js';
import { isCondemnedRoute } from '../modules/condemned/index.js';
import { isSaosaHost, readSaosaSession } from '../cloud/saosaWorkspaceSync.js';
import { getGlobalRoute } from './globalRoutes.js';
import { canViewProjectHome, projectPermissionState, warehouseVisible } from '../modules/roleManagement/permissionState.js';
import { planningPermissionState } from '../modules/roleManagement/planningAccess.js';

function projectLandingModule(projectId,rawProject){
  if(planningPermissionState(projectId).visible) return 'planning';
  if(projectPermissionState(projectId,['execution:today','execution:shopping']).visible) return 'execution';
  if(warehouseVisible(rawProject)) return 'warehouse';
  return 'reports';
}

export function parseRoute(){
  const hash = window.location.hash.replace(/^#\/?/, '');
  const [path] = hash.split('?');
  const parts = path.split('/').filter(Boolean);
  const decode = value => { try{ return decodeURIComponent(value); }catch{ return value; } };
  const globalRoute = getGlobalRoute(window.location);
  if(globalRoute) return { projectId:null, moduleId:globalRoute.moduleId, surface:'global' };
  const projectIndex = parts.findIndex(part => part === 'project' || part === 'projects');
  const projectId = projectIndex >= 0 ? decode(parts[projectIndex + 1]) : projectContext.getProjectId();
  const moduleId = projectIndex >= 0 ? decode(parts[projectIndex + 2] || 'dashboard') : decode(parts[0] || 'dashboard');
  return { projectId: projectId || null, moduleId };
}

export class AppRouter{
  constructor(){
    this.currentMounted = null;
    this.started = false;
    this.syncQueued = false;
    this.lastSyncedHash = null;
  }

  start(){
    if(this.started) return;
    this.started = true;
    const sync = () => {
      if(this.syncQueued) return;
      this.syncQueued = true;
      queueMicrotask(() => {
        this.syncQueued = false;
        this.sync();
      });
    };
    window.addEventListener('hashchange', sync);
    window.KarhaBrowserHistory?.register('route',sync);
    if(document.readyState === 'loading'){
      document.addEventListener('DOMContentLoaded', sync, { once: true });
    } else {
      queueMicrotask(sync);
    }
  }

  navigate(projectId, moduleId = 'dashboard', { replace = false, settingsSection = "" } = {}){
    if(!projectId) return false;
    const requestedModule = moduleId || 'dashboard';
    const currentRoute = parseRoute();
    const hasExplicitProjectRoute = /^#\/?projects?\//i.test(String(window.location.hash || ''));
    // Background/startup rendering may ask to replace the active project with
    // its default dashboard even while an explicit same-project route is the
    // authoritative browser location. A replace operation must not demote an
    // existing deep-link such as /reports, /accounting, /people, or /contracts
    // to /dashboard. Intentional user navigation to Projects uses push, while
    // condemned-route correction owns its explicit replace path in sync().
    if(
      replace &&
      hasExplicitProjectRoute &&
      String(currentRoute.projectId || '') === String(projectId) &&
      currentRoute.moduleId !== requestedModule &&
      requestedModule === 'dashboard'
    ){
      return true;
    }
    const route = `#/projects/${encodeURIComponent(projectId)}/${encodeURIComponent(requestedModule)}` + (settingsSection ? `?section=${encodeURIComponent(settingsSection)}` : "");
    if(window.location.hash !== route){
      const state=window.KarhaBrowserHistory?.stateForRoute({projectId,moduleId:requestedModule,hash:route});
      window.KarhaBrowserHistory?.[replace?'replace':'push'](state,route);
    }
    // The History API does not emit hashchange or popstate. Routing owns the
    // complete programmatic-navigation lifecycle, so synchronize it here once
    // startup has installed the route listeners. Pre-start route setup is
    // consumed by start()'s initial synchronization after Legacy is loaded.
    if(this.started) this.sync();
    return true;
  }

  sync(){
    const route = parseRoute();
    this.lastSyncedHash = window.location.hash;
    const session = getSession();
    const saosaLoggedOut = isSaosaHost(window) && !readSaosaSession(window);
    if(saosaLoggedOut){
      projectContext.setProjectId(null);
      const publicHash = '#/';
      if(window.location.hash !== publicHash){
        const state = window.KarhaBrowserHistory?.stateForRoute?.({
          projectId:null,moduleId:'dashboard',surface:'public',hash:publicHash,
        });
        window.KarhaBrowserHistory?.replace?.(state, publicHash);
      }
      const publicRoute = {
        projectId:null,moduleId:'dashboard',module:null,surface:'public',
      };
      window.KarhaRoute = publicRoute;
      document.body?.classList?.remove?.('global-surface');
      this.currentMounted = null;
      window.dispatchEvent(new CustomEvent('karha:workspace-route-synced', {
        detail: publicRoute,
      }));
      return;
    }
    const rawProject = route.projectId
      ? (window.KarhaApp?.projectRepository?.find?.(route.projectId) || null)
      : null;
    // /api/v1/workspace is already scoped to the signed-in SMS account. Its
    // invited projects legitimately have another user's ownerUid, so applying
    // the legacy Firebase owner filter here would cancel the first navigation.
    const serverScopedWorkspace = isSaosaHost(window) && !!readSaosaSession(window);
    const allowed = !!rawProject && (serverScopedWorkspace || isProjectVisibleForSession(rawProject, session));
    const projectId = allowed ? route.projectId : null;
    projectContext.setProjectId(projectId);
    if(projectId && window.KarhaAppData && window.KarhaAppData.getActiveTab?.() !== projectId){
      window.KarhaAppData.setActiveTab(projectId);
      window.KarhaAppData.persistLocal?.();
    }
    // Keep obsolete links in the same project, using its permitted landing tab.
    let moduleId = route.projectId && !allowed ? 'dashboard' : route.moduleId;
    if(route.projectId && !allowed){
      const safe = '#/';
      if(window.location.hash !== safe){
        const state = window.KarhaBrowserHistory?.stateForRoute?.({
          projectId:null,moduleId:'dashboard',hash:safe,
        });
        window.KarhaBrowserHistory?.replace?.(state,safe);
      }
    }
    const globalSurface = route.surface === 'global' || route.moduleId === 'notebook' || route.moduleId === 'notebook-export';
    if(isCondemnedRoute(moduleId)) moduleId = 'dashboard';
    const homeDenied = !!projectId && !globalSurface && !canViewProjectHome(projectId);
    if(projectId && ['warehouse','warehouse-requests'].includes(moduleId) && !warehouseVisible(rawProject,moduleId==='warehouse'?'warehouse':'warehouse:requests')){
      moduleId=homeDenied?projectLandingModule(projectId,rawProject):'dashboard';
    }
    if(homeDenied && (moduleId === 'dashboard' || !moduleRegistry.get(moduleId))){
      moduleId = projectLandingModule(projectId,rawProject);
    }
    if(projectId && moduleId !== route.moduleId){
      const hash = `#/projects/${encodeURIComponent(projectId)}/${encodeURIComponent(moduleId)}`;
      if(window.location.hash !== hash){
        const state = window.KarhaBrowserHistory?.stateForRoute?.({projectId,moduleId,hash});
        window.KarhaBrowserHistory?.replace?.(state,hash);
      }
      this.lastSyncedHash = hash;
    }
    const module = moduleRegistry.get(moduleId) || (globalSurface || homeDenied ? null : moduleRegistry.get('dashboard'));
    window.KarhaRoute = { ...route, projectId, moduleId, module };
    document.body?.classList?.toggle?.('global-surface', globalSurface);
    if(globalSurface){
      this.currentMounted = module?.mount?.({ projectId: null, route: { ...route, projectId: null, moduleId }, registry: moduleRegistry }) || { moduleId, projectId: null };
    } else if(module && projectId){
      this.currentMounted = module.mount({ projectId, route: { ...route, projectId, moduleId }, registry: moduleRegistry });
    } else {
      this.currentMounted = null;
    }
    window.dispatchEvent(new CustomEvent('karha:workspace-route-synced', {
      detail: { projectId, moduleId, surface: route.surface || 'project' }
    }));
  }
}

export const appRouter = new AppRouter();
