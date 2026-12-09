const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');

// All fixtures in this test are synthetic. Real wedding data is never committed.
const project={
  id:'wedding-main',name:'Sample event',date:'2028-05-26',safetyBuffer:100,
  savingsAccountId:null,
  forecast:{monthlyBase:200,reservePerMonth:50,extraExpenses:{},
    incomes:{'2026-12':500,'2027-01':500,'2027-02':500}},
  suppliers:[
    {id:'supplier',name:'Example supplier',grossTotal:400,status:'agreed',installments:[
      {id:'old',label:'Previously paid',gross:100,plannedMy:50,paidByMe:100,
        historical:true,dueMonth:'2026-11'},
      {id:'first',label:'Due before payday',gross:300,plannedMy:150,paidByMe:0,
        due:'2027-01-09'}]},
    {id:'personal',name:'Personal costs',grossTotal:200,status:'estimate',
      installments:[{id:'estimate',gross:200,plannedMy:200,paidByMe:0,
        planningMonth:'2027-02'}]},
    {id:'past',name:'Past contribution outside budget',grossTotal:20,status:'historical',
      installments:[{id:'paid',gross:20,plannedMy:0,paidByMe:20,historical:true}]}
  ]
};
const callbacks={};
const root={innerHTML:''};
const storage={
  'wedding-main':JSON.parse(JSON.stringify(project))
};
storage['wedding-main'].forecast.paydayOverrides={'2026-12':{expectedBy:'2026-12-15',includes13th:true,status:'estimated'}};
const syntheticCommitments=[
 {id:11,name:'Trainer demo',amount:20,dueDate:'2026-12-10',estimated:true,active:true},
 {id:12,name:'Device installment',amount:90,dueDate:'2026-12-15',active:true,liabilityId:99},
 {id:13,name:'Device installment',amount:95,dueDate:'2026-12-15',active:true,liabilityId:99},
 {id:14,name:'Car loan',amount:200,dueDate:'2026-12-15',active:true,liabilityId:98}
];
const context={
  document:{
    getElementById:id=>id==='weddingRoot'?root:null,
    addEventListener:(name,fn)=>{callbacks[name]=fn},
    querySelector:()=>null
  },
  FinanceDB:{
    get:async (_,id)=>storage[id],
    getAll:async store=>store==='commitments'?syntheticCommitments:[],
    put:async (_,value)=>{storage[value.id]=value}
  },
  Intl,Date,Number,Math,JSON,String,Object,Set,Promise,Error,
  structuredClone,console
};
vm.createContext(context);
vm.runInContext(fs.readFileSync('engine.js','utf8'),context);
vm.runInContext(fs.readFileSync('wedding.js','utf8'),context);
const wedding=vm.runInContext('FinanceWedding',context);

