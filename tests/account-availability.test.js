const assert=require('node:assert/strict');
const Engine=require('../engine.js');
const money=(value,expected,label)=>assert.ok(Math.abs(value-expected)<0.005,
  (label||'Importo')+': '+value+' anziché '+expected);

const now=new Date(2026,10,13,12);
const settings=[{key:'primaryAccountId',value:10},{key:'salaryDay',value:10}];
const accounts=[
 {id:10,name:'Banca',balance:840,kind:'Conto corrente',archived:false},
 {id:20,name:'Carta quotidiana',balance:300,kind:'Carta prepagata',archived:false},
 {id:30,name:'Vecchio conto',balance:5000,archived:true}
];
const commitments=[
 {id:1,name:'Prestito A',amount:250,dueDate:'2026-11-15',accountId:10,active:true},
 {id:2,name:'Prestito B',amount:40,dueDate:'2026-12-01',accountId:10,active:true},
 {id:3,name:'Abbonamento',amount:17,dueDate:'2026-12-09',accountId:10,active:true},
 {id:4,name:'Abbonamento pagato',amount:32,dueDate:'2026-11-12',
  accountId:10,active:false,paidDate:'2026-11-12'},
 {id:5,name:'Futura carta',amount:35,dueDate:'2026-12-11',accountId:20,active:true}
];
const snapshot={accounts,commitments,liabilities:[],
 budgets:[{id:1,targetBudget:350,spent:50}],settings,
 goals:[{id:1,name:'Obiettivo',target:9000,current:600}]};
const a=Engine.accountAvailability(snapshot,now);
assert.equal(a.salary,'2026-12-10');
assert.equal(a.obligationsCount,3);
money(a.primary.balance,840,'Saldo Banca');
money(a.primary.reservedDue,307,'Rate Banca');
money(a.primary.free,533,'Denaro non impegnato Banca');
money(a.liquid,1140,'Liquidità complessiva');
money(a.totalBudget,300,'Budget residuo non vincolato');
money(a.goalReserved,600,'Obiettivo ancora nei portafogli');
money(a.spendingAvailable,233,'Margine complessivo');
money(a.accounts.find(x=>x.id===20).free,300,'Saldo carta non vincolato');
money(a.totalFree,233,'Totale non impegnato');
assert.equal(a.accounts.length,2,'Conti archiviati fuori dai calcoli');
const calculated=Engine.calculate(snapshot,now);
money(calculated.spendable,233,'Importo disponibile per spese quotidiane');
money(calculated.availability.primary.free,533,'Margine bancario distinto');
assert.equal(calculated.unbankedSavingsReserve,600,
 'Gli obiettivi ancora nei portafogli vanno tolti dal disponibile');

const fundedAnother={...snapshot,accounts:[
 {...accounts[0],balance:200},
 {...accounts[1],balance:300}
]};
const short=Engine.accountAvailability(fundedAnother,now);
money(short.primary.shortfall,107,'Scoperto addebiti sul conto corretto');
money(short.spendingAvailable,0,'Margine complessivo dopo copertura di tutti gli addebiti');

const assigned=Engine.accountAvailability({...snapshot,settings:[
 ...settings,{key:'spendingAccountId',value:10}
]},now);
money(assigned.primary.reservedDue,307);
money(assigned.primary.budgetReserved,0,'Nessun vincolo per conto');
money(assigned.primary.free,533);
money(assigned.spendingAvailable,233,'La vecchia scelta non vincola la liquidità');

// A user changing PostePay from "Carta prepagata" to "Conto corrente"
// must NOT silently move all living budgets onto the ISP salary account.
const renamedKind=Engine.accountAvailability({
  ...snapshot,
  accounts:[
    {...accounts[0],id:6,name:'ISP',balance:481.80},
    {...accounts[1],id:2,name:'PostePay',kind:'Conto corrente',balance:386.59}
  ],
  commitments:[
    {id:1,name:'ChatGPT',amount:23,dueDate:'2026-11-24',accountId:6,active:true},
    {id:2,name:'Cofidis Dyson',amount:43.29,dueDate:'2026-12-01',accountId:6,active:true},
    {id:3,name:'Anticipo banca',amount:15.99,dueDate:'2026-12-01',accountId:6,active:true},
    {id:4,name:'TIM',amount:43.89,dueDate:'2026-12-09',accountId:6,active:true}
  ],
  budgets:[
    {id:1,targetBudget:400,spent:70.31},
    {id:2,targetBudget:80,spent:26.50},
    {id:3,targetBudget:50,spent:51},
    {id:4,targetBudget:40,spent:12.60}
  ],
  settings:[{key:'primaryAccountId',value:6},{key:'salaryDay',value:10}]
},new Date(2026,10,16,12));
assert.equal(renamedKind.budgetsAssigned,false,'Budget trasversali');
money(renamedKind.primary.reservedDue,126.17,'Actual outstanding ISP bills');
money(renamedKind.primary.budgetReserved,0,'No daily budgets incorrectly assigned to ISP');
money(renamedKind.primary.free,355.63,'Actual free ISP cash');
money(renamedKind.totalBudget,423.09,'Residuo dei budget, con almeno una settimana su quello sforato');
money(renamedKind.accounts.find(x=>x.id===2).shortfall,0,'Nessun deficit fittizio sulla carta');
money(renamedKind.spendingAvailable,142.22,'Margine complessivo');

const prepaidLoan={
 id:18,name:'Rata già saldata',monthly:67,
 firstDueDate:'2026-12-01',nextDueDate:'2026-12-01',
 recurrenceEnd:'2026-12-01',completed:false
};
const paidEarly={id:51,liabilityId:18,name:'Rata già saldata',
 amount:67,dueDate:'2026-12-01',paidDate:'2026-11-11',
 active:false,archived:true};
