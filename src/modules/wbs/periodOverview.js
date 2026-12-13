import {sliceShare} from '../../domain/wbs/costline.js';

export function summarizePeriods(buckets, coveredIn){
  const groups = new Map();
  const total = {label:'جمع کل', amounts:new Map(), estimate:0, funded:0};
  let owner = 0, petty = 0;
  for(const bucket of buckets){
    for(const work of bucket.works){
      const label = work.path?.split(' ← ')[0] || work.text;
      if(!groups.has(label)) groups.set(label,{label, amounts:new Map(), estimate:0, funded:0, works:new Map()});
      const group = groups.get(label);
      if(!group.works.has(work.id)){
        group.works.set(work.id,{label:[work.path,work.text].filter(Boolean).join(' · '),
          amounts:new Map(),estimate:0,funded:0});
      }
      const funded = Math.min(work.sliceAmount,coveredIn(work.id,bucket));
      for(const row of [group,group.works.get(work.id),total]){
        row.amounts.set(bucket,(row.amounts.get(bucket)||0)+work.sliceAmount);
        row.estimate += work.sliceAmount;
        row.funded += funded;
      }
      owner += sliceShare(work,bucket,'owner');
      petty += sliceShare(work,bucket,'petty');
    }
  }
  return {groups,total,owner,petty};
}

export function paintOverview(host,buckets,coveredIn,money,selectPeriod){
  host.replaceChildren();
  const {groups,total,owner,petty} = summarizePeriods(buckets,coveredIn);
  if(!groups.size) return;
  const unknown = total.estimate-owner-petty;
  function add(parent,tag,text,style){
    const node = document.createElement(tag);
    if(text!=null) node.textContent=text;
    if(style) node.className=style;
    parent.append(node);
    return node;
  }
  const cards = add(host,'div',null,'plan-summary');
  for(const [label,value] of [['جمع برآورد',total.estimate],['تأمین‌شده',total.funded],
    ['کسری',total.estimate-total.funded],['مسیر تأمین نامشخص',unknown]]){
    const card = add(cards,'div',label);
    add(card,'strong',money(value),label==='کسری' && value>0?'plan-short':'');
    add(card,'small','تومان');
  }
  if(total.estimate>0){
    const share = add(host,'div',null,'plan-share');
    const ns = 'http://www.w3.org/2000/svg';
    const ring = document.createElementNS(ns,'svg');
    ring.setAttribute('viewBox','0 0 100 100');
    ring.setAttribute('aria-hidden','true');
    let offset = 0;
    for(const amount of [owner,petty,unknown]){
      const arc = document.createElementNS(ns,'circle');
      const portion = 100*amount/total.estimate;
      for(const [key,value] of Object.entries({cx:50,cy:50,r:39,pathLength:100,
        'stroke-dasharray':portion+' 100','stroke-dashoffset':-offset})){
        arc.setAttribute(key,String(value));
      }
      ring.append(arc);
      offset+=portion;
    }
    share.append(ring);
    add(share,'span','کارفرما · '+money(owner)+' تومان');
    add(share,'span','تنخواه · '+money(petty)+' تومان');
    if(unknown) add(share,'span','نامشخص · '+money(unknown)+' تومان');
  }
  const wrap = add(host,'div',null,'plan-periods');
  const table = add(wrap,'table');
  const head = table.createTHead().insertRow();
  add(head,'th','مرحله (تومان)');
  for(const bucket of buckets){
    const button = add(add(head,'th'),'button',bucket.label);
    button.type='button';
    button.onclick=()=>selectPeriod(bucket);
  }
  for(const title of ['جمع بازه','تأمین‌شده','کسری']) add(head,'th',title);
  const body = table.createTBody();
  function fill(row,group){
    const heading=add(row,'th');
    heading.scope='row';
    for(const bucket of buckets) add(row,'td',money(group.amounts.get(bucket)||0));
    add(row,'td',money(group.estimate));
    add(row,'td',money(group.funded));
    add(row,'td',money(group.estimate-group.funded),group.estimate>group.funded?'plan-short':'');
    return heading;
  }
  for(const group of groups.values()){
    const heading=fill(body.insertRow(),group);
    const toggle=add(heading,'button',group.label);
    toggle.type='button';
    toggle.setAttribute('aria-expanded','false');
    const children=[];
    toggle.onclick=()=>{
      const open=toggle.getAttribute('aria-expanded')==='false';
      if(!children.length){
        for(const work of group.works.values()){
          const child=body.insertRow(heading.parentElement.sectionRowIndex+1+children.length);
          fill(child,work).textContent=work.label;
          children.push(child);
        }
      }
      toggle.setAttribute('aria-expanded',String(open));
      for(const row of children) row.hidden=!open;
    };
  }
  fill(table.createTFoot().insertRow(),total).textContent=total.label;
}
