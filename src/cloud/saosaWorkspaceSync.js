import { ensureDefaultProjectCatalogue } from '../data/defaultProjectCatalogue.js';
import { APP_DATA_STORAGE_KEY, createEmptySnapshot } from '../data/appDataStore.js';

export const SAOSA_SESSION_KEY = 'saosa:v1:sms-session';
const ACCOUNT_MARKER_KEY = `${APP_DATA_STORAGE_KEY}:account-id`;
const SYNC_STATE_KEY = `${APP_DATA_STORAGE_KEY}:sync-state`;

export function isSaosaHost(windowRef = window){
  return ['saosa.ir', 'www.saosa.ir'].includes(String(windowRef.location?.hostname || '').toLowerCase());
}

export function readSaosaSession(windowRef = window){
  try{
    const value = JSON.parse(windowRef.localStorage?.getItem(SAOSA_SESSION_KEY) || 'null');
    return value?.token && value?.phone && Number(value.expiresAt) > Date.now() ? value : null;
  }catch{
    return null;
  }
}

function clearWorkspaceCache(windowRef){
  windowRef.localStorage?.removeItem(APP_DATA_STORAGE_KEY);
  windowRef.localStorage?.removeItem(SYNC_STATE_KEY);
  windowRef.localStorage?.removeItem(ACCOUNT_MARKER_KEY);
  windowRef.sessionStorage?.removeItem(APP_DATA_STORAGE_KEY);
  windowRef.sessionStorage?.removeItem(SYNC_STATE_KEY);
}

async function workspaceRequest(windowRef, session, options = {}){
  const response = await windowRef.fetch('/api/v1/workspace', {
    ...options,
    headers: {
      authorization: `Bearer ${session.token}`,
      'content-type': 'application/json',
      ...(options.headers || {}),
    },
  });
  const payload = await response.json().catch(() => ({}));
  if(!response.ok){
    const error = new Error(payload.error || 'workspace_request_failed');
    error.status = response.status;
    throw error;
  }
  // Saosa hydrates directly from the workspace API, bypassing Firebase migrations.
  // Apply defaults on every accepted snapshot, including refreshes and save echoes.
  if(Array.isArray(payload.snapshot?.projects)) payload.snapshot.projects.forEach(ensureDefaultProjectCatalogue);
  return payload;
}

function snapshotHasProjects(snapshot){
  return Array.isArray(snapshot?.projects) && snapshot.projects.length > 0;
}

function applySnapshotInPlace(store, next){
  const current=store?.getSnapshot?.();
  if(!current || typeof current !== 'object'){
    store?.replaceSnapshot?.(next);
    return;
  }
  // Legacy runtime keeps a reference to this snapshot. Preserve its identity
  // so a newly accepted invitation becomes selectable on the first tap.
  Object.keys(current).forEach(key=>delete current[key]);
  Object.assign(current,next);
}

export async function refreshSaosaWorkspace({windowRef = window, store} = {}){
  if(!isSaosaHost(windowRef)) return {enabled:false,changed:false};
  const session=readSaosaSession(windowRef);
  if(!session) return {enabled:true,authenticated:false,changed:false};
  const saver=workspaceSavers.get(windowRef);
  if(saver?.pending() && !await saver.confirm())return {enabled:true,authenticated:true,changed:false};
  const version=saver?.version();
  const remote=await workspaceRequest(windowRef,session);
  if(saver && (saver.pending() || saver.version()!==version))return {enabled:true,authenticated:true,changed:false};
  const next=remote.snapshot || createEmptySnapshot();
  const current=store?.getSnapshot?.() || createEmptySnapshot();
  const changed=JSON.stringify(current.projects || [])!==JSON.stringify(next.projects || [])
    || JSON.stringify(windowRef.KarhaSaosaWorkspaceAccess || {})!==JSON.stringify(remote.access || {});
  if(changed){
    applySnapshotInPlace(store,next);
    store?.persistLocal?.();
  }
  windowRef.KarhaSaosaWorkspaceAccess=remote.access || {};
  windowRef.localStorage?.setItem(ACCOUNT_MARKER_KEY,remote.accountId);
  return {enabled:true,authenticated:true,changed,accountId:remote.accountId};
}

