import {uid} from '../../data/projectFactories.js';
import {projectRepository} from '../../data/projectRepository.js';
import {isSaosaHost,readSaosaSession} from '../../cloud/saosaWorkspaceSync.js';
import {openSearchPicker} from '../../ui/searchPickerAdapter.js';
import {fieldRow,openWbsSheet,textInput} from './wbsSheet.js';
import {openExecutionBranchFilter} from './executionBranchFilter.js';
import {canWriteProjectModule,projectPermissionState} from '../roleManagement/permissionState.js';
import {catalogText} from '../../domain/wbs/purchaseCatalog.js';
import {categoryTree,nextProduct,orderProduct,productCode,productKey,suggestColor,validProduct} from '../../domain/wbs/catalogProduct.js';

const toast=message=>window.KarhaUI?.showToast?.(message);
const allowed=(id,module)=>projectPermissionState(id,[module]).visible;
const settings='project-settings',shopping='execution:shopping';
const join=values=>values.filter(Boolean).join(' · ');
const caption=row=>join([row.name,row.brand,row.specification,row.unit,row.code,row.factoryCode,row.aliases]);
const button=(title,click)=>{
  const el=document.createElement('button');
  el.type='button';el.className='wbs-input';el.textContent=title;el.onclick=click;
  return el;
};

async function request(id,key,item){
  if(!isSaosaHost()&&!readSaosaSession()){
    const storage='saosa:demo-goods:'+id;
    const rows=JSON.parse(localStorage.getItem(storage)||'[]');
    if(!item)return key?rows.find(row=>row.id===key):rows;
    if(rows.some(row=>row.id!==key&&productKey(row)===productKey(item)))throw Error('کالای تکراری');
    const productId=key||uid();
    const saved={...item,id:productId,code:productCode(productId)};
    localStorage.setItem(storage,JSON.stringify([saved,...rows.filter(row=>row.id!==productId)]));
    return saved;
  }
  const session=readSaosaSession();
  if(!session)throw Error('دوباره وارد شوید');
  const response=await fetch('/api/v1/projects/'+encodeURIComponent(id)+'/goods'+(key?'?id='+encodeURIComponent(key):''),{
    method:item?'POST':'GET',cache:'no-store',body:item?JSON.stringify(item):undefined,
    headers:{authorization:'Bearer '+session.token,'content-type':'application/json'},
  });
  if(!response.ok)throw Error(response.status===409?'کالا تکراری است یا تغییر کرده؛ دوباره بررسی کنید':
    response.status===403?'دسترسی کافی ندارید':response.status===413?'حجم تصاویر زیاد است':'ارتباط با بانک کالا برقرار نشد');
  return response.json();
}

async function entries(id){
  const products=await request(id);
  const old=projectRepository.find(id)?.settings?.purchaseCatalog||[];
  const keys=new Set(products.map(productKey));
  const migrated=new Set(products.filter(p=>p.origin===id).map(p=>p.legacyId));
  return [...products,...old.filter(row=>!migrated.has(row.id)&&!keys.has(productKey(row))).map(row=>({
    ...nextProduct(),...row,legacy:true,code:productCode(row.id),photo:'',
  }))];
}

function ask(title,accept){
  const field=textInput('');
  field.maxLength=100;
  openWbsSheet({title,keepParent:true,historyKey:'goods-new:'+uid(),
    body:root=>root.append(fieldRow(title,field)),
    onSave(){
      const value=field.value.trim();
      if(!value||value.includes('/')){field.focus();return false;}
      return accept(value);
    }});
}

function chooseBrand(products,select){
  const brands=[...new Set(products.map(p=>p.brand).filter(Boolean))];
  openSearchPicker({title:'انتخاب برند',listTitle:'برندها',selectedTitle:'برند منتخب',
    contextKey:'goods-brands',showStar:false,showAdd:true,
    items:brands.map(name=>({id:name,name})),
    onSelect:item=>select(item.name||item.id),
    onAdd:()=>{
      window.KarhaSearchTemplate?.close(false);
      ask('نام برند',value=>select(brands.find(b=>catalogText(b)===catalogText(value))||value));
    }});
}

