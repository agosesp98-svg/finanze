const assert=require('assert');
const {recap,subscriptions}=require('../ideas.js');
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
