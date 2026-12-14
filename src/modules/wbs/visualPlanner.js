import {projectRepository} from '../../data/projectRepository.js';
import {planRows,editPlan,planSession,mergePlan} from '../../domain/wbs/visualPlan.js';
import {scheduleDate,tehranTodayDayNumber} from '../../domain/wbs/scheduling.js';
import {canWritePlanning,planningAccessLevel} from '../roleManagement/planningAccess.js';
import {markDirty,persist} from '../../sync/persistAdapter.js';
import {confirmSaosaWorkspaceSave,isSaosaHost} from '../../cloud/saosaWorkspaceSync.js';
import {toPersianDigits as fa} from '../../ui/digits.js';
import {setGanttOrderMode} from './timelineViewOptions.js';

const H=68,head=42;
const date=day=>fa(scheduleDate(day));
const fmt=day=>date(day).slice(5);
const clamp=(v,min,max)=>Math.max(min,Math.min(v,max));
const escape=text=>String(text??'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;');
const labels={FS:'پایان به شروع',SS:'شروع به شروع',FF:'پایان به پایان'};
const help='وسط نوار را بکشید یا برای تغییر یک‌روزه روی آن بزنید. برای پیمایش، فضای خالی را بکشید.';
const linkHelp='از دایرهٔ کار اول به دایرهٔ کار بعد بکشید یا آن‌ها را به‌ترتیب لمس کنید.';