function chooseCategory(id,products,current,select){
  const tree=categoryTree(products);
  openExecutionBranchFilter({id},tree,select,current?{id:current,title:current}:null,{
    categoryMode:true,selectionMode:true,keepParent:true,canSelect:node=>!!node.id,
    canAddStage:()=>true,onAddStage(parent,append){
      ask('نام دسته',title=>{
        if(parent.children.some(c=>catalogText(c.title)===catalogText(title))){
          toast('این دسته موجود است');return false;
        }
        append({id:[parent.id,title].filter(Boolean).join(' / '),title,children:[]});
      });
    }});
}

async function resize(source,size,sample){
  const image=await createImageBitmap(source);
  try{
    const canvas=document.createElement('canvas');
    const ratio=Math.min(1,size/Math.max(image.width,image.height));
    canvas.width=Math.max(1,Math.round(image.width*ratio));
    canvas.height=Math.max(1,Math.round(image.height*ratio));
    const context=canvas.getContext('2d');
    context.drawImage(image,0,0,canvas.width,canvas.height);
    if(sample)sample(context.getImageData(Math.floor(canvas.width/2),Math.floor(canvas.height/2),1,1).data);
    return canvas.toDataURL('image/webp',0.78);
  }finally{image.close();}
}

function picture(src,size){
  const img=document.createElement('img');
  img.alt='';img.width=img.height=size;img.src=src;img.loading='lazy';
  img.style.cssText='object-fit:contain;border-radius:9px;flex:none';
  return img;
}

