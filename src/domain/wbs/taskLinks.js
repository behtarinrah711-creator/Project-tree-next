// workId is the existing WBS container. taskId identifies the executable task.
export function contractLinks(contract){
  if(Array.isArray(contract?.wbsLinks))return contract.wbsLinks;
  return contract?.projectItemId?[{workId:String(contract.projectItemId),taskId:String(contract.workTaskId||'')}]:[];
}

export function linkKey(link){
  const {workId,taskId}=link||{};
  return taskId?'task:'+workId+':'+taskId:'branch:'+workId;
}

export function taskTargets(project,documentPath=false){
  const targets=new Map();
  function visit(nodes,path){
    for(const node of nodes||[]){
      if(!node || node.trashed)continue;
      const next=[...path,node.text||node.title||(documentPath?node.name:'')].filter(Boolean);
      const add=(taskId,title)=>{
        const link={workId:String(node.id),taskId:String(taskId||'')};
        const target={link,path:[...next,title].filter(Boolean).join(documentPath?' / ':' ← ')};
        if(documentPath){
          // Siblings share the same parent array, even when separate stages have identical names.
          target.parent=taskId?next:path;
          target.label=taskId?title:next.at(-1);
        }
        targets.set(linkKey(link),target);
      };
      const tasks=(node.workTasks||[]).filter(t=>t && !t.trashed);
      if(!tasks.length && node.kind!=='stage' && !node.subtasks?.some(child=>child && !child.trashed))add('');
      for(const task of tasks)add(task.id,task.title);
      visit(node.subtasks,next);
    }
  }
  visit(project.tasks,[]);
  return targets;
}

// Preserve the document snapshot unless the user explicitly changes the selection.
export function contractProjectPath(contract,project){
  if(contract?.workTaskId || contract?.projectItemId || contract?.projectItemRootTaskId)return contract.projectItemPath||'';
  const links=contractLinks(contract);
  if(!links.length || !project?.tasks?.length)return '';
  const targets=taskTargets(project,true);
  const groups=new Map();
  for(const link of links){
    const target=targets.get(linkKey(link));
    if(!target?.path)continue;
    const {parent,label}=target;
    if(!groups.has(parent))groups.set(parent,new Set());
    if(label)groups.get(parent).add(label);
  }
  return Array.from(groups,([parent,labels])=>{
    const names=[...labels];
    const last=names.pop();
    const list=names.length?names.join('، ')+' و '+last:last;
    return [...parent,list].filter(Boolean).join(' / ');
  }).join('، ');
}

export function canEditTaskLinks(modules,legacyEdit){
  if(!modules)return legacyEdit===true;
  return ['create','edit','full'].includes(modules.contracts)
    && ['view','create','edit','full'].includes(modules['planning:tree']);
}

export function validTaskLinks(project,links,existing=[]){
  if(!Array.isArray(links))return false;
  const targets=taskTargets(project);
  const old=new Set(existing.map(linkKey));
  const seen=new Set();
  for(const link of links){
    if(!link || typeof link.workId!=='string' || typeof link.taskId!=='string')return false;
    const key=linkKey(link);
    if(seen.has(key) || (!targets.has(key) && !old.has(key)))return false;
    seen.add(key);
  }
  return true;
}

// Upgrade both halves of a snapshot together. Never recompute costs, dates or progress.
export function flattenProjectTasks(project){
  if(!project || project.trashed || !Array.isArray(project.tasks))return project;
  const replacements=new Map();
  function visit(nodes){
    let changed=false;
    const result=nodes.map(node=>{
      if(!node || node.trashed)return node;
      const subtasks=Array.isArray(node.subtasks)?visit(node.subtasks):node.subtasks;
      const tasks=Array.isArray(node.workTasks)?node.workTasks:[];
      const children=new Map();
      for(const child of tasks){
        if(!child?.parentTaskId || child.trashed)continue;
        const key=String(child.parentTaskId);
        if(!children.has(key))children.set(key,[]);
        children.get(key).push(child);
      }
      let workTasks=node.workTasks;
      if(children.size || tasks.some(t=>t?.isSubwork && !t.trashed)){
        const direct=tasks.filter(t=>t?.isSubwork && !t.parentTaskId && !t.trashed);
        if(direct.length)replacements.set(linkKey({workId:node.id}),direct.map(t=>({workId:String(node.id),taskId:String(t.id)})));
        const promoted=new Map();
        for(const parent of tasks){
          if(!parent || parent.trashed || parent.parentTaskId)continue;
          const group=children.get(String(parent.id));
          if(!group)continue;
          replacements.set(linkKey({workId:node.id,taskId:parent.id}),group.map(child=>({
            workId:String(node.id),taskId:String(child.id),
          })));
          promoted.set(parent,group);
        }
        const moved=new Set([...promoted.values()].flat());
        const promote=(child,parent)=>{
          const next={...child};
          for(const key of ['type','activityId','activityIds','activities','assigneeContactId','assigneeContactIds',
            'executionApproverContactIds','approvalContactId','financeContactIds','counterpartyContactId','contractorContactId']){
            if(next[key]==null && parent[key]!=null)next[key]=parent[key];
          }
          delete next.parentTaskId;
          delete next.isSubwork;
          return next;
        };
        workTasks=tasks.flatMap(task=>{
          if(moved.has(task))return [];
          if(promoted.has(task))return promoted.get(task).map(child=>promote(child,task));
          if(task?.isSubwork && !task.parentTaskId && !task.trashed)return [promote(task,node)];
          return [task];
        });
      }
      if(workTasks===node.workTasks && subtasks===node.subtasks)return node;
      changed=true;
      return {...node,...(workTasks!==node.workTasks?{workTasks}:{}),...(subtasks!==node.subtasks?{subtasks}:{})};
    });
    return changed?result:nodes;
  }
  const tasks=visit(project.tasks);
  let changed=tasks!==project.tasks;
  const contracts=Array.isArray(project.contracts) && project.contracts.map(contract=>{
    if(!contract || (!contract.projectItemId && !Array.isArray(contract.wbsLinks)))return contract;
    const links=contractLinks(contract);
    if(links.some(link=>!link || typeof link!=='object'))return contract;
    if(Array.isArray(contract.wbsLinks) && !links.some(link=>replacements.has(linkKey(link))))return contract;
    const expanded=links.flatMap(link=>replacements.get(linkKey(link))||[link]);
    changed=true;
    // Keep historical scalar fields intact for signed documents and revision comparisons.
    return {...contract,wbsLinks:[...new Map(expanded.map(link=>[linkKey(link),link])).values()]};
  });
  return changed?{...project,tasks,...(contracts?{contracts}:{})}:project;
}

export function taskEstimateChanged(previous,next){
  const amounts=new Map();
  function visit(nodes,changed){
    return (nodes||[]).some(node=>node && (
      (node.workTasks||[]).some(task=>task && !task.trashed && changed(task))
      || visit(node.subtasks,changed)));
  }
  visit(previous.tasks,task=>{
    amounts.set(String(task.id),Number(task.amount)||0);
    return false;
  });
  return visit(next.tasks,task=>Object.hasOwn(task,'amount') &&
    (Number(task.amount)||0)!==(amounts.get(String(task.id))||0));
}
