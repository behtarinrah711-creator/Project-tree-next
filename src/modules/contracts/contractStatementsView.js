import {openSearchPicker} from '../../ui/searchPickerAdapter.js';
import {sourceKeys,sourceOptions,resolveSource,sourceSnapshot} from '../../domain/paymentSources.js';
import {canWriteContractFinance} from './contractFinanceAccess.js';
import { contactPaymentAccounts, paymentAccountFields, selectablePaymentAccounts } from '../people/contactBankAccounts.js';
import { quantityTable } from './contractDocument.js';
import {mountFileUploader} from '../files/fileUploader.js';
import {openContractReasonSheet} from './contractReasonSheet.js';
import {canReopenSignedContract,canReturnFromFinance} from '../../domain/contractHandoff.js';
import {renderInlineContractReject} from './contractReasonSheet.js';
import {openContractPreview} from './contractPreviewView.js';
import {statementWorkRows,resolveStatementWork,statementLineProgress} from '../../domain/statementWork.js';
import { contactApi } from '../../domain/contactApi.js';
import { projectRepository } from '../../data/projectRepository.js';
import { canReviewContract, canRevokeContractApproval, canWithdrawAdvanceRequest, canWithdrawPendingStatement, restoreRejectedStatement, canEditAdvanceRequest, hasAdvanceSubmission, contractApproverIds } from '../../domain/contractApproval.js';
import { paymentLimit, actualPaid, completionSettlement, releasedValue, statementDue, retentionLedger, statementReceipts, accountStatements, approvedStatement, statementAccount, statementAddenda, contractStatementTotals, finalStatementSummary, statementAmounts, statementsFor, contractAdvanceDeductionBalance, contractOnAccountBalance, isOnAccountPayment, advanceDeductionFromPercent, contractAdvanceRows } from '../../domain/contractStatements.js';
import { canWriteProjectModule } from '../roleManagement/permissionState.js';
import { currentExecutionActor } from '../wbs/executionActor.js';
import { fieldRow, openWbsSheet, closeWbsSheet } from '../wbs/wbsSheet.js';
import { todayJalaliStr, formatJalaliDisplay, jalaliMonthLength, openJalaliPicker } from '../../ui/jalali.js';
import { numericValue, rowAmount } from './contractPricing.js';
import { ftAmountSummary, ftNumberRow, ftSelectRow } from './realContractFormModule.js';
import { openStaticChoicePicker } from './contractPickers.js';
import { ownerDocumentEditor, saveContractHandoff } from './contractHandoffApi.js';
import { contractProjectPath, setContractSheetIdentity, renderContractCardHeading } from './contractsModule.js';
import { contractProgressSteps, documentStageSelection, mountDocumentStageFooter, renderContractWorkflowPanel, renderContractProgressCircle } from './contractProgressView.js';
import { openContractHistory, appendDocumentStageHistory, appendDocumentStageStatus } from './contractHistoryView.js';
import { contractDisplayTitle } from './contractTitle.js';
import { openContractExport } from './contractExportView.js';
import { openConfirm } from '../../ui/confirm.js';
import { canDeleteContractAddenda } from '../../domain/contractAddenda.js';
import { renderContractSignedSection } from './contractSignedView.js';

const format=new Intl.NumberFormat('fa-IR');
const money=value=>value===null?'تعیین نشده':format.format(value)+' تومان';
const toast=message=>window.KarhaLegacy?.showToast?.(message);
const element=(tag,classes='',text='')=>{
  const node=document.createElement(tag);
  if(classes)node.className=classes;
  if(text)node.textContent=text;
  return node;
};
const button=(text,action,classes='contract-review-action')=>{
  const node=element('button',classes,text);
  node.type='button';
  node.onclick=event=>{event.stopPropagation();action(node);};
  return node;
};
const currentProject=project=>projectRepository.find(project.id)||project;
export const statementTypes=[['interim','موقت'],['final','قطعی'],['retention-release','آزاد کردن حسن انجام کار'],['advance','پیش‌پرداخت'],['on-account','درخواست پرداخت علی‌الحساب']];
export const statementTitle=record=>record.completion?'اتمام کار و آزادسازی حسن انجام کار شماره '+format.format(record.sequence||1):record.statementType==='advance'?('درخواست پرداخت '+(isOnAccountPayment(record)?'علی‌الحساب':'پیش‌پرداخت')+' شمارهٔ ')+format.format(record.sequence||1):record.statementType==='retention-release'?'صورت‌وضعیت آزادسازی حسن انجام کار شماره '+format.format(record.sequence||1):record.statementType==='final'?'صورت‌وضعیت قطعی':'صورت‌وضعیت موقت شماره '+format.format(record.sequence||1);

function table(rows){
  const node=element('table','contract-financial-table');
  const body=element('tbody');
  for(const [label,value] of rows){
    const row=element('tr'),heading=element('th','',label);
    heading.scope='row';
    const cell=element('td');
    if(value && typeof value==='object')cell.append(value);
    else if(value)cell.textContent=value;
    row.append(heading,cell);
    body.append(row);
  }
  node.append(body);
  return node;
}

function pairTableRows(node,itemsPerRow,labelClass){
  const rows=[...node.tBodies[0].rows];
  const columns=element('colgroup');
  for(let index=0;index<itemsPerRow;index++){
    columns.append(element('col',labelClass),element('col'));
  }
  node.prepend(columns);
  for(let index=0;index<rows.length;index+=itemsPerRow){
    const row=rows[index];
    const items=rows.slice(index+1,index+itemsPerRow);
    for(const item of items){
      row.append(...item.cells);
      item.remove();
    }
    const missing=itemsPerRow-items.length-1;
    if(missing)row.lastElementChild.colSpan=1+missing*2;
  }
}

export function renderContractFinancialSummary(project,contract){
  const totals=contractStatementTotals(project,contract,{combined:true});
  const summary=element('div','contract-financial-groups');
  function group(title,rows){
    const card=element('section','contract-financial-group');
    const ledger=element('table','contract-financial-table');
    const body=element('tbody');
    for(const [label,value] of rows){
      const row=element('tr'),name=element('th','',label);
      name.scope='row';
      row.append(name,element('td','summary-amount',value==null?'تعیین نشده':format.format(value)),element('td','summary-unit',value?'تومان':''));
      body.append(row);
    }
    ledger.append(body);
    card.append(element('h3','',title),ledger);
    summary.append(card);
  }
  group('خلاصه مالی',[
    ['مبلغ به‌روز قرارداد',totals.total],
    ['مبلغ اولیه قرارداد',totals.original],
    ['جمع الحاقیه‌های نهایی‌شده',totals.adjustments],
    ['حسن انجام کار کل با احتساب الحاقیه‌ها',totals.estimatedRetention],
    ['خالص کل در صورت تکمیل',totals.total===null?null:totals.total-totals.estimatedRetention],
  ]);
  const onAccount=contractOnAccountBalance(project,contract.id);
  const outstanding=statementsFor(project,contract.id).filter(approvedStatement)
    .filter(item=>!item.statementType || item.statementType==='interim')
    .reduce((sum,item)=>sum+statementDue(item),0);
  group('صورت‌وضعیت‌ها و پرداخت‌ها',[
    ['کارکرد تأییدشده',totals.gross],
    ['مانده حسن انجام کار',totals.retained],
    ['حسن انجام کار آزادشده',totals.released],
    ['پرداخت ثبت‌شده',totals.paid],
    ['مانده قرارداد پس از همه واریزی‌ها',totals.total===null?null:totals.total-totals.paid],
    ['پیش‌پرداخت واریزشده',contractAdvanceDeductionBalance(project,contract.id).paid],
    ...(onAccount.paid?[['علی‌الحساب واریزشده',onAccount.paid],['مانده علی‌الحساب قابل کسر',onAccount.available]]:[]),
    ['مانده برای صورت‌وضعیت',totals.remaining],
    ['مانده پرداخت صورت‌وضعیت‌ها',totals.remaining===0?Math.min(outstanding,Math.max(0,totals.payable)):outstanding],
    ['مانده حساب پیمانکار',totals.payable],
  ]);
  return summary;
}

function input(label,type,value=''){
  const node=element('input','wbs-input');
  node.type=type;
  node.value=value;
  return {node,row:fieldRow(label,node)};
}

function operationSummary(rows){
  return table(rows.map(row=>{
    const source=row.sourceSequence?'موقت '+format.format(row.sourceSequence):formatJalaliDisplay(row.sourceDate);
    return [[source,row.description].filter(Boolean).join(' · '),money(rowAmount(row))];
  }));
}

function completionSummary(plan){
  return [
    ['کارکرد کامل این سند',money(plan.total)],
    ['حسن انجام کار طبق درصد قرارداد',money(plan.estimatedRetention)],
    ['مانده عادی کارکرد',money(plan.ordinary)],
    ['سهم حسن انجام کار از مانده',money(plan.held)],
    ['جمع قابل پرداخت پس از تأیید',money(plan.due)],
  ];
}

function retentionSummary(ledger,completion){
  const byType=type=>ledger.rows.filter(r=>r.type===type).reduce((sum,r)=>sum+r.received,0);
  const advance=byType('advance'),onAccount=byType('on-account');
  return [
    ...(completion?[]:[['کارکرد تأییدشده',money(ledger.gross)]]),
    ...(advance?[['پیش‌پرداخت واریزشده',money(advance)]]:[]),
    ...(onAccount?[['علی‌الحساب واریزشده',money(onAccount)]]:[]),
    ...(ledger.paid>advance+onAccount?[['سایر واریزی‌ها',money(ledger.paid-advance-onAccount)]]:[]),
    ['جمع واریزی‌های قبلی',money(ledger.paid)],
    ...(completion?[]:[
    ['جمع کسورات حسن انجام کار',money(ledger.withheld)],
    ['آزادسازی تأییدشده قبلی',money(ledger.released)],
    ['واریزی بابت آزادسازی قبلی',money(ledger.releasePaid)],
    ['مانده قابل آزادسازی پیش از این سند',money(ledger.available)],
    ]),
  ];
}