async function main(){
  const payload={kind:'finanze-wedding-plan',version:1,project};
  assert.equal(wedding.validate(payload).suppliers.length,3);
  assert.throws(()=>wedding.validate({...payload,project:{...project,id:'wrong'}}),
    /compatibile/);
  assert.throws(()=>wedding.validate({...payload,project:{...project,suppliers:[
    project.suppliers[0],project.suppliers[0]]}}),/duplicato/);
  assert.throws(()=>wedding.validate({...payload,project:{...project,suppliers:[
    {...project.suppliers[0],installments:[{id:'oops',gross:-1,plannedMy:0,paidByMe:0}]}
  ]}}),/non valido/);
  await callbacks.DOMContentLoaded();
  const s=wedding.summary();
  assert.equal(s.myTotal,400,'Split historical share + personal estimates');
  assert.equal(s.paid,120,'All historical personal payments are counted');
  assert.equal(s.paidPlan,100,'Plan progress excludes costs outside the future budget');
  assert.equal(s.paidExcluded,20,'Past contributions are tracked separately from supplier deposits');
  assert.equal(s.remaining,350,'Already-paid deposits are excluded from future bills');
  assert.equal(s.overAdvance,50,'Outside-budget past costs are not misclassified as partner advances');
  assert.equal(s.cashFund,0,'Do not invent saving balance from old deposits');
  const rows=wedding.forecast();
  assert.equal(rows[0].month,'2026-12');
  assert.equal(rows[0].payday.expectedBy,'2026-12-15');
  assert.equal(root.innerHTML.includes('315,00'),true,
    'Same-day commitments are highlighted; duplicated loan bill excluded');
  assert.equal(root.innerHTML.includes('non è denaro già disponibile'),true);
  assert.equal(rows[0].due,150,'A due date before payday 10 goes to previous cycle');
  assert.equal(rows[0].fund,100);
  assert.equal(rows[1].fund,350);
  assert.equal(rows[2].due,200,'Estimated, editable month is included once');
  assert.equal(rows[2].fund,400);
  // A monthly €100 deposit is already reserved; the wedding receives just
  // its assigned half. Recurring service fees belong to their actual cycles.
  storage['wedding-main'].automatedSavings={
    monthlyAmount:100,dayOfMonth:17,startMonth:'2026-12',buckets:[
      {purpose:'wedding',label:'Savings A',share:0.5},
      {purpose:'emergency',label:'Savings B',share:0.5}
    ]
  };
  storage['wedding-main'].forecast.extraRecurrences=[{
    id:'weekly-test',label:'Example service',amount:20,firstDue:'2026-11-30',everyDays:21
  }];
  const planned=wedding.forecast();
  assert.equal(planned[0].recurringTotal,20);
  assert.equal(planned[1].recurringTotal,40,'Two sessions in a payday cycle');
  assert.equal(planned[2].recurringTotal,20);
  assert.equal(planned[0].automatic.wedding,50);
  assert.equal(planned[0].automatic.emergency,50);
  assert.equal(planned[0].emergencyFund,50);
  assert.equal(planned[0].fund,80,'Wedding allocation offsets only its half of reserved savings');
  assert.equal(planned[2].emergencyFund,150);
  storage['wedding-main'].forecast.iphoneRateCorrection={
    baselineMonthly:90,actualMonthly:95,
    startMonth:'2026-12',endMonth:'2026-12'
  };
  const corrected=wedding.forecast();
  assert.equal(corrected[0].phoneAdjustment,5);
  assert.equal(corrected[1].phoneAdjustment,-90);
  assert.equal(corrected[0].ordinary,225,
    'During payment plan only the insurance difference is added');
  assert.equal(corrected[1].ordinary,150,
    'After payoff the old device payment disappears from expenses');
  assert.equal(root.innerHTML.includes('Riepilogo'),true);
  assert.equal(root.innerHTML.includes('Previsioni'),true);
  assert.equal(root.innerHTML.includes('Pagamenti'),true);
  assert.equal(root.innerHTML.includes('Simulatore</button>'),false);
  const liveProject={date:'2027-01-26',safetyBuffer:100,savingsAccountId:3,forecast:{monthlyBase:0,reservePerMonth:0,incomes:{'2026-12':1000,'2027-01':1000}},suppliers:[{status:'agreed',installments:[{plannedMy:300,paidByMe:0,due:'2027-01-20'},{plannedMy:100,paidByMe:0,due:'2027-02-01'}]}]};
  const snap={accounts:[{id:1,balance:100},{id:2,balance:50,kind:'Contanti'},{id:3,balance:200,protected:true},{id:4,balance:999,protected:true},{id:5,balance:999,archived:true}],settings:[{key:'salaryDay',value:10}],budgets:[],liabilities:[],commitments:[{id:1,name:'Bill',amount:100,dueDate:'2026-12-15',active:true}],movements:[]};
  const live=wedding.savingsCapacity(liveProject,snap,new Date(2026,11,10,12));
  assert.equal(live.maximum,2250);assert.equal(live.beforeTotal,300);assert.equal(live.afterSafety,1850);assert.equal(live.allAfter,1850);
  const received=wedding.savingsCapacity(liveProject,{...snap,accounts:[{id:1,balance:1100},...snap.accounts.slice(1)],movements:[{type:'income',date:'2026-12-10',amount:1000,category:'Stipendio'}]},new Date(2026,11,10,12));
  assert.equal(received.maximum,live.maximum,'Salary recorded once, never counted again');
  const extra=wedding.savingsCapacity(liveProject,{...snap,commitments:[...snap.commitments,{id:2,name:'Extra',amount:150,dueDate:'2027-01-20',active:true}]},new Date(2026,11,10,12));
  assert.equal(extra.maximum,2100,'New scheduled costs lower the maximum');
  console.log('Wedding plan validation, due cycles and no-phantom-savings forecast: OK');
}
main().catch(e=>{console.error(e);process.exitCode=1});