function editor(id,products,done,original,seed={},fromPurchase=false){
  const allowedWrite=()=>canWriteProjectModule(id,settings)||
    (fromPurchase&&!original&&canWriteProjectModule(id,shopping));
  if(!allowedWrite())return;
  let draft={...nextProduct(),...seed,unit:seed.unit||'عدد',...original,colors:(original?.colors||[]).map(c=>({...c}))};
  let body,close,pending=0,saving=false;
  const actions=document.createElement('div');
  actions.style.cssText='display:flex;gap:8px;padding:12px;background:white;flex:none';
  function upload(target,colorField){
    const file=document.createElement('input');
    file.type='file';file.accept='image/*';file.hidden=true;
    const pick=button('＋ عکس',()=>file.click());
    pick.style.cssText='width:72px;min-height:54px;padding:3px;flex:none';
    pick.setAttribute('aria-label','انتخاب عکس');
    const show=()=>pick.replaceChildren(target.photo?picture(target.photo,52):'＋ عکس');
    show();
    file.onchange=async()=>{
      const photo=file.files[0];if(!photo)return;
      pending++;pick.disabled=true;
      try{
        let suggestion;
        const data=await resize(photo,600,pixel=>{suggestion=suggestColor(photo.name,pixel);});
        if(data.length>600000)throw Error();
        target.photo=data;show();
        if(colorField){
          if(!target.name)target.name=colorField.value=suggestion.value;
          if(suggestion.conflict)toast('رنگ تصویر با نام فایل متفاوت است؛ نام رنگ را بررسی کنید');
        }
      }catch{toast('عکس قابل استفاده نیست');}
      finally{pending--;pick.disabled=false;}
    };
    const wrap=document.createElement('div');wrap.append(file,pick);
    if(target===draft){
      const clear=button('حذف عکس',()=>{target.photo='';file.value='';show();clear.hidden=true;});
      clear.hidden=!target.photo;wrap.append(clear);
      file.addEventListener('change',()=>{clear.hidden=false;});
    }
    return wrap;
  }
  function paint(){
    body.replaceChildren();
    function input(target,key,label){
      const field=textInput(target[key]||'');
      field.maxLength=500;field.setAttribute('aria-label',label);
      field.oninput=()=>{target[key]=field.value;};
      return field;
    }
    const name=input(draft,'name','نام کالا');
    body.append(fieldRow('نام کالا',name),fieldRow('واحد',input(draft,'unit','واحد')));
    for(const [key,label] of [['brand','برند'],['category','دسته‌بندی']]){
      const set=value=>{draft[key]=value;pick.textContent=value||'انتخاب';clear.hidden=!value;};
      const pick=button(draft[key]||'انتخاب',()=>key==='brand'?chooseBrand(products,set):
        chooseCategory(id,products,draft.category,set));
      const clear=button('×',()=>set(''));clear.style.width='36px';clear.hidden=!draft[key];
      const row=fieldRow(label,pick);row.append(clear);body.append(row);
    }
    const details=document.createElement('details'),summary=document.createElement('summary');
    summary.textContent='مشخصات و کد سازنده';details.append(summary);
    for(const [k,label] of [['specification','مشخصات'],['factoryCode','کد سازنده'],['aliases','نام‌های دیگر']]){
      details.append(fieldRow(label,input(draft,k,label)));
    }
    draft.photo ||= '';
    body.append(details,fieldRow('عکس اصلی',upload(draft)));
    const variants=document.createElement('div');
    function colorRow(color){
      const row=document.createElement('div');
      row.style.cssText='display:flex;align-items:center;gap:8px;padding:8px;border:1px solid #ddd;border-radius:12px;margin:6px 0';
      const field=input(color,'name','نام رنگ');field.placeholder='نام رنگ';field.style.minWidth='0';
      const remove=button('×',()=>{draft.colors=draft.colors.filter(c=>c!==color);row.remove();});
      remove.style.width='36px';remove.setAttribute('aria-label','حذف رنگ');
      row.append(upload(color,field),field,remove);variants.append(row);return field;
    }
    draft.colors.forEach(colorRow);
    body.append(variants,button('＋ افزودن رنگ',()=>{
      const color={name:'',photo:''};draft.colors.push(color);colorRow(color).focus();
    }));
    return name;
  }
  async function save(next){
    if(saving||!allowedWrite())return;
    if(pending){toast('در حال آماده‌سازی عکس');return;}
    const product={...draft};
    if(original?.legacy)product.legacyId=original.id;
    for(const k of ['name','unit','specification','brand','category','factoryCode','aliases'])product[k]=(product[k]||'').trim();
    if(!validProduct(product)){toast('نام، واحد و رنگ‌های غیرتکراری را بررسی کنید');return;}
    const source=product.photo||product.colors.find(c=>c.photo)?.photo;
    saving=true;body.inert=true;actions.inert=true;
    try{
      if(source){
        const bytes=Uint8Array.from(atob(source.split(',')[1]),c=>c.charCodeAt(0));
        product.thumb=await resize(new Blob([bytes],{type:'image/webp'}),144);
      }else product.thumb='';
      const saved=await request(id,original?.legacy?null:original?.id,product);
      toast('ثبت شد · '+saved.code);
      if(!body.isConnected)return;
      done(saved);
      if(next){
        draft=nextProduct(product);body.inert=false;body.scrollTop=0;paint().focus();
      }else close();
    }catch(error){toast(error.message);}
    finally{saving=false;body.inert=false;actions.inert=false;}
  }
  for(const next of original||fromPurchase?[false]:[false,true]){
    const action=button('',()=>save(next));
    action.style.cssText='flex:1;display:flex;align-items:center;justify-content:center;gap:6px;color:'+
      (next?'#155bb3':'white;background:#155bb3');
    action.innerHTML='<svg width="26" height="20" viewBox="0 0 28 20" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="'+
      (next?'M2 10l5 5L18 4M12 12l3 3L26 4':'M5 10l6 6L23 4')+'"/></svg>';
    action.append(next?'ثبت و بعدی':'ثبت');actions.append(action);
  }
  openWbsSheet({title:original?'ویرایش کالا':'افزودن کالا',keepParent:fromPurchase,showSave:false,footer:actions,
    historyKey:'catalog-edit:'+id,body(root,dismiss){body=root;close=dismiss;paint();}});
}

export async function pickCatalog(id,select,seed){
  if(!allowed(id,shopping))return;
  let products;
  try{products=await entries(id);}catch(error){toast(error.message);return;}
  if(!allowed(id,shopping))return;
  const choices=new Map();
  function add(row){
    const colors=row.colors?.length?row.colors:[null];
    for(const c of colors){
      const key=JSON.stringify([row.id,c?.name||'']);
      choices.set(key,{id:key,name:join([caption(row),c?.name]),value:orderProduct(row,c?.name)});
    }
  }
  products.forEach(add);
  openSearchPicker({title:'انتخاب کالا',listTitle:'بانک کالا',selectedTitle:'کالای منتخب',
    contextKey:'purchase-catalog:'+id,showStar:false,showAdd:canWriteProjectModule(id,shopping)||canWriteProjectModule(id,settings),
    items:[...choices.values()].map(({id,name})=>({id,name})),
    onSelect:value=>{const choice=choices.get(value.id);if(choice)select(choice.value);},
    onAdd:()=>{
      window.KarhaSearchTemplate?.close(false);
      editor(id,products,row=>{
        if(row.colors.length>1){
          openSearchPicker({title:'انتخاب رنگ',contextKey:'goods-color:'+row.id,showStar:false,showAdd:false,
            items:row.colors.map(c=>({name:c.name,id:c.name})),
            onSelect:color=>select(orderProduct(row,color.id))});
        }else select(orderProduct(row,row.colors[0]?.name));
      },null,seed,true);
    },
  });
}

