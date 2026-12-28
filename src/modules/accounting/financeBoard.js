import {formatJalaliDisplay} from '../../ui/jalali.js';
import {financeBoard} from '../../domain/contractFinanceBoard.js';
import {projectRepository} from '../../data/projectRepository.js';
import {contractDocumentMenu,contractRowData,contractSearchInput,normalizeContractSearch,renderContractCard} from '../contracts/contractsModule.js';
import {renderAddendumCard} from '../contracts/contractAddendaView.js';
import {statementDocumentActions,statementTitle,openStatementStep,renderStatementCard} from '../contracts/contractStatementsView.js';
import {canWriteContractFinance} from '../contracts/contractFinanceAccess.js';
import {canWriteProjectModule} from '../roleManagement/permissionState.js';

const money=n=>n==null?'تعیین نشده':n.toLocaleString('fa-IR')+' تومان';
function node(tag,text,cls=''){
  const el=document.createElement(tag);el.className=cls;
  if(text!=null)el.textContent=text;
  return el;
}
function amount(card,title,value){
  const line=node('div',null,'fb-line');
  line.append(node('span',title),node('b',money(value)));card.append(line);
}
export function renderFinanceBoard(body,id,mode,query=''){
  const project=projectRepository.find(id);
  body.replaceChildren();
  if(!project)return;
  const board=financeBoard(project);
  const items=mode==='payments'?[...board.payments,...board.blocked]:board[mode];
  const labels=new Map(items.map(({contract:c})=>[c.id,contractRowData(id,c)]));
  const refresh=()=>{if(body.isConnected && list.parentNode===body)renderFinanceBoard(body,id,mode,query);};
  const list=node('div',null,'fb-list');
  const summary=node('div',null,'fb-total');
  const title={payments:'در انتظار پرداخت',ledger:'پرداخت‌های ثبت‌شده قراردادها',reviews:'در انتظار تأیید مالی',contracts:'قراردادهای فعال'}[mode];
  const draw=()=>{
    list.replaceChildren();
    const searchKey=value=>normalizeContractSearch(value).replace(/[\s\u200c]+/g,'');
    const key=searchKey(query);
    const matches=items.filter(({contract:c,record:r})=>searchKey([c.contractNo,labels.get(c.id).title,labels.get(c.id).meta,
      r?.statementType?statementTitle(r):r?.title,r?.contractNo].filter(Boolean).join(' ')).includes(key));
    const blockedCount=matches.filter(item=>item.reason).length;
    summary.replaceChildren(node('strong',title+' · '+(matches.length-blockedCount).toLocaleString('fa-IR')));
    let showBlocked=blockedCount>0;
    if(mode==='payments')amount(summary,'کل قابل پرداخت پروژه',board.total);
    if(mode==='ledger')amount(summary,'جمع واریزی‌های فهرست',matches.reduce((s,r)=>s+r.amount,0));
    if(!matches.length)list.append(node('p',key?'نتیجه‌ای پیدا نشد':'موردی برای نمایش وجود ندارد','contract-empty'));
    for(const item of matches){
      if(showBlocked && item.reason){
        list.append(node('strong','نیازمند بررسی · '+blockedCount.toLocaleString('fa-IR')));
        showBlocked=false;
      }
      const {contract:c,record:r}=item;
      if(mode==='reviews' && r===c){
        list.append(renderContractCard(project,c,{finance:true,financeFilter:'pending',onChanged:refresh}));continue;
      }
      const card=node('article',null,'fb-card');
      const title=node('strong',labels.get(c.id).title);
      if(mode==='payments' && r.statementType){
        const heading=node('div',null,'fb-line');
        heading.append(title,contractDocumentMenu(statementDocumentActions(project,c,r)));
        card.append(heading);
      }else card.append(title);
      card.append(node('small',labels.get(c.id).meta));
      if(mode==='reviews'){
        card.append(r.statementType?renderStatementCard(project,c,r,refresh,null,{finance:true}):renderAddendumCard(project,r,refresh,true));
      }else if(mode==='contracts'){
        const t=item.totals;
        card.append(node('span',item.status,'fb-status'));
        amount(card,'مبلغ با الحاقیه‌ها',t.total);amount(card,'کارکرد تأییدشده',t.gross);
        amount(card,'پرداخت واقعی',t.paid);
        if(t.retained>0)amount(card,'حسن انجام کار نزد کارفرما',t.retained);
        amount(card,'قابل پرداخت',item.due);
        const details=node('details');details.append(node('summary','جزئیات قرارداد و اسناد'));
        details.ontoggle=()=>{
          if(details.open && details.children.length===1)details.append(renderContractCard(project,c,{finance:true,onChanged:refresh}));
        };
        card.append(details);
      }else{
        card.append(node('div',r.statementType?statementTitle(r):'واریزی قرارداد'));
        if(r.addendumNo)card.append(node('small','الحاقیه '+r.addendumNo));
        if(mode==='payments'){
          if(item.reason){
            card.append(node('div',item.reason,'fb-status'));
            list.append(card);
            continue;
          }
          if(item.paid)amount(card,'پرداخت قبلی',item.paid);
          amount(card,'مانده قابل پرداخت',item.amount);
          if(canWriteProjectModule(id,'pending-payments') && canWriteContractFinance(project,c.id)){
            const pay=node('button','ثبت پرداخت');
            pay.type='button';
            pay.onclick=()=>openStatementStep(project,c,r,refresh,{finance:true,step:{id:'paid'}});
            card.append(pay);
          }
        }else{
          amount(card,'مبلغ واریز',item.amount);
          const source=r.payments?.[item.paymentIndex]?.source;
          if(source)card.append(node('small','مبدأ پرداخت · '+source.label));
          if(r.statementType && item.paymentIndex!==undefined && r.accountingStatus==='accepted' &&
            canWriteProjectModule(id,'account-ledger') && canWriteContractFinance(project,c.id)){
            const edit=node('button',item.receipts.length?'ویرایش پرداخت و فیش':'ویرایش پرداخت یا افزودن فیش');
            edit.type='button';
            edit.onclick=()=>openStatementStep(project,c,r,refresh,{finance:true,step:{id:'paid'},focusPayment:item.paymentIndex});
            card.append(edit);
          }
          card.append(node('small',item.paymentDate?formatJalaliDisplay(item.paymentDate):item.at?new Date(item.at).toLocaleDateString('fa-IR'):'تاریخ ثبت نشده'));
        }
      }
      list.append(card);
    }
  };
  body.append(contractSearchInput(query,value=>{query=value;draw();}),summary,list);draw();
}