function retentionHistory(ledger){
  const names={interim:'موقت',final:'قطعی',advance:'پیش‌پرداخت','on-account':'علی‌الحساب','retention-release':'آزادسازی'};
  const rows=[];
  const date=new Intl.DateTimeFormat('fa-IR',{timeZone:'Asia/Tehran',year:'numeric',month:'2-digit',day:'2-digit'});
  for(const entry of ledger.rows){
    const label=[names[entry.type]||'سند',entry.sequence && format.format(entry.sequence),formatJalaliDisplay(entry.date)].filter(Boolean).join(' · ');
    const amounts=[];
    if(entry.stage)amounts.push('کارکرد '+money(entry.stage));
    if(entry.deduction)amounts.push((entry.deduction<0?'استرداد مازاد حسن انجام کار ':'کسور ')+money(Math.abs(entry.deduction)));
    if(entry.advanceDeduction)amounts.push('کسر پیش‌پرداخت '+money(entry.advanceDeduction));
    if(entry.onAccountDeduction)amounts.push('کسر علی‌الحساب '+money(entry.onAccountDeduction));
    if(entry.credit)amounts.push('آزادسازی '+money(entry.credit));
    rows.push([label,amounts.join('، ')||(entry.payments.length?'ریز واریز در ادامه':'بدون واریز')]);
    for(const payment of entry.payments){
      const timestamp=Number(payment.at);
      const day=payment.paymentDate?formatJalaliDisplay(payment.paymentDate):timestamp && Number.isFinite(new Date(timestamp).getTime())?date.format(timestamp):'';
      rows.push([['واریز',day].filter(Boolean).join(' '),money(payment.amount)]);
    }
  }
  const history=table(rows);
  history.classList.add('contract-document-quantities');
  return history;
}

function chooseDestination(project,contract,onPick,showSaveError,confirmLabel='تأیید حساب'){
  const contractor=contactApi.lookup(project.id,contract.contractorId || contract.contactId);
  const accounts=selectablePaymentAccounts(contractor);
  if(!accounts.length){showSaveError('برای پیمانکار در بخش مخاطبین حساب پرداخت ثبت کنید.');return;}
  window.KarhaSearchTemplate?.open({
    title:'انتخاب حساب مقصد',contextKey:'statement-payment-account',
    preserveOrder:true,showStar:false,showAdd:false,
    items:accounts.map((bank,index)=>({
      id:String(index),name:[bank.ownerName,bank.bankName].filter(Boolean).join(' · ') || 'حساب '+format.format(index+1),
      searchText:paymentAccountFields.map(([key])=>bank[key]).join(' '),
      renderContent:()=>paymentAccountCard(bank),
    })),
    onSelect:item=>{
      const bank=accounts[Number(item.id)];
      openConfirm('این حساب برای سند تأیید شود؟',()=>{
        onPick(bank);
      },confirmLabel,{content:paymentAccountCard(bank)});
    },
  });
}

