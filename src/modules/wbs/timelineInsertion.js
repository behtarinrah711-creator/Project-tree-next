// Placement is independent of both WBS membership and schedule dependencies.
export function positionInsertedRows(rows){
  const inserted=rows.filter(row=>row.kind==='workTask' && row.item.ganttPlacement)
    .sort((a,b)=>a.item.createdAt-b.item.createdAt);
  for(const entry of inserted){
    const {above,below}=entry.item.ganttPlacement;
    const previous=rows.find(row=>row.item.id===above);
    const next=rows.find(row=>row.item.id===below);
    if(!previous && !next)continue;
    rows.splice(rows.indexOf(entry),1);
    rows.splice(previous?rows.indexOf(previous)+1:rows.indexOf(next),0,entry);
  }
  return rows;
}

export function addInsertionButtons(names,entries,open){
  const rows=names.querySelectorAll('.wbs-gantt-name');
  rows.forEach((row,index)=>{
    const below=entries[index+1]?.item;
    if(!below && rows.length>1)return;
    const above=entries[index].item;
    const button=names.ownerDocument.createElement('button');
    button.type='button';
    button.className='wbs-gantt-insert-here';
    button.setAttribute('aria-label','افزودن کار بعد از '+above.text+(below?' و قبل از '+below.text:''));
    button.textContent='+';
    button.onclick=()=>open({above:above.id,below:below?.id||''});
    row.prepend(button);
  });
}

export function revealInsertedRow(gantt,index){
  const line=gantt.querySelectorAll('.wbs-gantt-line')[index];
  const target=line?.querySelector('.wbs-gantt-bar,.wbs-gantt-unscheduled');
  if(!target)return false;
  // Wait for the final SVG geometry and sticky scroll owners before centering.
  target.scrollIntoView({block:'center',inline:'center',behavior:'instant'});
  line.classList.add('is-new-task');
  gantt.querySelectorAll('.wbs-gantt-name')[index]?.classList.add('is-new-task');
  return true;
}
