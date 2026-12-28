const assert=require('assert');
const {afford,recap,subscriptions}=require('../ideas.js');
const engine={accountAvailability:()=>({margin:52,liquid:100,totalReserved:48,goalReserved:0,daysLeft:4,salary:'2027-01-10',obligations:[]}),
  monthBreakdown:()=>({salaryNet:1000,plannedOutflow:800}),budgetTarget:b=>b.budget,budgetNeed:b=>Math.max(0,b.budget-b.spent)};
const snapshot={settings:[],budgets:[{id:1,name:'Spesa',budget:40,spent:10},{id:2,name:'Benzina',budget:50,spent:55}]};
assert.strictEqual(afford(engine,snapshot,0).free,22);
assert.strictEqual(afford(engine,snapshot,25).free,-3);
assert.strictEqual(afford(engine,snapshot,25,{budgetId:1}).free,22);
assert.strictEqual(afford(engine,snapshot,40,{budgetId:1}).free,12);
const expense=(title,date,amount,extra={})=>({type:'expense',title,date,amount,accountId:1,...extra});
const moves=[expense('Musica','2026-10-05',10),expense('Musica','2026-11-05',10),expense('Musica','2026-12-05',11),
  expense('Pizza','2026-11-03',8),expense('Pizza','2026-11-10',9),expense('Pizza','2026-12-12',20),expense('Pizza','2026-12-28',9),
  expense('Palestra','2026-11-02',30),expense('Palestra','2026-12-02',30),{type:'credit',direction:'out',title:'Prestati',date:'2026-12-01',amount:50}];
const subs=subscriptions(moves,[{name:'Palestra'}],'2026-12-28');
assert.deepStrictEqual(subs.map(x=>x.name),['Musica']);
assert.strictEqual(subs[0].due,'2027-01-05');assert.strictEqual(subs[0].yearly,132);
assert.deepStrictEqual(subscriptions(moves,[],'2026-12-28',['musica','palestra']),[]);
const r=recap(moves,'2026-12','2026-12-15');
assert.strictEqual(r.total,61);assert.strictEqual(r.before,57);assert.strictEqual(r.partial,true);
assert.strictEqual(r.grown[0].name,'Pizza');
console.log('Riepilogo e spese ricorrenti: OK');