export function openStatementForm(project,contract,onChanged,record=null,type='interim',selectedId='',{correction=false}={}){
  const source=currentProject(project);
  const calculationProject=record?{...source,contractStatusReports:(source.contractStatusReports||[]).filter(item=>item.id!==record.id)}:source;
  const addenda=statementAddenda(source,contract);
  let addendumId=record?.addendumId || selectedId;
  let account,totals,final,workRows,entries;
  function selectAccount(){
    account=statementAccount(contract,addenda.find(item=>item.id===addendumId));
    totals=contractStatementTotals(calculationProject,account);
    final=finalStatementSummary(calculationProject,account);
    workRows=statementWorkRows(account,accountStatements(source,account).filter(item=>item.id!==record?.id && approvedStatement(item)));
    entries=workRows.map(row=>({...record?.workEntries?.find(item=>item.key===row.key),key:row.key}));
  }
  selectAccount();
  const readWorkValue=raw=>{
    const normalized=String(raw).trim().replace(/[,٬]/g,'');
    return /^[\d۰-۹٠-٩]+(?:[.٫][\d۰-۹٠-٩]+)?$/.test(normalized)?numericValue(normalized):null;
  };
  const workEntries=()=>entries.filter(entry=>entry.raw?.trim() || entry.value!=null || entry.complete).map(({key,method,raw,value,complete})=>({
    key,method,...(complete?{complete:true}:{}),
    value:complete && !raw?.trim() && value==null?0:raw===undefined?value:readWorkValue(raw),
  }));
  const projected=operations=>contractStatementTotals(calculationProject,account,{pending:operations||[]});
  let saving=false;
  let paymentDestination=record?.paymentDestination ?? null;
  let legacyCorrectionAmount=record?.statementAmount ?? record?.stageAmount ?? 0;
  const documentRecord=record||{id:'statement-'+crypto.randomUUID(),statementType:type==='on-account'?'advance':type,...(type==='on-account'?{paymentPurpose:'on-account'}:{})};
  let releaseAmount=record?.netAmount??record?.statementAmount;
  let ledger,completion=null;
  const statementType=documentRecord.statementType;
  const onAccount=isOnAccountPayment(documentRecord);
  const {available:availableOnAccount}=contractOnAccountBalance(source,contract.id,record?.id);
  let onAccountDeduction=record?.onAccountDeduction||0;
  const advanceRows=statementType==='advance' && !onAccount?contractAdvanceRows(source,contract,record?.id):[];
  const payableAdvanceRows=advanceRows.filter(row=>row.balance>0);
  let advanceRow=payableAdvanceRows.find(row=>row.key===record?.advanceRow?.key) ||
    (payableAdvanceRows.length===1?payableAdvanceRows[0]:null);
  let advanceAmount=record?.statementAmount ?? '';
  const {paid:paidAdvance,available:availableAdvance}=contractAdvanceDeductionBalance(source,contract.id,record?.id);
  let deductionPercent=record?.advanceDeductionPercent;
  const legacyDeduction=record?.advanceDeduction||0;
  const deductionAmount=()=>addendumId?0:deductionPercent===undefined
    ? legacyDeduction
    : advanceDeductionFromPercent(paidAdvance,deductionPercent);
  const label=statementType==='advance'?(onAccount?'درخواست پرداخت علی‌الحساب':'پرداخت پیش‌پرداخت'):statementType==='retention-release'?'آزاد کردن حسن انجام کار'
    :(record?'اصلاح':'ایجاد')+' صورت‌وضعیت '+statementTypes.find(([value])=>value===statementType)[1];
  let date=record?.date||todayJalaliStr();
  let initialFinancialInput,saveError;
  const financialInput=()=>JSON.stringify([workEntries(),legacyCorrectionAmount,deductionPercent,onAccountDeduction]);
  const showSaveError=message=>{
    saveError.textContent=message;
    saveError.hidden=false;
    saveError.focus();
    return false;
  };
  const sheet=openWbsSheet({
    title:correction?'اصلاح صورت‌وضعیت':label,presentation:'stage-create',historyKey:'statement-form:'+contract.id,autoFocus:statementType!=='advance',
    body(root){
      const dateField=element('div','form-template');
      const paintDate=()=>{
        dateField.replaceChildren();
        ftSelectRow(dateField,statementType==='advance'?'تاریخ درخواست':'تاریخ صورت‌وضعیت',formatJalaliDisplay(date),()=>openJalaliPicker(date,next=>{date=next;paintDate();}));
      };
      paintDate();
      const note=element('textarea','wbs-input');
      note.name='note';note.value=record?.note||'';
      const fields=element('div','contract-form-body');
      const calculation=element('div');
      const refresh=()=>{
        fields.replaceChildren();
        if(statementType==='advance'){
          if(onAccount){
            const editor=element('div','form-template contract-advance-amounts');
            ftNumberRow(editor,'مبلغ درخواستی',advanceAmount,value=>{advanceAmount=value;},{suffix:'تومان',onCommit:refresh});
            fields.append(editor);
            return;
          }
          if(!advanceRows.length){
            fields.append(element('p','contract-meta','جدول پیش‌پرداخت در قرارداد ردیفی ندارد'));
            return;
          }
          for(const row of advanceRows){
            const title='پیش‌پرداخت '+format.format(row.number);
            fields.append(table([[title,row.description||'—'],['مبلغ قراردادی',money(row.total)],
              ['موعد یا شرط پرداخت',row.dueText||'—'],['مانده قابل درخواست',money(row.balance)]]));
          }
          if(payableAdvanceRows.length>1){
            const choices=payableAdvanceRows.map(row=>({value:row.key,label:'پیش‌پرداخت '+format.format(row.number)}));
            ftSelectRow(fields,'ردیف پرداخت',choices.find(choice=>choice.value===advanceRow?.key)?.label||'انتخاب کنید',()=>
              openStaticChoicePicker('ردیف پرداخت','پیش‌پرداخت‌های قرارداد',choices,advanceRow?.key,key=>{
                if(advanceRow && advanceRow.key!==key)advanceAmount='';
                advanceRow=payableAdvanceRows.find(row=>row.key===key);
                refresh();
              }));
          }
          if(advanceRow){
            const amounts=element('div','form-template contract-advance-amounts');
            const requested=ftNumberRow(amounts,'مبلغ درخواستی',advanceAmount,value=>{
              advanceAmount=value;
            },{suffix:'تومان',onCommit:refresh});
            requested.classList.add('contract-advance-requested');
            const remaining=advanceRow.balance-numericValue(advanceAmount);
            if(remaining<0){
              amounts.append(element('p','wbs-note','مبلغ درخواستی از مانده قابل درخواست بیشتر است.'));
            }else{
              ftAmountSummary(amounts,'مانده پس از این درخواست',remaining);
            }
            fields.append(amounts);
          }
          return;
        }
        if(statementType==='final'){
          if(final.operations.length)fields.append(operationSummary(final.operations));
          calculation.replaceChildren(table([
            ['جمع عملیات موقت تأییدشده',money(final.gross)],
            ['حسن انجام کار',money(final.retention)],
            ['خالص صورت‌وضعیت‌های موقت',money(final.net)],
            ['خالص لازم برای صدور قطعی',money(final.target)],
          ]));
          if(!final.ready)calculation.append(element('p','wbs-note','برای صدور قطعی، صورت‌وضعیت‌های موقت تأییدشده باید تمام کارکرد قرارداد را پوشش دهند.'));
          return;
        }
        if(statementType==='interim'){
          const update=()=>{
            const resolved=resolveStatementWork(workRows,workEntries());
            const gross=record && !workRows.length?numericValue(legacyCorrectionAmount):(resolved||[]).reduce((sum,row)=>sum+rowAmount(row),0);
            const estimate=projected(resolved);
            const result=statementAmounts(estimate,account,gross,'interim');
            const deduction=deductionAmount();
            const valid=deduction!==null && deduction<=availableAdvance && onAccountDeduction<=availableOnAccount && deduction+onAccountDeduction<=result.netAmount;
            calculation.replaceChildren(table([
              ['جمع کارکرد عملیات',money(gross)],
              ['مبلغ به‌روز پس از تأیید',money(estimate.total)],
              ...(estimate.estimatedRetention!==null?[['حسن انجام کار به‌روز',money(estimate.estimatedRetention)]]:[]),
              [result.retentionAmount<0?'استرداد مازاد حسن انجام کار':'کسر حسن انجام کار',money(Math.abs(result.retentionAmount))],
              ...(!addendumId && paidAdvance?[
                ['پیش‌پرداخت واریزشده',money(paidAdvance)],['مانده قابل کسر',money(availableAdvance)],
              ]:[]),
            ]));
            if(!addendumId && availableAdvance){
              const editor=element('div','form-template');
              ftNumberRow(editor,'درصد کسر پیش‌پرداخت این دوره',deductionPercent??'',value=>{
                deductionPercent=numericValue(value);
              },{suffix:'٪',allowDecimal:true,placeholder:'وارد کنید',onCommit:update});
              calculation.append(editor);
            }
            if(availableOnAccount || onAccountDeduction){
              const editor=element('div','form-template');
              editor.append(table([['مانده علی‌الحساب قابل کسر',money(availableOnAccount)]]));
              ftNumberRow(editor,'کسر علی‌الحساب',onAccountDeduction||'',value=>{
                onAccountDeduction=numericValue(value);
              },{suffix:'تومان',onCommit:update});
              calculation.append(editor);
            }
            calculation.append(table([
              ['کسر پیش‌پرداخت این دوره',deduction===null?'—':money(deduction)],
              ['خالص قابل پرداخت',valid?money(result.netAmount-deduction-onAccountDeduction):'—'],
            ]));
            if(!valid)calculation.append(element('p','wbs-note','مبلغ کسر باید در محدوده مانده پرداخت قبلی و مبلغ قابل پرداخت باشد.'));
            if(workEntries().length && !resolved)calculation.append(element('p','wbs-note','کارکرد نباید بیشتر از مانده ردیف باشد. برای افزایش، الحاقیه لازم است.'));
          };
          for(const [index,row] of workRows.entries()){
            const entry=entries[index];
            entry.method ||= row.measured?'quantity':'amount';
            const card=element('div','contract-quantity-row contract-statement-operation form-template');
            card.append(element('h3','contract-statement-operation-title',row.description||'عملیات '+format.format(index+1)));
            const display=value=>row.measured?format.format(value)+' '+(row.unit||''):money(value);
            const item=workEntries().find(item=>item.key===row.key);
            const operation=item && resolveStatementWork([row],[item])?.[0];
            const cumulative=operation?.statementProgress.cumulative ?? row.previous;
            const finished=row.closed || operation?.completed===true;
            card.append(table([
              [row.measured?'مقدار قرارداد':'مبلغ توافقی قرارداد',row.limit===null?'تعیین نشده':display(row.limit)],
              ...(row.measured?[['بهای واحد قرارداد',money(numericValue(row.unitPrice))]]:[]),
              ['کارکرد قبلی',display(row.previous)],
              ['کارکرد تجمیعی با این دوره',display(cumulative)],
              [finished?(row.measured?'مقدار نهایی':'مبلغ نهایی'):'مانده پس از این دوره',finished?display(cumulative):row.limit===null?'تعیین نشده':display(Math.max(0,row.limit-cumulative))],
            ]));
            if(row.closed){
              card.classList.add('is-closed');
              card.append(element('p','operation-closed',row.previous?'✓ اتمام عملیات · کارکرد این ردیف در دوره‌های قبل تکمیل شده است.':'✓ منتفی شده'));
              fields.append(card);
              continue;
            }
            const equivalent=element('div','contract-statement-operation-result');
            if(operation && row.measured)equivalent.append(element('span','',display(operation.quantity)+' | '));
            equivalent.append(element('strong','',money(operation?rowAmount(operation):0)));
            if(row.measured && row.limit!==null){
              const choices=element('div','ft-row contract-operation-method');
              for(const [method,label] of [['quantity','مقدار'],['percent','درصد']]){
                const choice=element('label');
                const radio=element('input');radio.type='radio';radio.name='statement-method-'+index;
                radio.checked=entry.method===method;
                radio.onchange=()=>{entry.method=method;entry.raw='';entry.value=null;entry.complete=false;refresh();};
                choice.append(radio,document.createTextNode(label));choices.append(choice);
              }
              card.append(choices);
            }
            const percent=entry.method==='percent';
            ftNumberRow(card,percent?'درصد این دوره از کل ردیف':'کارکرد این دوره',entry.raw??entry.value??'',raw=>{
              entry.raw=String(raw??'');entry.value=null;
            },{
              suffix:percent?'٪':row.measured?row.unit:'تومان',
              allowDecimal:row.measured,
              placeholder:percent?'درصد انجام‌شده':row.measured?'مقدار انجام‌شده':'مبلغ کار انجام‌شده',
              onCommit:refresh,
            });
            const close=element('label','operation-completion');
            const check=element('input');
            check.type='checkbox';
            check.checked=finished || !!entry.complete;
            check.disabled=row.limit!==null && cumulative>=row.limit;
            check.onchange=()=>{entry.complete=check.checked;refresh();};
            close.append(check,document.createTextNode('اتمام عملیات'));
            equivalent.prepend(close);
            card.append(equivalent);
            if(finished && !check.disabled)card.append(element('p','operation-close-note',
              cumulative===0?'پس از تأیید، این عملیات با مبلغ صفر بسته می‌شود.':'پس از تأیید، کارکرد تجمیعی مبنای نهایی این ردیف می‌شود.'));
            fields.append(card);
          }
          if(record && !workRows.length){
            ftNumberRow(fields,'مبلغ کارکرد این دوره',legacyCorrectionAmount,value=>{legacyCorrectionAmount=value;},
              {suffix:'تومان',onCommit:refresh});
          }else if(!workRows.length)fields.append(element('p','wbs-note','عملیاتی در قرارداد ثبت نشده است.'));
          update();
          return;
        }
        ledger=retentionLedger(source,account,record?.id);
        const plan=completionSettlement(source,account,record?.id);
        releaseAmount??=ledger.available;
        fields.append(table([['مبلغ به‌روز',money(totals.total)],...(totals.total===null?[]:[['مانده پس از واریزی‌ها',money(totals.total-ledger.paid)]]),['حسن انجام کار طبق قرارداد',format.format(totals.rate)+'٪'],...retentionSummary(ledger,plan)]));
        if(ledger.rows.length){
          const history=element('details');
          history.append(element('summary','','ریز اسناد و واریزی‌ها'),retentionHistory(ledger));
          fields.append(history);
        }
        if(plan){
          fields.append(table(completionSummary(plan)));
          if(plan.held<plan.estimatedRetention)fields.append(element('p','wbs-note',
            'بخشی از حسن انجام کار قبلاً در واریزی‌ها پوشش داده شده است. فقط مانده واقعی درخواست می‌شود.'));
          const operations=element('details');
          operations.append(element('summary','','عملیات مشمول تأیید اتمام'),table(plan.operations.map(op=>[op.description||'عملیات',money(rowAmount(op))])));
          fields.append(operations);
          const check=document.createElement('input');
          check.type='checkbox';check.checked=!!completion;
          check.onchange=()=>{completion=check.checked?plan:null;refresh();};
          fields.append(fieldRow('اتمام همه عملیات به مبلغ کامل و درخواست تسویه همراه آزادسازی را تأیید می‌کنم',check));
          calculation.replaceChildren(element('p','wbs-note',completion
            ?'این سند پس از تأیید مالی کارکرد و آزادسازی را ثبت می‌کند. واریز جداگانه ثبت می‌شود.'
            :'برای درخواست تسویه، اتمام کامل عملیات را تأیید کنید.'));
          return;
        }
        if(!ledger.available){
          fields.append(element('p','wbs-note','کسور قابل آزادسازی وجود ندارد. اگر کار تمام شده، مبلغ و مقدار نهایی عملیات و اسناد باز را بررسی کنید.'));
        }else{
          ftNumberRow(fields,'مبلغ آزادسازی این دوره',releaseAmount,value=>{releaseAmount=numericValue(value);},
            {suffix:'تومان',onCommit:refresh});
        }
        calculation.replaceChildren(table([
          ['مانده پس از این درخواست',money(Math.max(0,ledger.available-releaseAmount))],
          ['خالص قابل پرداخت این صورت‌وضعیت',money(releaseAmount)],
        ]));
      };
      root.classList.add('contract-statement-form');
      const target=element('select','wbs-input');
      for(const [id,title] of [['','قرارداد اصلی'],...addenda.map(item=>[item.id,item.contractNo||'الحاقیه'])]){
        const option=element('option','',title);option.value=id;target.append(option);
      }
      target.value=addendumId;
      target.disabled=!!record;
      target.onchange=()=>{addendumId=target.value;releaseAmount=undefined;completion=null;selectAccount();refresh();};
      saveError=element('p','contract-rejection-reason');
      saveError.setAttribute('role','alert');saveError.tabIndex=-1;saveError.hidden=true;
      root.append(saveError);
      if(correction){
        const reason=element('textarea','wbs-input');reason.name='reason';reason.maxLength=2000;
        root.append(fieldRow('دلیل اصلاح (الزامی)',reason));
      }
      root.append(...(statementType==='advance'?[]:[fieldRow('مربوط به',target)]),dateField,fields,fieldRow('توضیحات اختیاری',note),calculation);
      if(!correction && statementType!=='final'){
        const destination=element('div');
        const renderDestination=()=>{
          destination.replaceChildren();
          const choose=button('انتخاب حساب مقصد',()=>chooseDestination(project,contract,bank=>{
            paymentDestination=bank;
            saveError.hidden=true;
            renderDestination();
          },showSaveError));
          if(paymentDestination)destination.append(paymentAccountCard(paymentDestination,()=>{
            paymentDestination=null;
            renderDestination();
            destination.querySelector('button')?.focus();
          }));
          else destination.append(choose);
        };
        renderDestination();
        root.append(destination);
      }
      refresh();
      initialFinancialInput=financialInput();
    },
    onSave(root){
      if(saving)return false;
      const value=name=>root.querySelector('[name="'+name+'"]').value.trim();
      saveError.hidden=true;
      const type=statementType;
      const metadataOnly=correction && financialInput()===initialFinancialInput;
      if(type==='final' && !final.ready){return showSaveError('شرایط صدور صورت‌وضعیت قطعی تکمیل نشده است');}
      if(type==='interim' && !metadataOnly){
        const resolved=resolveStatementWork(workRows,workEntries());
        const gross=record && !workRows.length?numericValue(legacyCorrectionAmount):resolved?.reduce((sum,row)=>sum+rowAmount(row),0);
        if(!Number.isSafeInteger(gross) || gross<0 || (gross===0 && !resolved)){return showSaveError('کارکرد عملیات قرارداد را معتبر وارد کنید');}
        const net=statementAmounts(projected(resolved),account,gross,'interim').netAmount;
        const deduction=deductionAmount();
        if(deduction===null || deduction>availableAdvance || !Number.isSafeInteger(onAccountDeduction) || onAccountDeduction<0 || onAccountDeduction>availableOnAccount || deduction+onAccountDeduction>net){
          return showSaveError('مبلغ کسورات را در محدوده مانده و مبلغ قابل پرداخت وارد کنید');
        }
      }
      if(type==='retention-release'&&!completion&&completionSettlement(source,account,record?.id)){
        return showSaveError('ابتدا اتمام کامل عملیات را تأیید کنید');
      }
      if(type==='retention-release' && !completion && (!Number.isSafeInteger(releaseAmount) || releaseAmount<=0 || releaseAmount>ledger.available)){
        return showSaveError('مبلغ آزادسازی باید مثبت و در محدوده مانده حسن انجام کار باشد');
      }
      const requestedAmount=numericValue(advanceAmount);
      if(type==='advance' && (!Number.isSafeInteger(requestedAmount) || requestedAmount<=0 || (!onAccount && (!advanceRow || requestedAmount>advanceRow.balance)))){
        return showSaveError(onAccount?'مبلغ درخواست را معتبر وارد کنید':'ردیف پیش‌پرداخت را انتخاب کنید و مبلغ را در محدوده مانده آن وارد کنید');
      }
      const reason=correction?value('reason'):undefined;
      if(correction && reason.length<5){return showSaveError('دلیل اصلاح را وارد کنید');}
      saving=true;
      saveContractHandoff(project.id,documentRecord,correction?'request_statement_correction':'save_statement',{contractId:contract.id,addendumId,statementType:type,date,...(type==='interim'?{...(record && !workRows.length?{[correction?'statementAmount':'amount']:numericValue(legacyCorrectionAmount)}:{workEntries:workEntries()}),onAccountDeduction,advanceDeduction:deductionAmount(),advanceDeductionPercent:addendumId?undefined:deductionPercent}:type==='advance'?{amount:requestedAmount,...(onAccount?{paymentPurpose:'on-account'}:{advanceRowKey:advanceRow.key})}:type==='final'?{}:completion?{amount:completion.due,completion}:{amount:releaseAmount}),note:value('note'),...(!correction?{paymentDestination}:{}),reason,metadataOnly:metadataOnly||undefined})
        .then(()=>{if(root.isConnected)closeWbsSheet();onChanged();if(correction)toast('درخواست اصلاح برای تأیید مالی ثبت شد');})
        .catch(error=>{if(root.isConnected)showSaveError(error.message);}).finally(()=>{saving=false;});
    },
  });
  sheet.classList.add('contract-addendum-form');
  setContractSheetIdentity(sheet,project,contract);
}