const paid=Engine.accountAvailability({...snapshot,liabilities:[prepaidLoan],
 commitments:[...commitments,paidEarly]},now);
assert.ok(!paid.obligations.some(x=>x.liabilityId===18),
 'Una rata pagata in anticipo, anche se archiviata, non deve ricomparire');

const unlabeled=Engine.accountAvailability({...snapshot,commitments:[
 {id:78,name:'Addebito senza conto',amount:11,dueDate:'2026-11-19',active:true}
]},now);
money(unlabeled.primary.reservedDue,11);
assert.ok(unlabeled.accountAssignmentInferred,'L’attribuzione automatica deve essere visibile');

assert.equal(Engine.salaryDate(settings,new Date(2026,10,10,12)),'2026-12-10',
 'Il giorno stesso dell’accredito inaugura il nuovo ciclo stipendio');
assert.equal(Engine.salaryDate([...settings,{key:'nextSalaryDate',value:'2026-11-14'}],now),
 '2026-12-10','Una data anticipata non deve accorciare il ciclo');

console.log('Conti, scadenze, budget e saldo realmente libero: OK');
const cash=Engine.accountAvailability({...snapshot,accounts:[...accounts,{id:40,name:'Contanti',kind:'Contanti',balance:150},{id:50,name:'Risparmio',protected:true,balance:500}]},now);
money(cash.liquid,1290);money(cash.margin,383);money(cash.spendingAvailable,383);assert.equal(cash.accounts.find(x=>x.id===40).budgetReserved,0);

// Synthetic scenario: manual wallets and supplier installments use pooled liquidity.
const unified={accounts:[{id:1,name:'Wallet',kind:'Contanti',balance:20},{id:2,name:'Bank',balance:500}],settings:[{key:'primaryAccountId',value:2},{key:'salaryDay',value:10},{key:'salaryNet',value:800},{key:'salaryForecastByMonth',value:{'2026-12':1100}}],commitments:[{id:1,name:'Manual payment',amount:60,accountId:1,active:true,dueDate:'2026-11-20'},{id:2,name:'Debit',amount:70,accountId:2,active:true,dueDate:'2026-11-22'}],weddingProjects:[{id:'wedding-main',forecast:{incomes:{'2026-12':1000,'2027-01':900}},suppliers:[{id:'a',name:'Supplier',status:'agreed',installments:[{id:'1',label:'Advance',plannedMy:100,paidByMe:20,dueMonth:'2026-11'},{id:'2',historical:true,plannedMy:100,paidByMe:0,dueMonth:'2026-11'}]}]}]};
const unifiedAvailable=Engine.accountAvailability(unified,now);
money(unifiedAvailable.totalReserved,210);money(unifiedAvailable.margin,310);
money(unifiedAvailable.manualWeddingReserved,80);money(unifiedAvailable.accounts[0].shortfall,0);money(unifiedAvailable.accounts[1].reservedDue,70);
money(Engine.calculate(unified,now).fundingShortfall,0);
money(Engine.monthBreakdown(unified,'2026-12',now).salaryNet,1100);
money(Engine.projectedIncome(unified,'2027-01'),900);
money(Engine.projectedIncome({...unified,useSalaryForecast:false},'2026-12'),800);
money(Engine.monthBreakdown(unified,'2026-11',now).oneOffTotal,210);
money(Engine.monthBreakdown({...unified,excludeWeddingObligations:true},'2026-11',now).oneOffTotal,130);
console.log('Unified agenda and salary estimates: OK');

const phraseSnapshot={accounts:[{id:1,name:'Wallet',kind:'Contanti'},{id:2,name:'Bank'}],budgets:[{id:7,name:'Benzina',targetBudget:100}]};
const phrase=Engine.parseQuickEntry('Ho speso 20,50 euro di benzina in contanti',phraseSnapshot);
assert.equal(phrase.amount,20.5);assert.equal(phrase.accountId,1);assert.equal(phrase.budgetId,7);
assert.equal(Engine.parseQuickEntry('10 euro e 20 euro',phraseSnapshot).amount,null);
assert.equal(Engine.parseQuickEntry('€ 1.234,56',phraseSnapshot).amount,null);
assert.equal(Engine.parseQuickEntry('20 euro Bank e contanti',phraseSnapshot).accountId,null);
console.log('Local shorthand and ambiguity checks: OK');

const alertSnapshot={accounts:[{id:1,name:'Bank',balance:500}],commitments:[{id:1,name:'Service',amount:25,accountId:1,active:true,dueDate:'2026-11-15',recurrenceEnd:'2026-11-19'}],settings:[{key:'salaryNet',value:900}]};
const alerts=Engine.activityReminders(alertSnapshot,now);assert.equal(alerts.length,3);
const deferred={...alertSnapshot,settings:[...alertSnapshot.settings,{key:'activitySnoozes',value:{'commitment:1:2026-11-15':'2026-11-14'}}]};
assert.equal(Engine.activityReminders(deferred,now).length,2);money(Engine.accountAvailability(deferred,now).totalReserved,25);assert.ok(Engine.activityReminders(deferred,new Date(2026,10,14,12)).some(a=>a.kind==='payment'));
const received={...alertSnapshot,movements:[{type:'income',date:'2026-11-11',category:'Stipendio',amount:900}]};assert.ok(!Engine.activityReminders(received,now).some(a=>a.kind==='salary'));
console.log('Contextual reminders and snooze without financial changes: OK');
