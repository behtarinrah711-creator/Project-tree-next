import {bankServices} from '../../domain/wbs/serviceBank.js';
import {collectShoppingItems} from '../../domain/wbs/shoppingDomain.js';
import {visibleCatalog,recycle,branchCounts,checkDirectoryChange} from '../../domain/wbs/catalogTrash.js';
import {chooseUnit,allUnits,initFields,serializeFields} from './catalogFields.js';
import {simpleDirectory,withSteel,lookupKey,compactPath} from '../../domain/wbs/steelItems.js';
import {decimal} from '../../domain/wbs/catalogSteel.js';
import {directoryOf,changeDirectory,under} from '../../domain/wbs/catalogDirectory.js';
import {uid} from '../../data/projectFactories.js';
import {projectRepository} from '../../data/projectRepository.js';
import {isSaosaHost,readSaosaSession} from '../../cloud/saosaWorkspaceSync.js';
import {openSearchPicker} from '../../ui/searchPickerAdapter.js';
import {fieldRow,openWbsSheet,textInput} from './wbsSheet.js';
import {openExecutionBranchFilter} from './executionBranchFilter.js';
import {canWriteProjectModule,projectPermissionState} from '../roleManagement/permissionState.js';
import {catalogText} from '../../domain/wbs/purchaseCatalog.js';
import {categoryTree,nextProduct,orderProduct,productCode,productKey,validProduct} from '../../domain/wbs/catalogProduct.js';

const toast=message=>window.KarhaUI?.showToast?.(message);
const allowed=(id,module)=>projectPermissionState(id,[module]).visible;
const settings='project-settings',shopping='execution:shopping';
const join=values=>values.filter(Boolean).join(' · ');
function sizeLabel(row){
  const read=name=>decimal(row.attributes?.find(f=>f.name===name&&f.unit==='میلی‌متر')?.value);
  const a=read('عرض'),b=read('ارتفاع');
  return a&&b&&row.category?.includes('پروفیل')?a/10+'×'+b/10:'';
}
function boxAliases(row){
  const match=lookupKey(row.name).match(/^(?:پروفیل )?(?:قوطی )?(\d+)×(\d+)$/);
  if(!match||!compactPath(row.category).endsWith(' / پروفیل'))return '';
  const size=(match[1]+' در '+match[2]).replace(/\d/g,n=>Number(n).toLocaleString('fa-IR'));
  return join(['قوطی '+size,'پروفیل '+size,size==='۲ در ۲'?'پروفیل دو در دو، قوطی دو در دو':'']);
}
const caption=row=>join([row.name,row.starter?'':boxAliases(row),sizeLabel(row),row.brand,row.specification,row.unit,row.code,row.factoryCode,row.aliases]);
function matchesProduct(row,query){
  const words=join([caption(row),row.category,...row.colors.flatMap(c=>[c.name,c.factoryCode])]);
  return lookupKey(words).includes(lookupKey(query));
}
const button=(title,click)=>{
  const el=document.createElement('button');
  el.type='button';el.className='wbs-input';el.textContent=title;el.onclick=click;
  return el;
};

function confirmRemoval(root,trigger,description,submit){
  if(root.querySelector('.goods-confirm'))return;
  const panel=document.createElement('div'),message=document.createElement('p');
  panel.className='goods-confirm';panel.setAttribute('role','alertdialog');
  panel.setAttribute('aria-label','تأیید حذف');message.textContent=description;
  trigger.hidden=true;
  const cancel=button('انصراف',()=>{panel.remove();trigger.hidden=false;trigger.focus();});
  const confirm=button('تأیید حذف',async()=>{
    cancel.disabled=confirm.disabled=true;
    confirm.textContent='در حال حذف…';
    try{await submit();}
    catch(error){
      message.textContent=error.message;message.className='goods-error';
      confirm.textContent='تلاش دوباره';cancel.disabled=confirm.disabled=false;
    }
  });
  confirm.classList.add('goods-danger');
  panel.append(message,confirm,cancel);trigger.after(panel);
  cancel.focus();panel.scrollIntoView({block:'nearest'});
}

