import React,{useState,useRef,useEffect,useMemo} from 'react';
import {createRoot} from 'react-dom/client';
import {ReactFlow,Background,Handle,Position,MarkerType,applyNodeChanges} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import './editor.css';

const fa=s=>String(s).replace(/\d/g,d=>'۰۱۲۳۴۵۶۷۸۹'[d]);
const types={FS:'پایان به شروع',SS:'شروع به شروع',FF:'پایان به پایان'};
function Task({data:r}){
  return <article dir="rtl">
    <Handle type="target" position={Position.Right} isConnectable={!r.locked} aria-label="ورودی"/>
    <small>{r.locked?'🔒 ':''}{r.stage}</small>
    <strong>{r.title}</strong>
    <div>{r.start&&r.end?fa(r.start.slice(5)+' تا '+r.end.slice(5)):'بدون تاریخ'}
      <b>{r.duration?fa(r.duration)+' روز':'—'}</b></div>
    <div><progress max="100" value={r.progress}/>{fa(r.progress)}٪</div>
    <Handle type="source" position={Position.Left} aria-label="خروجی"/>
  </article>;
}
const nodeTypes={task:Task};
function elements(state){
  return state.rows.map(data=>({id:data.id,type:'task',data,position:state.positions[data.id]}));
}
const hint='باکس را بکشید. خروجی چپ را به ورودی راست کار بعد وصل کنید.';
function Editor({board,finish,dialog}){
  const [state,setState]=useState(board.initial);
  const [nodes,setNodes]=useState(()=>elements(board.initial));
  const [link,setLink]=useState(null);
  const [message,say]=useState(hint);
  const [busy,setBusy]=useState(false);
  const [multi,setMulti]=useState(false);
  const history=useRef({past:[],future:[]}).current;
  const flow=useRef(null);
  const fit=()=>requestAnimationFrame(()=>flow.current?.fitView({padding:.15,maxZoom:1.1}));
  const edges=useMemo(()=>{
    const ids=new Set(state.rows.map(r=>r.id));
    return state.rows.flatMap(row=>row.links.filter(l=>ids.has(l.predecessorId)).map(l=>({
      id:JSON.stringify([l.predecessorId,row.id]),source:l.predecessorId,target:row.id,
      type:'smoothstep',interactionWidth:30,markerEnd:{type:MarkerType.ArrowClosed},
      label:l.type+(l.lagDays?' '+fa(l.lagDays):''),data:l,
    })));
  },[state.rows]);
  function restore(next){
    setState(next);setNodes(elements(next));setLink(null);say(hint);
  }
  function commit(next){
    history.past.push(state);
    if(history.past.length>60)history.past.shift();
    history.future.length=0;
    restore(next);
  }
  function undo(from,to){
    if(!from.length)return;
    to.push(state);restore(from.pop());
  }
  function cancel(){
    if(busy)return;
    if(link){setLink(null);say(hint);return;}
    if(state===board.initial||window.confirm('تغییرات ری اکت کنار گذاشته شود؟'))finish();
  }
  useEffect(()=>{
    const listener=e=>{e.preventDefault();cancel();};
    dialog.addEventListener('cancel',listener);
    return ()=>dialog.removeEventListener('cancel',listener);
  });
  function choose({source,target}){
    const row=state.rows.find(r=>r.id===target);
    if(!row||row.locked||source===target){say('مقصد قفل است یا اتصال معتبر نیست.');return;}
    const old=row.links.find(l=>l.predecessorId===source);
    setLink({id:target,source,type:old?.type||'FS',lag:old?.lagDays||0,existing:!!old});
    say(state.rows.find(r=>r.id===source).title+' ← '+row.title);
  }
  function change(remove){
    const result=board.connect(state,{...link,type:remove?null:link.type});
    if(result.error){say(result.error);return;}
    commit(result);
    say(remove?'رابطه از پیش‌نویس حذف شد.':'تاریخ‌های پیش‌نویس به‌روز شدند.');
  }
  async function save(){
    if(busy)return;
    setBusy(true);
    try{
      const result=await board.save(state);
      if(result.error){say(result.error);return;}
      finish(result.changed);
      if(result.notice)window.alert(result.notice);
    }catch{say('ذخیره تأیید نشد. دوباره بررسی کنید.');}
    finally{setBusy(false);}
  }
  return <div className="sf-body" aria-busy={busy}>
    <div className="sf-tools">
      <strong>ری اکت</strong>
      <button onClick={()=>undo(history.past,history.future)} disabled={!history.past.length} aria-label="بازگردانی">↶</button>
      <button onClick={()=>undo(history.future,history.past)} disabled={!history.future.length} aria-label="انجام دوباره">↷</button>
      <button onClick={()=>{commit({...state,positions:board.arrange(state.rows)});fit();}}>مرتب‌سازی</button>
      <button onClick={fit}>نمای کامل</button>
    </div>
    <output aria-live="polite">{state.rows.length?message:'هنوز کاری در این پروژه ثبت نشده است.'}</output>
    <div className="sf-map" dir="ltr" inert={busy||link?'':undefined}>
      <ReactFlow nodes={nodes} edges={edges} nodeTypes={nodeTypes} onInit={instance=>{flow.current=instance;}}
        fitView fitViewOptions={{padding:.15,maxZoom:1.1}} minZoom={.05} maxZoom={2.5}
        zoomOnPinch panOnDrag connectOnClick connectionRadius={30} deleteKeyCode={null}
        selectionKeyCode={null} multiSelectionKeyCode={multi?null:'Shift'}
        onNodesChange={changes=>setNodes(current=>applyNodeChanges(changes,current))}
        onNodeClick={(_,node)=>{
          if(multi)setNodes(current=>current.map(n=>n.id===node.id?{...n,selected:!n.selected}:n));
        }}
        elementsSelectable={!multi}
        onNodeDragStop={(_,node,moved)=>{
          const positions={...state.positions};
          for(const n of moved?.length?moved:[node])positions[n.id]={...n.position};
          const next={...state,positions};
          commit(next);
          if(multi)setNodes(elements(next).map(n=>({...n,selected:!!nodes.find(v=>v.id===n.id)?.selected})));
        }}
        onConnect={choose} onEdgeClick={(_,edge)=>choose(edge)}
      ><Background gap={22} size={1.3} color="#c6d1de"/></ReactFlow>
    </div>
    {link?<div className="sf-rel">
      <div>{Object.entries(types).map(([type,label])=><button key={type} aria-pressed={link.type===type}
        onClick={()=>setLink({...link,type})}>{label}</button>)}</div>
      <div>فاصله <button onClick={()=>setLink({...link,lag:link.lag-1})}>−</button>
        {fa(link.lag)} روز<button onClick={()=>setLink({...link,lag:link.lag+1})}>＋</button></div>
      <div><button onClick={cancel}>بستن</button>{link.existing&&<button onClick={()=>change(true)}>حذف رابطه</button>}
        <button className="sf-apply" onClick={()=>change(false)}>ثبت رابطه</button></div>
    </div>:<>
      <div className="sf-tools">
        <button aria-pressed={multi} onClick={()=>{setMulti(!multi);setNodes(elements(state));say(multi?hint:'چند باکس را لمس کنید و یکی را بکشید.');}}>چندانتخابی</button>
        <button onClick={()=>flow.current?.zoomIn()}>＋</button>
        <button onClick={()=>flow.current?.zoomOut()}>−</button>
      </div>
      <div className="sf-actions"><button onClick={cancel}>انصراف</button>
        <button className="sf-apply" disabled={busy||state===board.initial} onClick={save}>{busy?'در حال ذخیره…':'اعمال تغییرات'}</button>
      </div>
    </>}
  </div>;
}

export function mount(board,onSaved){
  const dialog=document.createElement('dialog');
  dialog.className='saosa-flow';
  dialog.dir='rtl';
  dialog.setAttribute('aria-label','ری اکت');
  document.body.append(dialog);
  dialog.showModal();
  const root=createRoot(dialog);
  dialog.addEventListener('close',()=>{root.unmount();dialog.remove();},{once:true});
  root.render(<Editor board={board} dialog={dialog} finish={changed=>{dialog.close();if(changed)onSaved?.();}}/>);
}