export async function activateAcceptedProject({windowRef = window, store, projectId} = {}){
  if(!projectId) return false;
  const refreshed=await refreshSaosaWorkspace({windowRef,store});
  if(!refreshed?.authenticated) return false;
  const selected=windowRef.KarhaApp?.projectWorkspace?.selectProject?.(projectId,{
    moduleId:'dashboard',replace:true,closeDrawer:true,
  });
  if(selected) windowRef.KarhaLegacy?.renderDrawerProjectList?.();
  return !!selected;
}

const workspaceSavers = new WeakMap();

export function confirmSaosaWorkspaceSave(windowRef = window){
  return workspaceSavers.get(windowRef)?.confirm() ?? Promise.resolve(null);
}

export function saosaWorkspaceSaveDiagnostic(windowRef = window){
  return workspaceSavers.get(windowRef)?.diagnostic() || '';
}

let persistBusy = false;
export function isSaosaPersistBusy(){ return persistBusy; }

function createPersistAttach(windowRef, session, store, initialSnapshot = null){
  let timer = null;
  let queuedSnapshot = initialSnapshot;
  let inFlight;
  let acknowledgedSnapshot;
  let diagnostic = "";
  let applyingRemote = false;
  const flush = () => {
    if(inFlight || !queuedSnapshot) return inFlight;
    (windowRef.clearTimeout || clearTimeout)(timer);
    persistBusy = true;
    diagnostic = "";
    const next = queuedSnapshot;
    queuedSnapshot = null;
    inFlight = workspaceRequest(windowRef, session, {
      method:'PUT',
      body:JSON.stringify({snapshot:next}),
    }).then(saved=>{
      windowRef.KarhaSaosaWorkspaceAccess = saved.access || windowRef.KarhaSaosaWorkspaceAccess || {};
      if(saved.snapshot){
        acknowledgedSnapshot = saved.snapshot;
        // Keep any edits made while this snapshot was being saved.
        if(!queuedSnapshot){
          applyingRemote = true;
          applySnapshotInPlace(store, saved.snapshot);
          store?.persistLocal?.();
          applyingRemote = false;
          windowRef.KarhaLegacy?.renderDrawerProjectList?.();
          windowRef.dispatchEvent(new windowRef.CustomEvent('karha:projects-recovered'));
        }
      }
      return saved.snapshot;
    }).catch(error=>{
      const status=Number(error?.status);
      const code=/^[a-z][a-z0-9_]{0,63}$/.test(error?.message || '') ? error.message : 'workspace_request_failed';
      diagnostic=Number.isInteger(status) && status>=400 && status<=599
        ? `HTTP ${status} · ${code}`
        : 'network_error';
      if(!queuedSnapshot) queuedSnapshot = next;
      return null;
    }).finally(()=>{
      inFlight = null;
      persistBusy = false;
      if(queuedSnapshot) timer = (windowRef.setTimeout || setTimeout)(flush, 500);
    });
    return inFlight;
  };
  let version = 0;
  const confirm = async () => {
    const saving = inFlight;
    if(saving && !await saving)return null;
    return queuedSnapshot ? await flush() : acknowledgedSnapshot;
  };
  return () => {
    const saver={confirm,pending:()=>Boolean(inFlight || queuedSnapshot),version:()=>version,diagnostic:()=>diagnostic};
    workspaceSavers.set(windowRef,saver);
    const unsubscribe = store?.subscribePersist?.(next => {
      if(applyingRemote) return;
      version++;
      queuedSnapshot = JSON.parse(JSON.stringify(next));
      (windowRef.clearTimeout || clearTimeout)(timer);
      timer = (windowRef.setTimeout || setTimeout)(flush, 250);
    });
    if(queuedSnapshot) timer = (windowRef.setTimeout || setTimeout)(flush, 250);
    return () => {
      unsubscribe?.();
      (windowRef.clearTimeout || clearTimeout)(timer);
      if(workspaceSavers.get(windowRef)===saver)workspaceSavers.delete(windowRef);
    };
  };
}