async function request(id,key,item,directoryMode=false){
  if(!isSaosaHost()&&!readSaosaSession()){
    const storage='saosa:demo-goods:'+id;
    const data=JSON.parse(localStorage.getItem(storage)||'[]');
    const raw=Array.isArray(data)?data:data.products.filter(p=>!p.starter);
    const directory=simpleDirectory(directoryOf(data.directory,raw));
    const rows=withSteel(directory,raw);
    if(directoryMode){
      if(!item)return visibleCatalog(directory,rows,true);
      if(item.kind==='restore'||(item.kind==='category'&&item.remove)){
        const next=recycle(directory,rows,item);
        localStorage.setItem(storage,JSON.stringify({directory:next,products:raw}));
        return visibleCatalog(next,rows,true);
      }
      checkDirectoryChange(directory,item);
      if(item.kind==='legacy'&&item.remove){
        directory.retired=[...(directory.retired||[]),[id,item.previous]];
        directory.version++;
        localStorage.setItem(storage,JSON.stringify({directory,products:rows}));
        return {directory};
      }
      const next=changeDirectory(directory,rows,item);
      localStorage.setItem(storage,JSON.stringify({products:next.rows,directory:next.directory}));
      return {directory:next.directory};
    }
    if(!item)return key?rows.find(row=>row.id===key):rows;
    if(key&&item.archive){
      const next=recycle(directory,rows,{kind:'product',id:key,itemVersion:item.version,version:item.directoryVersion});
      localStorage.setItem(storage,JSON.stringify({directory:next,products:raw}));
      return {directory:next};
    }
    if(rows.some(row=>row.id!==key&&productKey(row)===productKey(item)))throw Error('کالای تکراری');
    const productId=key||uid();
    const saved={...item,starter:false,version:(item.version||0)+1,id:productId,code:item.code||productCode(productId)};
    const prior=rows.find(row=>row.id===key);
    if(prior&&prior.name!==saved.name)saved.nameHistory=[...(prior.nameHistory||[]),{from:prior.name,to:saved.name,at:Date.now()}];
    localStorage.setItem(storage,JSON.stringify({directory,products:[saved,...rows.filter(row=>row.id!==productId)]}));
    return saved;
  }
  const session=readSaosaSession();
  if(!session)throw Error('دوباره وارد شوید');
  const response=await fetch('/api/v1/projects/'+encodeURIComponent(id)+'/goods'+(directoryMode?'?directory=1':key?'?id='+encodeURIComponent(key):''),{
    method:item?'POST':'GET',cache:'no-store',body:item?JSON.stringify(item):undefined,
    headers:{authorization:'Bearer '+session.token,'content-type':'application/json'},
  });
  if(response.status===422)throw Error('واحد کالای استفاده‌شده قابل تغییر نیست');
  if(directoryMode&&!response.ok&&[400,409].includes(response.status)){
    const {error}=await response.json();
    throw Error(error);
  }
  if(!response.ok)throw Error(response.status===409?'کالا تکراری است یا تغییر کرده؛ دوباره بررسی کنید':
    response.status===403?'دسترسی کافی ندارید':response.status===413?'حجم تصاویر زیاد است':'ارتباط با بانک کالا برقرار نشد');
  return response.json();
}

export async function catalogProducts(id){
  const {rows}=await entries(id);
  return rows;
}