export function openVisualPlanner(projectId,onSaved){
  const allowed=()=>canWritePlanning(planningAccessLevel(projectId,'timeline'));
  if(!allowed())return;
  const original=structuredClone(projectRepository.find(projectId));
  if(!original)return;
  const session=planSession(original);
  const dialog=document.createElement('dialog');
  dialog.className='vp-screen';
  dialog.dir='rtl';
  dialog.setAttribute('aria-label','چیدمان گرافیکی');
  dialog.innerHTML=`
    <header><strong>چیدمان گرافیکی</strong><button data-k="fit">نمای کامل</button>
      <button data-k="undo" aria-label="برگرداندن">↶</button><button data-k="redo" aria-label="انجام دوباره">↷</button>
    </header>
    <div class="vp-tools">
      <button data-k="link" aria-pressed="false">اتصال</button>
      <label><input type="checkbox"> بعدی‌های همین مرحله</label>
      <button data-k="minus" aria-label="کوچک‌نمایی">−</button><button data-k="plus" aria-label="بزرگ‌نمایی">＋</button>
    </div>
    <output aria-live="polite"></output>
    <div class="vp-scroll" dir="ltr">
      <div class="vp-axis"></div><div class="vp-corner">کار و مرحله</div>
      <div class="vp-plot"></div><div class="vp-names" dir="rtl"></div>
    </div>
    <section class="vp-quick" hidden>
      <strong></strong>
      <div><button data-k="earlier">۱ روز زودتر</button><button data-k="later">۱ روز دیرتر</button>
      <button data-k="shorter">مدت −</button><button data-k="longer">مدت +</button></div>
      <div class="vp-links"></div><button data-k="done">بستن</button>
    </section>
    <section class="vp-editor" hidden>
      <strong></strong><div><select aria-label="نوع رابطه">
      <option value="FS">پایان به شروع</option><option value="SS">شروع به شروع</option><option value="FF">پایان به پایان</option>
      </select><label>فاصله <input type="number" step="1" aria-label="فاصله به روز"> روز</label></div>
      <div><button data-k="cancelLink">بستن</button><button data-k="remove">حذف رابطه</button><button data-k="ok">ثبت رابطه</button></div>
    </section>
    <footer><button data-k="cancel">انصراف</button><button data-k="apply">اعمال تغییرات</button></footer>`;
  const q=s=>dialog.querySelector(s),btn=k=>q('[data-k="'+k+'"]');
  const sc=q('.vp-scroll'),plot=q('.vp-plot'),axis=q('.vp-axis'),names=q('.vp-names'),editor=q('.vp-editor');
  const quick=q('.vp-quick');
  let selected=null;
  const say=message=>{q('output').textContent=message;};
  let rows=planRows(original),dayWidth=40,linking=false,source=null,drag=null,editing=null,busy=false;
  const dates=rows.flatMap(r=>r.range?[r.range.start,r.range.end]:[]);
  const first=dates.length?Math.min(...dates):tehranTodayDayNumber();
  let low=first-31,high=(dates.length?Math.max(...dates):first)+60;
  const x=day=>(high-day)*dayWidth;
  const width=()=>x(low)+dayWidth;
  const center=i=>i*H+H/2;
  const port=(r,side)=>side==='S'?x(r.range.start)+dayWidth:x(r.range.end);
  const locate=day=>{sc.scrollLeft=x(day)-Math.max(30,sc.clientWidth-names.offsetWidth-2*dayWidth);};
  function fit(){
    const limits=rows.flatMap(r=>r.range?[r.range.start,r.range.end]:[]);
    const from=limits.length?Math.min(...limits):first;
    const through=limits.length?Math.max(...limits):first;
    const room=sc.clientWidth-names.offsetWidth;
    dayWidth=clamp(Math.floor((room-36)/(through-from+1)),3,40);
    render();
    sc.scrollLeft=x(from)+dayWidth-room+18;
    showAxis();
  }
  function showAxis(){
    const stride=Math.ceil(39/dayWidth);
    let ticks='';
    const start=Math.max(0,Math.floor(sc.scrollLeft/dayWidth/stride)-1);
    for(let i=start*stride;i<=Math.min(high-low,(sc.scrollLeft+sc.clientWidth)/dayWidth+stride);i+=stride){
      const day=high-i;
      ticks+='<text x="'+(x(day)+dayWidth/2)+'" y="26" text-anchor="middle">'+fmt(day)+'</text>';
    }
    axis.innerHTML=`<svg width="${width()}" height="${head}">${ticks}</svg>`;
  }
  function draw(view=rows,highlight=new Set()){
    const height=Math.max(H,view.length*H),w=width();
    const positions=new Map(view.map((row,i)=>[row.id,i]));
    const lines=[],bars=[];
    view.forEach((r,i)=>{
      const y=center(i);
      if(!r.range){
        bars.push(`<rect data-add="${i}" x="0" y="${i*H}" width="${w}" height="${H}" fill="transparent"/>`);
        return;
      }
      const left=port(r,'F'),right=port(r,'S'),len=right-left;
      const small=len<44;
      r.links.forEach((link,j)=>{
        const k=positions.get(link.predecessorId),from=view[k];
        if(!from?.range)return;
        const a=port(from,link.type[0]),b=port(r,link.type[1]);
        const out=a+(link.type[0]==='S'?12:-12),into=b+(link.type[1]==='S'?12:-12);
        const mid=center(k)+(i>k?H/2:-H/2);
        const d=`M${a} ${center(k)} H${out} V${mid} H${into} V${y} H${b}`;
        lines.push(`<path d="${d}" stroke="#64748b" stroke-width="1.6" marker-end="url(#vp-arrow)"/>
          <path data-line="${i},${j}" d="${d}" stroke="transparent" stroke-width="15" pointer-events="stroke"/>`);
      });
      const color=r.locked?'#87909c':highlight.has(r.id)?'#087a65':r.item.scheduleMode==='auto'?'#5252a3':'#205e86';
      bars.push(`<g><rect data-drag="move" data-i="${i}" x="${left}" y="${y-18}" width="${len}" height="36" rx="8" fill="${color}"/>
        <text x="${(left+right)/2}" y="${y+4}" fill="white" text-anchor="middle" pointer-events="none">${len>=60?fa(len/dayWidth)+' روز':len>16?fa(len/dayWidth):''}</text>`);
      for(const side of ['S','F']){
        const cx=port(r,side),active=source?.id===r.id && source.side===side;
        if(linking)bars.push(`<circle data-drag="${side}" data-i="${i}" cx="${cx}" cy="${y}" r="11" fill="${active?'#ffc458':'white'}" stroke="#1b5079" stroke-width="3"/>`);
        else if(!r.locked && !small)bars.push(`<rect data-drag="${side}" data-i="${i}" x="${cx-10}" y="${y-20}" width="20" height="40" fill="transparent"/>
          <path d="M${cx+(side==='F'?4:-4)} ${y-6}v12" stroke="white" stroke-width="2" pointer-events="none"/>`);
      }
      bars.push('</g>');
    });
    plot.innerHTML=`<svg width="${w}" height="${height}" xmlns="http://www.w3.org/2000/svg">
      <defs><pattern id="vp-grid" width="${dayWidth}" height="${H}" patternUnits="userSpaceOnUse"><path d="M0 ${H}V0H${dayWidth}" fill="none" stroke="#d7dfe7"/></pattern>
      <marker id="vp-arrow" viewBox="0 0 8 8" refX="8" refY="4" markerWidth="5" markerHeight="5" orient="auto"><path d="M0 0L8 4L0 8Z" fill="#64748b"/></marker></defs>
      <rect width="100%" height="100%" fill="url(#vp-grid)"/><g fill="none">${lines.join('')}</g>${bars.join('')}
      <path class="vp-wire" fill="none" stroke="#087a65" stroke-width="3" stroke-dasharray="6 4" pointer-events="none"/></svg>`;
  }
  function render(){
    rows=planRows(session.value);
    const oldHigh=high;
    for(const r of rows)if(r.range){low=Math.min(low,r.range.start-14);high=Math.max(high,r.range.end+14);}
    names.innerHTML=rows.map((r,i)=>`<button data-drag="order" data-i="${i}" title="${escape(r.title).replaceAll('"','&quot;')}">
      <b>${r.locked?'🔒':'⠿'} ${escape(r.title)}</b><small>${escape(r.parentPath.at(-1))}</small>
      <small>${r.range?fmt(r.range.start)+' – '+fmt(r.range.end):'بدون تاریخ'}${r.links.length?' · ⛓'+fa(r.links.length):''}</small></button>`).join('');
    draw();showAxis();
    sc.scrollLeft+=(high-oldHigh)*dayWidth;
    btn('undo').disabled=!session.dirty;
    btn('redo').disabled=!session.canRedo;
    btn('apply').disabled=!session.dirty;
    btn('link').setAttribute('aria-pressed',String(linking));
    say(rows.length?(linking?linkHelp:help):'ابتدا یک کار به درخت پروژه اضافه کنید.');
  }
  function resetEditor(){
    source=null;editing=null;editor.hidden=true;quick.hidden=true;selected=null;
  }
  function commit(result){
    if(result.error){draw();say(result.error);return;}
    session.commit(result.project);
    resetEditor();render();
    if(result.pinned?.length)say('شروع این کار دستی شد. پیش‌نیازهای آن حفظ شدند.');
  }
  function inspect(r){
    if(r.locked){say('زمان «'+r.title+'» به دلیل اجرا، توقف، بازنگری یا داشتن زیرکار قفل است.');return;}
    resetEditor();
    selected=r;
    quick.hidden=false;
    quick.querySelector('strong').textContent=r.title+' · '+date(r.range.start)+' تا '+date(r.range.end);
    btn('shorter').disabled=r.range.start===r.range.end;
    const links=quick.querySelector('.vp-links');
    links.replaceChildren();
    for(const l of r.links){
      const b=document.createElement('button');
      b.textContent='ویرایش '+labels[l.type]+' با '+(rows.find(a=>a.id===l.predecessorId)?.title||'مرحله');
      b.onclick=()=>editLink(r,l.predecessorId,l.type,l);
      links.append(b);
    }
    say(r.links.length?'پیش‌نیاز ممکن است مانع شروع زودتر شود. برای تنظیم فاصله روی رابطه بزنید.':'زمان یا مدت کار را تغییر دهید.');
  }
  function editLink(target,from,type,link){
    quick.hidden=true;selected=null;
    if(target.locked){say('رابطهٔ کار قفل‌شده قابل تغییر نیست');return;}
    editing={kind:'link',id:target.id,source:from};
    editor.hidden=false;
    editor.querySelector('strong').textContent=(rows.find(r=>r.id===from)?.title||'پیش‌نیاز')+' ← '+target.title;
    editor.querySelector('select').value=type;
    editor.querySelector('input').value=link?.lagDays??0;
    btn('remove').hidden=!link;
    say('فاصلهٔ مثبت برای تأخیر و منفی برای همپوشانی است.');
  }
  function connect(a,b){
    source=null;
    draw();
    if(a.id===b.id || !labels[a.side+b.side]){say('دو کار متفاوت و اتصال پایان به شروع، شروع به شروع یا پایان به پایان را انتخاب کنید.');return;}
    const target=rows.find(r=>r.id===b.id);
    const existing=target.links.find(l=>l.predecessorId===a.id);
    editLink(target,a.id,a.side+b.side,existing);
  }
  const pos=e=>{
    const box=plot.getBoundingClientRect();
    return {x:e.clientX-box.left,y:e.clientY-box.top};
  };
  function endpoint(p){
    const row=rows[Math.floor(p.y/H)];
    if(!row?.range)return null;
    const side=Math.abs(port(row,'S')-p.x)<Math.abs(port(row,'F')-p.x)?'S':'F';
    return Math.abs(port(row,side)-p.x)<=23?{id:row.id,side}:null;
  }
  function preview(e){
    const d=drag;
    const point=pos(e),r=rows[d.i];
    if(d.kind==='pan'){
      sc.scrollLeft=d.left+d.clientX-e.clientX;
      sc.scrollTop=d.top+d.clientY-e.clientY;
      return;
    }
    if(d.kind==='order'){
      const to=clamp(Math.floor(point.y/H),0,rows.length-1);
      if(d.to===to)return;
      d.to=to;
      for(const [i,node] of [...names.children].entries())node.classList.toggle('vp-target',i===to);
      say('جایگاه '+fa(to+1)+' · '+rows[to].title);
      return;
    }
    if(linking){
      q('.vp-wire').setAttribute('d',`M${port(r,d.kind)} ${center(d.i)} L${point.x} ${point.y}`);
      const target=endpoint(point);
      say(target && target.id!==r.id ? labels[d.kind+target.side]||'اتصال نامعتبر' : linkHelp);
      return;
    }
    const delta=Math.round((d.origin.x-point.x)/dayWidth);
    if(delta===d.delta)return;
    d.delta=delta;
    const start=d.kind==='F'?r.range.start:Math.min(r.range.start+delta,d.kind==='S'?r.range.end:Infinity);
    const end=d.kind==='S'?r.range.end:Math.max(r.range.end+delta,start);
    d.result=editPlan(session.value,{kind:'range',id:r.id,start,end,group:q('input[type=checkbox]').checked});
    if(d.result.error){say(d.result.error);draw();return;}
    const next=planRows(d.result.project);
    const changed=new Set(next.filter((v,i)=>v.range?.start!==rows[i].range?.start||v.range?.end!==rows[i].range?.end).map(v=>v.id));
    draw(next,changed);
    const actual=next[d.i].range;
    say(date(actual.start)+' تا '+date(actual.end)+' · '+fa(actual.end-actual.start+1)+' روز · تغییر '+fa(changed.size)+' کار'+(d.result.pinned?.length?' · شروع دستی':''));
  }
  let frame=0;
  function tick(){
    frame=0;
    if(!drag)return;
    const e=drag.last;
    if(drag.kind==='pan'){preview(e);return;}
    if(!drag.moved)return;
    const rect=sc.getBoundingClientRect();
    const left=sc.scrollLeft,top=sc.scrollTop;
    if(drag.kind!=='order')sc.scrollLeft+=e.clientX<rect.left+22?-9:e.clientX>names.getBoundingClientRect().left-22?9:0;
    if(linking||drag.kind==='order')sc.scrollTop+=e.clientY<rect.top+head+22?-8:e.clientY>rect.bottom-22?8:0;
    preview(e);
    if(left!==sc.scrollLeft||top!==sc.scrollTop)frame=requestAnimationFrame(tick);
  }
  sc.addEventListener('pointerdown',e=>{
    if(drag||busy||!editor.hidden||!e.isPrimary||e.button!==0)return;
    const hit=e.target.closest('[data-drag]');
    if(!hit){
      if(plot.contains(e.target)){
        sc.setPointerCapture(e.pointerId);
        drag={pointer:e.pointerId,kind:'pan',clientX:e.clientX,clientY:e.clientY,
          left:sc.scrollLeft,top:sc.scrollTop,last:e,tap:e.target.dataset};
      }
      return;
    }
    quick.hidden=true;selected=null;
    const i=Number(hit.dataset.i),r=rows[i],kind=hit.dataset.drag;
    if(kind!=='order' && !linking && r.locked){say('کار اجراشده، دارای توقف یا دارای زیرکار قفل است.');return;}
    if(linking && kind==='move'){say('دایرهٔ ابتدا یا انتهای نوار را بگیرید.');return;}
    e.preventDefault();
    sc.setPointerCapture(e.pointerId);
    drag={pointer:e.pointerId,i,kind,origin:pos(e),last:e,clientX:e.clientX,clientY:e.clientY};
  });
  sc.addEventListener('pointermove',e=>{
    if(drag?.pointer!==e.pointerId)return;
    if(Math.hypot(e.clientX-drag.clientX,e.clientY-drag.clientY)>5)drag.moved=true;
    drag.last=e;
    if(!frame)frame=requestAnimationFrame(tick);
  });
  function stop(){
    cancelAnimationFrame(frame);frame=0;
    const old=drag;
    drag=null;
    if(old && sc.hasPointerCapture(old.pointer))sc.releasePointerCapture(old.pointer);
  }
  sc.addEventListener('pointerup',e=>{
    if(drag?.pointer!==e.pointerId)return;
    const d=drag,r=rows[d.i],point=pos(e);
    if(d.kind==='pan'){
      if(d.moved)preview(e);
      stop();
      if(!d.moved)tapChart(d.tap,e);
      return;
    }
    if(!linking && d.kind!=='order' && !d.moved && Math.abs(e.clientX-d.clientX)<5){
      stop();inspect(r);return;
    }
    preview(e);
    stop();
    if(d.kind==='order'){
      if(d.to===d.i){
        render();
        if(r.range)locate(r.range.start);
        if(r.links.length)say(r.links.map(l=>(rows.find(v=>v.id===l.predecessorId)?.title||'مرحله')+' · '+labels[l.type]).join('، '));
      }else commit(editPlan(session.value,{kind:'order',id:r.id,to:d.to}));
    }else if(linking){
      const end=endpoint(point);
      const start={id:r.id,side:d.kind};
      if(end && end.id!==r.id)connect(start,end);
      else if(end && source && source.id!==r.id)connect(source,end);
      else {source=end;draw();say(end?'حالا سر نوار مقصد را لمس کنید.':linkHelp);}
    }else if(d.result)commit(d.result);
  });
  function abortDrag(){if(drag){stop();render();}}
  sc.addEventListener('pointercancel',abortDrag);
  sc.addEventListener('lostpointercapture',abortDrag);
  sc.addEventListener('scroll',showAxis,{passive:true});
  function tapChart(hit,e){
    if(hit.line){
      const [i,j]=hit.line.split(',').map(Number),link=rows[i].links[j];
      editLink(rows[i],link.predecessorId,link.type,link);
    }else if(hit.add!==undefined&&!linking){
      const row=rows[Number(hit.add)],start=high-Math.floor(pos(e).x/dayWidth);
      commit(editPlan(session.value,{kind:'range',id:row.id,start,end:start+Math.max(1,Number(row.item.scheduleDuration)||2)-1}));
    }
  }
  function close(){
    if(busy)return;
    if(!editor.hidden || !quick.hidden){resetEditor();render();return;}
    if(session.dirty&&!window.confirm('تغییرات چیدمان کنار گذاشته شود؟'))return;
    dialog.close();
  }
  async function apply(){
    if(!session.dirty || busy)return;
    if(!allowed()){say('اجازهٔ ویرایش گانت را ندارید.');return;}
    busy=true;
    dialog.setAttribute('aria-busy','true');
    say('در حال ذخیره…');
    try{
      const draft=session.value;
      const saved=projectRepository.updateProject(projectId,current=>mergePlan(current,original,draft));
      if(!saved){say('برنامه در جای دیگری تغییر کرده است. برای جلوگیری از بازنویسی، صفحه را دوباره باز کنید.');return;}
      markDirty(projectId);
      persist({local:false});
      if(draft.ganttSavedOrder!==original.ganttSavedOrder)setGanttOrderMode('saved');
      let confirmed=true;
      if(isSaosaHost()){
        try{
          const snapshot=await confirmSaosaWorkspaceSave();
          const remote=snapshot?.projects?.find(p=>String(p.id)===String(projectId));
          confirmed=!!remote && JSON.stringify(remote.ganttSavedOrder)===JSON.stringify(saved.ganttSavedOrder)
            && sameSchedule(remote,saved);
        }catch{confirmed=false;}
      }
      dialog.close();
      onSaved();
      if(!confirmed)window.alert('تغییرات محلی اعمال شد ولی ذخیره در سرور تأیید نشد. اتصال را بررسی کنید.');
    }catch{say('ذخیره تأیید نشد. برنامه را بررسی کنید.');}
    finally{busy=false;dialog.removeAttribute('aria-busy');}
  }
  dialog.addEventListener('cancel',e=>{e.preventDefault();close();});
  dialog.addEventListener('close',()=>{stop();dialog.remove();},{once:true});
  dialog.addEventListener('click',e=>{
    const key=e.target.closest('[data-k]')?.dataset.k;
    if(!key||busy||drag)return;
    if(key==='cancel')return close();
    if(editing){
      if(key==='cancelLink'){resetEditor();render();}
      if(key==='ok'||key==='remove')commit(editPlan(session.value,{...editing,
        type:key==='remove'?null:editor.querySelector('select').value,lag:editor.querySelector('input').valueAsNumber}));
      return;
    }
    if(selected && ['earlier','later','shorter','longer'].includes(key)){
      const id=selected.id;
      const delta=key==='earlier'?-1:key==='later'?1:0;
      const start=selected.range.start+delta;
      const end=selected.range.end+delta+(key==='shorter'?-1:key==='longer'?1:0);
      const result=editPlan(session.value,{kind:'range',id,start,end,group:q('input[type=checkbox]').checked});
      commit(result);
      if(!result.error){
        inspect(rows.find(r=>r.id===id));
        if(result.pinned?.length)say('شروع این کار دستی شد. پیش‌نیازهای آن حفظ شدند.');
      }
      return;
    }
    resetEditor();
    if(key==='fit')return fit();
    if(key==='apply')return apply();
    source=null;
    if(key==='link')linking=!linking;
    if(key==='undo')session.undo();
    if(key==='redo')session.redo();
    if(key==='plus'||key==='minus'){
      const offset=(sc.clientWidth-names.offsetWidth)/2;
      const anchor=(sc.scrollLeft+offset)/dayWidth;
      dayWidth=clamp(dayWidth+(key==='plus'?10:-10),3,90);
      render();sc.scrollLeft=anchor*dayWidth-offset;showAxis();return;
    }
    render();
  });
  document.body.append(dialog);
  dialog.showModal();
  render();fit();
}

function sameSchedule(a,b){
  const values=p=>planRows(p).map(r=>[r.id,r.item.scheduleStart,r.item.scheduleEnd,r.item.scheduleDuration,
    r.item.scheduleMode,r.links.map(l=>[l.predecessorId,l.type,l.lagDays])]);
  return JSON.stringify(values(a))===JSON.stringify(values(b));
}