/**
 * Hydrate the signed-in account before the legacy runtime reads localStorage.
 * The one-time unowned-cache import moves the current browser projects into
 * PostgreSQL. Once an account marker exists, another account can never claim it.
 */
export async function prepareSaosaWorkspace({windowRef = window, store} = {}){
  if(!isSaosaHost(windowRef)) return {enabled:false, attach(){}};
  const session = readSaosaSession(windowRef);
  if(!session){
    clearWorkspaceCache(windowRef);
    store?.replaceSnapshot?.(createEmptySnapshot());
    return {enabled:true, authenticated:false, attach(){}};
  }

  const cachedSnapshot = store?.loadFromStorage?.() || createEmptySnapshot();
  const cachedAccountId = windowRef.localStorage?.getItem(ACCOUNT_MARKER_KEY) || '';
  let remote;
  try{
    remote = await workspaceRequest(windowRef, session);
  }catch(error){
    if(error.status === 401){
      windowRef.localStorage?.removeItem(SAOSA_SESSION_KEY);
      clearWorkspaceCache(windowRef);
      store?.replaceSnapshot?.(createEmptySnapshot());
      return {enabled:true, authenticated:false, attach(){}};
    }
    // Keep the authenticated offline cache on temporary API/network failure.
    return {
      enabled:true,
      authenticated:true,
      offline:true,
      attach:createPersistAttach(windowRef, session, store, cachedSnapshot),
    };
  }

  let snapshot = remote.snapshot || createEmptySnapshot();
  // PostgreSQL memberships are authoritative on Saosa. Align the project owner
  // marker with the authenticated account so owner-only UI (role management)
  // is not hidden by a stale Firebase/local ownerUid from pre-Saosa data.
  if(Array.isArray(snapshot.projects)){
    snapshot = {
      ...snapshot,
      projects:snapshot.projects.map(project => remote.access?.[project.id]?.role === 'owner'
        ? {...project, ownerUid:String(remote.accountId)}
        : project),
    };
  }
  const mayImportCache = snapshotHasProjects(cachedSnapshot)
    && !snapshotHasProjects(snapshot)
    && !cachedAccountId;
  if(mayImportCache){
    const saved = await workspaceRequest(windowRef, session, {
      method: 'PUT',
      body: JSON.stringify({snapshot:cachedSnapshot}),
    });
    snapshot = saved.snapshot || cachedSnapshot;
  }

  store?.replaceSnapshot?.(snapshot);
  store?.persistLocal?.();
  windowRef.KarhaSaosaWorkspaceAccess = remote.access || {};
  windowRef.localStorage?.setItem(ACCOUNT_MARKER_KEY, remote.accountId);

  const attach = createPersistAttach(windowRef, session, store);
  return {enabled:true, authenticated:true, accountId:remote.accountId, attach};
}

export function startSaosaWorkspacePolling({windowRef = window, store, refresh} = {}){
  const timer = (windowRef.setInterval || setInterval)(async () => {
    if(windowRef.document?.hidden || persistBusy) return;
    try{
      const result = await (refresh || refreshSaosaWorkspace)({windowRef, store});
      if(!result?.changed) return;
      windowRef.KarhaLegacy?.renderDrawerProjectList?.();
      windowRef.KarhaApp?.router?.sync?.();
      windowRef.dispatchEvent(new windowRef.CustomEvent('karha:projects-recovered'));
    }catch(error){
      console.warn('Saosa workspace refresh failed', error);
    }
  }, 4000);
  return () => (windowRef.clearInterval || clearInterval)(timer);
}

export function clearSaosaWorkspaceSession(windowRef = window){
  windowRef.localStorage?.removeItem(SAOSA_SESSION_KEY);
  clearWorkspaceCache(windowRef);
}
