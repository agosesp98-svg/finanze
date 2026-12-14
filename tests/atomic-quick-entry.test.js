const assert=require('node:assert/strict');
const DB=require('../db.js');
global.FinanceEngine=require('../engine.js');
const clone=v=>v===undefined?undefined:JSON.parse(JSON.stringify(v));
const tables={accounts:[{id:1,name:'Bank',balance:100},{id:2,name:'Wallet',balance:10}],budgets:[{id:1,name:'Food',spent:0}],movements:[],settings:[],weddingProjects:[{id:'wedding-main',forecast:{incomes:{'2027-01':700}}}]};
let rejectNextAdd=false;
global.indexedDB={open(){const req={result:{transaction(names){
  const staged=Object.fromEntries(names.map(k=>[k,clone(tables[k])]));
  let pending=0,dead=false;
  const tx={error:null,abort(){if(dead)return;dead=true;queueMicrotask(()=>tx.onabort?.())},objectStore(name){
    const rows=staged[name],key=name==='settings'?'key':'id';
    function request(fn){pending++;const req={};queueMicrotask(()=>{if(dead)return;try{req.result=clone(fn());req.onsuccess?.({target:{result:req.result}})}catch(e){tx.error=e;tx.abort();return}pending--;if(!pending)queueMicrotask(()=>{if(dead||pending)return;for(const k of names)tables[k]=staged[k];tx.oncomplete?.()})});return req}
    return {get:id=>request(()=>rows.find(r=>r[key]===id)),getAll:()=>request(()=>rows),delete:id=>request(()=>{const idx=rows.findIndex(r=>r[key]===id);if(idx>=0)rows.splice(idx,1)}),put:value=>request(()=>{const idx=rows.findIndex(r=>r[key]===value[key]);if(idx>=0)rows[idx]=clone(value);else rows.push(clone(value));return value[key]}),add:value=>request(()=>{if(rejectNextAdd){rejectNextAdd=false;throw Error('Simulated storage error')}const id=Math.max(0,...rows.map(x=>Number(x.id)||0))+1;rows.push({...clone(value),id});return id})};
  }};
  return tx;
}}};queueMicrotask(()=>req.onsuccess?.());return req}};
(async()=>{
 await DB.recordMovement({type:'expense',date:'2027-01-01',amount:12.50,accountId:1,budgetId:1,title:'Groceries'});
 assert.equal(tables.accounts[0].balance,87.5);assert.equal(tables.budgets[0].spent,12.5);assert.equal(tables.movements.length,1);
 rejectNextAdd=true;await assert.rejects(()=>DB.recordMovement({type:'expense',date:'2027-01-01',amount:8,accountId:1,budgetId:1}));
 assert.equal(tables.accounts[0].balance,87.5);assert.equal(tables.budgets[0].spent,12.5);assert.equal(tables.movements.length,1);
 await DB.recordTransfer({date:'2027-01-01',amount:20,accountId:1,toAccountId:2});
 assert.equal(tables.accounts[0].balance,67.5);assert.equal(tables.accounts[1].balance,30);assert.equal(tables.movements.length,2);
 rejectNextAdd=true;await assert.rejects(()=>DB.recordTransfer({date:'2027-01-01',amount:5,accountId:1,toAccountId:2}));
 assert.equal(tables.accounts[0].balance,67.5);assert.equal(tables.accounts[1].balance,30);
 await DB.setSalaryForecast('2027-02',750);assert.equal(tables.settings[0].value['2027-01'],700);assert.equal(tables.settings[0].value['2027-02'],750);assert.deepEqual(tables.settings[0].value,tables.weddingProjects[0].forecast.incomes);
 assert.equal(tables.movements.length,2);
 const now=FinanceEngine.iso(new Date()),cycle=FinanceEngine.cycleStart(tables.settings,new Date());
 const id=await DB.recordMovement({type:'expense',date:now,amount:10,accountId:1,budgetId:1,title:'New expense',budgetCycle:cycle});
 assert.equal(tables.accounts[0].balance,57.5);
 await DB.reviseQuickMovement(id,{amount:15,accountId:2,budgetId:1,date:now,title:'Corrected'});
 assert.equal(tables.accounts[0].balance,67.5);assert.equal(tables.accounts[1].balance,15);assert.equal(tables.budgets[0].spent,27.5);
 await DB.reviseQuickMovement(id);
 assert.equal(tables.accounts[1].balance,30);assert.equal(tables.budgets[0].spent,12.5);assert.equal(tables.movements.length,2);
 await assert.rejects(()=>DB.reviseQuickMovement(id));
 const x=await DB.recordTransfer({date:now,amount:5,accountId:1,toAccountId:2});
 await DB.reviseQuickMovement(x);assert.equal(tables.accounts[0].balance,67.5);assert.equal(tables.accounts[1].balance,30);
 const y=await DB.recordMovement({type:'expense',date:now,amount:5,accountId:1,budgetCycle:cycle});
 tables.weddingProjects[0].suppliers=[{installments:[{paymentMovementIds:[y]}]}];
 await assert.rejects(()=>DB.reviseQuickMovement(y));assert.equal(tables.accounts[0].balance,62.5);
 console.log('Atomic quick entries, rollback, undo, linked-movement protection and shared salary forecast: OK');
})().catch(err=>{console.error(err);process.exitCode=1});
