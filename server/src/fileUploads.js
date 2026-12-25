import {canManageContractFinance} from '../../src/domain/contractFinanceAccess.js';
import {routeFinance} from './contractRouting.js';
import {hasReportPhoto} from '../../src/domain/reportPhotoSources.js';
import {executionFollowUpIds} from '../../src/domain/wbs/workTaskModel.js';
import {acceptedMembership} from './acceptedMembership.js';
import { isWork } from '../../src/domain/wbs/normalize.js';
import {requiresSignedContractUpload,canAttachSignedContract,canReviseReturnedSignedContract,isAddendumVisibleInFinance,isContractInFinance} from '../../src/domain/contractHandoff.js';
import {randomUUID, createHash} from 'node:crypto';
import sharp from 'sharp';
import {fileTypeFromBuffer} from 'file-type';
import {authenticate,assistantProjectIdentity,readAssistantProjectMembership} from './auth.js';
import {sendJson} from './http.js';
import {contractorDocumentImages} from '../../src/domain/contactDocuments.js';

export const MAX_FILE_BYTES=25*1024*1024;
export const MAX_IMAGE_BYTES=2*1024*1024;
export const MAX_IMAGE_INPUT_BYTES=20*1024*1024;
const PIXELS=40_000_000;
const SEGMENT=/^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,127}$/;
const DOCUMENTS=new Map([['pdf','application/pdf'],['docx','application/vnd.openxmlformats-officedocument.wordprocessingml.document'],['xlsx','application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'],['pptx','application/vnd.openxmlformats-officedocument.presentationml.presentation']]);
const IMAGES=new Set(['jpg','png','webp','heic','heif','avif']);
function fail(message,statusCode=400){return Object.assign(new Error(message),{statusCode});}

export function canAccessFiles(row,accountId,write=false,module='people'){
  if(!row || row.payload?.trashed || row.payload?.archived)return false;
  const owner=String(row.owner_account_id)===String(accountId);
  const permissions=row.permissions||{};
  if(owner && permissions.adminAccess!==true)return true;
  if(row.membership_status!=='active' || (!owner && row.assistantAccountId!==accountId && !(row.payload?.projectMembers||[]).some(member=>member.mobile===row.phone && member.status==='active')))return false;
  const level=permissions.modules?.[module] ?? (!permissions.modules ? permissions[module] : null);
  return write ? (level?['create','edit','full'].includes(level):!permissions.modules && permissions.edit===true)
    : (level?['view','create','edit','full'].includes(level):!permissions.modules && (permissions.view===true || permissions.edit===true));
}

export function canReadContractDocument(row,accountId,contractId,recordId,fileId){
  if(!contractId || !row)return false;
  const permissions=row.permissions||{};
  const mapped={...row,permissions:permissions.modules?{...permissions,modules:{people:permissions.modules.contracts}}:{...permissions,people:permissions.contracts}};
  const contract=(row.payload?.contracts||[]).find(value=>!value.trashed && String(value.id)===String(contractId));
  const finance=contract && isContractInFinance(contract) && (canAccessFiles(row,accountId,false,'accounting') || canAccessFiles(row,accountId,false,'accounting-contracts'));
  if(!canAccessFiles(mapped,accountId) && !finance)return false;
  if(!contract || String(contract.contractorId || contract.contactId)!==String(recordId))return false;
  return contractorDocumentImages(finance?contract.accountingPackage.contract:contract,row.payload).some(file=>typeof file!=='string' && String(file.id)===String(fileId) && String(file.recordId)===String(recordId));
}

async function readBytes(request,limit){
  const declared=Number(request.headers['content-length']);
  if(declared>limit)throw fail('file_too_large',413);
  const chunks=[];let size=0;
  for await(const chunk of request){size+=chunk.length;if(size>limit)throw fail('file_too_large',413);chunks.push(chunk);}
  if(!size)throw fail('empty_file');
  return Buffer.concat(chunks);
}

