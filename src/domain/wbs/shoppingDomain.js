import { projectInterruptionForecast } from './scheduling.js';
import { activeWorkTasks } from './workTaskModel.js';
import { isWork, canHoldWorkTasks, lineTotal } from './normalize.js';
import { executionStatus, timeState, tehranTodayJalali } from './todayDomain.js';

export const SHOPPING_MODES = Object.freeze(['overdue','today','future','pending','unscheduled','waiting','blocked']);

function purchaseAmount(entity){
  return entity?.workId ? Math.max(0, Number(entity.amount) || 0) : Math.max(0, lineTotal(entity));
}

export function collectShoppingItems(project, today = tehranTodayJalali(), {includeApproved=false}={}){
  const result = [];
  const walk = (nodes, ancestors = []) => (nodes || []).forEach(node => {
    if(!node || node.trashed) return;
    const title = node.text || node.title || '';
    if(canHoldWorkTasks(node)){
      const tasks = activeWorkTasks(node);
      if(tasks.length){
        tasks.filter(task => task.type === 'خرید' && (includeApproved || executionStatus(task) !== 'approved')).forEach(task => result.push({
          id:String(task.id), kind:'task', entity:task, work:node, workId:String(node.id),
          path:[...ancestors, title].filter(Boolean), mode:timeState(task,today,{includeInterruptions:false}), amount:purchaseAmount(task),
        }));
      }else if(isWork(node) && node.type === 'خرید' && (includeApproved || executionStatus(node) !== 'approved')){
        result.push({ id:String(node.id), kind:'work', entity:node, work:node, workId:String(node.id), path:[...ancestors].filter(Boolean), mode:timeState(node,today,{includeInterruptions:false}), amount:purchaseAmount(node) });
      }
    }
    walk(node.subtasks, [...ancestors, title]);
  });
  walk(projectInterruptionForecast(project).project?.tasks || []);
  for(const entity of project.standaloneWorks||[]){
    if(entity?.type!=='خرید' || entity.trashed || (!includeApproved && executionStatus(entity)==='approved'))continue;
    result.push({id:String(entity.id),kind:'standalone',entity,work:entity,workId:entity.id,path:[],
      mode:timeState(entity,today,{includeInterruptions:false}),amount:entity.amount||0});
  }
  return result.sort((a,b)=>String(a.entity.scheduleStart||'9999').localeCompare(String(b.entity.scheduleStart||'9999')));
}

export function matchesPurchaseMode(item,mode,today){
  return (mode==='waiting'||mode==='blocked'?timeState(item.entity,today):item.mode)===mode;
}

export function shoppingItemsForMode(project, mode, today = tehranTodayJalali()){
  return collectShoppingItems(project, today).filter(item => matchesPurchaseMode(item,mode,today));
}

export function shoppingStatusLabel(entity){
  return ({ not_started:'خرید شروع نشده', in_progress:'در حال پیگیری خرید', pending_approval:'در انتظار تأیید خرید', approved:'خرید تأیید شده' })[executionStatus(entity)] || 'خرید شروع نشده';
}
