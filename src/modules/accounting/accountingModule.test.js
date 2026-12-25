import test from 'node:test';
import assert from 'node:assert/strict';
import accounting, { ACCOUNTING_SECTIONS, accountingSectionModules } from './index.js';

test('financial workspace exposes the requested sections including signed contracts as routes', () => {
  assert.equal(accounting.id, 'accounting');
  assert.deepEqual(
    ACCOUNTING_SECTIONS.map(section => section.title),
    [
      'قراردادها',
      'صورت وضعیت‌ها',
      'در انتظار پرداخت',
      'گردش حساب',
      'گردش حساب اشخاص',
      'تنخواه',
      'پیش‌بینی پرداخت‌ها',
    ],
  );
  assert.deepEqual(
    accountingSectionModules.map(section => section.id),
    ACCOUNTING_SECTIONS.map(section => section.id),
  );
});

test('financial rows list contracts once and legacy statement routes open contracts', () => {
  class FakeNode {
    constructor(tag){ this.tag = tag; this.children = []; this.listeners = {}; }
    replaceChildren(...children){ this.children = children; }
    appendChild(child){ this.children.push(child); }
    addEventListener(type, listener){ this.listeners[type] = listener; }
  }

  const body = new FakeNode('body');
  globalThis.document = {
    getElementById: id => id === 'accountingPageBody' ? body : null,
    createElement: tag => new FakeNode(tag),
  };
  const navigations = [];
  const project={id:'project-1',settings:{}};
  globalThis.window = {
    KarhaAppData:{getProjects:()=>[project]},
    KarhaApp: { router: { navigate: (...args) => navigations.push(args) } },
  };

  accounting.mount({ projectId:'project-1' });
  const rows = body.children[0].children;
  assert.equal(rows.length, 6);
  for(const row of rows)row.listeners.click();
  assert.deepEqual(navigations, [
    ['project-1', 'accounting-contracts'],
    ['project-1', 'pending-payments'],
    ['project-1', 'account-ledger'],
    ['project-1', 'party-ledgers'],
    ['project-1', 'petty-cash'],
    ['project-1', 'payment-forecast'],
  ]);

  accountingSectionModules.find(section=>section.id==='pending-payments').mount({ projectId:'project-1' });
  assert.equal(body.children.length, 0);

  accountingSectionModules.find(section=>section.id==='accounting-statements').mount({ projectId:'project-1' });
  assert.deepEqual(navigations.slice(6), [['project-1', 'accounting-contracts']]);

  project.settings.contractFinanceReview={documents:true};
  accounting.mount({projectId:project.id});
  const review=body.children[0].children[0];
  assert.match(review.innerHTML,/در انتظار تأیید مالی/);
  review.listeners.click();
  assert.deepEqual(navigations.at(-1),[project.id,'accounting-contracts',{settingsSection:'review'}]);
  const modules={'accounting-contracts':'none','pending-payments':'full','account-ledger':'full'};
  window.KarhaSaosaWorkspaceAccess={[project.id]:{role:'member',permissions:{modules}}};
  accounting.mount({projectId:project.id});
  assert.ok(!body.children[0].children.some(r=>/در انتظار تأیید مالی|در انتظار پرداخت|پرداخت‌های قرارداد/.test(r.innerHTML)));
  modules['accounting-contracts']='view';
  accounting.mount({projectId:project.id});
  assert.ok(body.children[0].children.some(r=>r.innerHTML.includes('در انتظار پرداخت')));
  delete globalThis.document;
  delete globalThis.window;
});