export async function prepareFile(input,name='file'){
  if(input.length>MAX_FILE_BYTES)throw fail('file_too_large',413);
  let type;
  try{type=await fileTypeFromBuffer(input);}catch{throw fail('invalid_file');}
  if(!type)throw fail('unsupported_file_type',415);
  const stem=String(name).replace(/[\x00-\x1f\x7f/\\]/g,'').replace(/\.[^.]*$/,'').trim().slice(0,100)||'file';
  if(!IMAGES.has(type.ext)){
    if(!DOCUMENTS.has(type.ext))throw fail('unsupported_file_type',415);
    return {bytes:input,thumbnail:null,mime:DOCUMENTS.get(type.ext),name:stem+'.'+type.ext};
  }
  if(input.length>MAX_IMAGE_INPUT_BYTES)throw fail('image_too_large',413);
  try{
    let source=input,options={limitInputPixels:PIXELS,failOn:'warning'};
    if(['heic','heif'].includes(type.ext)){
      const {default:decode}=await import('heic-decode');
      const images=await decode.all({buffer:input});
      try{
        const image=images[0];
        if(!image || image.width*image.height>PIXELS)throw fail('image_dimensions_too_large',413);
        const decoded=await image.decode();
        source=Buffer.from(decoded.data);options={raw:{width:decoded.width,height:decoded.height,channels:4},limitInputPixels:PIXELS};
      }finally{images.dispose();}
    }
    const image=sharp(source,options).rotate().flatten({background:'#ffffff'});
    const metadata=await image.metadata();
    if(!metadata.width || !metadata.height || (metadata.pages||1)>1)throw fail('unsupported_image');
    let bytes;
    // Never crop or stretch. Decode from the source on each attempt, not a previous JPEG.
    for(const [edge,quality] of [[3200,90],[3200,82],[2800,80],[2400,78],[2000,75],[1800,72],[1600,72]]){
      bytes=await image.clone().resize({width:edge,height:edge,fit:'inside',withoutEnlargement:true}).jpeg({quality,chromaSubsampling:'4:4:4'}).toBuffer();
      if(bytes.length<=MAX_IMAGE_BYTES)break;
    }
    if(bytes.length>MAX_IMAGE_BYTES)throw fail('image_too_large',413);
    const info=await sharp(bytes).metadata();
    const thumbnail=await sharp(bytes).resize({width:400,height:400,fit:'inside',withoutEnlargement:true}).jpeg({quality:75}).toBuffer();
    return {bytes,thumbnail,mime:'image/jpeg',name:stem+'.jpg',width:info.width,height:info.height};
  }catch(error){if(error.statusCode)throw error;throw fail('invalid_or_unsupported_image',415);}
}

function reportWork(nodes,recordId){
  for(const node of nodes || []){
    if(!node || node.trashed)continue;
    if(isWork(node) && String(node.id)===recordId)return node;
    const task=(node.workTasks||[]).find(task=>task && !task.trashed && String(task.id)===recordId);
    if(task)return task;
    const nested=reportWork(node.subtasks,recordId);
    if(nested)return nested;
  }
  return null;
}

function isReportAssignee(row,work){
  const ids=executionFollowUpIds(work);
  if(!ids.length)return false;
  if(row.assistantAccountId)return ids.includes(row.assistantContactId) &&
    (row.payload.contacts||[]).some(contact=>contact && !contact.trashed && String(contact.id)===row.assistantContactId);
  if(!row.phone)return false;
  return (row.payload.contacts||[]).some(contact=>!contact.trashed && ids.includes(String(contact.id))
    && (contact.phones||[contact.phone]).includes(row.phone))
    || (row.payload.projectMembers||[]).some(member=>member.status==='active' && member.mobile===row.phone
      && ids.includes(String(member.contactId)));
}