function paymentAccountCard(account,remove){
  const card=element('div','statement-payment-account-card');
  if(remove){
    const dismiss=button('×',remove,'statement-payment-account-remove');
    dismiss.setAttribute('aria-label','حذف حساب مقصد از صورت‌وضعیت');
    card.append(dismiss);
  }
  card.append(table(paymentAccountFields.filter(([key])=>account[key]).map(([key,label])=>{
    const value=element('bdi','',account[key]);
    if(['card','iban','account'].includes(key))value.dir='ltr';
    return [label,value];
  })));
  return card;
}

function contractorPaymentDetails(project,contract,record){
  const contractor=contactApi.lookup(project.id,contract.contractorId || contract.contactId);
  const accounts=Object.hasOwn(record,'paymentDestination')
    ? [record.paymentDestination].filter(Boolean) : contractor?contactPaymentAccounts(contractor):[];
  const rows=[];
  for(const account of accounts){
    for(const [key,label] of paymentAccountFields){
      const raw=account?.[key];
      const values=(Array.isArray(raw)?raw:[raw]).map(value=>String(value??'').trim()).filter(Boolean);
      if(!values.length)continue;
      const cell=element('div');
      cell.replaceChildren(...values.map(value=>{
        const line=element('div');
        line.append(element('bdi','',value));
        return line;
      }));
      rows.push([label,cell]);
    }
  }
  if(!rows.length)return null;
  const paymentTable=table(rows);
  paymentTable.classList.add('contract-document-payment-table');
  return paymentTable;
}

function statementDocumentHeader(project,contract,record){
  const advance=record.statementType==='advance';
  const header=element('header','contract-document-statement-header');
  const projectName=element('strong','contract-document-statement-project',project.name||'—');
  const title=element('h2','',advance?'درخواست پرداخت':statementTitle(record));
  if(advance)title.append(element('small','',statementTitle(record).replace(/^درخواست پرداخت\s*/,'')));
  const date=element('div','contract-document-statement-date');
  date.append(element('strong','',advance?'تاریخ درخواست':'تاریخ صورت‌وضعیت'),
    element('span','',formatJalaliDisplay(record.date)||'—'));
  header.append(projectName,title,date);
  const path=contractProjectPath(project,contract);
  const contractor=contactApi.lookup(project.id,contract.contractorId || contract.contactId);
  const contractorName=[contractor?.firstName,contractor?.lastName].filter(Boolean).join(' ') ||
    contractor?.name || contract.contractorName || '—';
  const facts=element('div','contract-document-statement-facts');
  const route=element('strong','contract-document-statement-route','مسیر قرارداد: '+(path||'—'));
  facts.append(route);
  for(const [label,value] of [
    ['پیمانکار',contractorName],
    ['موضوع قرارداد',path?.split('←').at(-1)?.trim() || contract.title || '—'],
    ['شماره قرارداد',contract.contractNo||'—'],
    ['تاریخ قرارداد',formatJalaliDisplay(contract.contractDate)||'—'],
  ]){
    const pair=element('div','contract-document-statement-fact');
    pair.append(element('strong','',label),element('bdi','',value));
    facts.append(pair);
  }
  return [header,facts];
}