async function entries(id){
  const {products,directory}=await request(id,null,null,true);
  const old=projectRepository.find(id)?.settings?.purchaseCatalog||[];
  const keys=new Set(products.map(productKey));
  const migrated=new Set(products.filter(p=>p.origin===id).map(p=>p.legacyId));
  for(const [origin,key] of directory.retired||[])if(origin===id)migrated.add(key);
  const rows=[...products,...old.filter(row=>!migrated.has(row.id)&&!keys.has(productKey(row))).map(row=>({
    ...nextProduct(),...row,legacy:true,code:productCode(row.id),photo:'',
  }))];
  return {rows,directory};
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

function chooseBrand(directory,select){
  const brands=directory.brands.map(b=>b.name);
  openSearchPicker({title:'انتخاب برند',listTitle:'برندها',selectedTitle:'برند منتخب',
    compact:true,contextKey:'goods-brands',showStar:false,showAdd:true,
    items:directory.brands.map(b=>({id:b.name,name:join([b.name,b.english])})),
    onSelect:item=>select(item.id),
    onAdd:()=>{
      window.KarhaSearchTemplate?.close(false);
      ask('نام برند',value=>select(brands.find(b=>catalogText(b)===catalogText(value))||value));
    }});
}

function chooseCategory(id,directory,current,select,moving=null){
  const tree=categoryTree(directory.categories.filter(path=>!moving||!under(path,moving)).map(category=>({category})));
  openExecutionBranchFilter({id},tree,select,current?{id:current,title:current}:null,{
    categoryMode:true,selectionMode:true,keepParent:true,canSelect:node=>!!node.id&&(moving===null||!node.id.includes(' / ')),
    canAddStage:node=>moving===null&&(!node?.id||node.id.split(' / ').length<2),onAddStage(parent,append){
      if(parent.id&&parent.id.split(' / ').length>=2){toast('حداکثر دو سطح مجاز است');return;}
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
  img.classList.add('goods-picture');
  return img;
}

function editor(id,directory,done,original,seed={},fromPurchase=false){
  const allowedWrite=()=>canWriteProjectModule(id,settings)||
    (fromPurchase&&!original&&canWriteProjectModule(id,shopping));
  if(!allowedWrite())return;
  let draft={...nextProduct(),...seed,unit:seed.unit||'عدد',...original,colors:(original?.colors||[]).map(c=>({...c}))};
  if(!original&&!allUnits(directory).includes(draft.unit))draft.unit=allUnits(directory)[0]||'';
  initFields(draft);
  let body,close,saving=false;
  const actions=document.createElement('div');
  actions.classList.add('goods-actions');
  function paint(){
    body.replaceChildren();
    function input(target,key,label){
      const field=textInput(target[key]||'');
      field.maxLength=500;field.setAttribute('aria-label',label);
      field.oninput=()=>{target[key]=field.value;};
      return field;
    }
    const name=input(draft,'name','عنوان کالا');
    const description=document.createElement('textarea');
    description.className='wbs-input';description.rows=2;description.maxLength=500;
    description.value=draft.specification;
    description.oninput=()=>{draft.specification=description.value;};
    const setUnit=value=>{
      if(original && value!==original.unit && projectRepository.all().some(project=>
        collectShoppingItems(project,undefined,{includeApproved:true}).some(({entity})=>
          entity.purchaseItems?.some(row=>row.catalogId===original.id)))){
        toast('واحد کالای استفاده‌شده قابل تغییر نیست');return;
      }
      if(draft.unit!==value){draft.unit=value;draft.conversions=[];paint();}
    };
    const addUnit=()=>ask('نام واحد',value=>{
      request(id,null,{kind:'unit',version:directory.version,name:value},true).then(result=>{
        Object.assign(directory,result.directory);setUnit(value);
      }).catch(e=>toast(e.message));
    });
    const unit=button(draft.unit,()=>chooseUnit(allUnits(directory),setUnit,canWriteProjectModule(id,settings)?addUnit:null));
    body.append(fieldRow('عنوان کالا',name),fieldRow('واحد',unit));
    for(const [key,label] of [['brand','برند'],['category','دسته‌بندی']]){
      if(key==='category')body.append(fieldRow('توضیحات',description));
      const set=value=>{
        draft[key]=value;pick.textContent=value||'انتخاب';clear.hidden=!value;
      };
      const pick=button((key==='category'?compactPath(draft[key]):draft[key])||'انتخاب',()=>key==='brand'?chooseBrand(directory,set):
        chooseCategory(id,directory,draft.category,set));
      const clear=button('×',()=>set(''));clear.classList.add('goods-icon');clear.hidden=!draft[key];
      const row=fieldRow(label,pick);row.append(clear);body.append(row);
    }
    return name;
  }
  async function save(next){
    if(saving||!allowedWrite())return;
    const product={photo:'',...draft,directoryVersion:directory.version};
    if(product.attributes && original?.specification!==product.specification.trim())delete product.attributes;
    serializeFields(product);
    if(original?.legacy)product.legacyId=original.id;
    for(const k of ['name','unit','specification','brand','category','factoryCode','aliases'])product[k]=(product[k]||'').trim();
    if(!validProduct(product)){toast('عنوان کالا، واحد و توضیحات را بررسی کنید');return;}
    if(product.category&&product.category.split(' / ').length>2&&product.category!==original?.category){
      toast('حداکثر دو سطح دسته‌بندی مجاز است');return;
    }
    const source=product.photo||product.colors.find(c=>c.photo)?.photo;
    saving=true;body.inert=true;actions.inert=true;
    try{
      if(source){
        const bytes=Uint8Array.from(atob(source.split(',')[1]),c=>c.charCodeAt(0));
        product.thumb=await resize(new Blob([bytes],{type:'image/webp'}),144);
      }else product.thumb='';
      const saved=await request(id,original?.legacy?null:original?.id,product);
      toast('کالا ثبت شد');
      if(!body.isConnected)return;
      directory=directoryOf(directory,[saved]);
      done(saved);
      if(next){
        draft=nextProduct(product);initFields(draft);draft.unit=product.unit;body.inert=false;body.scrollTop=0;paint().focus();
      }else close();
    }catch(error){toast(error.message);}
    finally{saving=false;body.inert=false;actions.inert=false;}
  }
  for(const next of original||fromPurchase?[false]:[false,true]){
    const action=button('',()=>save(next));
    action.classList.add(next?'goods-next':'goods-save');
    action.innerHTML='<svg width="26" height="20" viewBox="0 0 28 20" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="'+
      (next?'M2 10l5 5L18 4M12 12l3 3L26 4':'M5 10l6 6L23 4')+'"/></svg>';
    action.append(next?'ثبت و بعدی':'ثبت');actions.append(action);
  }
  openWbsSheet({title:original?'ویرایش کالا':'افزودن کالا',keepParent:fromPurchase,showSave:false,footer:actions,
    historyKey:'catalog-edit:'+id,body(root,dismiss){body=root;body.classList.add('goods-compact');close=dismiss;paint();}});
}

export async function pickCatalog(id,select,seed){
  if(!allowed(id,shopping))return;
  let products,directory;
  try{({rows:products,directory}=await entries(id));}catch(error){toast(error.message);return;}
  if(!allowed(id,shopping))return;
  const choices=new Map();
  function add(row){
    const detailLines=[join([row.unit,row.brand,compactPath(row.category)]),row.specification].filter(Boolean);
    const value=orderProduct(row);
    value.specification=join([row.specification,row.brand]);
    choices.set(row.id,{id:row.id,name:row.name,detailLines,searchText:join([caption(row),row.category,boxAliases(row)]),value});
  }
  products.forEach(add);
  openSearchPicker({title:'انتخاب کالا',listTitle:'بانک کالا',selectedTitle:'کالای منتخب',
    compact:true,normalizeSearch:lookupKey,contextKey:'purchase-catalog:'+id,showStar:false,showAdd:canWriteProjectModule(id,shopping)||canWriteProjectModule(id,settings),
    items:[...choices.values()].map(({id,name,detailLines,searchText})=>({id,name,detailLines,searchText})),
    onSelect:value=>{const choice=choices.get(value.id);if(choice)select(choice.value);},
    onAdd:()=>{
      window.KarhaSearchTemplate?.close(false);
      editor(id,directory,row=>{
        add(row);
        select(choices.get(row.id).value);
      },null,seed,true);
    },
  });
}

function servicesFor(id,directory){
  const project=projectRepository.find(id);
  const history=project?collectShoppingItems(project,undefined,{includeApproved:true})
    .flatMap(row=>row.entity.purchaseItems||[]):[];
  return bankServices(directory,history);
}

export async function purchaseServices(id){
  const {directory}=await request(id,null,null,true);
  return servicesFor(id,directory);
}

export function catalogSettings(body,list,id){
  if(!allowed(id,settings))return;
  const nav=document.createElement('nav'),panel=document.createElement('section');
  nav.className='project-catalog-tabs';panel.className='workspace-option-list goods-catalog';
  const search=textInput('',{placeholder:'جست‌وجو در بانک کالا…',type:'search'});
  const results=document.createElement('div');
  const canRemove=()=>projectPermissionState(id,[settings]).levels[settings]==='full';
  const writable=()=>canWriteProjectModule(id,settings);
  let products=[],directory=directoryOf(null,[]),tab='products',ready=false;
  const tabs=document.createElement('nav');
  tabs.className='project-catalog-tabs';
  const filters=document.createElement('div');
  filters.classList.add('goods-filters');
  const brandFilter=document.createElement('select'),categoryFilter=document.createElement('select');
  for(const field of [brandFilter,categoryFilter]){
    field.className='wbs-input';field.classList.add('goods-shrink');field.onchange=paint;filters.append(field);
  }
  function options(field,label,names){
    const value=field.value;
    field.setAttribute('aria-label',label);
    field.replaceChildren(new Option(label,''));
    for(const name of names)field.add(new Option(name,name));
    field.value=names.includes(value)?value:'';
  }
  function updateFilters(){
    options(brandFilter,'همهٔ برندها',directory.brands.map(b=>b.name));
    options(categoryFilter,'همهٔ دسته‌ها',directory.categories);
  }
  const expanded=new Set();
  const names={products:'کالاها',service:'خدمات',category:'دسته‌بندی‌ها',brand:'برندها',unit:'واحدها'};
  if(canRemove())names.trash='حذف‌شده‌ها';
  function switchTab(value){
    tab=value;search.value='';
    for(const item of tabs.children)item.setAttribute('aria-pressed',String(item.dataset.key===tab));
    search.placeholder='جست‌وجو در '+names[tab]+'…';
    filters.hidden=tab!=='products';
    add.hidden=tab==='trash';
    add.textContent='＋ افزودن '+({products:'کالا',service:'خدمات',category:'دسته',brand:'برند',unit:'واحد'})[tab];
    if(ready)paint();
  }
  for(const [key,label] of Object.entries(names)){
    const control=button(label,()=>switchTab(key));
    control.dataset.key=key;tabs.append(control);
  }
  function manage(kind,previous='',initialParent=''){
    if(!writable())return;
    if(kind==='service'){
      const original=previous||{};
      const name=textInput(original.name||'');
      const description=textInput(original.specification||'');
      let unit=original.unit||'',busy=false,close;
      const pick=button(unit||'انتخاب واحد',()=>chooseUnit(['سرویس','مقطوع',...allUnits(directory)],value=>{
        unit=value;pick.textContent=value;
      }));
      openWbsSheet({title:previous?'ویرایش خدمات':'افزودن خدمات',historyKey:'goods-service:'+id,
        body(root,dismiss){
          close=dismiss;
          root.classList.add('goods-compact');
          root.append(fieldRow('عنوان خدمات',name),fieldRow('واحد',pick),fieldRow('توضیحات',description));
        },
        onSave(){
          if(busy||!writable())return false;
          const change={kind,previous:original.name||'',version:directory.version,
            name:name.value.trim(),unit,specification:description.value.trim()};
          if(servicesFor(id,directory).some(s=>s.name!==original.name&&catalogText(s.name)===catalogText(change.name))){
            toast('این عنوان خدمات قبلاً ثبت شده است');return false;
          }
          try{changeDirectory(directory,products,change);}catch(e){toast(e.message);return false;}
          busy=true;
          request(id,null,change,true).then(()=>{close();search.value='';load();})
            .catch(e=>toast(e.message)).finally(()=>{busy=false;});
          return false;
        }});
      return;
    }
    if(kind==='unit'){
      const name=textInput(previous);
      let close,busy=false;
      async function submit(remove){
        if(busy||!writable()||(previous&&!canRemove()))return;
        if(remove&&!window.confirm('واحد «'+previous+'» حذف شود؟'))return;
        busy=true;
        try{
          const change={kind,previous,remove,name:name.value.trim(),version:directory.version};
          changeDirectory(directory,products,change);
          await request(id,null,change,true);close();load();
        }catch(e){toast(e.message);}finally{busy=false;}
      }
      openWbsSheet({title:previous?'ویرایش واحد':'افزودن واحد',historyKey:'goods-unit:'+id,
        body(root,dismiss){
          close=dismiss;root.append(fieldRow('نام واحد',name));
          if(previous&&canRemove()){
            const del=button('حذف واحد',()=>submit(true));del.classList.add('goods-danger');root.append(del);
          }
        },onSave(){submit(false);return false;}});
      return;
    }
    const isBrand=kind==='brand';
    const current=isBrand?directory.brands.find(b=>b.name===previous):null;
    let parent=previous&&!isBrand?previous.split(' / ').slice(0,-1).join(' / '):initialParent;
    let logo=current?.logo||'',saving=false,processing=false;
    const version=directory.version;
    const name=textInput(isBrand?previous:previous.split(' / ').pop());
    const english=textInput(current?.english),website=textInput(current?.website);
    const message=document.createElement('div');
    message.setAttribute('role','alert');message.className='goods-error';
    let close;
    openWbsSheet({title:(previous?'ویرایش ':'افزودن ')+(isBrand?'برند':'دسته'),historyKey:'goods-directory:'+id,
      body(root,dismiss){
        close=dismiss;
        root.append(fieldRow(isBrand?'نام برند':'نام دسته',name));
        if(isBrand){
          root.append(fieldRow('نام انگلیسی',english),fieldRow('وب‌سایت',website));
          const file=document.createElement('input');file.type='file';file.accept='image/*';file.hidden=true;
          const choose=button('انتخاب لوگو',()=>file.click());
          const clear=button('حذف لوگو',()=>{logo='';file.value='';show();});
          const show=()=>{clear.hidden=!logo;choose.replaceChildren(logo?picture(logo,52):'انتخاب لوگو');};
          show();
          file.onchange=async()=>{
            if(!file.files[0])return;
            processing=true;message.textContent='';
            try{logo=await resize(file.files[0],144);show();}
            catch{message.textContent='تصویر معتبر نیست';}
            finally{processing=false;}
          };
          root.append(file,fieldRow('لوگو',choose),clear);
        }else{
          const pick=button(parent||'سطح اول',()=>chooseCategory(id,directory,parent,value=>{
            parent=value;pick.textContent=value;
          },previous));
          root.append(fieldRow('دستهٔ والد',pick),button('انتقال به سطح اول',()=>{parent='';pick.textContent='سطح اول';}));
        }
        if(previous&&canRemove()){
          const totals=branchCounts(directory,products,previous);
          const prompt=isBrand?'برند «'+previous+'» حذف شود؟':
            '«'+previous+'» همراه '+totals.children.toLocaleString('fa-IR')+' زیردسته و '+
            totals.count.toLocaleString('fa-IR')+' کالا در همهٔ پروژه‌ها به حذف‌شده‌ها منتقل شود؟ لیست‌های خرید قبلی حفظ می‌شوند.';
          const remove=button(isBrand?'حذف برند':'حذف دسته',()=>{
            if(saving||processing)return;
            confirmRemoval(root,remove,prompt,async()=>{
              if(saving||processing)throw Error('لطفاً صبر کنید.');
              saving=true;
              try{
                await request(id,null,{kind,previous,version,remove:true,...totals},true);
                close();toast(isBrand?'برند حذف شد':'دسته به حذف‌شده‌ها منتقل شد');await load();
              }finally{saving=false;}
            });
          });
          remove.classList.add('goods-danger');root.append(remove);
        }
        root.append(message);
      },
      onSave(root){
        if(!writable()||saving||processing||root.querySelector('.goods-confirm'))return false;
        const change={kind,version,previous,parent,name:name.value.trim(),english:english.value.trim(),website:website.value.trim(),logo};
        if(change.website&&!/^https?:\/\//i.test(change.website))change.website='https://'+change.website;
        try{changeDirectory(directory,[],change);}catch(error){message.textContent=error.message;return false;}
        saving=true;root.inert=true;
        request(id,null,change,true).then(()=>{
          if(parent)expanded.add(parent);
          if(root.isConnected)close();
          if(panel.isConnected){search.value='';load();}
        }).catch(error=>{message.textContent=error.message;}).finally(()=>{saving=false;root.inert=false;});
        return false;
      }});
  }
  function directoryRows(){
    const query=catalogText(search.value);
    if(tab==='service'){
      for(const row of servicesFor(id,directory)){
        const title=join([row.name,row.unit,row.specification]);
        if(!catalogText(title).includes(query))continue;
        const line=document.createElement('div');line.className='goods-unit-row';line.textContent=title;
        if(writable())line.append(editButton(row,()=>manage('service',row)));
        results.append(line);
      }
      if(!results.childElementCount)results.textContent='خدماتی پیدا نشد';
      return;
    }
    if(tab==='trash'&&canRemove()){
      for(const entry of directory.trash||[]){
        const title=entry.kind==='category'?entry.path:entry.name;
        if(!catalogText(title).includes(query))continue;
        const line=document.createElement('div'),label=document.createElement('span'),error=document.createElement('small');
        line.className='goods-unit-row goods-bin-row';label.textContent=title;
        if(entry.kind==='category')label.textContent+=' · '+entry.children.toLocaleString('fa-IR')+' زیردسته · '+entry.count.toLocaleString('fa-IR')+' کالا';
        error.className='goods-error';error.setAttribute('role','alert');
        const restore=button('بازگردانی',async()=>{
          restore.disabled=true;
          try{
            await request(id,null,{kind:'restore',version:directory.version,token:entry.token},true);
            toast('بازگردانی انجام شد');await load();
          }catch(e){error.textContent=e.message;restore.disabled=false;}
        });
        restore.classList.add('goods-edit');line.append(label,restore,error);results.append(line);
      }
      if(!results.childElementCount)results.textContent=query?'موردی پیدا نشد':'حذف‌شده‌ها خالی است';
      return;
    }
    if(tab==='unit'){
      const groups=['شمارشی','زمان','طول','سطح و حجم','وزن','بسته‌بندی و مقاطع','سایر'];
      const groupsByName=['عدد دستگاه جفت دست ست','ساعت روز ماه','متر سانتی‌متر میلی‌متر','مترمربع مترمکعب لیتر','گرم کیلوگرم تن','شاخه ورق رول حلقه بسته کارتن کیسه بندیل پالت'];
      const lists=groups.map(()=>[]);
      for(const unit of allUnits(directory)){
        if(!catalogText(unit).includes(query))continue;
        const idx=groupsByName.findIndex(line=>line.split(' ').includes(unit));
        lists[idx<0?groups.length-1:idx].push(unit);
      }
      lists.forEach((list,i)=>{
        if(!list.length)return;
        const group=document.createElement('details'),head=document.createElement('summary');
        group.className='goods-section';group.open=!!query||i===0;head.textContent=groups[i];group.append(head);
        for(const unit of list){
          const line=document.createElement('div');line.className='goods-unit-row';line.textContent=unit;
          const used=products.some(p=>p.unit===unit||p.conversions?.some(c=>c.unit===unit));
          if(canRemove()&&!used){
            const edit=button('ویرایش',()=>manage('unit',unit));edit.classList.add('goods-edit');line.append(edit);
          }
          group.append(line);
        }
        results.append(group);
      });
      if(!results.childElementCount)results.textContent='موردی پیدا نشد';
      return;
    }
    const counts=new Map();
    const increment=key=>counts.set(key,(counts.get(key)||0)+1);
    for(const row of products){
      if(tab==='brand'){increment(row.brand);continue;}
      let path='';
      for(const part of compactPath(row.category).split(' / ')){
        path=path?path+' / '+part:part;
        increment(path);
      }
    }
    const count=key=>(counts.get(key)||0).toLocaleString('fa-IR')+' کالا';
    if(tab==='brand'){
      for(const b of directory.brands){
        if(!catalogText(join([b.name,b.english,b.website])).includes(query))continue;
        const row=document.createElement('div');row.classList.add('goods-brand');
        if(b.logo)row.append(picture(b.logo,46));
        const open=button(join([b.name,b.english,count(b.name)]),()=>{
          switchTab('products');categoryFilter.value='';brandFilter.value=b.name;paint();
        });
        row.append(open);
        if(b.website&&/^https?:\/\//i.test(b.website)){
          const link=document.createElement('a');
          link.href=b.website;link.target='_blank';link.rel='noopener noreferrer';
          link.textContent='وب‌سایت';link.className='goods-url';row.append(link);
        }
        if(writable()){
          const edit=button('ویرایش',()=>manage('brand',b.name));edit.classList.add('goods-edit');row.append(edit);
        }
        results.append(row);
      }
    }else{
      const tree=categoryTree(directory.categories.map(category=>({category})));
      if(query){
        for(const item of products.filter(p=>matchesProduct(p,search.value))){
          const line=button(join([item.name,item.brand,item.category]),()=>view(item));
          line.className='goods-tree-item';results.append(withEdit(item,line));
        }
      }
      let dragging=null;
      function draw(node,parent,prefix=[]){
        node.children.forEach((child,index)=>{
          const path=child.id,number=[...prefix,index+1],depth=prefix.length;
          const branch=document.createElement('div'),row=document.createElement('div');
          branch.className='goods-branch';
          row.className='goods-category';
          const fold=button('',()=>{
            if(expanded.has(path))expanded.delete(path);else expanded.add(path);
            paint();
          });
          fold.className='goods-fold';
          const direct=products.filter(p=>compactPath(p.category)===path);
          fold.disabled=(!child.children.length&&!direct.length)||!!query;
          if(!fold.disabled){
            fold.textContent=expanded.has(path)?'⌄':'‹';
            fold.setAttribute('aria-expanded',String(expanded.has(path)));
            fold.setAttribute('aria-label','باز و بسته کردن '+path);
          }
          const title=button(number.map(n=>n.toLocaleString('fa-IR')).join('.')+' ـ '+(query?path:child.title),()=>{
            if(!fold.disabled){fold.click();return;}
            switchTab('products');brandFilter.value='';categoryFilter.value=path;paint();
          });
          title.className='goods-label';
          title.title=count(path);
          if(counts.has(path)){
            const badge=document.createElement('small');badge.textContent=count(path);title.append(badge);
          }
          row.append(fold,title);
          if(writable()){
            if(depth===1){
              const addProduct=button('＋',()=>editor(id,directory,refresh,null,{category:path}));
              addProduct.className='goods-plus';addProduct.setAttribute('aria-label','افزودن کالا به '+path);
              row.append(addProduct);
            }else if(depth===0){
              const sub=button('＋',()=>manage('category','',path));
              sub.className='goods-plus';sub.setAttribute('aria-label','افزودن زیردسته به '+path);row.append(sub);
            }
            const handle=button('⠿',()=>manage('category',path));
            handle.className='goods-handle';handle.setAttribute('aria-label','ویرایش یا جابه‌جایی '+path);
            row.dataset.path=path;
            row.onkeydown=e=>{
              if(e.target!==handle||!e.altKey||!['ArrowUp','ArrowDown'].includes(e.key))return;
              const target=node.children[index+(e.key==='ArrowUp'?-1:1)];
              if(target){e.preventDefault();reorder(path,target.id);}
            };
            handle.onpointerdown=e=>{
              if(query||e.button!==0)return;
              handle.setPointerCapture(e.pointerId);
              dragging={y:e.clientY,active:false};
            };
            handle.onpointermove=e=>{
              if(!dragging||!handle.hasPointerCapture(e.pointerId))return;
              if(Math.abs(e.clientY-dragging.y)>7)dragging.active=true;
              if(!dragging.active)return;
              const hit=document.elementFromPoint(e.clientX,e.clientY)?.closest('.goods-category');
              dragging.hit?.classList.remove('goods-target');
              dragging.hit=hit!==row&&node.children.some(n=>n.id===hit?.dataset.path)?hit:null;
              dragging.hit?.classList.add('goods-target');
            };
            handle.onpointercancel=()=>{dragging?.hit?.classList.remove('goods-target');dragging=null;};
            handle.onpointerup=()=>{
              if(dragging?.active){
                handle.onclick=()=>{};
                setTimeout(()=>{handle.onclick=()=>manage('category',path);},350);
                if(dragging.hit)reorder(path,dragging.hit.dataset.path);
              }
              handle.onpointercancel();
            };
            row.append(handle);
          }
          branch.append(row);
          if(query){
            if(catalogText(path).includes(query))results.append(branch);
            draw(child,results,number);
          }else{
            parent.append(branch);
            if(expanded.has(path)&&(child.children.length||direct.length)){
              const nested=document.createElement('div');nested.className='goods-nested';branch.append(nested);
              draw(child,nested,number);
              for(const item of direct){
                const line=button('',()=>view(item));line.className='goods-tree-item';
                const text=document.createElement('span');
                text.textContent=join([item.name,item.unit,item.brand]);
                line.append(text);
                if(item.specification){
                  const hint=document.createElement('small');hint.textContent=item.specification;line.append(hint);
                }
                nested.append(withEdit(item,line));
              }
            }
          }
        });
      }
      async function reorder(previous,target){
        results.inert=true;
        try{await request(id,null,{kind:'reorder',version:directory.version,previous,target},true);await load();}
        catch(e){toast(e.message);}finally{results.inert=false;}
      }
      draw(tree,results);

    }
    if(!results.childElementCount)results.textContent='موردی پیدا نشد';
  }
  function canEdit(item){
    const access=window.KarhaSaosaWorkspaceAccess?.[id];
    return writable()&&(!item.origin||item.origin===id||access?.isOwner||access?.role==='owner');
  }
  function editButton(row,action){
    const edit=button('ویرایش',action);
    edit.classList.add('goods-edit');
    edit.setAttribute('aria-label','ویرایش '+row.name);
    return edit;
  }
  function withEdit(item,control){
    if(!canEdit(item))return control;
    const wrap=document.createElement('div');
    wrap.className='goods-edit-row';
    wrap.append(control,editButton(item,()=>view(item,true)));
    return wrap;
  }
  async function view(row,editing=false){
    if(!allowed(id,settings))return;
    try{
      const item=row.legacy||row.starter?row:await request(id,row.id);
      if(item!==row&&item.version===row.version)item.category=row.category;
      if(!panel.isConnected||!allowed(id,settings))return;
      if(editing){
        if(canEdit(item))editor(id,directory,refresh,item);
        return;
      }
      openWbsSheet({title:item.name,historyKey:'catalog-view:'+id,showSave:false,body(root,dismiss){
        root.classList.add('goods-compact');
        for(const [key,label] of Object.entries({unit:'واحد',brand:'برند',specification:'توضیحات',category:'دسته‌بندی'})){
          if(!item[key])continue;
          const value=document.createElement('span');value.textContent=key==='category'?compactPath(item[key]):item[key];root.append(fieldRow(label,value));
        }
        if(item.nameHistory?.length){
          const history=document.createElement('details'),caption=document.createElement('summary');
          caption.textContent='تاریخچه نام کالا';history.append(caption);
          for(const change of item.nameHistory){
            const entry=document.createElement('p');
            entry.textContent=new Date(change.at).toLocaleDateString('fa-IR')+' · از «'+change.from+'» به «'+change.to+'»';
            history.append(entry);
          }
          root.append(history);
        }
        if(canEdit(item)){
          if(canRemove()){
            const remove=button('حذف از بانک کالا',()=>{
              confirmRemoval(root,remove,'«'+item.name+'» از بانک تمام پروژه‌ها حذف شود؟ لیست‌های خرید قبلی حفظ می‌شوند.',async()=>{
                if(item.legacy)await request(id,null,{kind:'legacy',previous:item.id,version:directory.version,remove:true},true);
                else await request(id,item.id,{archive:true,version:item.version,directoryVersion:directory.version});
                dismiss();toast('کالا از بانک حذف شد');await load();
              });
            });
            remove.classList.add('goods-danger');root.append(remove);
          }
          root.append(button('ویرایش کالا',()=>{
            if(!root.querySelector('.goods-confirm'))editor(id,directory,refresh,item);
          }));
        }
      }});
    }catch(error){toast(error.message);}
  }
  function paint(){
    if(!ready||!allowed(id,settings))return;
    results.replaceChildren();
    if(tab!=='products')return directoryRows();
    const families=new Map();
    for(const row of products){
      if(brandFilter.value&&row.brand!==brandFilter.value)continue;
      if(categoryFilter.value&&!under(compactPath(row.category),categoryFilter.value))continue;
      if(!matchesProduct(row,search.value))continue;
      const card=button('',()=>view(row));
      card.classList.add('goods-card');
      const info=document.createElement('div');info.className='goods-info';
      const name=document.createElement('strong');name.textContent=row.name;info.append(name);
      for(const line of [join([row.unit,row.brand,compactPath(row.category)]),row.specification]){
        if(!line)continue;
        const sub=document.createElement('small');sub.classList.add('goods-meta');sub.textContent=line;
        info.append(sub);
      }
      card.append(info);
      const family=JSON.stringify([row.name,row.category,row.brand].map(catalogText));
      if(!families.has(family))families.set(family,{row,cards:[]});
      families.get(family).cards.push(withEdit(row,card));
    }
    for(const {row,cards} of families.values()){
      if(cards.length===1){results.append(cards[0]);continue;}
      const group=document.createElement('details'),label=document.createElement('summary');
      group.className='goods-section';
      label.textContent=join([row.name,row.brand,cards.length.toLocaleString('fa-IR')+' تنوع']);
      group.append(label,...cards);results.append(group);
    }
    if(!results.childElementCount)results.textContent='کالایی پیدا نشد';
  }
  function refresh(saved){
    products=[saved,...products.filter(p=>p.id!==saved.id&&!(p.legacy&&p.id===saved.legacyId)&&productKey(p)!==productKey(saved))];
    directory=directoryOf(directory,[saved]);updateFilters();
    if(tab==='category')for(const path of directory.categories)if(under(compactPath(saved.category),path))expanded.add(path);
    search.value=brandFilter.value=categoryFilter.value='';paint();
  }
  const add=button('＋ افزودن کالا',()=>tab==='products'?editor(id,directory,refresh,null,{category:categoryFilter.value,brand:brandFilter.value}):manage(tab));
  async function load(){
    ready=false;add.disabled=true;results.textContent='در حال دریافت کالاها…';
    try{
      ({rows:products,directory}=await entries(id));
      if(allowed(id,settings)){ready=true;updateFilters();paint();add.disabled=false;}
    }
    catch(error){results.replaceChildren(button(error.message+' · تلاش دوباره',load));}
  }
  search.oninput=paint;panel.append(tabs,search,filters);switchTab('products');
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
