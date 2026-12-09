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
 {id:12,name:'Device installment',amount:98.07,dueDate:'2026-12-15',active:true,liabilityId:99},
 {id:13,name:'Device installment',amount:103.46,dueDate:'2026-12-15',active:true,liabilityId:99},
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
  assert.equal(root.innerHTML.includes('323,46'),true,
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
    baselineMonthly:98.07,actualMonthly:103.46,
    startMonth:'2026-12',endMonth:'2026-12'
  };
  const corrected=wedding.forecast();
  assert.equal(corrected[0].phoneAdjustment,5.39);
  assert.equal(corrected[1].phoneAdjustment,-98.07);
  assert.equal(corrected[0].ordinary,225.39,
    'During payment plan only the insurance difference is added');
  assert.equal(corrected[1].ordinary,141.93,
    'After payoff the old device payment disappears from expenses');
  assert.equal(root.innerHTML.includes('Riepilogo'),true);
  assert.equal(root.innerHTML.includes('Previsioni'),true);
  assert.equal(root.innerHTML.includes('Pagamenti'),true);
  assert.equal(root.innerHTML.includes('Simulatore</button>'),false);
  console.log('Wedding plan validation, due cycles and no-phantom-savings forecast: OK');
}
main().catch(e=>{console.error(e);process.exitCode=1});
