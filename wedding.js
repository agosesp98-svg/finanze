/* Wedding planner for Finanze. User-specific costs are NEVER shipped in this public file.
 * All wedding records live in IndexedDB and in user-controlled JSON exports. */
const FinanceWedding=(()=>{
  'use strict';
  const STORE='weddingProjects', PROJECT_ID='wedding-main';
  const ROOT=()=>document.getElementById('weddingRoot');
  const $=(selector,root=document)=>root.querySelector(selector);
  const money=n=>new Intl.NumberFormat('it-IT',{style:'currency',currency:'EUR',useGrouping:'always'}).format(Number(n||0));
  const fmtDate=d=>{if(!d)return 'Da definire';const parts=String(d).split('-');
    if(parts.length!==3)return d;
    return new Intl.DateTimeFormat('it-IT',{day:'numeric',month:'short',year:'numeric'})
      .format(new Date(Number(parts[0]),Number(parts[1])-1,Number(parts[2])))};
  const fmtMonth=m=>new Intl.DateTimeFormat('it-IT',{month:'short',year:'numeric'})
    .format(new Date(Number(m.slice(0,4)),Number(m.slice(5,7))-1,1));
  const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const round=n=>Math.round((Number(n||0)+Number.EPSILON)*100)/100;
  const amount=n=>Number.isFinite(Number(n))&&Number(n)>=0&&Number(n)<=10000000;
  const dateOK=v=>typeof v==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(v)&&
    new Date(v+'T12:00:00').toString()!=='Invalid Date';
  const monthOK=v=>typeof v==='string'&&/^\d{4}-(0[1-9]|1[0-2])$/.test(v);
  const monthAfter=m=>{const y=+m.slice(0,4),n=+m.slice(5,7);return new Date(y,n,1).toISOString().slice(0,7)};
  const monthBefore=m=>{const y=+m.slice(0,4),n=+m.slice(5,7);return new Date(y,n-2,1).toISOString().slice(0,7)};
  const cycleOf=inst=>inst.due?(Number(inst.due.slice(8))<10?monthBefore(inst.due.slice(0,7)):inst.due.slice(0,7)):
    (inst.planningMonth||inst.dueMonth||null);
  const remains=inst=>inst.historical?0:Math.max(0,round(Number(inst.plannedMy||0)-Number(inst.paidByMe||0)));
  let project=null,accounts=[],movements=[],commitments=[],budgets=[],liabilities=[],financeSettings=[],selectedTab='overview',initializing=false;

  function validate(payload){
    if(payload?.kind!=='finanze-wedding-plan'||payload.version!==1||!payload.project||
      payload.project.id!==PROJECT_ID||!Array.isArray(payload.project.suppliers))
      throw Error('Il file non è un piano Matrimonio compatibile con Finanze.');
    const p=typeof structuredClone==='function'?structuredClone(payload.project):
      JSON.parse(JSON.stringify(payload.project));
    if(p.suppliers.length>100||!dateOK(p.date))throw Error('Data del matrimonio o fornitori non validi.');
    const keys=new Set();
    for(const supplier of p.suppliers){
      if(!supplier||typeof supplier.id!=='string'||!supplier.id||keys.has(supplier.id)||
        typeof supplier.name!=='string'||!supplier.name||!amount(supplier.grossTotal)||
        !Array.isArray(supplier.installments)||supplier.installments.length>30)
        throw Error('Fornitore non valido o duplicato.');
      keys.add(supplier.id);
      const itemKeys=new Set();
      for(const i of supplier.installments){
        if(!i||typeof i.id!=='string'||!i.id||itemKeys.has(i.id)||
          !amount(i.gross)||!amount(i.plannedMy)||!amount(i.paidByMe||0)||
          Number(i.plannedMy)>Number(i.gross)+0.01||
          Number(i.paidByMe||0)>Number(i.gross)+0.01||
          (i.due&&!dateOK(i.due))||
          (i.dueMonth&&!monthOK(i.dueMonth))||
          (i.planningMonth&&!monthOK(i.planningMonth)))
          throw Error('Scadenza o importo non valido in '+supplier.name+'.');
        itemKeys.add(i.id);
      }
    }
    const f=p.forecast||{};
    if(!f.incomes||typeof f.incomes!=='object'||!amount(f.monthlyBase)||
      !amount(f.reservePerMonth)||!amount(p.safetyBuffer||0))
      throw Error('Previsione mensile mancante o non valida.');
    for(const v of Object.values(f.incomes))if(!amount(v))throw Error('Stipendio previsto non valido.');
    for(const v of Object.values(f.extraExpenses||{}))if(!amount(v))throw Error('Spesa straordinaria non valida.');
    return p;
  }

  async function reload(){
    const results=await Promise.all([
      FinanceDB.get(STORE,PROJECT_ID),FinanceDB.getAll('accounts'),
      FinanceDB.getAll('movements'),FinanceDB.getAll('commitments'),
      FinanceDB.getAll('budgets'),FinanceDB.getAll('liabilities'),FinanceDB.getAll('settings')
    ]);
    project=results[0]||null;accounts=results[1]||[];
    movements=results[2]||[];commitments=results[3]||[];
    budgets=results[4]||[];liabilities=results[5]||[];financeSettings=results[6]||[];
    if(project)project.forecast.incomes=FinanceEngine.salaryForecastMap({settings:financeSettings,weddingProjects:[project]});
  }
  async function persist(message){
    await FinanceDB.put(STORE,project);
    await reload();render();
    document.dispatchEvent(new Event('finanze:wedding-changed'));
    if(message)status(message);
  }
  function status(message){
    const target=$('#weddingStatus');
    if(target){target.hidden=false;target.textContent=message;target.setAttribute('role','status');}
  }
  function summary(){
    const all=project.suppliers.flatMap(s=>s.installments.map(i=>({...i,supplier:s})));
    const budgetItems=all.filter(i=>i.supplier.status!=='gift'&&i.supplier.status!=='historical');
    const excludedItems=all.filter(i=>i.supplier.status==='gift'||i.supplier.status==='historical');
    const myTotal=round(budgetItems.reduce((a,i)=>a+Number(i.plannedMy||0),0));
    const paidPlan=round(budgetItems.reduce((a,i)=>a+Number(i.paidByMe||0),0));
    const paidExcluded=round(excludedItems.reduce((a,i)=>a+Number(i.paidByMe||0),0));
    const paid=round(paidPlan+paidExcluded);
    const remaining=round(budgetItems.reduce((a,i)=>a+remains(i),0));
    const cashFund=accounts.find(a=>Number(a.id)===Number(project.savingsAccountId)&&a.protected&&!a.archived);
    return{all,myTotal,paid,paidPlan,paidExcluded,remaining,
      cashFund:cashFund?Math.max(0,Number(cashFund.balance||0)):0,
      cashFundName:cashFund?.name||null,overAdvance:round(budgetItems.reduce((a,i)=>
        a+Math.max(0,Number(i.paidByMe||0)-Number(i.plannedMy||0)),0))};
  }
  function byCycle(month){
    const planned=project.suppliers.flatMap(s=>s.installments.filter(i=>remains(i)>.001&&cycleOf(i)===month)
      .map(i=>({supplier:s.name,id:s.id,installment:i,amount:remains(i),
        provisional:!i.due||s.status==='estimate'})));
    // A completed payment stays in its actual financial cycle. Its remaining
    // forecast is removed, so it is counted exactly once, not made to disappear.
    const historical=project.suppliers.flatMap(s=>s.installments.flatMap(i=>
      (i.paymentMovementIds||[]).map(id=>({supplier:s.name,installment:i,
        movement:movements.find(m=>Number(m.id)===Number(id))}))
      .filter(x=>x.movement&&x.movement.type==='expense'&&
        cycleOf({due:x.movement.date})===month)
      .map(x=>({supplier:x.supplier,installment:i,
        amount:Number(x.movement.amount||0),provisional:false,actual:true}))));
    return [...planned,...historical];
  }
  function recurringForCycle(month){
    const recurrences=project.forecast?.extraRecurrences||[];
    const year=Number(month.slice(0,4)),m=Number(month.slice(5,7))-1;
    const start=Date.UTC(year,m,10),end=Date.UTC(year,m+1,10),day=86400000;
    return recurrences.flatMap(x=>{
      const first=Date.parse(String(x.firstDue||'')+'T12:00:00Z');
      const step=Number(x.everyDays)*day;
      if(!Number.isFinite(first)||!Number.isFinite(step)||step<=0)return[];
      const index=Math.max(0,Math.ceil((start-first)/step));
      let count=0;
      for(let due=first+index*step;due<end&&count<8;due+=step)count++;
      return count?[{label:x.label,count,amount:round(count*Number(x.amount||0))}]:[];
    });
  }
  function automaticForCycle(month){
    const auto=project.automatedSavings;
    if(!auto||(auto.startMonth&&month<auto.startMonth))return{total:0,wedding:0,emergency:0};
    const total=round(auto.monthlyAmount);
    const wedding=round(total*Number(auto.buckets.find(x=>x.purpose==='wedding')?.share||0));
    return{total,wedding,emergency:round(total-wedding)};
  }
  function forecast(){
    const f=project.forecast||{},months=Object.keys(f.incomes).sort();
    // This is a forecast from zero, never the real bank balance.
    let fund=0,emergencyFund=0;
    return months.map(month=>{
      const received=movements.filter(m=>m.type==='income'&&
        (m.salaryGuide===true||m.category==='Stipendio')&&m.date&&
        cycleOf({due:m.date})===month);
      const observed=received.length>0;
      const income=round(observed?received.reduce((a,m)=>a+Number(m.amount||0),0):
        Number(f.incomes[month]||0));
      const payday=(f.paydayOverrides||{})[month]||null;
      const recurring=recurringForCycle(month);
      const recurringTotal=round(recurring.reduce((a,x)=>a+x.amount,0));
      // The old baseline already contained the device installment. Add
      // insurance only during the 12 contractual months; remove the
      // installment entirely from the baseline after the final month.
      const phone=f.iphoneRateCorrection||null;
      const phoneAdjustment=phone&&month>=phone.startMonth?
        (month<=phone.endMonth?
          round(Number(phone.actualMonthly)-Number(phone.baselineMonthly)):
          -Number(phone.baselineMonthly)):0;
      const ordinary=round(Number(f.monthlyBase||0)+
        Number((f.extraExpenses||{})[month]||0)+recurringTotal+phoneAdjustment);
      const bills=byCycle(month);
      const due=round(bills.reduce((a,x)=>a+x.amount,0));
      const free=Number(f.reservePerMonth||0);
      const automatic=automaticForCycle(month);
      // The monthly autopayment is already within the earmarked margin.
      // Credit only its wedding share back to the wedding projection.
      const reserved=Math.max(free,automatic.total);
      const available=round(income-ordinary-reserved+automatic.wedding);
      fund=round(fund+available-due);
      emergencyFund=round(emergencyFund+automatic.emergency);
      return{month,income,observed,ordinary,bills,due,free,reserved,automatic,
        recurring,recurringTotal,phoneAdjustment,available,fund,emergencyFund,payday};
    });
  }
  // Live maximum: cash already held + future income only, less ordinary
  // outflows and personal reserves. Supplier costs are deducted separately.
  // Read-only: never create a transfer, salary or savings movement.
  function savingsCapacity(p,snapshot,now=new Date()){
    if(!p||typeof FinanceEngine==='undefined')return null;
    const E=FinanceEngine,f=p.forecast||{},today=E.iso(now),deadline=p.date;
    const {accounts=[],movements=[],commitments=[],budgets=[],liabilities=[],settings=[]}=snapshot;
    const liquid=round(accounts.filter(a=>!a.archived&&!a.protected).reduce((s,a)=>s+Number(a.balance||0),0));
    const dedicated=accounts.find(a=>!a.archived&&a.protected&&String(a.id)===String(p.savingsAccountId));
    const cashFund=round(Math.max(0,Number(dedicated?.balance||0)));
    const current=E.cycleStart(settings,now).slice(0,7);
    const getMonth=date=>E.cycleStart(settings,E.parse(date)).slice(0,7);
    const linked=new Set(p.suppliers.flatMap(s=>s.installments.flatMap(i=>i.paymentMovementIds||[])).map(Number));
    const items=p.suppliers.filter(s=>s.status!=='gift'&&s.status!=='historical').flatMap(s=>s.installments.filter(i=>remains(i)>.001));
    const totalRemaining=round(items.reduce((s,i)=>s+remains(i),0));
    const dueDate=i=>i.due||((i.planningMonth||i.dueMonth)?(i.planningMonth||i.dueMonth)+'-10':'');
    // Undated obligations are counted prudently by the wedding, not ignored.
    const before=items.filter(i=>!dueDate(i)||dueDate(i)<=deadline);
    const beforeTotal=round(before.reduce((s,i)=>s+remains(i),0));
    const norm=E.norm;
    const isSalary=m=>m.type==='income'&&(m.salaryGuide===true||norm(m.category)==='stipendio'||/^(stipendio|cedolino|tredicesima|quattordicesima)\b/.test(norm(m.title)));
    const rows=[];let pool=round(liquid+cashFund),futureIncome=0,ordinaryTotal=0,reserveTotal=0,minimum=pool;
    const endMonth=getMonth(deadline);
    for(let month=current,n=0;month<=endMonth&&n<60;n++){
      const b=E.monthBreakdown(snapshot,month,now),start=b.cycleStart,end=b.cycleEnd;
      const isCurrent=month===current;
      const payday=f.paydayOverrides?.[month]?.expectedBy||start;
      const salaryRecorded=movements.some(m=>isSalary(m)&&m.date&&m.date<=today&&getMonth(m.date)===month);
      const hasIncome=Object.prototype.hasOwnProperty.call(f.incomes||{},month);
      const expected=hasIncome?Number(f.incomes[month]||0):0;
      // Do not assume a second credit in a cycle with a salary already in the balance.
      const income=!salaryRecorded&&payday<=deadline?round(expected):0;
      const planned=[...b.rateItems,...b.recurringItems,...b.oneOffItems,...b.overdueItems]
        .filter(x=>!x.fundedByGoal&&x.date<=deadline);
      const fixed=round(planned.reduce((s,x)=>s+Number(x.amount||0),0));
      const plannedBudget=round(b.budgetTotal);
      const actual=round(movements.filter(m=>m.type==='expense'&&m.date>=start&&m.date<=today&&m.date<end&&!linked.has(Number(m.id)))
        .reduce((s,m)=>s+Number(m.amount||0),0));
      const phone=f.iphoneRateCorrection;
      const phoneAdjust=phone&&month>=phone.startMonth?(month<=phone.endMonth?Number(phone.actualMonthly)-Number(phone.baselineMonthly):-Number(phone.baselineMonthly)):0;
      const rec=(f.extraRecurrences||[]).reduce((total,x)=>{
        const first=Date.parse(String(x.firstDue||'')+'T12:00:00Z'),step=Number(x.everyDays)*86400000;
        const lo=Date.parse(start+'T12:00:00Z'),hi=Date.parse(end+'T12:00:00Z');
        if(!Number.isFinite(first)||!Number.isFinite(step)||step<=0)return total;
        let count=0;for(let t=first+Math.max(0,Math.ceil((lo-first)/step))*step;t<hi&&count<60;t+=step)count++;
        return total+count*Number(x.amount||0);
      },0);
      // The private baseline covers living costs not yet entered as dated bills.
      // Use it as a floor, not as a second set of expenses.
      const baseline=Math.max(0,Number(f.monthlyBase||0)+Number(f.extraExpenses?.[month]||0)+rec+phoneAdjust);
      const days=Math.max(1,(E.parse(end)-E.parse(start))/86400000);
      const left=Math.max(0,(E.parse(end)-E.parse(isCurrent?today:start))/86400000);
      const fraction=Math.min(1,left/days);
      const baselineLeft=isCurrent?Math.min(Math.max(0,baseline-actual),baseline*fraction):baseline;
      const ordinary=round(Math.max(fixed+plannedBudget,baselineLeft));
      const auto=p.automatedSavings;
      const autoTotal=auto&&(!auto.startMonth||month>=auto.startMonth)?Number(auto.monthlyAmount||0):0;
      const autoWedding=autoTotal*Number(auto?.buckets?.find(x=>x.purpose==='wedding')?.share||0);
      const reserve=round(Math.max(0,Math.max(Number(f.reservePerMonth||0),autoTotal)-autoWedding)*(isCurrent?fraction:1));
      const due=round(before.filter(i=>{const d=dueDate(i);return isCurrent?(!d||getMonth(d)<=month):!!d&&getMonth(d)===month}).reduce((s,i)=>s+remains(i),0));
      const contribution=round(income-ordinary-reserve);
      futureIncome=round(futureIncome+income);ordinaryTotal=round(ordinaryTotal+ordinary);reserveTotal=round(reserveTotal+reserve);
      pool=round(pool+contribution-due);minimum=Math.min(minimum,pool);
      rows.push({month,income,ordinary,reserve,contribution,due,pool,salaryRecorded,hasIncome});
      month=E.iso(new Date(Number(month.slice(0,4)),Number(month.slice(5,7)),15,12)).slice(0,7);
    }
    const gross=round(liquid+cashFund+futureIncome-ordinaryTotal-reserveTotal);
    const after=round(gross-beforeTotal),allAfter=round(gross-totalRemaining);
    const safety=Number(p.safetyBuffer||0);
    return{liquid,cashFund,futureIncome,ordinaryTotal,reserveTotal,gross,maximum:Math.max(0,gross),
      beforeTotal,totalRemaining,after,allAfter,safety,afterSafety:round(after-safety),
      gap:Math.max(0,round(safety-after)),minimum,rows,
      missingIncomeMonths:rows.filter(r=>!r.hasIncome&&!r.salaryRecorded).length};
  }
  function liveCapacity(now=new Date()){
    return savingsCapacity(project,{accounts,movements,commitments,budgets,liabilities,settings:financeSettings},now);
  }
  function capacityPanel(){
    const c=liveCapacity();if(!c)return '';
    const ratio=c.beforeTotal+c.safety>0?Math.min(100,Math.max(0,c.maximum/(c.beforeTotal+c.safety)*100)):100;
    return '<div class="wedding-capacity">'+
      '<div class="wedding-eyebrow">Massimo destinabile al matrimonio · Stima</div>'+
      '<h2>'+money(c.maximum)+'</h2>'+
      '<p>Capacità stimata entro il '+esc(fmtDate(project.date))+'. Non è denaro già accantonato.</p>'+
      '<div class="wedding-progress"><span>Copertura prevista di costi e riserva</span><b>'+Math.round(ratio)+'%</b><div><i style="width:'+ratio+'%"></i></div></div>'+
      '<div class="wedding-capacity-grid">'+card('Costi ancora da pagare entro la data',c.beforeTotal)+card('Margine dopo costi e riserva',c.afterSafety)+'</div>'+
      '<div class="wedding-inline"><span>Riserva per imprevisti</span><strong>'+money(c.safety)+'</strong></div>'+
      (c.totalRemaining>c.beforeTotal?'<div class="wedding-inline"><span>Costi dopo il matrimonio</span><strong>'+money(c.totalRemaining-c.beforeTotal)+'</strong></div><div class="wedding-inline"><span>Margine dopo tutti i costi e la riserva</span><strong>'+money(c.allAfter-c.safety)+'</strong></div>':'')+
      (c.gap?'<p class="wedding-capacity-warning">Da recuperare: '+money(c.gap)+'</p>':'')+
      '<details class="wedding-capacity-details"><summary>Come viene calcolato</summary>'+
      '<div class="wedding-inline"><span>Liquidità attuale (contanti inclusi)</span><strong>'+money(c.liquid)+'</strong></div>'+
      '<div class="wedding-inline"><span>Fondo matrimonio reale collegato</span><strong>'+money(c.cashFund)+'</strong></div>'+
      '<div class="wedding-inline"><span>Entrate future non ancora registrate</span><strong>+'+money(c.futureIncome)+'</strong></div>'+
      '<div class="wedding-inline"><span>Spese ordinarie e budget previsti</span><strong>−'+money(c.ordinaryTotal)+'</strong></div>'+
      '<div class="wedding-inline"><span>Riserva personale prevista</span><strong>−'+money(c.reserveTotal)+'</strong></div>'+
      '<div class="wedding-inline"><span>Costi fornitori dopo la data</span><strong>'+money(c.totalRemaining-c.beforeTotal)+'</strong></div>'+
      '<div class="wedding-inline"><span>Margine dopo tutti i fornitori e la riserva</span><strong>'+money(c.allAfter-c.safety)+'</strong></div>'+
      (c.minimum<0?'<p class="wedding-muted">Alcuni cicli risultano scoperti: controlla le date effettive degli incassi e degli addebiti.</p>':'')+
      (c.missingIncomeMonths?'<p class="wedding-muted">'+c.missingIncomeMonths+' cicli senza entrata prevista: nessuna entrata inventata.</p>':'')+
      '<p class="wedding-muted">Le entrate sono stime, non disponibilità garantita. Il budget privato ordinario è una soglia prudenziale, non una seconda spesa. Le somme già versate non vengono aggiunte di nuovo. La riserva personale resta esclusa; nessun trasferimento automatico.</p>'+
      '<button type="button" class="wedding-text-action" data-wedding-tab="months">Vedi previsioni mensili</button></details></div>';
  }
  const button=(title,action,extra='')=>'<button type="button" data-wedding-action="'+esc(action)+'" class="'+extra+'">'+esc(title)+'</button>';
  function drawEmpty(){
    ROOT().innerHTML='<div class="wedding-empty"><div class="wedding-empty-icon">◈</div>'+
      '<h2>Il tuo matrimonio, dentro Finanze.</h2>'+
      '<p>Importa il piano privato per gestire fornitori, preventivi, acconti e risparmi. '+
      'Nessun dato personale viene incluso nel codice pubblico dell’app.</p>'+
      button('Importa aggiornamento unico','import-adjustments','primary-button')+
      button('Importa solo piano Matrimonio','import','secondary-button')+
      '<small>L’aggiornamento unico include anche il piano, se assente. '+
      'Non modifica saldi, conti o movimenti.</small></div>';
  }
  function card(label,value,extra=''){
    return '<div class="wedding-stat"><small>'+esc(label)+'</small><strong>'+money(value)+'</strong>'+
      (extra?'<span>'+esc(extra)+'</span>':'')+'</div>';
  }

  function upcomingBeforePayday(month,expectedBy){
    // Show immediate commitments without counting an old duplicate linked
    // to the same loan on the same day. This is NOT a spendable-cash figure.
    const from=month+'-10',dedup=new Map();
    for(const c of commitments){
      if(c.archived||c.active===false||c.paidDate||!c.dueDate||
        c.dueDate<from||c.dueDate>expectedBy)continue;
      const key=c.liabilityId?'loan:'+c.liabilityId+':'+c.dueDate:
        'bill:'+String(c.name||'').trim().toLowerCase()+':'+c.dueDate;
      const previous=dedup.get(key);
      if(!previous||Number(c.amount||0)>Number(previous.amount||0))dedup.set(key,c);
    }
    const items=[...dedup.values()].sort((a,b)=>a.dueDate.localeCompare(b.dueDate));
    return{items,total:round(items.reduce((a,x)=>a+Number(x.amount||0),0)),
      estimated:items.some(x=>x.estimated)};
  }
  function paydayNotice(){
    const f=project.forecast||{},month=FinanceEngine.cycleStart(financeSettings,new Date()).slice(0,7);
    const override=f.paydayOverrides?.[month];
    if(!override?.expectedBy||liveCapacity()?.rows.find(r=>r.month===month)?.salaryRecorded)return'';
    const row=forecast().find(x=>x.month===month);
    const before=upcomingBeforePayday(month,override.expectedBy);
    const earlier=round(before.items.filter(x=>x.dueDate<override.expectedBy)
      .reduce((a,x)=>a+Number(x.amount||0),0));
    const onDay=round(before.total-earlier);
    return '<div class="wedding-panel wedding-payday-panel">'+
      '<div class="wedding-panel-top"><h3>Accredito previsto entro il '+
      esc(fmtDate(override.expectedBy))+'</h3>'+
      '<button class="wedding-text-action" type="button" data-wedding-payday="'+month+
      '">Modifica</button></div>'+
      '<p>Stipendio'+(override.includes13th?' + tredicesima':'')+
      ' attesi, non ancora garantiti. La previsione di '+money(row?.income||0)+
      ' non è denaro già disponibile.</p>'+
      (before.items.length?
      '<div class="wedding-inline"><span>Prima dell’accredito previsto'+
        '<small>Dal 10 al giorno precedente</small></span><strong>'+money(earlier)+'</strong></div>'+
      '<div class="wedding-inline"><span>Il giorno previsto dell’accredito'+
        '<small>Addebiti che possono precedere lo stipendio</small></span><strong>'+
        money(onDay)+'</strong></div>'+
      '<details class="wedding-subdetails"><summary>Vedi '+before.items.length+
      ' scadenze ('+money(before.total)+')</summary>'+
      before.items.map(c=>'<div class="wedding-inline"><span>'+esc(c.name)+
        '<small>'+esc(fmtDate(c.dueDate))+(c.estimated?' · stima':'')+
        '</small></span><strong>'+money(c.amount)+'</strong></div>').join('')+
      '</details>':'')+
      '<p class="wedding-muted">Se accredito e addebiti avvengono nello stesso giorno, '+
      'l’ordine dei movimenti non è garantito. Controlla la liquidità reale prima delle scadenze.</p></div>';
  }
  function overview(){
    const x=summary(),rows=forecast(),last=rows.filter(r=>r.month<=project.date.slice(0,7)).at(-1);
    const upcoming=x.all.filter(i=>remains(i)>.001&&i.supplier.status==='agreed')
      .sort((a,b)=>String(a.due||a.dueMonth||a.planningMonth||'9999')
        .localeCompare(String(b.due||b.dueMonth||b.planningMonth||'9999')));
    const gap=Math.max(0,round(x.remaining+Number(project.safetyBuffer||0)-x.cashFund));
    const auto=project.automatedSavings,share=automaticForCycle(FinanceEngine.cycleStart(financeSettings,new Date()).slice(0,7));
    return capacityPanel()+'<div class="wedding-hero">'+
      '<div class="wedding-eyebrow">'+esc(fmtDate(project.date))+' · il tuo budget</div>'+
      '<div class="wedding-stats">'+
      card('Totale ancora da pagare',x.remaining,'Inclusi costi successivi alla data')+
      card('Già versato',x.paid,'Acconti e contributi storici')+
      '</div></div>'+
      paydayNotice()+
      '<div class="wedding-panel"><h3>Prossimo pagamento del matrimonio</h3>'+
      (upcoming.length?'<div class="wedding-inline"><span><b>'+
        esc(upcoming[0].supplier.name)+'</b><small>'+
        esc(upcoming[0].due?fmtDate(upcoming[0].due):
          fmtMonth(upcoming[0].dueMonth||upcoming[0].planningMonth)+' · data da confermare')+
        '</small></span><strong>'+money(remains(upcoming[0]))+'</strong></div>':
        '<p class="wedding-muted">Nessun pagamento concordato ancora aperto.</p>')+
      '</div>'+
      (auto?'<div class="wedding-panel"><div class="wedding-panel-top"><h3>Risparmio automatico</h3>'+
        '<span class="wedding-mini-kpi">'+money(share.total)+'/mese</span></div>'+
        '<p>'+esc(auto.buckets.find(b=>b.purpose==='wedding')?.label||'Matrimonio')+
        ' '+money(share.wedding)+' · '+
        esc(auto.buckets.find(b=>b.purpose==='emergency')?.label||'Emergenze')+
        ' '+money(share.emergency)+
        '. Ripartizione provvisoria, senza trasferimenti simulati.</p></div>':'')+
      '<details class="wedding-more"><summary>Come leggere i numeri</summary>'+
        '<div class="wedding-inline"><span>Importo da coprire con riserva</span><strong>'+
          money(gap)+'</strong></div>'+
        '<div class="wedding-inline"><span>Fondo reale collegato</span><strong>'+
          (x.cashFundName?money(x.cashFund):'Non collegato')+'</strong></div>'+
        (last?'<div class="wedding-inline"><span>Proiezione del piano originario</span>'+
          '<strong>'+money(last.fund)+'</strong></div>':'')+
        '<p class="wedding-muted">Le proiezioni non sono saldi bancari. I costi non confermati '+
        'restano stime, e le spese già pagate non vengono aggiunte di nuovo.</p></details>';
  }
  function suppliers(){
    const list=[...project.suppliers].sort((a,b)=>{
      const rank=s=>s.status==='agreed'?0:s.status==='estimate'?1:2;
      return rank(a)-rank(b);
    });
    return '<div class="wedding-section-head"><h2>Fornitori e costi</h2><p>Accordi e stime sono separati. '+
      'Per i fornitori condivisi registri solo la tua quota prevista, salvo anticipi reali maggiori.</p></div>'+
      list.map(s=>{
        const paid=round(s.installments.reduce((a,i)=>a+Number(i.paidByMe||0),0));
        const own=round(s.installments.reduce((a,i)=>a+Number(i.plannedMy||0),0));
        const left=round(s.installments.reduce((a,i)=>a+remains(i),0));
        return '<details class="wedding-supplier"><summary><span><small>'+
        (s.status==='agreed'?'CONCORDATO':s.status==='gift'?'REGALATO / ESCLUSO':
          s.status==='historical'?'GIÀ PAGATO · FUORI BUDGET':'DA PREVENTIVARE')+
        '</small><b>'+esc(s.name)+'</b><em>'+esc(s.category||'')+'</em></span>'+
        '<span class="wedding-supplier-numbers"><strong>'+money(left)+'</strong><small>da pagare</small></span></summary>'+
        '<div class="wedding-supplier-detail">'+
        '<div class="wedding-inline"><span>Costo complessivo</span><strong>'+money(s.grossTotal)+'</strong></div>'+
        '<div class="wedding-inline"><span>Tuo budget stimato</span><strong>'+money(own)+'</strong></div>'+
        '<div class="wedding-inline"><span>Da te versato (anche anticipi)</span><strong>'+money(paid)+'</strong></div>'+
        s.installments.map(i=>'<div class="wedding-installment"><div><b>'+esc(i.label||'Pagamento')+'</b>'+
        '<small>'+esc(i.due?fmtDate(i.due):i.dueMonth?
          fmtMonth(i.dueMonth)+' · giorno da confermare':
          i.planningMonth?'Data da definire · ipotesi '+fmtMonth(i.planningMonth):
          'Data da definire')+'</small>'+
        (i.historical?'<small>Storico dichiarato · nessun nuovo addebito</small>':
          !i.due?'<small>Scadenza non contrattuale</small>':'')+
        '</div><div class="wedding-installment-side"><strong>'+money(remains(i))+'</strong>'+
        '<span>'+(remains(i)<.005?'Pagato o escluso':'Tua quota residua')+'</span>'+
        (i.historical&&!i.paymentMovementIds?.length?
          '<button type="button" data-wedding-link="'+esc(s.id)+'|'+esc(i.id)+'">Collega movimento</button>':
          remains(i)>.005?'<button type="button" data-wedding-pay="'+esc(s.id)+'|'+esc(i.id)+'">Registra / collega</button>':'')+
        '</div></div>').join('')+
        (s.status==='estimate'?'<button class="wedding-text-action" type="button" data-wedding-edit="'+
          esc(s.id)+'">Modifica preventivo e mese</button>':'')+
        '</div></details>';
      }).join('');
  }

  function months(){
    const rows=forecast(),live=liveCapacity(),unknown=summary().all.filter(i=>remains(i)>.001&&!cycleOf(i));
    return '<div class="wedding-section-head"><h2>Previsioni</h2>'+
      '<p>Ogni ciclo va dal 10 al 9. Gli importi sono simulazioni, non denaro già incassato. '+
      'Le date di accredito possono variare.</p></div>'+
      (live?'<div class="wedding-panel"><h3>Saldo previsto a fine ciclo</h3><p>Comprende il saldo iniziale, le entrate future, le spese, i fornitori e la riserva personale.</p>'+live.rows.map((r,index)=>'<details class="wedding-cycle wedding-live-cycle"><summary><span><b>'+esc(fmtMonth(r.month))+'</b><small>'+ (index===0?'Ciclo in corso':'Ciclo futuro')+'</small></span><span><strong class="'+(r.pool<0?'wedding-negative':'')+'">'+money(r.pool)+'</strong><small>Saldo previsto</small></span></summary><div class="wedding-cycle-content">'+(r.salaryRecorded?'<p class="wedding-muted">Stipendio già incluso nel saldo iniziale: non viene aggiunto di nuovo.</p>':'')+'<div class="wedding-inline"><span>Entrate ancora previste</span><strong>'+money(r.income)+'</strong></div><div class="wedding-inline"><span>Spese e budget residui</span><strong>−'+money(r.ordinary)+'</strong></div><div class="wedding-inline"><span>Riserva personale</span><strong>−'+money(r.reserve)+'</strong></div><div class="wedding-inline"><span>Fornitori</span><strong>−'+money(r.due)+'</strong></div><div class="wedding-inline"><span>Variazione del saldo nel ciclo</span><strong class="'+(r.contribution-r.due<0?'wedding-negative':'')+'">'+money(round(r.contribution-r.due))+'</strong></div><button type="button" class="wedding-text-action" data-wedding-income="'+esc(r.month)+'">Modifica entrata prevista</button></div></details>').join('')+'</div>':'')+
      '<details class="wedding-more"><summary>Ipotesi del piano originario</summary><p class="wedding-muted">Simulazione storica da zero, distinta dal saldo previsto aggiornato.</p>'+
      (unknown.length?'<p class="wedding-muted">Spese ancora senza mese: '+
        money(unknown.reduce((a,x)=>a+remains(x),0))+'</p>':'')+
      rows.map(r=>'<details class="wedding-cycle"><summary><span><b>'+
        fmtMonth(r.month)+'</b><small>'+money(r.income)+
        ' entrate previste</small></span><span><strong class="'+
        (r.fund<0?'wedding-negative':'')+'">'+money(r.fund)+'</strong>'+
        '<small>saldo teorico cumulato</small></span></summary>'+
        '<div class="wedding-cycle-content">'+
        (r.payday?.expectedBy?'<p class="wedding-muted">Accredito previsto entro il '+
          fmtDate(r.payday.expectedBy)+(r.payday.includes13th?' · tredicesima prevista':'')+
          '. Nessuna disponibilità anticipata.</p>':'')+
        '<div class="wedding-inline"><span>Entrate '+
          (r.observed?'registrate':'stimate')+'</span><strong>'+money(r.income)+'</strong></div>'+
        '<div class="wedding-inline"><span>Spese ordinarie'+
          (r.recurringTotal?' (incl. sedute)':'')+'</span><strong>−'+money(r.ordinary)+'</strong></div>'+
        (r.phoneAdjustment?'<p class="wedding-muted">Adeguamento Compass/iPhone '+
          (r.phoneAdjustment>0?'+':'')+money(r.phoneAdjustment)+
          ' rispetto al vecchio budget mensile.</p>':'')+
        '<div class="wedding-inline"><span>Fornitori matrimonio</span><strong>−'+
          money(r.due)+'</strong></div>'+
        '<div class="wedding-inline"><span>Quota riservata</span><strong>−'+
          money(r.reserved)+'</strong></div>'+
        (r.automatic.wedding?'<div class="wedding-inline"><span>Di cui al matrimonio</span>'+
          '<strong>+'+money(r.automatic.wedding)+'</strong></div>':'')+
        (r.bills.length?'<details class="wedding-subdetails"><summary>Dettaglio fornitori ('+
          r.bills.length+')</summary>'+
          r.bills.map(x=>'<div class="wedding-inline"><span>'+esc(x.supplier)+
            (x.provisional?' · stima':'')+'</span><strong>'+money(x.amount)+'</strong></div>')
            .join('')+'</details>':'')+
        '<button type="button" class="wedding-text-action" data-wedding-income="'+
          esc(r.month)+'">Modifica entrata prevista</button>'+
        '</div></details>').join('')+'</details>'+
      '<details class="wedding-more wedding-advanced"><summary>Impostazioni e dati</summary>'+
        settings()+'</details>';
  }
  function settings(){
    const f=project.forecast,active=accounts.filter(a=>a.protected&&!a.archived);
    return '<div class="wedding-section-head"><h2>Simulatore e impostazioni</h2><p>Modifica gli importi '+
      'del piano. Nessuna modifica crea automaticamente un movimento.</p></div>'+
      '<form id="weddingSettingsForm" class="wedding-settings">'+
      '<label>Riserva per gli imprevisti matrimoniali (€)<input name="safety" type="number" min="0" step=".01" value="'+
        Number(project.safetyBuffer||0)+'" required></label>'+
      '<label>Spese ordinarie mensili (€)<input name="base" type="number" min="0" step=".01" value="'+
        Number(f.monthlyBase||0)+'" required></label>'+
      '<label>Margine personale libero al mese (€)<input name="free" type="number" min="0" step=".01" value="'+
        Number(f.reservePerMonth||0)+'" required></label>'+
      '<label>Conto di risparmio dedicato al matrimonio<select name="account">'+
        '<option value="">Nessun conto collegato</option>'+
        active.map(a=>'<option value="'+a.id+'" '+(Number(project.savingsAccountId)===Number(a.id)?'selected':'')+'>'+
          esc(a.name)+' · '+money(a.balance)+'</option>').join('')+'</select></label>'+
      '<p class="wedding-muted">Collega soltanto un conto protetto destinato esclusivamente al matrimonio. '+
      'Il suo saldo viene letto, non viene spostato né duplicato negli obiettivi.</p>'+
      '<button class="primary-button" type="submit">Salva impostazioni</button></form>'+
      (project.automatedSavings?'<div class="wedding-panel"><h3>Salvadanai e ripartizione</h3>'+
        '<p>Ripartizione indicativa del versamento automatico. Il saldo bancario non viene modificato.</p>'+
        '<form id="weddingAutoForm" class="wedding-settings">'+
        '<label>Versamento mensile (€)<input name="monthly" type="number" min="0" step=".01" value="'+
          Number(project.automatedSavings.monthlyAmount||0)+'" required></label>'+
        '<label>Quota matrimonio (%)<input name="share" type="number" min="0" max="100" step=".01" value="'+
          round(Number(project.automatedSavings.buckets.find(x=>x.purpose==='wedding')?.share||0)*100)+
          '" required></label><button class="primary-button">Salva ripartizione</button></form>'+
        '</div>':'')+
      '<div class="wedding-panel"><h3>Aggiornamenti senza sostituzione</h3>'+
      '<p>Importa una configurazione privata per aggiungere scadenze e automatismi, '+
        'senza sostituire i fornitori già modificati o i movimenti esistenti.</p>'+
      button('Importa aggiornamento unico / parziale','import-adjustments','secondary-button')+'</div>'+
      '<div class="wedding-panel"><h3>I tuoi dati, sul dispositivo</h3>'+
      '<p>Puoi esportare e importare il piano privato in JSON. Anche il backup generale di Finanze '+
        'contiene il modulo Matrimonio. La sincronizzazione tra dispositivi non è automatica.</p>'+
      button('Esporta piano privato','export','secondary-button')+
      button('Importa un altro piano','import','secondary-button')+'</div>'+
      '<div class="wedding-panel"><h3>Nota sugli obiettivi precedenti</h3>'+
      '<p>Un eventuale vecchio obiettivo “Matrimonio” non viene sommato al fondo reale, '+
      'perché potrebbe includere depositi già versati. Prima di considerarlo risparmio, '+
      'riconciliamo il saldo con un conto bancario effettivo.</p></div>';
  }
  function render(){
    if(!ROOT())return;
    if(!project){drawEmpty();return}
    const tabs=[['overview','Riepilogo'],['suppliers','Pagamenti'],['months','Previsioni']];
    if(selectedTab==='settings')selectedTab='months';
    ROOT().innerHTML='<div id="weddingStatus" class="wedding-message" hidden></div>'+
      '<div class="wedding-tabbar">'+tabs.map(t=>'<button type="button" data-wedding-tab="'+t[0]+
        '" class="'+(t[0]===selectedTab?'active':'')+'">'+t[1]+'</button>').join('')+'</div>'+
      (selectedTab==='overview'?overview():
       selectedTab==='suppliers'?suppliers():months());
  }
  function dialog(title,html){
    const element=$('#weddingDialog');if(!element)return null;
    element.innerHTML='<div class="wedding-dialog-head"><h2>'+esc(title)+
      '</h2><button type="button" data-wedding-close aria-label="Chiudi">×</button></div>'+html;
    if(!element.open)element.showModal();
    return element;
  }
  function accountOptions(){
    return accounts.filter(a=>!a.archived&&!a.protected).map(a=>
      '<option value="'+a.id+'">'+esc(a.name)+' · '+money(a.balance)+'</option>').join('');
  }
  function openPayment(sid,iid,linkOnly=false){
    const s=project?.suppliers.find(x=>x.id===sid),i=s?.installments.find(x=>x.id===iid);
    if(!i)return;
    const defaultSum=remains(i);
    const linked=new Set(project.suppliers.flatMap(x=>x.installments.flatMap(j=>j.paymentMovementIds||[])).map(Number));
    const alternatives=movements.filter(m=>m.type==='expense'&&!linked.has(Number(m.id))&&
      Number(m.amount||0)>.001&&
      Number(m.amount||0)<=Number(i.gross||0)+.001).slice(0,250);
    const existing='<label>Movimento già registrato<select name="movement">'+
      '<option value="">Seleziona un movimento</option>'+
      alternatives.map(m=>'<option value="'+m.id+'">'+esc(fmtDate(m.date)+' · '+m.title+
        ' · '+money(m.amount))+'</option>').join('')+'</select></label>';
    const title=linkOnly?'Collega un acconto già pagato':'Registra pagamento · '+s.name;
    dialog(title,'<form id="weddingPaymentForm" class="wedding-settings">'+
      (!linkOnly?'<label>Modalità<select name="mode" id="weddingPaymentMode"><option value="new">Nuovo addebito sul conto</option>'+
        '<option value="existing">Collega un movimento già presente</option></select></label>':'')+
      '<div id="weddingNewPayment" '+(linkOnly?'hidden':'')+'>'+
      '<label>Importo pagato realmente (€)<input name="amount" type="number" min=".01" step=".01" max="'+
        round(Number(i.gross||0)-Number(i.paidByMe||0))+'" value="'+defaultSum+'"></label>'+
      '<label>Data del pagamento<input name="date" type="date" value="'+
        (new Date().getFullYear()+'-'+String(new Date().getMonth()+1).padStart(2,'0')+'-'+
        String(new Date().getDate()).padStart(2,'0'))+'"></label>'+
      '<label>Conto di addebito<select name="account">'+accountOptions()+'</select></label>'+
      '<p class="wedding-muted">Il conto sarà addebitato dell’intero importo realmente pagato, '+
      'anche se anticipi la quota del partner.</p></div>'+
      '<div id="weddingExistingPayment" '+(!linkOnly?'hidden':'')+'>'+existing+
      '<p class="wedding-muted">Collegare un movimento NON genera alcun nuovo addebito. '+
      (i.historical?'Il deposito risulta già versato e il suo importo non verrà sommato due volte.':
        'L’importo collegato sarà contato come già pagato a questo fornitore.')+'</p></div>'+
      '<p class="wedding-form-error" role="alert"></p>'+
      '<button type="submit" class="primary-button">Conferma</button></form>');
    const form=$('#weddingPaymentForm'),mode=$('#weddingPaymentMode');
    if(mode)mode.onchange=()=>{
      $('#weddingNewPayment').hidden=mode.value!=='new';
      $('#weddingExistingPayment').hidden=mode.value!=='existing';
    };
    form.onsubmit=async e=>{
      e.preventDefault();
      const submit=$('button[type="submit"]',form),error=$('.wedding-form-error',form);
      submit.disabled=true;error.textContent='';
      try{
        if(linkOnly||mode?.value==='existing'){
          const id=Number(form.elements.movement.value);
          const m=movements.find(x=>Number(x.id)===id);
          if(!m||m.type!=='expense')throw Error('Seleziona un movimento di uscita valido.');
          const already=project.suppliers.some(x=>x.installments.some(j=>
            (j.paymentMovementIds||[]).some(v=>Number(v)===id)));
          if(already)throw Error('Movimento già collegato a un altro pagamento.');
          if(!i.historical&&Number(i.paidByMe||0)+Number(m.amount||0)>
            Number(i.gross||0)+.001)throw Error('Movimento superiore al residuo della scadenza.');
          i.paymentMovementIds=[...(i.paymentMovementIds||[]),id];
          if(!i.historical){
            i.paidByMe=round(Number(i.paidByMe||0)+Number(m.amount||0));
            i.paidDate=m.date;
          }
          await FinanceDB.put(STORE,project);
          document.dispatchEvent(new Event('finanze:wedding-changed'));
        }else{
          await FinanceDB.recordWeddingPayment(project.id,sid,iid,
            Number(form.elements.account.value),Number(form.elements.amount.value),
            form.elements.date.value);
          document.dispatchEvent(new Event('finanze:finance-changed'));
        }
        $('#weddingDialog').close();await reload();render();
      }catch(err){error.textContent=err.message||'Impossibile salvare.';submit.disabled=false}
    };
  }
  function openEstimate(id){
    const s=project.suppliers.find(x=>x.id===id);
    if(!s||s.status!=='estimate'||s.installments.length!==1)return;
    const i=s.installments[0],fraction=Number(i.plannedMy||0)/Math.max(1,Number(i.gross||0));
    dialog('Aggiorna preventivo · '+s.name,
      '<form id="weddingEstimateForm" class="wedding-settings">'+
      '<label>Costo complessivo (€)<input name="gross" min="0" step=".01" type="number" value="'+
        Number(i.gross||0)+'" required></label>'+
      '<label>La tua quota (%)<input name="share" min="0" max="100" step=".01" type="number" value="'+
        Math.round(fraction*10000)/100+'" required></label>'+
      '<label>Mese di pagamento previsto<input name="month" type="month" value="'+
        esc(i.planningMonth||'')+'"></label>'+
      '<label>Data effettivamente concordata (opzionale)<input name="due" type="date" value="'+
        esc(i.due||'')+'"></label>'+
      '<p class="wedding-muted">Se non hai una data concordata, il mese serve solo alla '+
        'simulazione e non è una scadenza effettiva.</p>'+
      '<p class="wedding-form-error" role="alert"></p><button class="primary-button">Salva preventivo</button></form>');
    $('#weddingEstimateForm').onsubmit=async e=>{
      e.preventDefault();const form=e.currentTarget,error=$('.wedding-form-error',form);
      const gross=Number(form.elements.gross.value),share=Number(form.elements.share.value);
      if(!amount(gross)||share<0||share>100||!Number.isFinite(share)){
        error.textContent='Controlla costo e percentuale.';return}
      i.gross=round(gross);i.plannedMy=round(gross*share/100);
      if(Number(i.paidByMe||0)>i.gross){error.textContent='L’importo è inferiore ai pagamenti già registrati.';return}
      i.planningMonth=form.elements.month.value||null;i.due=form.elements.due.value||null;
      s.grossTotal=i.gross;
      await persist();$('#weddingDialog').close();
    };
  }
  function editPayday(month){
    const value=project.forecast?.paydayOverrides?.[month]?.expectedBy||month+'-15';
    dialog('Accredito previsto · '+fmtMonth(month),
      '<form id="weddingPaydayForm" class="wedding-settings">'+
      '<label>Data entro cui è atteso lo stipendio'+
      '<input type="date" name="date" min="'+month+'-10" value="'+esc(value)+'" required></label>'+
      '<p class="wedding-muted">È una data indicativa, non un incasso registrato. '+
      'Il normale giorno di stipendio resta il 10 negli altri mesi.</p>'+
      '<p class="wedding-form-error" role="alert"></p>'+
      '<button class="primary-button">Aggiorna previsione</button></form>');
    $('#weddingPaydayForm').onsubmit=async e=>{
      e.preventDefault();
      const next=e.currentTarget.elements.date.value;
      if(!dateOK(next)||next.slice(0,7)!==month||Number(next.slice(8))<10)return;
      try{
        const f=project.forecast;
        f.paydayOverrides=f.paydayOverrides||{};
        f.paydayOverrides[month]={...(f.paydayOverrides[month]||{}),
          expectedBy:next,status:'estimated'};
        await FinanceDB.put('settings',{key:'nextSalaryDate',value:next});
        await FinanceDB.put('settings',{key:'salaryDelayedTo',value:next});
        await persist('Data indicativa aggiornata. Nessun incasso registrato.');
        $('#weddingDialog').close();
      }catch(err){
        $('.wedding-form-error',$('#weddingDialog')).textContent=
          err.message||'Errore di salvataggio.';
      }
    };
  }
  function editIncome(month){
    const current=Number(project.forecast.incomes[month]||0);
    dialog('Entrata prevista · '+fmtMonth(month),
      '<form id="weddingIncomeForm" class="wedding-settings"><label>Entrata netta prevista (€)'+
      '<input type="number" min="0" step=".01" name="income" value="'+current+'" required></label>'+
      '<p class="wedding-muted">Modifica solo la previsione. Quando incassi davvero lo stipendio, '+
      'registralo normalmente in Finanze.</p><button type="submit" class="primary-button">Salva previsione</button></form>');
    $('#weddingIncomeForm').onsubmit=async e=>{
      e.preventDefault();const n=Number(e.currentTarget.elements.income.value);
      if(!amount(n))return;await FinanceDB.setSalaryForecast(month,n);
      await reload();render();document.dispatchEvent(new Event('finanze:wedding-changed'));$('#weddingDialog').close();
    };
  }
  async function importPlan(file){
    if(!file)return;
    try{
      if(file.size>1048576)throw Error('Il file supera 1 MB.');
      const raw=JSON.parse(await file.text()),next=validate(raw);
      if(project&&!confirm('Sostituire il piano Matrimonio esistente? Non verranno modificati conti o movimenti. Prima esporta il piano attuale.'))return;
      await FinanceDB.put(STORE,next);
      await reload();selectedTab='overview';render();document.dispatchEvent(new Event('finanze:wedding-changed'));status('Piano privato importato. Nessun conto è stato addebitato.');
    }catch(err){status(err.message||'Importazione non riuscita.')}
  }
  function exportPlan(){
    if(!project)return;
    const json=JSON.stringify({kind:'finanze-wedding-plan',version:1,project},null,2);
    const url=URL.createObjectURL(new Blob([json],{type:'application/json'}));
    const a=document.createElement('a');a.href=url;a.download='finanze-matrimonio-privato.json';
    document.body.appendChild(a);a.click();a.remove();
    setTimeout(()=>URL.revokeObjectURL(url),1000);
    status('Piano esportato: conserva il JSON in privato.');
  }
  function bind(){
    document.addEventListener('click',e=>{
      const tab=e.target.closest('[data-wedding-tab]');
      if(tab){selectedTab=tab.dataset.weddingTab;render();return}
      const action=e.target.closest('[data-wedding-action]');
      if(action){
        if(action.dataset.weddingAction==='import')$('#weddingImportFile')?.click();
        if(action.dataset.weddingAction==='export')exportPlan();
        if(action.dataset.weddingAction==='import-adjustments')$('#weddingAdjustmentFile')?.click();
        return;
      }
      const pay=e.target.closest('[data-wedding-pay]');
      if(pay){const [sid,iid]=pay.dataset.weddingPay.split('|');reload().then(()=>openPayment(sid,iid)).catch(console.error);return}
      const link=e.target.closest('[data-wedding-link]');
      if(link){const [sid,iid]=link.dataset.weddingLink.split('|');openPayment(sid,iid,true);return}
      const edit=e.target.closest('[data-wedding-edit]');
      if(edit){openEstimate(edit.dataset.weddingEdit);return}
      const income=e.target.closest('[data-wedding-income]');
      if(income){editIncome(income.dataset.weddingIncome);return}
      const payday=e.target.closest('[data-wedding-payday]');
      if(payday){editPayday(payday.dataset.weddingPayday);return}
      if(e.target.closest('[data-wedding-close]'))$('#weddingDialog')?.close();
      if(e.target.closest('[data-view="wedding"]'))reload().then(render).catch(console.error);
    });
    $('#weddingImportFile')?.addEventListener('change',e=>{
      importPlan(e.target.files?.[0]);e.target.value='';
    });
    $('#weddingAdjustmentFile')?.addEventListener('change',async e=>{
      const file=e.target.files?.[0];e.target.value='';
      if(!file)return;
      try{
        if(file.size>262144)throw Error('File di aggiornamento troppo grande.');
        const patch=JSON.parse(await file.text());
        if(patch.version!==1)throw Error('Versione del file non riconosciuta.');
        if(patch.kind==='finanze-unified-reconciliation'){
          const rows=[...(patch.upsertCommitments||[]).map(x=>x.name+' — '+money(x.amount)),
            ...(patch.oneOffCommitments||[]).map(x=>x.name+' — '+money(x.amount)),
            ...(patch.archiveRecurring||[]).map(x=>x.name+' — stop ricorrenza')];
          dialog('Verifica l’aggiornamento unico',
            '<p class="wedding-muted">Confronto con il calendario e il backup precedente. '+
            'Aggiorna le scadenze future, preservando pagamenti già registrati, '+
            'conti e saldi. Il piano matrimonio viene creato solo se assente.</p>'+
            '<div class="wedding-panel"><h3>Modifiche previste</h3>'+
            rows.map(x=>'<div class="wedding-inline"><span>'+esc(x)+'</span></div>').join('')+
            '<p class="wedding-muted">Previsioni di risparmio e ricorrenze aggiornate. '+
            'Le informazioni non confermate sono indicate come stime.</p></div>'+
            '<p class="wedding-form-error" role="alert"></p>'+
            '<button type="button" id="applyUnified" class="primary-button">Conferma aggiornamento unico</button>');
          $('#applyUnified').onclick=async ev=>{
            const btn=ev.currentTarget,err=$('.wedding-form-error',$('#weddingDialog'));
            btn.disabled=true;err.textContent='';
            try{
              const outcome=await FinanceDB.applyUnifiedReconciliation(patch);
              $('#weddingDialog').close();
              await reload();render();
              status(outcome.skipped?'File già applicato, nessun doppione.':
                'Allineamento completato: '+outcome.added+' aggiunte, '+
                outcome.updated+' aggiornamenti. Saldi e movimenti invariati.'+
                (outcome.warnings.length?' Verificare: '+outcome.warnings.join('; '):''));
              if(!outcome.skipped)document.dispatchEvent(new Event('finanze:finance-changed'));
            }catch(error){err.textContent=error.message||'Impossibile aggiornare.';btn.disabled=false}
          };
          return;
        }
        if(patch.kind!=='finanze-wedding-adjustment')
          throw Error('File di aggiornamento non riconosciuto.');
        const result=await FinanceDB.applyWeddingAdjustment(patch);
        await reload();render();
        status(result.skipped?'Aggiornamento già applicato. Nessun duplicato creato.':
          'Aggiornamento applicato. Conti e movimenti invariati.');
        if(!result.skipped)document.dispatchEvent(new Event('finanze:finance-changed'));
      }catch(err){status(err.message||'Importazione non riuscita. Nessun dato modificato.')}
    });
    document.addEventListener('submit',e=>{
      if(e.target.id==='weddingAutoForm'){
        e.preventDefault();
        const monthly=Number(e.target.elements.monthly.value),
          share=Number(e.target.elements.share.value);
        if(!amount(monthly)||!Number.isFinite(share)||share<0||share>100)return;
        project.automatedSavings.monthlyAmount=round(monthly);
        project.automatedSavings.buckets.forEach(x=>{
          x.share=x.purpose==='wedding'?share/100:1-share/100;
        });
        persist('Ripartizione prevista aggiornata. Nessun trasferimento registrato.').catch(console.error);
        return;
      }
      if(e.target.id!=='weddingSettingsForm')return;
      e.preventDefault();
      const form=e.target,f=project.forecast;
      const safety=Number(form.elements.safety.value),base=Number(form.elements.base.value),
        free=Number(form.elements.free.value);
      if(!amount(safety)||!amount(base)||!amount(free))return status('Controlla gli importi.');
      project.safetyBuffer=round(safety);f.monthlyBase=round(base);f.reservePerMonth=round(free);
      project.savingsAccountId=Number(form.elements.account.value)||null;
      persist('Previsioni aggiornate. I saldi dei conti non sono cambiati.').catch(console.error);
    });
    document.addEventListener('finanze:wedding-movements-changed',()=>reload().then(render).catch(console.error));
    document.addEventListener('finanze:finance-changed',()=>{
      reload().then(render).catch(console.error);
    });
  }
  async function init(){
    if(initializing||!ROOT())return;initializing=true;
    try{await reload();render();bind()}catch(err){console.error('Modulo Matrimonio:',err);
      ROOT().innerHTML='<p class="wedding-notice">Impossibile caricare il piano. I dati restano nel dispositivo.</p>'}
  }
  return{init,validate,savingsCapacity,summary:()=>project?summary():null,forecast:()=>project?forecast():[]};
})();
document.addEventListener('DOMContentLoaded',FinanceWedding.init);
