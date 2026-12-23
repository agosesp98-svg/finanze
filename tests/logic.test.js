const assert=require('node:assert/strict');
const E=require('../engine.js');
const settings=[{key:'salaryDay',value:10},{key:'salaryNet',value:1000}];
const now=new Date(2027,0,15,12);
const base={settings,accounts:[{id:1,name:'Banca',balance:2000}],budgets:[],liabilities:[],goals:[],commitments:[],movements:[]};

// Le scadenze del 31 non scivolano al 28 dopo febbraio.
const monthly=E.scheduledCommitments([{id:1,name:'Rata',amount:10,dueDate:'2027-01-31',cadence:'Mensile',recurring:true,active:true}],now,5).map(x=>x.dueDate);
assert.deepEqual(monthly,['2027-01-31','2027-02-28','2027-03-31','2027-04-30','2027-05-31']);
assert.equal(E.nextDateByCadence('2027-02-28','Mensile',31),'2027-03-31');
assert.equal(E.nextDateByCadence('2027-02-15','Mensile',31),'2027-03-15','una data spostata a mano vince');

// Margine negativo visibile.
assert.equal(E.monthBreakdown({...base,commitments:[{id:2,name:'X',amount:1600,dueDate:'2027-02-15',active:true}]},'2027-02',now).capacity,-600);

// Il giorno di paga appartiene ai soldi che hai già: Oggi e Piano concordano.
const payday={...base,commitments:[{id:3,name:'Affitto',amount:500,dueDate:'2027-02-10',active:true}]};
assert.equal(E.accountAvailability(payday,now).totalReserved,500);
assert.equal(E.monthBreakdown(payday,'2027-01',now).fixedTotal,500);
assert.equal(E.monthBreakdown(payday,'2027-02',now).fixedTotal,0);
assert.equal(E.monthBreakdown(payday,'2027-02',new Date(2027,1,10,12)).overdueTotal,500,'il giorno stesso resta da pagare');

// Gli arretrati non spariscono dal Piano.
const old={...base,commitments:[{id:4,name:'Bolletta',amount:90,dueDate:'2026-10-20',active:true}]};
assert.equal(E.accountAvailability(old,now).totalReserved,90);
assert.equal(E.monthBreakdown(old,'2027-01',now).fixedTotal,90);

// Obiettivi: tolti solo i soldi ancora nei portafogli, anche se raggiunti.
const goals={...base,accounts:[...base.accounts,{id:9,name:'Risparmio',balance:300,protected:true}],
  goals:[{id:1,name:'Viaggio',target:500,current:500,completed:true},{id:2,name:'Auto',target:900,current:200},
    {id:3,name:'Casa',target:900,current:400,location:'separate'},{id:4,name:'Speso',target:100,current:100,spentAt:'2027-01-01'}],
  movements:[{id:1,type:'transfer',title:'Accantonamento Viaggio',accountId:1,toAccountId:9,amount:300}]};
const g=E.accountAvailability(goals,now);
assert.equal(g.goalReserved,400);
assert.equal(g.margin,1600);
assert.equal(g.perDay,Math.floor(1600/g.daysLeft*100)/100);
console.log('Regole di calcolo: OK');

{const {calc,press}=require('../flow.js');
assert.equal(calc('143×2'),286);assert.equal(calc('10+5×3'),25);assert.equal(calc('10÷3'),3.33);assert.equal(calc('12+'),12);
assert.equal(calc('5÷0'),null);assert.equal(calc(''),null);
assert.equal([...'12.345'].reduce(press,''),'12.34');assert.equal(press('12+','×'),'12×');assert.equal(press('0','7'),'7');
console.log('Tastierino: OK');}
