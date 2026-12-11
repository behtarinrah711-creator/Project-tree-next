import assert from 'node:assert/strict';
import test from 'node:test';
import { jalaliDayNumber } from '../../domain/wbs/scheduling.js';
import { executionLane, executionProgressSegments, subtractIntervals } from './timelineExecutionLane.js';

const day = value => jalaliDayNumber('1405/09/'+String(value).padStart(2,'0'));
const interval = (from,to) => ({start:day(from),end:day(to)});
const event = (type,from,to) => ({
  type,day:'1405/09/'+String(from).padStart(2,'0'),multiday:true,
  ...(to?{resumedOn:'1405/09/'+String(to).padStart(2,'0')}:{}),
});

test('completed work ends at its recorded finish and retains both historical stops',()=>{
  const entry={
    actual:{start:day(3),end:day(22)},
    range:{start:day(3),end:day(22)},
    baselines:[{start:day(15),end:day(24)}],
    item:{executionHistory:[event('planned_pause',7,9),event('execution_obstacle',12,14)]},
  };
  const before=structuredClone(entry);
  const lane=executionLane(entry,day(25));
  assert.deepEqual(lane.worked,[interval(3,7),interval(9,12),interval(14,23)]);
  assert.deepEqual(lane.forecast,[]);
  assert.deepEqual(lane.stops.map(({start,end})=>({start,end})),[interval(7,9),interval(12,14)]);
  assert.deepEqual(entry,before);
});

test('in progress uses recorded execution, displays daily inactivity and preserves forecast endpoints',()=>{
  const entry={
    actual:{start:day(3),end:null},
    range:{start:day(15),end:day(24)},
    item:{executionReports:[{reportDay:'1405/09/19'}],
      executionHistory:[{day:'1405/09/16',type:'daily_status',status:'inactive'}]},
  };
  const lane=executionLane(entry,day(21));
  assert.deepEqual(lane.worked,[interval(3,16),interval(17,20)]);
  assert.deepEqual(lane.inactive.map(({start,end})=>({start,end})),[interval(16,17)]);
  assert.deepEqual(lane.forecast,[interval(20,25)]);
  assert.deepEqual(entry.range,interval(15,24));
});

test('an open stop or a late actual finish never extends the saved schedule data',()=>{
  const entry={actual:{start:day(8),end:null},range:interval(8,16),
    item:{executionHistory:[event('execution_obstacle',10)]}};
  const open=executionLane(entry,day(12));
  assert.deepEqual(open.stops.map(({start,end})=>({start,end})),[interval(10,13)]);
  assert.deepEqual(open.forecast,[interval(9,10),interval(13,17)]);
  entry.actual.end=day(18);
  const done=executionLane(entry,day(19));
  assert.deepEqual(done.forecast,[]);
  assert.deepEqual(entry.range,interval(8,16));
});


test('five percent fills five percent of the displayed bar, excluding stops',()=>{
  const segments=subtractIntervals([{start:0,end:20}],[{start:2,end:6}]);
  assert.deepEqual(executionProgressSegments(segments,5),[{start:0,end:0.8}]);
  assert.deepEqual(executionProgressSegments(segments,25),[{start:0,end:2},{start:6,end:8}]);
  assert.deepEqual(executionProgressSegments(segments,100),segments);
  assert.deepEqual(executionProgressSegments(segments,0),[]);
});