function statementPreviewContent(project,contract,record,signature=null){
    const documentNode=element('section','contract-export-document');
    documentNode.dir='rtl';
    const header=statementDocumentHeader(project,contract,record);
    documentNode.classList.add('contract-document-statement');
    const body=element('div','contract-document-statement-body');
    documentNode.append(body);
    body.append(...header);
    const paymentDetails=contractorPaymentDetails(project,contract,record);
    if(paymentDetails){
      pairTableRows(paymentDetails,3,'contract-document-payment-label');
      paymentDetails.classList.add('contract-document-quantities','contract-document-payment-pairs');
    }
    const appendPaymentDetails=()=>{
      if(paymentDetails)body.append(element('h3','contract-document-statement-band','اطلاعات پرداخت'),paymentDetails);
    };
    if(record.statementType==='advance'){
      appendPaymentDetails();
      const row=record.advanceRow;
      documentNode.dataset.documentKind='advance';

      const detail=table([
        ['مبلغ کل قرارداد',money(contractStatementTotals(project,contract).total)],
        ...(row?[
          ['ردیف پیش‌پرداخت در قرارداد',format.format(row.number)],['شرح پیش‌پرداخت',row.description||'—'],
          ['موعد یا شرط پرداخت',row.dueText||'—'],['مبلغ پیش‌پرداخت طبق قرارداد',money(row.total)],
        ]:[]),
        ['مبلغ درخواستی این نوبت',money(record.statementAmount||0)],['پرداخت‌شده',money(actualPaid(record))],
        ['وضعیت تأیید',!hasAdvanceSubmission(record)?'ارسال نشده':record.approvalStatus==='approved'?'تأیید شده':record.approvalStatus==='pending'?'در انتظار تأیید':'ارسال نشده'],
        ['وضعیت مالی',approvedStatement(record)?'تأیید شده':record.accountingStatus==='sent'?'در انتظار تأیید':record.accountingStatus==='rejected'?'برگشت خورده':'ارسال نشده'],
        ...(record.note?.trim()||signature?[['توضیحات',record.note||'']]:[]),
      ]);
      if(signature){
        const cell=detail.lastElementChild.lastElementChild.lastElementChild;
        const note=element('div','contract-advance-note');
        const signer=element('div','contract-advance-note-signature');
        const image=element('img');
        image.src=signature.image;
        image.alt='امضا';
        signer.append(image,element('div','',signature.name));
        note.append(element('span','contract-advance-note-text',record.note||''),signer);
        cell.replaceChildren(note);
      }
      detail.classList.add('contract-document-quantities','contract-document-statement-pairs');
      body.append(element('h3','contract-document-statement-band','خلاصه مالی'),detail);
      return documentNode;
    }
    const account=record.addendumId
      ? statementAccount(contract,statementAddenda(project,contract).find(item=>item.id===record.addendumId))
      : contract;
    // Legacy interim documents predate scope closures. Preserve their original basis.
    const basis=record.statementBasis!==undefined ? record.statementBasis
      :record.addendumId && !account.statementAddendumId ? null
      :contractStatementTotals(record.statementType==='interim'?{...project,contractStatusReports:[]}:project,account).total;
    const progressFormat=new Intl.NumberFormat('fa-IR',{style:'percent',maximumFractionDigits:1});
    const progress=(amount,total=basis)=>total>0 && Number.isFinite(Number(amount)) ? progressFormat.format(Number(amount)/total) : '—';
    const summaryMoney=value=>{
      if(value===null)return money(value);
      if(Number(value)===0)return format.format(0);
      const amount=element('bdi');
      amount.dir='rtl';
      const digits=element('bdi','',format.format(value));
      digits.dir='ltr';
      amount.append(digits,'\u00a0تومان');
      return amount;
    };
    if(record.statementType==='retention-release'){
      const scope={...account,statementAddendumId:record.addendumId||null};
      const ledger=record.retentionLedger || retentionLedger({...project,contractStatusReports:
        statementsFor(project,contract.id).filter(item=>record.createdAt && item.createdAt
          ? item.createdAt<record.createdAt : !item.sequence || !record.sequence || item.sequence<record.sequence)},scope,record.id);
      const amount=Number(record.netAmount??record.statementAmount??0);
      const payments=statementReceipts(record);
      const paid=payments.reduce((sum,p)=>sum+p.amount,0);
      const totals=table([
        [record.addendumId?'مبلغ الحاقیه':'مبلغ قرارداد',money(basis)],
        ['مربوط به',record.addendumId?record.addendumNo||'الحاقیه':'قرارداد اصلی'],
        ['نرخ حسن انجام کار',format.format(contractStatementTotals(project,account).rate)+'٪'],
        ...retentionSummary(ledger,record.completion),
        ...(record.completion?completionSummary(record.completion):[]),
        ['واریزی این سند',money(paid)],
        ['مانده پرداخت این سند',money(Math.max(0,amount-paid))],
      ]);
      pairTableRows(totals,2,'contract-document-statement-financial-label');
      const closing=table([
        ['مانده حسن انجام کار پس از تأیید این سند',money(Math.max(0,ledger.available-amount))],
        [record.completion?'جمع تسویه و آزادسازی':'خالص قابل پرداخت این صورت‌وضعیت',money(amount)],
      ]);
      for(const node of [totals,closing])node.classList.add('contract-document-quantities','contract-document-statement-pairs');
      closing.classList.add('contract-document-statement-closing-totals');
      const financial=element('div','contract-document-statement-financial');
      financial.append(totals);
      const rows=payments.length?[...ledger.rows,{type:'retention-release',sequence:record.sequence,date:record.date,credit:releasedValue(record),payments}]:ledger.rows;
      body.append(element('h3','contract-document-statement-band','ریز اسناد و واریزی‌ها'),retentionHistory({rows}),
        element('h3','contract-document-statement-band contract-document-statement-summary','خلاصه مالی'),financial,closing);
      appendPaymentDetails();
      if(record.note){
        const notes=table([['توضیحات',record.note]]);
        notes.classList.add('contract-document-quantities','contract-document-statement-note');
        body.append(notes);
      }
      return documentNode;
    }
    const progressStatement=true;
    const cumulative=Number(record.cumulativeAmount??record.stageAmount??0);
    const currentWork=record.statementType==='final'?0:Number(record.stageAmount??record.statementAmount??0);
    const currentNet=Number(record.netAmount??record.approvedAmount??record.stageAmount??0);
    const currentPaid=actualPaid(record);
    const order=(left,right)=>Number(left.createdAt||0)-Number(right.createdAt||0) ||
      Number(left.sequence||0)-Number(right.sequence||0);
    const earlier=accountStatements(project,account).filter(item=>item.id!==record.id &&
      item.statementType!=='advance' && approvedStatement(item) && order(item,record)<0);
    const previousWork=earlier.filter(item=>!item.statementType || item.statementType==='interim');
    const sum=(records,value)=>records.reduce((total,item)=>total+(Number(value(item))||0),0);
    const priorGross=sum(previousWork,item=>item.approvedAmount??item.stageAmount??item.statementAmount);
    const priorNet=sum(previousWork,item=>item.netAmount??(Number(item.approvedAmount??item.stageAmount??0)-Number(item.retentionAmount||0)));
    const priorPaid=sum(previousWork,actualPaid);
    const retainedBefore=sum(previousWork,item=>Number(item.retentionAmount||0));
    const retainedNow=Number(record.retentionAmount||0);
    const released=sum(earlier.filter(item=>item.statementType==='retention-release'),releasedValue);
    const retentionBalance=Math.max(0,retainedBefore+retainedNow-released);
    const retentionValue=element('div');
    retentionValue.append(summaryMoney(retentionBalance));
    const completion=[...previousWork,record].sort(order).find(item=>basis>0 && Number(item.cumulativeAmount)>=basis);
    if(retentionBalance>0 && completion && account.retentionDuration){
      const duration=account.retentionDuration;
      const [year,month,day]=String(completion.date||'').split('/').map(Number);
      let due='';
      if(duration==='یک ماه' && year>0 && month>=1 && month<=12 && day>=1 && day<=31){
        const nextYear=year+(month===12?1:0);
        const nextMonth=month%12+1;
        const nextDay=Math.min(day,jalaliMonthLength(nextYear,nextMonth));
        due=formatJalaliDisplay([nextYear,nextMonth,nextDay].join('/'));
      }
      const when=due?'در تاریخ '+due:duration+' پس از تاریخ صدور صورت‌وضعیت تکمیل کار';
      retentionValue.append(element('div','',
        'در صورت تأیید کیفیت کار، مبلغ '+money(retentionBalance)+' باید '+when+' به پیمانکار پرداخت شود.'));
    }
    const note=String(record.note??'').trim();
    const details=table(note?[['توضیحات',note]]:[]);
    const remainingWork=basis===null?null:Math.max(0,basis-cumulative);
    const priorRemaining=Math.max(0,priorNet-priorPaid);
    const priorApprovedNet=priorNet+sum(previousWork,item=>item.netAmount==null?0:
      (Number(item.advanceDeduction)||0)+(Number(item.onAccountDeduction)||0));
    const priorReceipts=sum(accountStatements(project,account).filter(item=>item.id!==record.id && approvedStatement(item)),item=>{
      const payments=statementReceipts(item);
      const datedReceipts=sum(payments,payment=>payment.at && record.createdAt
        ? (Number(payment.at)<Number(record.createdAt)?payment.amount:0)
        : (order(item,record)<0?payment.amount:0));
      return datedReceipts;
    });
    const totalAmountLabel=basis===null && statementWorkRows(account,[]).some(row=>row.measured && row.limit===null)
      ? 'پس از تعیین مقدار نهایی عملیات محاسبه می‌شود'
      : summaryMoney(basis);
    const totals=table([
      [record.addendumId?'مبلغ کل الحاقیه':'مبلغ کل قرارداد',totalAmountLabel],
      ...(basis!==null && account.amount!=null && account.amount!=='' && Number(account.amount)!==basis
        ? [[record.addendumId?'مبلغ اولیه الحاقیه':'مبلغ اولیه قرارداد',summaryMoney(Number(account.amount))]]:[]),
      ...(priorGross>0?[['کارکرد تأییدشدهٔ دوره‌های قبل',summaryMoney(priorGross)]]:[]),
      ['کارکرد این دوره',summaryMoney(currentWork)],
      ['کارکرد تجمیعی تا این صورت‌وضعیت',summaryMoney(cumulative)],
      ...(priorApprovedNet>0?[['خالص تأییدشدهٔ دوره‌های قبل',summaryMoney(priorApprovedNet)]]:[]),
      ...(priorReceipts>0?[['مبلغ واریزشده بابت دوره‌های قبل',summaryMoney(priorReceipts)]]:[]),
      ...(retainedBefore>0?[['حسن انجام کار کسرشده در دوره‌های قبل',summaryMoney(retainedBefore)]]:[]),
      ...(released>0?[['حسن انجام کار آزادشده تا این صورت‌وضعیت',summaryMoney(released)]]:[]),
      ...(remainingWork!==0?[['ماندهٔ کارکرد قرارداد',summaryMoney(remainingWork)]]:[]),
      ...(priorRemaining>0?[['ماندهٔ پرداخت دوره‌های قبل',summaryMoney(priorRemaining)]]:[]),
      ...(progressStatement?[['حسن انجام کار قرارداد',progressFormat.format(contractStatementTotals(project,account).rate/100)],
        [retainedNow<0?'استرداد مازاد حسن انجام کار':'کسر حسن انجام کار این دوره',summaryMoney(Math.abs(retainedNow))]]:[]),
      ...(Number(record.advanceDeduction)?[['کسر پیش‌پرداخت این دوره',summaryMoney(record.advanceDeduction)]]:[]),
      ...(Number(record.onAccountDeduction)?[['کسر علی‌الحساب این دوره',summaryMoney(record.onAccountDeduction)]]:[]),
      ...(currentPaid>0?[
        ['مبلغ واریزشده بابت این صورت‌وضعیت',summaryMoney(currentPaid)],
        ['ماندهٔ قابل پرداخت این صورت‌وضعیت',summaryMoney(Math.max(0,currentNet-currentPaid))],
      ]:[]),
    ]);
    pairTableRows(totals,2,'contract-document-statement-financial-label');
    const closingTotals=table([
      ['ماندهٔ حسن انجام کار',retentionValue],
      ['خالص قابل پرداخت این صورت‌وضعیت',summaryMoney(currentNet)],
    ]);
    closingTotals.classList.add('contract-document-statement-closing-totals');
    for(const section of [details,totals,closingTotals])section.classList.add('contract-document-quantities','contract-document-statement-pairs');
    if(details.tBodies[0].rows.length){
      details.classList.add('contract-document-statement-note');
    }
    let lineRing;
    if(record.operations?.length){
      const template=element('template');
      template.innerHTML=quantityTable(record.operations.map(row=>{
        const source=row.sourceSequence?'موقت '+format.format(row.sourceSequence):formatJalaliDisplay(row.sourceDate);
        return {...row,description:[source,row.description,row.completed?(row.statementProgress?.cumulative?'اتمام عملیات':'منتفی شده'):''].filter(Boolean).join(' · ')};
      }),true);
      if(progressStatement){
        const operations=template.content.querySelector('table');
        operations.classList.add('contract-document-statement-progress');
        const headerRow=operations.tHead.rows[0];
        headerRow.cells[3].textContent=record.statementType==='final'?'مقدار یا مبلغ ردیف':'مقدار یا مبلغ این دوره';
        headerRow.cells[4].before(
          element('th','','کارکرد تجمیعی از کل ردیف'),
          element('th','',basis>0?'سهم از پیشرفت قرارداد':'پیشرفت تجمیعی همین ردیف'),
        );
        const prior=accountStatements(project,account).filter(item=>item.id!==record.id && approvedStatement(item) &&
          item.statementType==='interim' && Number(item.sequence)>0 && Number(item.sequence)<Number(record.sequence));
        const contractualRows=statementWorkRows(account,prior);
        const rows=operations.tBodies[0].rows;
        for(const [index,operation] of record.operations.entries()){
          const row=rows[index];
          const measured=operation.pricingMode==='quantity';
          const current=numericValue(measured?operation.quantity:operation.agreedPrice);
          if(!measured)row.cells[3].textContent=money(current);
          const linked=contractualRows.find(item=>item.key===operation.contractRowId && item.measured===measured);
          const snapshot=operation.statementProgress ||
            (linked && record.statementType==='interim' && Number(record.sequence)>0
              ? {limit:linked.limit,cumulative:linked.previous+current} : null);
          const display=number=>format.format(number);
          const comparison=snapshot
            ? snapshot.limit===null ? display(snapshot.cumulative)+(measured?'':' تومان')
              : display(snapshot.cumulative)+' از '+display(snapshot.limit)+(measured?'':' تومان')
            : '—';
          const comparisonCell=element('td');
          const comparisonText=element('bdi','',comparison);
          comparisonText.dir='rtl';
          comparisonCell.append(comparisonText);
          const line=statementLineProgress(operation,snapshot);
          if(!(basis>0) && record.operations.length===1 && line)lineRing=line;
          row.cells[4].before(comparisonCell,element('td','',basis>0?progress(rowAmount(operation))
            :line?progress(line.cumulative,line.limit):'—'));
        }
        const total=rows[rows.length-1];
        total.cells[0].colSpan=5;
        const heading=record.statementType==='final'?'پیشرفت تجمیعی':'پیشرفت این دوره';
        const gross=record.operations.reduce((sum,operation)=>sum+rowAmount(operation),0);
        const cell=element('td','',basis>0?heading+' '+progress(gross)
          :lineRing?'پیشرفت همین ردیف در این دوره '+progress(lineRing.current,lineRing.limit):'');
        cell.colSpan=2;
        total.cells[1].before(cell);
      }
      body.append(element('h3','contract-document-statement-band','شرح عملیات انجام‌شده'),template.content);
    }
    const financial=element('div','contract-document-statement-financial');
    financial.append(totals);
    const ringBasis=lineRing?.limit ?? basis;
    const ringCumulative=lineRing?.cumulative ?? cumulative;
    const ringProgress=value=>progress(value,ringBasis);
    if(progressStatement && ringBasis>0 && Number.isFinite(ringCumulative)){
      const figure=element('figure','contract-document-statement-ring');
      const graphic=element('div','contract-document-statement-ring-graphic');
      const svg=document.createElementNS('http://www.w3.org/2000/svg','svg');
      svg.setAttribute('viewBox','0 0 100 100');
      svg.setAttribute('aria-hidden','true');
      const current=record.statementType==='final' ? 0 :
        Math.min(Math.max(0,ringCumulative),Math.max(0,lineRing?.current ?? (Number(record.stageAmount??record.statementAmount) || 0)));
      const previous=Math.max(0,ringCumulative-current);
      const parts=[
        {label:'دوره‌های قبل',amount:previous,color:'#326854',ink:'#fff'},
        {label:'این صورت‌وضعیت',amount:current,color:ringCumulative>=ringBasis?'#326854':'#9fceae',ink:ringCumulative>=ringBasis?'#fff':'#143b2a'},
        {label:'ماندهٔ کار',amount:Math.max(0,ringBasis-ringCumulative),color:'none',ink:'#222'},
      ].filter(part=>part.amount>0);
      const total=parts.reduce((sum,part)=>sum+part.amount,0);
      const point=(fraction,radius)=>[
        50+radius*Math.cos(fraction*2*Math.PI-Math.PI/2),
        50+radius*Math.sin(fraction*2*Math.PI-Math.PI/2),
      ];
      const legend=element('div','contract-document-statement-pie-legend');
      const cuts=[];
      const labels=[];
      let offset=0;
      for(const part of parts){
        const fraction=part.amount/total;
        const slice=document.createElementNS(svg.namespaceURI,fraction===1?'circle':'path');
        slice.setAttribute('fill',part.color);
        if(fraction===1){
          for(const [key,value] of Object.entries({cx:50,cy:50,r:48}))slice.setAttribute(key,String(value));
        }else{
          slice.setAttribute('d',`M 50 50 L ${point(offset,48).join(' ')} A 48 48 0 ${fraction>.5?1:0} 1 ${point(offset+fraction,48).join(' ')} Z`);
        }
        svg.append(slice);
        if(parts.length>1)cuts.push(offset);
        if(fraction>=.12){
          const label=document.createElementNS(svg.namespaceURI,'text');
          const [x,y]=point(offset+fraction/2,fraction===1?0:31);
          label.setAttribute('x',String(x));
          label.setAttribute('y',String(y));
          label.setAttribute('fill',part.ink);
          label.setAttribute('dominant-baseline','central');
          label.setAttribute('text-anchor','middle');
          label.textContent=ringProgress(part.amount);
          labels.push(label);
        }
        offset+=fraction;
        legend.append(element('span','',part.label+' · '+ringProgress(part.amount)));
      }
      for(const cut of cuts){
        const line=document.createElementNS(svg.namespaceURI,'path');
        line.setAttribute('d',`M 50 50 L ${point(cut,48).join(' ')}`);
        line.setAttribute('stroke','#000');
        line.setAttribute('stroke-width','1.6');
        svg.append(line);
      }
      const outline=document.createElementNS(svg.namespaceURI,'circle');
      for(const [key,value] of Object.entries({cx:50,cy:50,r:48,fill:'none',stroke:'#000','stroke-width':2.6})){
        outline.setAttribute(key,String(value));
      }
      svg.append(outline,...labels);
      graphic.append(svg);
      const inMillions=(!lineRing || lineRing.unit==='تومان') && [ringCumulative,ringBasis].every(value=>value%1000000===0);
      const divisor=inMillions?1000000:1;
      const comparison=format.format(ringCumulative/divisor)+' از '+format.format(ringBasis/divisor)+
        (inMillions?' میلیون تومان':lineRing?.unit?' '+lineRing.unit:lineRing?'':' تومان');
      const caption=element('figcaption','',comparison);
      caption.dir='rtl';
      const ringTitle=lineRing?'پیشرفت تجمیعی همین ردیف':'پیشرفت تجمیعی';
      figure.append(graphic,element('strong','',ringTitle+' '+ringProgress(ringCumulative)),legend,caption);
      financial.classList.add('contract-document-statement-financial--with-ring');
      financial.append(figure);
    }
    body.append(element('h3','contract-document-statement-band contract-document-statement-summary','خلاصه مالی'),financial,closingTotals);
    appendPaymentDetails();
    if(details.tBodies[0].rows.length)body.append(details);
    return documentNode;
  }

