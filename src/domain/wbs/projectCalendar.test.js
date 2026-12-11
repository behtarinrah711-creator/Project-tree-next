import assert from 'node:assert/strict';
import test from 'node:test';
import {closedProjectDates, isProjectClosed} from './projectCalendar.js';
import {jalaliDayNumber, projectInterruptionForecast} from './scheduling.js';

test('Friday closures are overridable per date and do not reschedule project tasks',()=>{
  const friday='1405/09/20',saturday='1405/09/21',nextFriday='1405/09/27';
  const base={tasks:[{id:'work',kind:'work',scheduleStart:'1405/09/19',scheduleEnd:saturday}]};
  const fixed={...base,settings:{calendarDayOverrides:{[friday]:'open',[saturday]:'closed'}}};
  assert.equal(isProjectClosed(base,friday),true);
  assert.equal(isProjectClosed(fixed,friday),false);
  assert.equal(isProjectClosed(fixed,saturday),true);
  assert.equal(isProjectClosed(fixed,nextFriday),true);
  assert.equal(isProjectClosed({...base,settings:{closedWeekdays:[]}},friday),false);
  assert.equal(isProjectClosed({...base,settings:{closedWeekdays:[6]}},saturday),true);
  const start=jalaliDayNumber(friday),end=jalaliDayNumber(nextFriday)+1;
  assert.deepEqual(closedProjectDates(fixed,start,end),[start+1,end-1]);
  assert.deepEqual(projectInterruptionForecast(fixed).project.tasks,projectInterruptionForecast(base).project.tasks);
});
