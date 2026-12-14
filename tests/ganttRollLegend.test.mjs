import test from 'node:test';
import assert from 'node:assert/strict';
import {ganttExportAxis,ganttExportDocument,validateGanttExport} from '../src/modules/wbs/ganttExportDocument.js';
import {ganttPdfBlob,paperDimensions} from '../src/modules/wbs/ganttPdfDownload.js';
import {jalaliDayNumber} from '../src/domain/wbs/scheduling.js';

const start=jalaliDayNumber('1405/01/01'),end=start+729;
const settings={start,end,paper:'A1',scale:'day',colorful:true,showProgress:true,showDates:true};
const project={tasks:[{id:1,text:'نما & محوطه'},{id:2,text:'داخلی'},{id:3,text:'استخر'}]};
const entries=Array.from({length:120},(_,i)=>({
  item:{id:100+i,text:'ردیف '+i,kind:'workTask',progress:40},depth:1,
  rootId:i%2+1,branchColor:i%2?'#add8f5':'#fff0a3',range:{start,end}
}));
const render=options=>ganttExportDocument({project,entries},{...settings,...options});

test('roll preserves dates and progress across scales and bypasses only the sheet limit',()=>{
  for(const paper of ['A1','A0','custom']){
    for(const scale of ['day','week','week2','month']){
      const opts={paper,scale,rollWidth:72};
      assert.equal(validateGanttExport(entries,{...settings,...opts}),'');
      const html=render(opts);
      assert.equal(html.match(/<section/g).length,1);
      assert.equal(html.match(/۴۰٪/g).length,120);
      assert.match(html,/width="304"/);
    }
  }
  assert.ok(validateGanttExport(entries,{...settings,paper:'A3'}));
  assert.ok(validateGanttExport(entries,{...settings,paper:'custom',rollWidth:NaN}));
  assert.ok(validateGanttExport(entries,{...settings,end:start-1}));
  assert.match(validateGanttExport([{...entries[0],branchColor:''}],settings),/کد رنگ/);
  assert.equal(ganttExportAxis(start,start+4500,'month').at(-1).endDay,start+4500);
});

test('legend uses visible roots once, wraps under the heading and repeats on sheets',()=>{
  const html=render({});
  assert.equal(html.match(/نما &amp; محوطه/g).length,1);
  assert.equal(html.match(/داخلی/g).length,1);
  assert.doesNotMatch(html,/استخر/);
  assert.ok(html.indexOf('gantt-print-legend')<html.indexOf('gantt-print-grid'));
  for(const opts of [{showLegend:false},{colorful:false}])assert.doesNotMatch(render(opts),/gantt-print-legend/);
  const sheets=render({paper:'A4',end:start+6}).split('<section').slice(1);
  assert.ok(sheets.length>1);
  for(const sheet of sheets)assert.match(sheet,/gantt-print-legend/);
});

test('PDF tiles share one auto-height roll page, standard sheets remain separate',async()=>{
  const tile={pixelWidth:100,pixelHeight:150,bytes:new Uint8Array([1,2])};
  for(const [paper,width] of [['A1',594],['A0',841],['custom',720]]){
    assert.equal(paperDimensions(paper,'landscape',72)[0],width);
    const pdf=await ganttPdfBlob([tile,tile],paper,'portrait',72).text();
    assert.match(pdf,/\/Count 1 /);
    const [,w,h]=pdf.match(/MediaBox \[0 0 ([\d.]+) ([\d.]+)/);
    assert.ok(Math.abs(w*25.4/72-width)<.01);
    assert.ok(Math.abs(h*25.4/72-((width-16)*3+16))<.01);
  }
  assert.match(await ganttPdfBlob([tile,tile],'A3','portrait').text(),/\/Count 2 /);
});