function paymentDateField(form,date,setDate){
  ftSelectRow(form,'تاریخ واریز',date?formatJalaliDisplay(date):'انتخاب تاریخ',
    ()=>openJalaliPicker(date||todayJalaliStr(),setDate,{maxToday:true}));
}

function mountPaymentSource(root,project,sources){
  const area=element('section','form-template','در حال دریافت حساب‌ها…');
  root.append(area);
  let data,manual={},chosen={};
  const titles={accounts:'حساب یا صندوق مبدأ',cards:'کارت مبدأ',custodians:'تنخواه‌دار'};
  const none={cards:'انتقال مستقیم بدون کارت',custodians:'بدون تنخواه‌دار'};
  function paint(){
    area.replaceChildren();
    if(!data.accounts.length){
      area.append(element('small','','حساب فعالی تعریف نشده است. پرداخت بدون مبدأ ثبت می‌شود.'));
      return;
    }
    chosen=Object.keys(manual).length?resolveSource(data,manual):{};
    const options=sourceOptions(data,chosen);
    const cash=data.accounts.some(a=>a.id===chosen.accounts&&a.kind==='cash');
    for(const key of sourceKeys){
      const selected=data[key].find(row=>row.id===chosen[key]);
      const label=selected?.name||(chosen[key]==='-'?none[key]:'انتخاب');
      const control=button(cash&&key==='cards'?'پرداخت نقدی':label,()=>{
        const other={...manual};
        delete other[key];
        const available=chosen[key]?sourceOptions(data,other):options;
        const items=[...available[key]];
        if(key==='custodians'||(key==='cards'&&chosen.accounts&&options.direct))
          items.unshift({id:'-',name:none[key]});
        if(chosen[key])items.push({id:'clear',name:'پاک کردن انتخاب‌ها'});
        openSearchPicker({title:titles[key],listTitle:titles[key],contextKey:'payment-source:'+project.id+':'+key,
          items,resourceType:'other',showAdd:false,showStar:false,onSelect:item=>{
            manual=item.id==='clear'?{}:{...other,[key]:item.id};
            paint();
          }});
      },'wbs-input');
      control.disabled=(cash&&key==='cards')||(!chosen[key]&&!options[key].length&&(key!=='cards'||!chosen.accounts));
      area.append(element('small','',titles[key]),control);
    }
    if(Object.keys(manual).length)area.append(button('پاک کردن انتخاب‌ها',()=>{manual={};paint();}));
  }
  sources.then(result=>{data=result;paint();})
    .catch(error=>{area.textContent=error.message;});
  return ()=>{
    if(!data){toast('حساب‌ها دریافت نشده‌اند. فرم را دوباره باز کنید.');return null;}
    if(!data.accounts.length)return {};
    const options=sourceOptions(data,chosen);
    const source={...chosen};
    for(const key of sourceKeys){
      if(!chosen[key]&&options[key].length){toast(titles[key]+' را انتخاب کنید');return null;}
      if(source[key]==='-')delete source[key];
    }
    if(!sourceSnapshot(data,source)){toast('مبدأ پرداخت را انتخاب کنید');return null;}
    return {source};
  };
}

