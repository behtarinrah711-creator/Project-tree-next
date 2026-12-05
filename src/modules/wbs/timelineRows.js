import { stageGanttColor } from '../../domain/wbs/stageGanttColors.js';
import { isStage } from '../../domain/wbs/normalize.js';
import { scheduleRangeOf } from '../../domain/wbs/scheduling.js';
import { activeWorkTasks } from '../../domain/wbs/workTaskModel.js';
import { isExpanded } from './wbsExpandState.js';
import { ganttOrderMode, isGanttLevelVisible } from './timelineViewOptions.js';

export const timelineByElement = new WeakMap();

function compareTimelineDates(a, b){
  const aStart = a.range?.start;
  const bStart = b.range?.start;
  const aScheduled = Number.isFinite(aStart);
  const bScheduled = Number.isFinite(bStart);
  if(aScheduled !== bScheduled) return aScheduled ? -1 : 1;
  if(!aScheduled) return 0;
  return aStart - bStart;
}

export function sortTimelineRows(rows, orderMode = 'date', savedOrder = []){
  if(orderMode === 'wbs') return rows;
  if(orderMode === 'saved'){
    const rank = new Map((Array.isArray(savedOrder) ? savedOrder : []).map((id,index) => [id,index]));
    const workRows = rows.filter(row => row.kind === 'workTask').sort((a,b) =>
      (rank.get(String(a.item.id)) ?? rank.size) - (rank.get(String(b.item.id)) ?? rank.size));
    let index = 0;
    return rows.map(row => row.kind === 'workTask' ? workRows[index++] : row);
  }

  return [...rows].sort(compareTimelineDates);
}

// Both the base DOM and its SVG details must consume the same ordered rows.
// Legacy work nodes remain grouping stages without rewriting stored data.
export function buildTimelineRows(items, projectId, {
  visible = isGanttLevelVisible,
  branchKeys,
  expanded = itemId => isExpanded(projectId, itemId),
  orderMode = ganttOrderMode(),
  showWorkParents = false,
  savedOrder,
} = {}){
  let maxDepth = 0;
  const measure = (nodes, depth = 0) => (nodes || []).filter(node => node && !node.trashed).forEach(node => {
    maxDepth = Math.max(maxDepth, depth);
    measure(node.subtasks, depth + 1);
  });
  measure(items);
  const rows = [];
  const visit = (nodes, depth = 0, visibleDepth = 0, rootId = null, rootColor = '') => (nodes || []).filter(node => node && !node.trashed).forEach(item => {
    const branchRootId = rootId || item.id;
    const kind = isStage(item) ? 'stage' : 'work';
    const branchColor = rootId === null ? stageGanttColor(item.ganttColor) : rootColor;
    const tasks = activeWorkTasks(item);
    const hasDirectSubwork = kind === 'work' && tasks.some(task => task.isSubwork && !task.parentTaskId);
    const parentKind=hasDirectSubwork && showWorkParents?'workTask':kind;
    const shown = (!hasDirectSubwork || showWorkParents) && (!branchKeys || branchKeys.has('branch:'+item.id)) && visible({item, kind:parentKind, depth});
    if(shown) rows.push({item, kind, grouping:true, depth:visibleDepth, sourceDepth:depth,
      range:scheduleRangeOf(item), shadeLevel:Math.max(1, maxDepth - depth + 1), rootId:branchRootId,branchColor});
    const childDepth = visibleDepth + (shown ? 1 : 0);
    if(shown && !expanded(item.id)) return;
    visit(item.subtasks, depth + 1, childDepth, branchRootId, branchColor);
    const addTask=(task,sourceDepth)=>{
      const children=tasks.filter(child=>String(child.parentTaskId || '')===String(task.id));
      if(children.length){
        for(const child of children)addTask(child,sourceDepth+1);
        if(!showWorkParents)return;
      }
      const taskItem={...task,kind:'workTask',text:task.title,parentWork:item};
      if((!branchKeys || branchKeys.has('task:'+item.id+':'+task.id))
        && visible({item:taskItem,kind:'workTask',depth:sourceDepth})){
        rows.push({item:taskItem,kind:'workTask',depth:childDepth,sourceDepth,
          range:scheduleRangeOf(taskItem),shadeLevel:0,rootId:branchRootId,branchColor});
      }
    };
    for(const task of tasks.filter(task=>!task.parentTaskId))addTask(task,depth+1);
  });
  visit(items);
  return sortTimelineRows(rows, orderMode, savedOrder);
}