export function createFileUploadHandler({pool,sessionSecret,storage}){
  let active=0;
  return async function handleFiles(request,response,url){
    const match=/^\/api\/v1\/projects\/([^/]+)\/files\/(contacts|contracts|reports|oddjob-invoices|advance-receipts|purchase-quotes|purchase-documents)\/([^/]+)(?:\/([^/]+))?$/.exec(url.pathname);
    if(!match)return false;
    let projectId,category,recordId,id;
    try{[projectId,category,recordId,id]=match.slice(1).map(value=>value===undefined?undefined:decodeURIComponent(value));}
    catch{sendJson(response,400,{error:'invalid_file_path'});return true;}
    if(![projectId,recordId,...(id?[id]:[])].every(value=>SEGMENT.test(value) && value!=='.' && value!=='..')){sendJson(response,400,{error:'invalid_file_path'});return true;}
    const write=request.method==='POST' && !id;
    if(!write && !(request.method==='GET' && id)){sendJson(response,405,{error:'method_not_allowed'});return true;}
    const assistant=assistantProjectIdentity(request,projectId);
    const accountId=assistant?.id ?? await authenticate(request,pool,sessionSecret);
    if(!accountId){sendJson(response,401,{error:'unauthorized'});return true;}
    const membership=assistant?await readAssistantProjectMembership(pool,projectId,assistant,sessionSecret):null;
    if(assistant && !membership){sendJson(response,403,{error:'assistant_access_denied'});return true;}
    const result=assistant
      ? await pool.query('SELECT owner_account_id,payload FROM projects WHERE id=$1',[projectId])
      : await pool.query(`SELECT p.owner_account_id,p.payload,CASE WHEN p.owner_account_id=a.id OR ${acceptedMembership} THEN m.status END AS membership_status,r.permissions,r.role_key,a.phone
      FROM projects p JOIN accounts a ON a.id=$2
      LEFT JOIN project_memberships m ON m.project_id=p.id AND m.account_id=a.id
      LEFT JOIN project_roles r ON r.id=m.role_id AND r.project_id=p.id WHERE p.id=$1`,[projectId,accountId]);
    const row=result.rows[0];
    if(assistant && row)Object.assign(row,membership);
    const contract=category==='contracts'?[...(row?.payload?.contracts||[]),...(row?.payload?.contractAddenda||[]),...(row?.payload?.contractStatusReports||[])].find(c=>!c.trashed && String(c.id)===recordId):null;
    const financeFile=contract?.accountingStatus==='rejected'
      ? isAddendumVisibleInFinance(contract) && contract.accountingPackage.signedFiles?.some(file=>file.id===id)
      : isContractInFinance(contract);
    const statementScope=Object.hasOwn(row?.permissions?.modules||row?.permissions||{},'accounting-contracts')?'accounting-contracts':'accounting';
    const canReadFinanceFile=contract?.statementType
      ? canAccessFiles(row,accountId,false,statementScope) && contract.accountingPackage?.signedFiles?.some(file=>file.id===id)
      : canAccessFiles(row,accountId,false,'accounting') || canAccessFiles(row,accountId,false,'accounting-contracts');
    const standalone=category==='reports' && (row?.payload?.standaloneWorks||[]).find(item=>!item.trashed && String(item.id)===recordId);
    const work=category==='reports'?(standalone||reportWork(row?.payload?.tasks,recordId)):null;
    const scope=work?.type==='خرید'?'execution:shopping':'execution:today';
    const levels=row?.permissions?.modules||row?.permissions||{};
    const purchaseManager=scope==='execution:shopping' && !row?.assistantAccountId &&
      (String(row?.owner_account_id)===String(accountId) ||
        ((row?.role_key==='admin' || row?.permissions?.adminAccess===true) &&
          (levels[scope]==='full' || (!row?.permissions?.modules && !levels[scope] && row?.permissions?.edit===true))));
    const canUploadReport=work && canAccessFiles(row,accountId,true,scope) &&
      (purchaseManager || (!work.completed && !['approved','pending_approval'].includes(work.completionState) && isReportAssignee(row,work)));
    const attachedReportPhoto=work && !write && hasReportPhoto(work,id);
    const canReadReport=attachedReportPhoto && (canAccessFiles(row,accountId,false,scope)
      || (scope==='execution:today' && canAccessFiles(row,accountId,false,'reports:reports')));
    const receipt=category==='advance-receipts';
    if(receipt && row?.payload && write)routeFinance(row.payload);
    const advance=receipt && (row?.payload?.contractStatusReports||[]).find(item=>!item.trashed && item.statementType && String(item.id)===recordId);
    const receiptContact=advance && (assistant?row.assistantContactId:
      row.payload.projectMembers?.find(m=>m.status==='active'&&m.mobile===row.phone)?.contactId ||
      row.payload.contacts?.find(c=>!c.trashed&&(c.phones||[c.phone]).includes(row.phone))?.id);
    const advanceScope=Object.hasOwn(row?.permissions?.modules||row?.permissions||{},'accounting-contracts')?'accounting-contracts':'accounting';
    const receiptAttached=advance && (advance.payments||[]).some(payment=>payment.receipts?.some(file=>file.id===id));
    const invoice=category==='oddjob-invoices';
    const invoiceWork=invoice && (row?.payload?.standaloneWorks||[]).find(item=>!item.trashed && String(item.id)===recordId);
    const invoiceAttached=invoiceWork && (invoiceWork.invoices||[]).some(file=>file.id===id);
    const document=category==='purchase-documents';
    const purchaseQuote=category==='purchase-quotes' || document;
    const direct=purchaseQuote && /^oddjob-[a-z0-9]+$/.test(recordId);
    const independent=direct && row?.payload?.standaloneWorks?.find(item=>!item.trashed && item.id===recordId);
    const purchase=purchaseQuote?reportWork(row?.payload?.tasks,recordId):null;
    const planningAccess=['planning:tree','planning:timeline'].some(module=>canAccessFiles(row,accountId,write,module));
    const source=direct?independent:purchase;
    const attachedQuote=document?['invoice','paymentFiles','receipt'].some(key=>source?.purchaseRecord?.[key]?.some(file=>file.id===id))
      :source?.purchaseQuote?.files?.some(file=>file.id===id);
    const allowed=direct ? (!independent || independent.type==='خرید') && canAccessFiles(row,accountId,write,'execution:shopping')
      : purchaseQuote ? purchase?.type==='خرید' && (write ? planningAccess
      : planningAccess || (attachedQuote && canAccessFiles(row,accountId,false,'execution:shopping')))
      : receipt ? !!advance && (write
      ? advance.accountingStatus==='accepted' && (advance.netAmount>0 || advance.paidAmount>0) &&
        canManageContractFinance(row.payload,advance.contractId,{contactId:receiptContact,
          owner:!assistant&&String(row.owner_account_id)===String(accountId),writable:canAccessFiles(row,accountId,true,advanceScope)})
      : canAccessFiles(row,accountId,false,advanceScope) || (receiptAttached && canAccessFiles(row,accountId,false,'contracts')))
      : invoice ? /^oddjob-[a-z0-9]+$/.test(recordId) && canAccessFiles(row,accountId,write,'execution:today')
      && (!write || !invoiceWork) : category==='reports' ? canUploadReport || canReadReport : category==='contacts'
      ? canAccessFiles(row,accountId,write) || (!write && canReadContractDocument(row,accountId,url.searchParams.get('contractId'),recordId,id))
      : !!contract && (canAccessFiles(row,accountId,write,'contracts') || (!write && financeFile && canReadFinanceFile));
    if(!allowed){sendJson(response,403,{error:'forbidden_project_files'});return true;}
    if(category==='contracts' && write && (!requiresSignedContractUpload(contract) || !(canAttachSignedContract(contract) || canReviseReturnedSignedContract(contract)) || isContractInFinance(contract))){sendJson(response,409,{error:'contract_files_locked'});return true;}
    if(!storage){sendJson(response,503,{error:'file_storage_unavailable'});return true;}
    const prefix=projectId+'/'+category+'/'+recordId+'/';
    if(write){
      if(active>=2){sendJson(response,429,{error:'upload_busy'});return true;}
      active++;
      try{
        const input=await readBytes(request,MAX_FILE_BYTES);
        const file=await prepareFile(input,url.searchParams.get('name'));
        if((category==='reports' || invoice) && file.mime!=='image/jpeg'){sendJson(response,415,{error:'unsupported_report_type'});return true;}
        const fileId=randomUUID();
        if((category==='contracts' || receipt || purchaseQuote) && !['image/jpeg','application/pdf'].includes(file.mime)){sendJson(response,415,{error:'unsupported_signed_type'});return true;}
        const metadata={id:fileId,projectId,category,recordId,name:file.name,mime:file.mime,size:file.bytes.length,
          width:file.width,height:file.height,hasThumbnail:!!file.thumbnail,sha256:createHash('sha256').update(file.bytes).digest('hex'),createdAt:Date.now(),uploadedBy:accountId};
        await storage.put(prefix+fileId,metadata,file.bytes,file.thumbnail);
        sendJson(response,201,{file:metadata});
      }finally{active--;}
    }else{
      try{
        const metadata=await storage.metadata(prefix+id);
        if(category==='contracts' && String(metadata.uploadedBy)!==String(accountId) && ![...(contract.signedFiles||[]),...(contract.accountingPackage?.signedFiles||[])].some(file=>file.id===id)){
          sendJson(response,403,{error:'forbidden_project_files'});return true;
        }
        if(category==='reports' && !canReadReport && String(metadata.uploadedBy)!==String(accountId)){
          sendJson(response,403,{error:'forbidden_project_files'});return true;
        }
        if(receipt && !receiptAttached && String(metadata.uploadedBy)!==String(accountId)){sendJson(response,403,{error:'forbidden_project_files'});return true;}
        if(purchaseQuote && !attachedQuote && String(metadata.uploadedBy)!==String(accountId)){sendJson(response,403,{error:'forbidden_project_files'});return true;}
        if(invoice && !invoiceAttached && String(metadata.uploadedBy)!==String(accountId)){sendJson(response,403,{error:'forbidden_project_files'});return true;}
        const thumbnail=url.searchParams.get('variant')==='thumbnail' && metadata.hasThumbnail;
        const card=category==='reports' && url.searchParams.get('variant')==='card' && metadata.mime==='image/jpeg';
        const generate=async()=>sharp(await storage.read(prefix+id))
          .resize(400,400,{fit:'cover',position:'centre'}).jpeg({quality:86,mozjpeg:true}).toBuffer();
        const bytes=card ? await (storage.card?storage.card(prefix+id,generate):generate()) : await storage.read(prefix+id,thumbnail);
        response.writeHead(200,{'content-type':thumbnail?'image/jpeg':metadata.mime,'content-length':bytes.length,
          'cache-control':'private, no-store','x-content-type-options':'nosniff','content-security-policy':"default-src 'none'; sandbox",
          'content-disposition':`attachment; filename="file"; filename*=UTF-8''${encodeURIComponent(metadata.name)}`});
        response.end(bytes);
      }catch(error){if(error.code!=='ENOENT')throw error;sendJson(response,404,{error:'file_not_found'});}
    }
    return true;
  };
}
