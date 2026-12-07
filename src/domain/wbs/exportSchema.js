import { projectRepository } from '../../data/projectRepository.js';
import { normalizeItem } from './normalize.js';
import { nowIso } from './timestamps.js';
import { projectEstimateTotal } from './estimate.js';

export const WBS_EXPORT_SCHEMA = 'wbs-export-v1';

function strip(item){
  const node = normalizeItem(item);
  return {
    id: node.id,
    kind: node.kind,
    text: node.text,
    status: node.status,
    progress: node.progress,
    progressWeight: node.progressWeight,
    type: node.type,
    priority: node.priority,
    quantity: node.quantity,
    unit: node.unit,
    unitCost: node.unitCost,
    activityIds: node.activityIds,
    description: node.description,
    scheduleStart: node.scheduleStart,
    scheduleEnd: node.scheduleEnd,
    assigneeContactId:node.assigneeContactId,
    contractorContactId:node.contractorContactId,
    completionState:node.completionState,
    workflowStatus:node.workflowStatus,
    completionSubmittedAt:node.completionSubmittedAt || null,
    actualFinishDay:node.actualFinishDay || null,
    approvedAt:node.approvedAt || null,
    executionReports:node.executionReports,
    executionComments:node.executionComments,
    executionHistory:node.executionHistory,
    predecessorIds:node.predecessorIds || [],
    createdAt: node.createdAt || null,
    updatedAt: node.updatedAt || null,
    workTasks:(node.workTasks || []).filter(task => !task.trashed).map(task => ({
      id:task.id,
      workId:node.id,
      title:task.title,
      type:task.type,
      scheduleStart:task.scheduleStart,
      scheduleEnd:task.scheduleEnd,
      priority:task.priority,
      assigneeContactId:task.assigneeContactId,
      activityId:task.activityId || '',
      activityIds:task.activityId ? [task.activityId] : [],
      counterpartyContactId:task.counterpartyContactId,
      contractorContactId:task.contractorContactId,
      weight:Number(task.weight) || 1,
      progress:Number(task.progress) || 0,
      amount:Number(task.amount) || 0,
      predecessorIds:Array.isArray(task.predecessorIds) ? task.predecessorIds : [],
      completed:Boolean(task.completed || task.done),
      completedAt:task.completedAt || null,
      completionSubmittedAt:task.completionSubmittedAt || null,
      actualFinishDay:task.actualFinishDay || null,
      approvedAt:task.approvedAt || null,
      completionState:task.completionState || (task.completed ? 'approved' : 'incomplete'),
      workflowStatus:task.workflowStatus || 'not_started',
      hasContract:Boolean(task.hasContract),
      hasProgressReport:Boolean(task.hasProgressReport),
      ...(task.type==='خرید' && {
        purchaseFinanceApproval:task.purchaseFinanceApproval || '',
        purchasePaymentRoute:task.purchasePaymentRoute || '',
        purchaseCustodianId:task.purchaseCustodianId || '',
      }),
      hasInvoice:Boolean(task.hasInvoice),
      hasPreInvoice:Boolean(task.hasPreInvoice),
      ...(task.type==='خرید' && Array.isArray(task.purchaseItems) && {purchaseItems:task.purchaseItems}),
      ...(task.type==='خرید' && task.purchaseQuote && {purchaseQuote:task.purchaseQuote}),
      ...(task.type==='خرید' && task.purchaseOrder && {purchaseOrder:task.purchaseOrder}),
      hasLaborPayroll:Boolean(task.hasLaborPayroll),
      isRental:Boolean(task.isRental),
      executionReports:task.executionReports || [],
      executionComments:task.executionComments || [],
      executionHistory:task.executionHistory || [],
      createdAt:task.createdAt || null,
      updatedAt:task.updatedAt || null,
    })),
    children: (node.subtasks || []).filter(x => !x.trashed).map(strip),
  };
}

export function exportProjectWbs(projectId, clock){
  const project = projectRepository.find(projectId);
  if(!project) return null;
  const tasks = Array.isArray(project.tasks) ? project.tasks.filter(x => !x.trashed) : [];
  const general = (project.generalConditions || []).filter(x => !x.trashed);
  return {
    schema: WBS_EXPORT_SCHEMA,
    version: 1,
    projectId: project.id,
    projectName: project.name || '',
    plannedFinish:project.plannedFinish || '',
    exportedAt: nowIso(clock),
    items: tasks.map(strip),
    generalConditions: general.map(item => ({
      id: item.id,
      title: item.title,
      quantity: Number(item.quantity) || 0,
      unit: item.unit || '',
      unitCost: Number(item.unitCost) || 0,
      createdAt: item.createdAt || null,
      updatedAt: item.updatedAt || null,
    })),
    totals: {
      wbs: projectEstimateTotal(tasks, []),
      general: projectEstimateTotal([], general),
      project: projectEstimateTotal(tasks, general),
    },
  };
}

export function validateWbsExport(payload){
  if(!payload || payload.schema !== WBS_EXPORT_SCHEMA) return { ok:false, code:'schema' };
  if(!Array.isArray(payload.items)) return { ok:false, code:'items' };
  return { ok:true };
}