export function catalogSettings(body,list,id){
  if(!allowed(id,settings))return;
  const nav=document.createElement('nav'),panel=document.createElement('section');
  nav.className='project-catalog-tabs';panel.className='workspace-option-list';
  const search=textInput('',{placeholder:'جست‌وجو در بانک کالا…',type:'search'});
  const results=document.createElement('div');
  const writable=()=>canWriteProjectModule(id,settings);
  let products=[];
  async function view(row){
    if(!allowed(id,settings))return;
    try{
      const item=row.legacy?row:await request(id,row.id);
      if(!panel.isConnected||!allowed(id,settings))return;
      openWbsSheet({title:item.name,historyKey:'catalog-view:'+id,showSave:false,body(root){
        const preview=document.createElement('div');
        preview.style.textAlign='center';
        const show=source=>preview.replaceChildren(...(source?[picture(source,160)]:[]));
        show(item.photo||item.colors[0]?.photo);
        root.append(preview);
        for(const [key,label] of Object.entries({code:'کد کالا',brand:'برند',category:'دسته‌بندی',unit:'واحد',
          specification:'مشخصات',factoryCode:'کد سازنده',aliases:'نام‌های دیگر'})){
          if(!item[key])continue;
          const value=document.createElement('span');value.textContent=item[key];root.append(fieldRow(label,value));
        }
        for(const color of item.colors){
          const pick=button(color.name,()=>show(color.photo||item.photo));
          if(color.photo)pick.prepend(picture(color.photo,38));
          root.append(pick);
        }
        const access=window.KarhaSaosaWorkspaceAccess?.[id];
        if(writable()&&(!item.origin||item.origin===id||access?.isOwner||access?.role==='owner')){
          root.append(button('ویرایش کالا',()=>{
            editor(id,products,refresh,item);
          }));
        }
      }});
    }catch(error){toast(error.message);}
  }
  function paint(){
    results.replaceChildren();
    for(const row of products){
      const words=join([caption(row),row.category,...row.colors.map(c=>c.name)]);
      if(!catalogText(words).includes(catalogText(search.value)))continue;
      const card=button('',()=>view(row));
      card.style.cssText='display:flex;align-items:center;text-align:right;gap:12px;padding:12px;height:auto;width:100%;margin:8px 0;background:white;border:1px solid #ddd;border-radius:12px';
      if(row.photo)card.append(picture(row.photo,64));
      const info=document.createElement('div');info.style.overflowWrap='anywhere';
      const name=document.createElement('strong');name.textContent=row.name;info.append(name);
      for(const line of [join([row.brand,row.specification]),join([row.code,row.unit,...row.colors.map(c=>c.name)])]){
        if(!line)continue;
        const sub=document.createElement('small');sub.style.cssText='display:block;color:#546176';sub.textContent=line;
        info.append(sub);
      }
      card.append(info);results.append(card);
    }
    if(!results.childElementCount)results.textContent='کالایی پیدا نشد';
  }
  function refresh(saved){
    products=[saved,...products.filter(p=>p.id!==saved.id&&productKey(p)!==productKey(saved))];
    search.value='';paint();
  }
  const add=button('＋ افزودن کالا',()=>editor(id,products,refresh));
  async function load(){
    add.disabled=true;results.textContent='در حال دریافت کالاها…';
    try{products=await entries(id);if(allowed(id,settings)){paint();add.disabled=false;}}
    catch(error){results.replaceChildren(button(error.message+' · تلاش دوباره',load));}
  }
  search.oninput=paint;panel.append(search);
  if(writable())panel.append(add);
  panel.append(results);
  if(!list){
    panel.classList.add('project-catalog-direct');body.replaceChildren(panel);load();return;
  }
  function show(catalog){
    tree.setAttribute('aria-pressed',String(!catalog));goods.setAttribute('aria-pressed',String(catalog));
    body.replaceChildren(nav,catalog?panel:list);
    if(catalog)load();
  }
  const tree=button('تنظیمات درخت پروژه',()=>show(false)),goods=button('بانک کالا',()=>show(true));
  nav.append(tree,goods);show(false);
}