export function openStatementStep(project,contract,record,onChanged,{finance=false,approval,step,openSheet=openWbsSheet,focusPayment=null}={}){
  record=restoreRejectedStatement(record);
  const writable=!finance && !approval && canWriteProjectModule(project.id,'contracts');
  const advance=record.statementType==='advance';
  const canWithdraw=writable && advance && canWithdrawAdvanceRequest(record);
  const selection=documentStageSelection(record,project,step,canWithdraw?'advance-submit':'');
  if(!selection)return;
  const {selected:active}=selection;
  const current=selection.current?.id;
  const financeWritable=finance && canWriteContractFinance(project,record.contractId);
  const paid=actualPaid(record);
  const remaining=approvedStatement(record)?paymentLimit(project,contract,record):statementDue(record);
  const overpayment=Math.max(0,paid-Number(record.netAmount));
  const paymentStatus=!remaining && statementDue(record)>0?'مانده قابل پرداخت قرارداد صفر است':paid===0 && record.netAmount===0?'بدون مبلغ قابل پرداخت':paid===0?'در انتظار پرداخت':overpayment?'اضافه‌پرداخت':remaining?'پرداخت جزئی':'پرداخت کامل';
  let pending=false;
  const run=async(action,options={})=>{
    if(pending)return false;
    pending=true;
    try{
      const updated=await saveContractHandoff(project.id,record,action,options);
      onChanged();
      const source=currentProject(project);
      openStatementStep(source,contract,updated,onChanged,{finance,approval,openSheet,
        step:['approve_finance','reject_finance','revoke_finance','reopen_signed_contract','withdraw_statement'].includes(action)?undefined:contractProgressSteps(updated,source).find(item=>item.id===active.id)});
      return true;
    }catch(error){toast(error.message);return false;}
    finally{pending=false;}
  };
  const showReason=(title,action)=>openContractReasonSheet({
    title,historyKey:action+':'+record.id,fieldLabel:'دلیل (الزامی)',submit:reason=>run(action,{reason}),
  });
  const uploaders=[];
  openSheet({title:active.label,showSave:false,autoFocus:false,historyKey:'statement:'+record.id,reuseHistoryOnReplace:true,
    onClose:()=>uploaders.forEach(uploader=>uploader.destroy()),
    body(root){
      root.classList.add('contract-status-sheet','contract-history-sheet','contract-advance-stage-sheet');
      const showHistory=options=>appendDocumentStageHistory(root,record,options);
      const showStatus=(status,person)=>appendDocumentStageStatus(root,status,person);
      const actionButton=(label,action,variant='')=>button(label,action,'contract-review-action'+(variant?' '+variant:''));
      if(active.id==='created' && !showHistory({actions:['create']})){
        showStatus(advance?'درخواست پرداخت ثبت شد':'صورت‌وضعیت ایجاد شد');
      }
      if(active.id==='completed'){
        const revisionActions=['reject','reject_finance','withdraw_submission','reopen_signed_contract'];
        const history=showHistory({actions:['complete','submit',...revisionActions]});
        if(active.done && !history)showStatus('تکمیل صورت‌وضعیت اعلام شد');
        if(writable && record.status==='draft'){
          root.append(actionButton('ویرایش و تکمیل صورت‌وضعیت',()=>openStatementForm(project,contract,onChanged,record)));
        }
      }
      if(active.id==='advance-submit'){
        if(writable && current===active.id){
          root.append(actionButton('ارسال جهت تأیید',()=>run('submit_advance')));
        }else{
          if(canWithdraw){
            root.append(actionButton('پس گرفتن از تأیید',()=>showReason('پس گرفتن از تأیید','withdraw_advance'),'danger'));
          }
          showHistory({actions:['submit','withdraw_submission']});
        }
      }
      if(active.id==='approved'){
        showHistory({actions:['approve','reject','revoke','withdraw_submission']});
        if(writable && canWithdrawPendingStatement(record)){
          root.append(actionButton('پس گرفتن از تأیید برای ویرایش',()=>showReason('پس گرفتن صورت‌وضعیت از تأیید','withdraw_statement'),'danger'));
        }
        if(record.approvalStatus==='pending' && (!advance || hasAdvanceSubmission(record))){
          const approvedIds=(record.approvedContactIds||[]).map(String);
          for(const id of contractApproverIds(record).filter(id=>!approvedIds.includes(id))){
            const person=project.contacts?.find(contact=>String(contact.id)===id);
            const name=[person?.firstName,person?.lastName].filter(Boolean).join(' ') || person?.name || person?.title || 'مسئول تأیید';
            showStatus('در انتظار تأیید',name);
          }
          if(approval?.action){
            if(canReviewContract(record,currentExecutionActor(project))){
              root.append(actionButton(approval.action.textContent,()=>openConfirm('این مورد تأیید شود؟',()=>run('approve_statement'))));
            }
          }
        }
        if(approval?.reject && (canReviewContract(record,currentExecutionActor(project)) ||
          canRevokeContractApproval(record,currentExecutionActor(project)))){
          root.append(renderInlineContractReject(approval.reject,onChanged));
        }
      }
      if(active.id==='finance'){
        showHistory({actions:['send_finance','withdraw_finance']});
        if(record.paymentDestination)root.append(contractorPaymentDetails(project,contract,record));
        if(!advance){
          const attachment=renderContractSignedSection(project,record,{stage:'signed',finance:true,label:'صورت‌وضعیت'});
          if(attachment)root.append(attachment);
        }
        if(writable && current===active.id){
          if((record.netAmount??record.approvedAmount??record.stageAmount)>0 && !record.paymentDestination){
            root.append(actionButton('انتخاب حساب مقصد و ارسال به مالی',()=>chooseDestination(project,contract,
              paymentDestination=>run('send_finance',{paymentDestination}),toast,'تأیید حساب و ارسال به مالی'),'success'));
          }else if(advance)root.append(actionButton('ارسال به مالی',()=>run('send_finance'),'success'));
          else root.append(actionButton('ارسال به مالی',()=>openConfirm('صورت‌وضعیت به مالی ارسال شود؟',()=>run('send_finance')),'success'));
        }
        if(writable && !advance && canReopenSignedContract(record)){
          root.append(actionButton('بازگشت برای ویرایش',()=>openConfirm('برای ویرایش، سند به مرحلهٔ اول برمی‌گردد و باید دوباره تأیید شود. ادامه می‌دهید؟',()=>showReason('بازگشت صورت‌وضعیت برای ویرایش','reopen_signed_contract')),'danger'));
        }
        if(writable && canReturnFromFinance(record)){
          root.append(actionButton('پس گرفتن از مالی',()=>showReason('پس گرفتن از مالی','withdraw_finance'),'danger'));
        }
      }
      if(active.id==='finance-approved'){
        showHistory({actions:['approve_finance','reject_finance','revoke_finance']});
        if(financeWritable && record.accountingStatus==='accepted' && canReturnFromFinance(record)){
          root.append(actionButton('رد پس از تأیید مالی',()=>showReason('برگشت برای اصلاح پس از تأیید مالی','revoke_finance'),'danger'));
        }
        if(record.accountingStatus==='sent'){
          showStatus('در انتظار تأیید مالی');
          if(financeWritable)root.append(actionButton('تأیید مالی',()=>run('approve_finance')),
            actionButton('رد کردن',()=>showReason(!advance?'برگشت صورت‌وضعیت برای اصلاح':isOnAccountPayment(record)?'رد پرداخت علی‌الحساب':'رد پیش‌پرداخت','reject_finance'),'danger'));
        }
      }
      if(active.id==='paid'){
        if(record.paymentDestination)root.append(contractorPaymentDetails(project,contract,record));
        root.append(table([['وضعیت پرداخت',paymentStatus],['پرداخت‌شده',money(paid)],['مانده پرداخت',money(remaining)],
          ...(overpayment?[['اضافه‌پرداخت',money(overpayment)]]:[])]));
        const pending=record.pendingStatementCorrection;
        const correctable=financeWritable && record.statementType==='interim' && approvedStatement(record) && paid>0;
        if(pending){
          const proposal={...record,...pending.proposed};
          root.append(table([['وضعیت اصلاح','در انتظار تأیید مالی'],['دلیل اصلاح',pending.reason],
            ['خالص فعلی',money(record.netAmount)],['خالص پس از اصلاح',money(proposal.netAmount)]]),
            actionButton('پیش‌نمایش اصلاح',trigger=>openContractPreview(project,contract,{trigger,
              documentPreview:{title:'پیش‌نمایش اصلاح صورت‌وضعیت',content:statementPreviewContent(project,contract,proposal)}})));
          if(correctable)root.append(actionButton('تأیید اصلاح',()=>openConfirm('اصلاح صورت‌وضعیت تأیید شود؟',()=>run('approve_statement_correction')),'success'),
            actionButton('رد درخواست اصلاح',()=>showReason('رد درخواست اصلاح','reject_statement_correction'),'danger'));
        }
        const attach=(root,files,readOnly)=>mountFileUploader(root,{projectId:project.id,recordId:record.id,
          category:'advance-receipts',files,readOnly,singleFile:!readOnly,onError:toast,label:'افزودن فیش پرداخت',buttonLabel:true});
        const payments=record.payments?.length?record.payments:paid?[{amount:paid}]:[];
        for(const [paymentIndex,payment] of payments.entries()){
          if(payment.trashed || (focusPayment!==null && focusPayment!==paymentIndex))continue;
          const entry=showHistory({payment,showPaymentAmount:false});
          const details=element('div','contract-payment-receipt-row');
          details.dir='rtl';
          const receipt=element('section');
          if(payment.receipts?.length)uploaders.push(attach(receipt,payment.receipts,true));
          details.append(receipt,element('strong','',money(payment.amount)));
          entry.append(details);
          if(payment.paymentDate)entry.append(element('p','','تاریخ واریز · '+formatJalaliDisplay(payment.paymentDate)));
          if(payment.source)entry.append(element('small','','مبدأ پرداخت · '+payment.source.label));
          if(financeWritable && approvedStatement(record)){
            const edit=actionButton(payment.receipts?.length?'ویرایش پرداخت و فیش':'ویرایش پرداخت یا افزودن فیش',()=>{
              edit.hidden=true;
              const editor=element('section'),form=element('div','form-template'),container=element('section');
              entry.append(editor);
              let value=String(payment.amount),paymentDate=payment.paymentDate;
              const paint=()=>{
                form.replaceChildren();
                paymentDateField(form,paymentDate,next=>{paymentDate=next;paint();});
                ftNumberRow(form,'مبلغ واریزی',value,next=>{value=next;},{suffix:'تومان',onCommit:paint});
              };
              if(!contract.closedAt&&!pending)paint();
              editor.append(form,element('small','',payment.receipts?.length?'با انتخاب فیش جدید، فیش قبلی جایگزین می‌شود.':'تصویر فیش اختیاری است.'),container);
              const files=[],uploader=attach(container,files,false);
              uploaders.push(uploader);
              const remove=element('input');
              remove.type='checkbox';
              if(payment.receipts?.length){
                const label=element('label');
                label.append(remove,' حذف فیش قبلی');
                editor.append(label);
              }
              editor.append(actionButton('ذخیره تغییرات',()=>{
                if(uploader.isBusy()){toast('ابتدا بارگذاری فیش را کامل کنید');return;}
                const amount=numericValue(value);
                if(amount===payment.amount&&!files.length&&!remove.checked&&paymentDate===payment.paymentDate){toast('تغییری ثبت نشده است');return;}
                run('edit_payment',{paymentIndex,...(paymentDate!==payment.paymentDate?{paymentDate}:{}),...(amount!==payment.amount?{amount}:{}),
                  ...(files.length||remove.checked?{receipts:files.map(file=>file.id)}:{})});
              }),actionButton('انصراف',()=>{
                uploader.destroy();uploaders.splice(uploaders.indexOf(uploader),1);editor.remove();edit.hidden=false;
              }));
            });
            entry.append(edit);
            if(focusPayment===paymentIndex)edit.click();
          }
          if(financeWritable && approvedStatement(record) && !pending && !contract.closedAt)entry.append(actionButton('حذف واریزی',()=>openContractReasonSheet({
            title:'ابطال ثبت پرداخت',historyKey:'void-statement-payment:'+record.id,
            fieldLabel:'دلیل ابطال ثبت پرداخت (الزامی)',
            submit:reason=>run('void_statement_payment',{paymentIndex,reason}),
          }),'danger'));
        }
        if(focusPayment===null && !contract.closedAt && financeWritable && approvedStatement(record) && remaining && !pending){
          const list=element('div'),summary=element('p'),rows=[];
          const sources=saveContractHandoff(project.id,record,'payment_sources');
          const total=()=>rows.reduce((sum,row)=>sum+numericValue(row.value),0);
          const refresh=()=>{
            rows.forEach((row,i)=>{row.legend.textContent='واریزی '+format.format(i+1);});
            summary.textContent='جمع واریزی‌ها · '+money(total())+' — '+(total()>remaining?'مازاد · ':'مانده · ')+money(Math.abs(remaining-total()));
          };
          const add=()=>{
            const box=element('fieldset','contract-payment-installment'),legend=element('legend'),form=element('div','form-template');
            list.append(box);
            box.append(legend,form);
            const readSource=mountPaymentSource(box,project,sources);
            const container=element('section'),files=[];
            box.append(element('small','','تصویر فیش اختیاری است.'),container);
            const uploader=attach(container,files,false);
            uploaders.push(uploader);
            const row={legend,readSource,files,uploader,paymentDate:todayJalaliStr(),value:''};
            rows.push(row);
            const repaint=()=>{
              form.replaceChildren();
              paymentDateField(form,row.paymentDate,next=>{row.paymentDate=next;repaint();});
              ftNumberRow(form,'مبلغ واریزی',row.value,value=>{row.value=value;refresh();},{suffix:'تومان',onCommit:repaint});
              refresh();
            };
            box.append(actionButton('حذف واریزی',()=>{
              if(uploader.isBusy()){toast('ابتدا بارگذاری فیش را کامل کنید');return;}
              uploader.destroy();
              uploaders.splice(uploaders.indexOf(uploader),1);
              rows.splice(rows.indexOf(row),1);
              box.remove();
              refresh();
            },'danger'));
            repaint();
          };
          const addRow=element('div');
          addRow.append(actionButton('＋ افزودن واریزی',add));
          root.append(list,addRow,summary);
          add();
          root.append(actionButton('ثبت پرداخت',()=>{
            if(!rows.length){toast('یک واریزی اضافه کنید');return;}
            if(total()>remaining){toast('جمع واریزی‌ها بیشتر از مانده است');return;}
            const payments=[];
            for(const row of rows){
              if(row.uploader.isBusy()){toast('ابتدا بارگذاری فیش را کامل کنید');return;}
              const amount=numericValue(row.value);
              if(!amount){toast('مبلغ واریزی '+format.format(payments.length+1)+' را وارد کنید');return;}
              const origin=row.readSource();
              if(!origin)return;
              payments.push({...origin,amount,paymentDate:row.paymentDate,receipts:row.files.map(file=>file.id)});
            }
            run('record_payment',{payments});
          }));
        }
      }
      mountDocumentStageFooter(root);
      if(!root.children.length)showStatus('برای این مرحله رویدادی ثبت نشده است.');
    },
  });
}

