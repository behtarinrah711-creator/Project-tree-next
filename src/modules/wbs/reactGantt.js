import {projectRepository} from '../../data/projectRepository.js';
import {planRows,editPlan,mergePlan} from '../../domain/wbs/visualPlan.js';
import {taskProgressOf} from '../../domain/wbs/workTaskModel.js';
import {canWritePlanning,planningAccessLevel} from '../roleManagement/planningAccess.js';
import {markDirty,persist} from '../../sync/persistAdapter.js';
import {isSaosaHost,confirmSaosaWorkspaceSave} from '../../cloud/saosaWorkspaceSync.js';

// Layout coordinates never participate in scheduling. Unresolved legacy cycles
// get their own column so that the rest of the graph stays usable.
export function arrange(rows){
  const graph=new Map(rows.map(r=>[r.id,{incoming:0,children:[],depth:0}]));
  for(const row of rows)for(const link of row.links){
    const from=graph.get(link.predecessorId);
    if(from){from.children.push(row.id);graph.get(row.id).incoming++;}
  }
  const queue=rows.filter(r=>!graph.get(r.id).incoming).map(r=>r.id);
  let max=0;
  for(const id of queue){
    const node=graph.get(id);
    for(const child of node.children){
      const next=graph.get(child);
      next.depth=Math.max(next.depth,node.depth+1);
      max=Math.max(max,next.depth);
      if(!--next.incoming)queue.push(child);
    }
  }
  const counts=new Map();
  return Object.fromEntries(rows.map(row=>{
    const node=graph.get(row.id);
    const col=node.incoming?max+1:node.depth;
    const slot=counts.get(col)||0;
    counts.set(col,slot+1);
    return [row.id,{x:-col*306,y:slot*175}];
  }));
}

const allowed=id=>canWritePlanning(planningAccessLevel(id,'timeline'));
const describe=project=>planRows(project).map(r=>({
  id:r.id,title:r.title,stage:r.parentPath.at(-1),locked:r.locked,links:r.links,
  start:r.item.scheduleStart,end:r.item.scheduleEnd,progress:taskProgressOf(r.item),
  duration:r.range?r.range.end-r.range.start+1:r.item.scheduleDuration,
}));
export function draftBoard(id){
  if(!allowed(id))return null;
  const base=structuredClone(projectRepository.find(id));
  if(!base)return null;
  const key='saosa:react-board:'+id;
  const rows=describe(base);
  const positions=arrange(rows);
  try{
    const previous=JSON.parse(localStorage.getItem(key));
    for(const row of rows){
      const p=previous?.[row.id];
      if(Number.isFinite(p?.x)&&Number.isFinite(p?.y))positions[row.id]={x:p.x,y:p.y};
    }
  }catch{}
  return {
    initial:{project:base,rows,positions},arrange,
    connect(state,op){
      if(!allowed(id))return {error:'دسترسی ویرایش ندارید'};
      const result=editPlan(state.project,{...op,kind:'link'});
      if(result.error)return result;
      return {...state,project:result.project,rows:describe(result.project)};
    },
    async save(state){
      if(!allowed(id))return {error:'دسترسی ویرایش ندارید'};
      const changed=state.project!==base;
      const notices=[];
      if(changed){
        const saved=projectRepository.updateProject(id,current=>mergePlan(current,base,state.project));
        if(!saved)return {error:'برنامه تغییر کرده است. صفحه را دوباره باز کنید.'};
        markDirty(id);
        persist({local:false});
        if(isSaosaHost()){
          try{
            const snapshot=await confirmSaosaWorkspaceSave();
            const remote=snapshot?.projects?.find(p=>String(p.id)===String(id));
            if(!remote||JSON.stringify(describe(remote))!==JSON.stringify(describe(saved)))throw Error();
          }catch{notices.push('تغییرات محلی اعمال شد ولی ذخیره در سرور تأیید نشد.');}
        }
      }
      try{localStorage.setItem(key,JSON.stringify(state.positions));}
      catch{notices.push('موقعیت باکس‌ها روی این دستگاه ذخیره نشد.');}
      return {changed,notice:notices.join(' ')};
    },
  };
}

let resources;
function loadEditor(){
  if(resources)return resources;
  const url=new URL('./reactGanttBundle.js',import.meta.url);
  url.search=new URL(import.meta.url).search;
  const css=document.createElement('link');
  css.rel='stylesheet';
  css.href=url.href.replace('reactGanttBundle.js','reactGanttBundle.css');
  const ready=new Promise((resolve,reject)=>{css.onload=resolve;css.onerror=reject;});
  document.head.append(css);
  resources=Promise.all([import(url.href),ready]).catch(error=>{
    css.remove();resources=null;throw error;
  });
  return resources;
}

export async function openReactGantt(id,onSaved){
  if(!allowed(id))return;
  const [editor]=await loadEditor();
  if(document.querySelector('dialog.saosa-flow'))return;
  const board=draftBoard(id);
  if(board)editor.mount(board,onSaved);
}
