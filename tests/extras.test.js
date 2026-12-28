const assert=require('node:assert/strict');
const {suggestions,duplicates,calendar}=require('../extras.js');

const mv=(id,title,date,extra={})=>({id,type:'expense',title,date,amount:1,accountId:1,...extra});
const list=suggestions([mv(1,'Easypark','2026-12-01'),mv(2,'EasyPark','2026-12-20',{accountId:6}),mv(3,'Spesa','2026-12-20'),
  mv(4,'Bar','2026-12-02',{budgetId:2}),mv(5,'ChatGPT','2026-12-22',{commitmentId:3}),mv(6,'Vecchia','2026-01-01')],'2026-12-28');
assert.deepEqual(list.map(x=>x.title),['EasyPark','Bar']);
assert.equal(list[0].accountId,6);

const bill={id:53,name:'Fornitore Prova - Secondo acconto',amount:250,dueDate:'2027-01-20',active:true};
const rate={name:'Fornitore Prova · Terzo acconto',amount:250,dueDate:'2027-01-31',supplierId:'prova',installmentId:'terzo'};
assert.equal(duplicates([bill],[rate]).length,1);
assert.equal(duplicates([bill],[rate],['w:53:prova:terzo']).length,0);
assert.equal(duplicates([{...bill,paidDate:'2027-01-01'}],[rate]).length,0);
assert.equal(duplicates([{...bill,amount:200}],[rate]).length,0);
const monthly={id:1,name:'iCloud',amount:2.99,dueDate:'2027-01-23',active:true};
assert.equal(duplicates([monthly,{...monthly,id:2,dueDate:'2027-02-23'}],[]).length,0);
assert.equal(duplicates([monthly,{...monthly,id:2}],[]).length,1);

const ics=calendar([{uid:'uscita-1',date:'2026-12-31',title:'Pagare A, B; C'}],'20261228T100000Z');
assert.ok(ics.includes('DTSTART;VALUE=DATE:20261231\r\nDTEND;VALUE=DATE:20270101'));
assert.ok(ics.includes('SUMMARY:Pagare A\\, B\\; C'));
console.log('Suggerimenti, doppioni e calendario: OK');