export function openStatementAction(project,contract,record,onChanged,{approval,step,openSheet=openWbsSheet}={}){
  return openStatementStep(project,contract,record,onChanged,{approval,step,openSheet});
}

export function statementDocumentActions(project,contract,record){
  const title=statementTitle(record);
  const buildDocument=()=>statementPreviewContent(project,contract,record);
  return {
    onPreview:trigger=>openContractPreview(project,contract,{trigger,documentPreview:{title:'پیش‌نمایش '+title,content:buildDocument()}}),
    onExport:trigger=>{
      const documentNode=buildDocument();
      let inlineSignature=null;
      if(record.statementType==='advance'){
        const approver=currentExecutionActor(project);
        const approvalEvent=record.approvalHistory?.findLast(event=>event.action==='approve' && event.actor?.id===approver.id);
        const approved=approver.contactId && (record.approvedContactIds||[]).map(String).includes(approver.contactId);
        const name=approved && approvalEvent ? approver.name || approvalEvent.actor.name : '';
        inlineSignature={name,build:image=>statementPreviewContent(
          project,contract,record,image&&name?{image,name}:null
        ).outerHTML};
      }
      const exportContract=record.statementType==='advance'
        ? {...contract,title}
        : {title,contractNo:contract.contractNo||'',contractorId:contract.contractorId,
          contactId:contract.contactId,contractorName:contract.contractorName||contract.accountingPackage?.contract?.contractorName};
      openContractExport(project,exportContract,{trigger,markup:documentNode.outerHTML,inlineSignature});
    },
  };
}

export function renderStatementCard(project,contract,record,onChanged,approval,{finance=false}={}){
  record=restoreRejectedStatement(record);
  const row=element('article','contract-row');
  const title=statementTitle(record);
  const open=(event,step)=>finance
    ? openStatementStep(project,contract,record,onChanged,{finance,step})
    : openStatementAction(project,contract,record,onChanged,{approval,step});
  const progress=renderContractProgressCircle(document,record,project,event=>{event.stopPropagation();open();});
  const writable=!finance && !approval && record.statementType && canWriteProjectModule(project.id,'contracts');
  const deletable=writable && canDeleteContractAddenda(window.KarhaSaosaWorkspaceAccess?.[project.id]);
  const editable=record.statementType==='advance'?canEditAdvanceRequest(record):record.status==='draft';
  const documentActions=statementDocumentActions(project,contract,record);
  const writableFinance=finance && record.statementType==='interim' && approvedStatement(record) && record.paidAmount>0 &&
    canWriteContractFinance(project,record.contractId);
  const paidStep=()=>open(undefined,{id:'paid'});
  const heading=renderContractCardHeading(project,contract,{
    extraActions:writableFinance?record.pendingStatementCorrection
      ? [['بررسی اصلاح صورت‌وضعیت','',paidStep]]
      : [
        ['اصلاح صورت‌وضعیت','',()=>openStatementForm(project,contract,onChanged,record,'interim','',{correction:true})],
        ['ابطال ثبت پرداخت','',paidStep,true],
      ]:[],
    onEdit:writable?()=>{
      if(editable || ownerDocumentEditor(project.id))return openStatementForm(project,contract,onChanged,record);
      if(canWithdrawPendingStatement(record))return openStatementStep(project,contract,record,onChanged);
      if(canReturnFromFinance(record) || (!record.paidAmount && canReopenSignedContract(record))){
        const step=contractProgressSteps(record,project).find(item=>item.id==='finance');
        return openStatementStep(project,contract,record,onChanged,{step});
      }
      toast(title+' در وضعیت فعلی قابل ویرایش نیست');
    }:undefined,
    onExport:documentActions.onExport,
    onDelete:deletable?()=>{
      openConfirm('آیا می‌خواهید '+title+' را حذف کنید؟',()=>saveContractHandoff(project.id,record,'delete_statement')
        .then(()=>{onChanged();toast(title+(record.addendumNo?' ('+record.addendumNo+')':'')+' حذف شد.');})
        .catch(error=>toast(error.message)),'بله',{cancelLabel:'خیر'});
    }:undefined,
  },{showPath:false,onHistory:()=>openContractHistory(record,{finance}),onPreview:documentActions.onPreview,progress});
  heading.className+=' contract-card-heading--nested-addendum';
  const main=heading.children[0];
  main.children[0].textContent=title;
  main.children[1].dir='rtl';
  if(record.statementType==='advance'){
    main.children[1].replaceChildren(element('strong','',money(record.statementAmount||0)),
      document.createTextNode(' | '+formatJalaliDisplay(record.date)));
  }else main.children[1].textContent=[record.addendumNo,Number(record.statementAmount??record.stageAmount)?money(record.statementAmount??record.stageAmount):'',formatJalaliDisplay(record.date)].filter(Boolean).join(' | ');

  if(record.accountingStatus==='sent')main.children[1].append(' | در انتظار تأیید مالی');
  if(approvedStatement(record) && record.netAmount>0){
    const due=paymentLimit(project,contract,record);
    main.children[1].append(due?' | در انتظار پرداخت '+money(due):statementDue(record)>0?' | مانده قابل پرداخت صفر':' | پرداخت‌شده');
  }
  heading.children[2].hidden=true;
  row.append(heading,renderContractWorkflowPanel(document,record,project,{onOpen:open,expanded:true,heading,openCompleted:true}));
  if(approval?.action && record.approvalStatus==='pending' && (record.statementType!=='advance' || hasAdvanceSubmission(record))){
    const actions=element('div','contract-addendum-toolbar');
    actions.append(button(approval.action.textContent,()=>approval.action.click()));
    if(approval.reject)actions.append(renderInlineContractReject(approval.reject,onChanged));
    row.append(actions);
  }
  return row;
}
