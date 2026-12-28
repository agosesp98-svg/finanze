const FinanceEngine=(()=>{
  const norm=v=>String(v||'').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g,'').trim();
  const clamp=(n,min,max)=>Math.min(max,Math.max(min,n));
  const iso=d=>`${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
  const parse=s=>s?new Date(`${s}T12:00:00`):null;
  const monthKey=s=>String(s||'').slice(0,7);
  const daysBetween=(a,b)=>Math.max(0,Math.ceil((parse(b)-parse(a))/86400000));
  const setting=(settings,key,fallback=null)=>settings.find(x=>x.key===key)?.value??fallback;
  const budgetTarget=b=>Number(b.targetBudget??b.budget??0);
  const budgetCeiling=b=>Number(b.ceilingBudget??b.budget??0);

  // Come ragionerebbe chi non vuole restare a secco: ogni budget vale un quarto a settimana e per le
  // settimane che mancano si tiene ciò che resta, mai meno di una settimana (anche se è già sforato).
  // La benzina non dipende dal calendario: vale quello che resta.
  const isFuel=b=>/benzina|carburante/.test(norm(b.name));
  function budgetNeed(b,daysLeft){
    const target=budgetTarget(b),rest=Math.max(0,Math.round((target-Number(b.spent||0))*100)/100);
    if(isFuel(b))return rest;
    const week=target/4,weeks=Math.ceil(Math.max(1,daysLeft)/7);
    return Math.round(Math.min(Math.max(rest,week),week*weeks)*100)/100;
  }
  // Un intero ciclo dura più di quattro settimane.
  const cycleNeed=(b,days)=>isFuel(b)?budgetTarget(b):Math.round(budgetTarget(b)/4*days/7*100)/100;
  // Cuscinetto settimanale per ciò che non ha un budget: svago e imprevisti.
  // Il ciclo che parte a dicembre (feste comprese) ha un cuscinetto più alto.
  const cushionPerWeek=(settings,start)=>{
    const base=Math.max(0,Number(setting(settings,'weeklyCushion',0))||0);
    return base&&String(start).slice(5,7)==='12'?Math.max(base,Number(setting(settings,'decemberCushion',0))||0):base;
  };

  function salaryDate(settings,now=new Date()){
    const configured=String(setting(settings,'nextSalaryDate','')||'');
    const today=iso(now);
    const day=clamp(Number(setting(settings,'salaryDay',setting(settings,'salaryLatestDay',10)))||10,1,28);
    let d=new Date(now.getFullYear(),now.getMonth(),day,12);
    if(now.getDate()>=day)d=new Date(now.getFullYear(),now.getMonth()+1,day,12);
    const derived=iso(d);
    // A one-off delayed payment (e.g. December 15 instead of the usual 10th)
    // remains the next payday even between the 10th and the actual credit.
    // It never changes the ordinary monthly payday/cycle on later months.
    if(configured&&/^\d{4}-\d{2}-\d{2}$/.test(configured)&&configured>=today){
      const thisMonthBase=iso(new Date(now.getFullYear(),now.getMonth(),day,12));
      const inCurrentMonth=configured.slice(0,7)===thisMonthBase.slice(0,7);
      const authorizedLateDay=String(setting(settings,'salaryDelayedTo','')||'')===configured;
      if(configured>derived||(authorizedLateDay&&now.getDate()>=day&&
        inCurrentMonth&&configured>=thisMonthBase))
        return configured;
    }
    return derived;
  }

  function cycleStart(settings,now=new Date()){
    const day=clamp(Number(setting(settings,'salaryDay',setting(settings,'salaryLatestDay',10)))||10,1,28);
    let d=new Date(now.getFullYear(),now.getMonth(),day,12);
    if(now.getDate()<day)d=new Date(now.getFullYear(),now.getMonth()-1,day,12);
    return iso(d);
  }

  function recurrenceDays(value){
    const c=norm(value);
    if(c.includes('21 giorni')||c.includes('3 settiman'))return 21;
    if(c.includes('14 giorni')||c.includes('2 settiman'))return 14;
    if(c.includes('settiman'))return 7;
    return 0;
  }
  function isRecurringCadence(cadence){
    const c=norm(cadence);
    return recurrenceDays(c)>0||c.includes('mensil')||c.includes('ogni mese');
  }
  function monthlyEquivalent(c){
    const cadence=norm(c.cadence),amount=Number(c.amount||0);
    const days=recurrenceDays(cadence);
    if(days)return amount*365.25/days/12;
    if(cadence.includes('mensil')||cadence.includes('ogni mese'))return amount;
    return 0;
  }

  function recurringCommitments(commitments){
    const recurring=new Map();
    for(const c of commitments){
      if(c.archived||c.liabilityId||c.liabilityKey)continue;
      const cadence=norm(c.cadence);
      if(!(c.recurring===true||isRecurringCadence(cadence)))continue;
      const key=norm(c.name);if(!key)continue;
      const old=recurring.get(key);
      if(!old||String(c.dueDate||'')>String(old.dueDate||''))recurring.set(key,c);
    }
    return [...recurring.values()].filter(c=>!c.recurrenceStopped);
  }

  // Future occurrences are projections, not persisted debts or paid movements.
  // Only real commitments may be paid; projected entries become real when
  // the preceding installment is marked paid by the existing app workflow.
  function scheduledCommitments(commitments=[],now=new Date(),months=6,liabilities=[]){
    const today=iso(now),span=clamp(Math.floor(Number(months)||6),1,24);
    const horizon=iso(new Date(now.getFullYear(),now.getMonth()+span,1,12));
    const actual=commitments.filter(c=>!c.archived&&c.active!==false&&!c.paidDate&&c.dueDate);
    const identity=c=>c.liabilityId!=null?'loan:'+String(c.liabilityId):
      c.sourceLiabilityId!=null?'loan:'+String(c.sourceLiabilityId):
      c.liabilityKey?'loan-key:'+String(c.liabilityKey):'rec:'+norm(c.name);
    // Paid-in-advance installments remain covered even when their old rows are
    // archived, otherwise the projection generates the same bill again.
    const seen=new Set(commitments.filter(c=>c.dueDate)
      .map(c=>identity(c)+'|'+c.dueDate));
    const forecasts=[];
    for(const latest of recurringCommitments(commitments)){
      if(!latest.dueDate)continue;
      const anchor=monthAnchor(latest.dueDate,latest.anchorDay);
      let next=nextDateByCadence(latest.dueDate,latest.cadence,anchor);
      for(let steps=0;next&&next<horizon&&steps<400;steps++){
        const key=identity(latest)+'|'+next;
        if(latest.recurrenceEnd&&next>latest.recurrenceEnd)break;
        if(next>=today&&!seen.has(key)){
          forecasts.push({
            name:latest.name,amount:Number(latest.amount||0),dueDate:next,
            cadence:latest.cadence,accountId:latest.accountId,
            active:true,estimated:!!latest.estimated,projected:true,
            sourceCommitmentId:latest.id,sourceDueDate:latest.dueDate
          });
          seen.add(key);
        }
        const following=nextDateByCadence(next,latest.cadence,anchor);
        if(!following||following<=next)break;
        next=following;
      }
    }
    // Only virtual future installments; the already recorded due date wins when present.
    for(const l of liabilities){
      if(l.completed||l.archived)continue;
      let due=l.nextDueDate||l.firstDueDate;
      const end=l.recurrenceEnd||l.finalDueDate||'';
      const anchor=due?monthAnchor(due,l.firstDueDate?parse(l.firstDueDate).getDate():l.anchorDay):null;
      for(let step=0;Number(l.monthly||0)>0&&!l.monthlyPhaseComplete&&due&&due<horizon&&step<240;step++){
        if(end&&due>end)break;
        const amount=liabilityAmountForMonth(l,monthKey(due)),key='loan:'+String(l.id)+'|'+due;
        // A modified due date must not create a second *virtual* installment
        // near a recorded one (even if the original one was paid early).
        const recordedNearby=commitments.some(c=>{
          const belongs=Number(c.liabilityId)===Number(l.id)||
            !!(l.scheduleKey&&c.liabilityKey===l.scheduleKey);
          if(!belongs||!c.dueDate||monthKey(c.dueDate)!==monthKey(due))return false;
          if(!c.paidDate&&(c.archived||c.active===false))return false;
          return Math.abs(Number(c.amount||0)-amount)<0.005&&
            Math.abs((parse(c.dueDate)-parse(due))/86400000)<=3;
        });
        if(due>=today&&amount>0&&!seen.has(key)&&!recordedNearby){
          forecasts.push({name:l.name,amount,dueDate:due,active:true,projected:true,estimated:false,cadence:'Mensile',
            accountId:l.accountId,liabilityId:l.id,liabilityKey:l.scheduleKey||'',sourceLiabilityId:l.id});
          seen.add(key);
        }
        const next=nextDateByCadence(due,'Mensile',anchor);
        if(!next||next<=due)break;
        due=next;
      }
      if(Number(l.finalPayment||0)>0&&l.finalPaymentDate&&l.finalPaymentDate>=today&&l.finalPaymentDate<horizon){
        const key='loan-final:'+String(l.id)+'|'+l.finalPaymentDate;
        const recordedFinal=commitments.some(c=>!c.archived&&c.dueDate===l.finalPaymentDate&&
          (Number(c.liabilityId)===Number(l.id)||(l.scheduleKey&&c.liabilityKey===l.scheduleKey))&&
          Math.abs(Number(c.amount||0)-Number(l.finalPayment||0))<0.005);
        if(!recordedFinal&&!seen.has(key)){
          forecasts.push({name:l.name+' · pagamento finale',amount:Number(l.finalPayment),dueDate:l.finalPaymentDate,
            cadence:'Una tantum',active:true,projected:true,estimated:!!l.finalPaymentDateEstimated,
            accountId:l.accountId,liabilityId:l.id,sourceLiabilityId:l.id,balloon:true,fundedByGoal:!!l.fundedByGoal});
          seen.add(key);
        }
      }
    }
    return [...actual,...forecasts].sort((a,b)=>String(a.dueDate).localeCompare(String(b.dueDate))||(a.projected?1:-1));
  }

  function liabilityStarted(l,now=new Date()){
    const current=monthKey(iso(now));
    if(l.firstDueDate)return current>=monthKey(l.firstDueDate);
    if(Number(l.completedInstallments||0)<=0&&l.nextDueDate&&monthKey(l.nextDueDate)>current)return false;
    return true;
  }

  function recurringStarted(c,now=new Date()){
    if(!c.firstDueDate)return true;
    return monthKey(iso(now))>=monthKey(c.firstDueDate);
  }

  function liabilityAmountForMonth(l,key){
    if(!l||l.completed||l.archived)return 0;
    const start=monthKey(l.firstDueDate||((Number(l.completedInstallments||0)<=0)?l.nextDueDate:'')||'');
    const end=monthKey(l.recurrenceEnd||l.finalDueDate||'');
    if(start&&key<start)return 0;
    if(end&&key>end)return 0;
    if(l.monthlyPhaseComplete)return 0;
    let amount=Number(l.baseMonthly??l.monthly??0);
    if(Array.isArray(l.rateChanges)){
      for(const change of [...l.rateChanges].sort((a,b)=>String(a.date).localeCompare(String(b.date)))){
        if(change.date&&monthKey(change.date)<=key)amount=Number(change.amount||0);
      }
    }
    return Math.max(0,amount);
  }

  function fixedBreakdown(liabilities=[],commitments=[],now=new Date()){
    const key=monthKey(iso(now));
    const liabilityItems=liabilities.filter(l=>!l.archived&&liabilityAmountForMonth(l,key)>0&&liabilityStarted(l,now))
      .map(l=>({kind:'liability',id:l.id,name:l.name,amount:liabilityAmountForMonth(l,key)}));
    const recurringItems=recurringCommitments(commitments)
      .filter(c=>recurringStarted(c,now)&&(!c.recurrenceEnd||monthKey(c.recurrenceEnd)>=key))
      .map(c=>({kind:'recurring',id:c.id,name:c.name,amount:monthlyEquivalent(c)}));
    const items=[...liabilityItems,...recurringItems];
    return{items,total:items.reduce((s,x)=>s+x.amount,0)};
  }

  function fixedMonthly(liabilities,commitments,now=new Date()){return fixedBreakdown(liabilities,commitments,now).total}

  function monthsUntil(date,now=new Date()){
    if(!date)return null;const b=parse(date);if(!b||Number.isNaN(b.getTime()))return null;
    let months=(b.getFullYear()-now.getFullYear())*12+(b.getMonth()-now.getMonth());
    if(b.getDate()>now.getDate())months+=1;
    return Math.max(1,months);
  }

  function goalStats(g,now=new Date()){
    const target=Number(g.target||0),current=Number(g.current||0),remaining=Math.max(0,target-current),pct=target?clamp(current/target*100,0,100):0;
    const months=monthsUntil(g.targetDate,now),monthly=months?remaining/months:null;
    return{target,current,remaining,pct,months,monthly};
  }

  function primaryGoal(goals,now=new Date()){
    const rank=v=>norm(v)==='alta'?0:norm(v)==='media'?1:2;
    return goals.filter(g=>!g.completed&&Number(g.target||0)>Number(g.current||0)).sort((a,b)=>rank(a.priority)-rank(b.priority)||String(a.targetDate||'9999').localeCompare(String(b.targetDate||'9999')))[0]||null;
  }

  // The label identifies the payday cycle: [10th, 10th of next month).
  function salaryCycleBounds(key,settings=[]){
    const match=/^(\d{4})-(\d{2})$/.exec(String(key||''));
    if(!match)throw Error('Mese del ciclo non valido.');
    const year=Number(match[1]),month=Number(match[2]);
    if(month<1||month>12)throw Error('Mese del ciclo non valido.');
    const day=clamp(Number(setting(settings,'salaryDay',setting(settings,'salaryLatestDay',10)))||10,1,28);
    return{start:iso(new Date(year,month-1,day,12)),end:iso(new Date(year,month,day,12)),day};
  }

  // One editable salary forecast. Older backups keep their original wedding table
  // as a read-only fallback until the first edit; no balance is changed.
  // Local-only shorthand interpreter: a suggestion, never a financial write.
  function parseQuickEntry(text,snapshot={}){
    const raw=String(text||'').trim(),s=norm(raw),notes=[];
    const result={amount:null,accountId:null,budgetId:null,category:'',title:raw,notes};
    if(!raw)return result;
    const matches=[...s.matchAll(/(?:€\s*(\d+(?:[.,]\d{1,2})?)|(\d+(?:[.,]\d{1,2})?)\s*(?:€|euro\b))/g)];
    let token=matches.length===1?(matches[0][1]||matches[0][2]):null;
    if(!matches.length){const numbers=[...s.matchAll(/\b\d+(?:[.,]\d{1,2})?\b/g)];if(numbers.length===1)token=numbers[0][0]}
    if(/\d[.,]\d{3}(?:\b|[.,])/.test(s)||/\d[.,]\d+[.,]\d+/.test(s))token=null;
    if(token&&Number(token.replace(',','.'))>0)result.amount=Number(token.replace(',','.'));
    else notes.push('Controlla l’importo: deve essere univoco.');
    const words=(v)=>norm(v).replace(/[^\p{L}\p{N}]+/gu,' ').trim();
    const hay=' '+words(s)+' ';
    const contains=v=>{const w=words(v);return w.length>=2&&hay.includes(' '+w+' ')};
    const accounts=(snapshot.accounts||[]).filter(a=>!a.archived&&!a.protected);
    const found=accounts.filter(a=>contains(a.name)||(isCashAccount(a)&&/\b(contanti|cash)\b/.test(s)));
    if(found.length===1)result.accountId=found[0].id;
    else if(found.length>1)notes.push('Sono stati indicati più portafogli.');
    else notes.push('Verifica il portafoglio selezionato.');
    const aliases=[{labels:['benzina','carburante','diesel','gasolio','rifornimento'],match:/benzina|carburante|auto|trasport/i},{labels:['supermercato','alimentari','spesa alimentare','generi alimentari'],match:/alimentari|supermercato|spesa/i},{labels:['sigarette','tabacco'],match:/tabacco|sigarette/i},{labels:['pizza','ristorante','aperitivo','uscita','cena'],match:/uscite|svago|ristor|tempo libero/i}];
    const budgets=(snapshot.budgets||[]).filter(b=>!b.archived&&budgetTarget(b)>0);
    const categories=(snapshot.settings||[]).find(x=>x.key==='customExpenseCategories')?.value||[];
    const alias=aliases.filter(a=>a.labels.some(contains));
    const bs=budgets.filter(b=>contains(b.name)||alias.some(a=>a.match.test(norm(b.name))));
    const cs=Array.isArray(categories)?categories.filter(contains):[];
    if(bs.length===1){result.budgetId=bs[0].id;result.category=bs[0].name}
    else if(!bs.length&&cs.length===1)result.category=cs[0];
    else if(bs.length>1||cs.length>1)notes.push('Scegli la categoria corretta.');
    let title=raw.replace(/(?:€\s*\d+(?:[.,]\d{1,2})?|\d+(?:[.,]\d{1,2})?\s*(?:€|euro\b))/gi,' ').replace(/^\s*(?:ho\s+)?(?:speso|pagato|ricevuto|incassato)\s*/i,'').replace(/\s+/g,' ').trim();
    if(token&&!matches.length)title=title.replace(token,'').trim();
    if(found.length===1){const name=found[0].name;const escaped=name.replace(/[.*+?^\x24{}()|[\]\\]/g,'\\$&');title=title.replace(new RegExp('\\b(?:in|con|su|da)\\s+'+escaped+'\\b','i'),'').trim()}
    title=title.replace(/^(?:di|per)\s+/i,'').replace(/\s+(?:di|per|in|con|su|da)$/i,'').trim();
    result.title=title?title[0].toUpperCase()+title.slice(1):'';
    return result;
  }

  function activityReminders(snapshot={},now=new Date()){
    const settings=snapshot.settings||[],today=iso(now),availability=accountAvailability(snapshot,now);
    const snoozes=setting(settings,'activitySnoozes',{})||{};
    const plus=n=>{const d=new Date(now);d.setDate(d.getDate()+n);return iso(d)};
    const result=[];
    const add=a=>{if(!(typeof snoozes[a.key]==='string'&&snoozes[a.key]>today))result.push(a)};
    const cycle=cycleStart(settings,now),late=setting(settings,'salaryDelayedTo','');
    const due=late&&late.slice(0,7)===cycle.slice(0,7)?late:cycle;
    const received=(snapshot.movements||[]).some(m=>m.type==='income'&&m.date>=cycle&&m.date<=today&&(m.salaryGuide===true||norm(m.category)==='stipendio'||/^(stipendio|cedolino|tredicesima|quattordicesima)\b/.test(norm(m.title))));
    if(!received&&today>=due&&projectedIncome(snapshot,cycle.slice(0,7))>0)add({key:'salary:'+cycle,kind:'salary',title:'Hai ricevuto lo stipendio?',detail:'Conferma l’accredito quando arriva.',date:due,priority:0});
    for(const x of availability.obligations){
      if(x.dueDate>plus(3)||x.projected)continue;
      const identity=x.wedding?'wedding:'+x.supplierId+':'+x.installmentId:'commitment:'+x.id;
      if(!x.wedding&&!x.id)continue;
      add({key:identity+':'+x.dueDate,kind:x.wedding?'wedding':'payment',title:x.name,detail:x.dueDate<today?'Scadenza da verificare':x.dueDate===today?'In scadenza oggi':'In scadenza a breve',date:x.dueDate,amount:x.amount,priority:x.dueDate<=today?1:2,id:x.id,supplierId:x.supplierId,installmentId:x.installmentId,estimated:!!x.estimated});
    }
    for(const c of snapshot.commitments||[]){
      if(c.archived||c.active===false||c.paidDate||!c.recurrenceEnd||c.recurrenceEnd<today||c.recurrenceEnd>plus(7)||c.liabilityId!=null||c.liabilityKey)continue;
      add({key:'end:'+c.id+':'+c.recurrenceEnd,kind:'end',id:c.id,title:'Termina '+c.name,detail:'Verifica l’ultima scadenza e l’eventuale rinnovo.',date:c.recurrenceEnd,priority:3});
    }
    return result.sort((a,b)=>a.priority-b.priority||a.date.localeCompare(b.date)||a.key.localeCompare(b.key));
  }

  function salaryForecastMap(snapshot={}){
    const legacy=snapshot.weddingProjects?.find(p=>p.id==='wedding-main')?.forecast?.incomes||{};
    const stored=setting(snapshot.settings||[],'salaryForecastByMonth',{});
    return {...legacy,...(stored&&typeof stored==='object'&&!Array.isArray(stored)?stored:{})};
  }
  function projectedIncome(snapshot,key){
    const plan=snapshot.useSalaryForecast===false?{}:salaryForecastMap(snapshot);
    const n=Number(plan[key]);
    return Object.prototype.hasOwnProperty.call(plan,key)&&Number.isFinite(n)&&n>=0?n:Number(setting(snapshot.settings||[],'salaryNet',0)||0);
  }

  function monthBreakdown(snapshot,key,now=new Date()){
    const {budgets=[],liabilities=[],commitments=[],settings=[],goals=[]}=snapshot;
    const date=parse(key+'-01')||now;
    const {start,end}=salaryCycleBounds(key,settings);
    const currentKey=monthKey(cycleStart(settings,now));
    const budgetItems=budgets.filter(b=>!b.archived&&budgetTarget(b)>0)
      .map(b=>({kind:'budget',id:b.id,name:b.name,
        amount:key===currentKey?budgetNeed(b,daysBetween(iso(now),end)):cycleNeed(b,daysBetween(start,end))}));
    const cushion=cushionPerWeek(settings,start);
    if(cushion)budgetItems.push({kind:'cushion',id:'cushion',name:'Svago e imprevisti',
      amount:Math.round(cushion*(key===currentKey?Math.ceil(Math.max(1,daysBetween(iso(now),end))/7):daysBetween(start,end)/7)*100)/100});
    const budgetTotal=budgetItems.reduce((s,x)=>s+x.amount,0);
    const scheduled=[...scheduledCommitments(commitments,parse(start),3,liabilities),...(snapshot.excludeWeddingObligations?[]:weddingObligations(snapshot.weddingProjects||[]))];
    const pending=scheduled.filter(x=>!x.archived&&x.active!==false&&!x.paidDate
      &&x.dueDate>start&&x.dueDate<=end);
    const toItem=x=>({id:x.id??x.sourceCommitmentId??x.liabilityId,name:x.name,
      amount:Number(x.amount||0),date:x.dueDate,accountId:x.accountId,
      projected:!!x.projected,estimated:!!x.estimated,
      liabilityId:x.liabilityId??x.sourceLiabilityId??null,liabilityKey:x.liabilityKey??null,
      sourceCommitmentId:x.sourceCommitmentId??null,
      fundedByGoal:!!x.fundedByGoal,balloon:!!x.balloon,
      kind:x.liabilityId||x.liabilityKey?'liability':(x.recurring===true||isRecurringCadence(x.cadence)?'recurring':'oneoff')});
    const classified=pending.map(toItem);
    const rateItems=classified.filter(x=>x.kind==='liability');
    const recurringItems=classified.filter(x=>x.kind==='recurring');
    const oneOffItems=classified.filter(x=>x.kind==='oneoff');
    const rateTotal=rateItems.filter(x=>!x.fundedByGoal).reduce((s,x)=>s+x.amount,0);
    const recurringTotal=recurringItems.reduce((s,x)=>s+x.amount,0);
    const oneOffTotal=oneOffItems.reduce((s,x)=>s+x.amount,0);
    // A bill due on payday is paid with the money already there, so it closes the
    // cycle that ends that day. The current cycle also carries every unpaid bill;
    // future cycles do not repeatedly reserve the same arrears.
    const currentCycle=cycleStart(settings,now);
    const overdueItems=key===monthKey(currentCycle)
      ?scheduled.filter(x=>!x.projected&&!x.archived&&x.active!==false&&!x.paidDate
        &&x.dueDate<=start).map(toItem)
      :[];
    const overdueTotal=overdueItems.filter(x=>!x.fundedByGoal).reduce((s,x)=>s+x.amount,0);
    const fixedTotal=rateTotal+recurringTotal+oneOffTotal+overdueTotal;
    const salaryNet=projectedIncome(snapshot,key);
    const plannedOutflow=budgetTotal+fixedTotal;
    const capacity=Math.round((salaryNet-plannedOutflow)*100)/100;
    const goal=primaryGoal(goals,date),goalNeed=goal?goalStats(goal,date).monthly:null;
    const excludedGoalTotal=rateItems.filter(x=>x.fundedByGoal).reduce((s,x)=>s+x.amount,0);
    return{month:key,date,cycleStart:start,cycleEnd:end,salaryNet,
      budgetItems,budgetTotal,rateItems,rateTotal,recurringItems,recurringTotal,
      oneOffItems,oneOffTotal,overdueItems,overdueTotal,excludedGoalTotal,
      fixedTotal,plannedOutflow,capacity,goal,goalNeed,
      gap:goalNeed?Math.max(0,goalNeed-capacity):0};
  }

  // Read-only explanation of all loans that are (or are not) in a payday cycle.
  // No liability is reactivated and no payment is created by this audit.
  function loanCycleAudit(snapshot,key,now=new Date()){
    const {liabilities=[],commitments=[],settings=[]}=snapshot;
    const breakdown=monthBreakdown(snapshot,key,now);
    const {start,end}=salaryCycleBounds(key,settings);
    const matches=(record,l)=>Number(record.liabilityId||record.sourceLiabilityId)===Number(l.id)
      ||!!(l.scheduleKey&&record.liabilityKey===l.scheduleKey);
    const current=new Date(now);
    return liabilities.map(l=>{
      const related=commitments.filter(c=>matches(c,l));
      const unpaid=breakdown.rateItems.filter(x=>matches(x,l));
      const overdue=breakdown.overdueItems.filter(x=>matches(x,l));
      const inCycle=related.filter(c=>c.dueDate>=start&&c.dueDate<end);
      const paid=inCycle.filter(c=>c.paidDate||c.active===false&&!c.archived);
      const next=l.nextDueDate||l.firstDueDate||'';
      const final=l.finalPaymentDate||'';
      const open=unpaid.length+overdue.length>0;
      let reason='Nessuna scadenza generata nel ciclo: controlla il piano';
      let code='missing';
      if(open){reason='Rata compresa nel ciclo';code='included'}
      else if(l.archived){reason='Finanziamento archiviato';code='archived'}
      else if(l.completed){reason='Finanziamento segnato come completato';code='completed'}
      else if(paid.length){reason='Scadenza del ciclo segnata come pagata o disattivata';code='paid'}
      else if(l.monthlyPhaseComplete||Number(l.monthly||0)<=0){
        reason=final&&final>=start&&final<end?'Pagamento finale da verificare':'Rate ordinarie disattivate';
        code='phase';
      }
      else if(!next){reason='Manca la data della prossima rata';code='no-date'}
      else if((l.recurrenceEnd||l.finalDueDate||'')&&(l.recurrenceEnd||l.finalDueDate)<start){
        reason='Fine rate registrata prima del ciclo';code='ended';
      }
      else if(next>=end){reason='Prossima rata dopo la fine del ciclo';code='later'}
      else if(next<start){reason='Scadenza precedente al ciclo; verificare il calendario';code='stale'}
      const suspected=(!open&&code!=='later'&&code!=='paid'&&code!=='ended')||
        (open&&Number(l.installmentsRemaining)===0&&l.installmentsRemaining!=null);
      return{id:l.id,name:l.name||'Finanziamento senza nome',code,reason,open,
        archived:!!l.archived,completed:!!l.completed,monthly:Number(l.monthly||0),
        nextDueDate:next,finalDueDate:l.recurrenceEnd||l.finalDueDate||'',
        finalPaymentDate:final,linkedCount:related.length,paidCount:paid.length,
        due:unpaid.map(x=>({date:x.date,amount:x.amount,projected:x.projected})),
        overdue:overdue.map(x=>({date:x.date,amount:x.amount})),
        suspected,hasPreviousHistory:related.length>0};
    }).sort((a,b)=>Number(b.open)-Number(a.open)||
      Number(b.suspected)-Number(a.suspected)||String(a.name).localeCompare(String(b.name),'it'));
  }

  // Cash is a manual wallet: its commitments reserve pooled liquidity, not bank debit coverage.
  const isCashAccount=a=>!!a&&(norm(a.kind)==='contanti'||norm(a.kind)==='cash'||norm(a.name)==='contanti');

  function commitmentAccountId(c,liabilities,primary){
    let accountId=c.accountId;
    if(!accountId&&(c.liabilityId||c.liabilityKey)){
      const l=liabilities.find(x=>Number(x.id)===Number(c.liabilityId)||(c.liabilityKey&&x.scheduleKey===c.liabilityKey));
      accountId=l?.accountId;
    }
    return Number(accountId||primary?.id||0)||0;
  }

  function accountFunding(activeDue,accounts,liabilities,primary){
    const dueByAccount=new Map();
    for(const c of activeDue){
      const accountId=commitmentAccountId(c,liabilities,primary),key=accountId||'unassigned';
      dueByAccount.set(key,(dueByAccount.get(key)||0)+Number(c.amount||0));
    }
    return [...dueByAccount.entries()].map(([key,due])=>{
      const account=key==='unassigned'?null:accounts.find(a=>Number(a.id)===Number(key));
      const balance=account&&!account.protected?Number(account.balance||0):0;
      return{accountId:account?.id??null,accountName:account?.name||'Conto da finanziare',due,balance,shortfall:isCashAccount(account)?0:Math.max(0,due-balance)};
    });
  }

  // A supplier installment remains in its original store; agenda entries are read-only.
  function weddingObligations(projects=[]){
    return projects.flatMap(p=>(p.suppliers||[]).filter(s=>!['gift','historical'].includes(s.status)).flatMap(s=>(s.installments||[]).flatMap(i=>{
      const amount=Math.round(Math.max(0,Number(i.plannedMy||0)-Number(i.paidByMe||0))*100)/100;
      if(i.historical||!amount)return [];
      const month=i.planningMonth||i.dueMonth;
      const date=i.due||(month&&/^\d{4}-\d{2}$/.test(month)?iso(new Date(Number(month.slice(0,4)),Number(month.slice(5,7)),0,12)):'');
      if(!date)return [];
      return [{name:s.name+' · '+i.label,amount,dueDate:date,estimated:!i.due||s.status==='estimate',active:true,manual:true,wedding:true,supplierId:s.id,installmentId:i.id,projectId:p.id,accountId:null}];
    })));
  }

  // Money earmarked for a goal that is still sitting in spendable wallets.
  // Transfers to a protected account are already excluded from the liquidity.
  function goalMoved(g,snapshot={}){
    if(g.movedAmount!=null)return Number(g.movedAmount)||0;
    const safe=new Set((snapshot.accounts||[]).filter(a=>a.protected).map(a=>Number(a.id)));
    return (snapshot.movements||[]).filter(m=>m.type==='transfer'&&safe.has(Number(m.toAccountId))
      &&(Number(m.goalId)===Number(g.id)||m.title===`Accantonamento ${g.name}`))
      .reduce((s,m)=>s+Number(m.amount||0),0);
  }
  function goalReserve(snapshot={}){
    const items=(snapshot.goals||[]).filter(g=>!g.archived&&!g.spentAt&&g.location!=='separate')
      .map(g=>({id:g.id,name:g.name,amount:Math.round(Math.max(0,Number(g.current||0)-goalMoved(g,snapshot))*100)/100}))
      .filter(x=>x.amount>0);
    return{items,total:Math.round(items.reduce((s,x)=>s+x.amount,0)*100)/100};
  }

  function accountAvailability(snapshot={},now=new Date()){
    const {accounts=[],budgets=[],commitments=[],liabilities=[],settings=[]}=snapshot;
    const moneyRound=n=>Math.round((Number(n)||0)*100)/100;
    const openAccounts=accounts.filter(a=>!a.archived);
    const usable=openAccounts.filter(a=>!a.protected);
    const primaryId=Number(setting(settings,'primaryAccountId',0));
    const bankAccounts=usable.filter(a=>!isCashAccount(a));
    const primary=bankAccounts.find(a=>Number(a.id)===primaryId)||bankAccounts[0]||usable.find(a=>Number(a.id)===primaryId)||usable[0]||null;
    // Wallets are interchangeable for budgeting; the primary account is only a payment default.
    const spending=primary;
    const budgetTotal=moneyRound(budgets.filter(b=>!b.archived)
      .reduce((s,b)=>s+budgetNeed(b,daysBetween(iso(now),salaryDate(settings,now))),0));
    const salary=salaryDate(settings,now),today=iso(now);
    const obligations=scheduledCommitments(commitments,now,6,liabilities)
      .filter(c=>c.active!==false&&!c.archived&&!c.paidDate&&c.dueDate&&c.dueDate<=salary
        &&!c.fundedByGoal);
    const linkedAccount=c=>{
      const linked=liabilities.find(l=>
        (c.liabilityId!=null&&Number(l.id)===Number(c.liabilityId))||
        (c.liabilityKey&&l.scheduleKey===c.liabilityKey));
      const requested=Number(c.accountId||linked?.accountId||0);
      const valid=usable.find(a=>Number(a.id)===requested);
      return{accountId:valid?.id??primary?.id??null,assumed:!valid};
    };
    const manualWedding=weddingObligations(snapshot.weddingProjects||[]).filter(c=>c.dueDate<=salary);
    const tagged=[...obligations.map(c=>({...c,...linkedAccount(c)})),...manualWedding];
    const rows=openAccounts.map(a=>{
      const dueItems=tagged.filter(c=>Number(c.accountId)===Number(a.id));
      const reservedDue=moneyRound(dueItems.reduce((s,c)=>s+Number(c.amount||0),0));
      const budgetReserved=0;
      const balance=moneyRound(a.balance);
      const free=a.protected?0:moneyRound(Math.max(0,balance-reservedDue-budgetReserved));
      const manual=isCashAccount(a);
      const shortfall=a.protected||manual?0:moneyRound(Math.max(0,reservedDue+budgetReserved-balance));
      return{id:a.id,name:a.name||'Conto',kind:a.kind,protected:!!a.protected,balance,
        reservedDue,budgetReserved,free,shortfall,dueItems,manual,
        availableForBudget:a.protected?0:Math.max(0,moneyRound(balance-reservedDue)),
        isPrimary:!!primary&&Number(a.id)===Number(primary.id),
        isSpending:!!spending&&Number(a.id)===Number(spending.id)};
    });
    const sum=key=>moneyRound(rows.reduce((s,x)=>s+Number(x[key]||0),0));
    const liquid=moneyRound(rows.filter(a=>!a.protected).reduce((s,a)=>s+a.balance,0));
    const totalReserved=moneyRound(tagged.reduce((s,c)=>s+Number(c.amount||0),0));
    const goals=goalReserve(snapshot);
    const margin=moneyRound(liquid-totalReserved-goals.total);
    const daysLeft=Math.max(1,daysBetween(today,salary));
    const spendable=Math.max(0,margin);
    // "Liberi": ciò che resta tolti anche la spesa delle prossime settimane e il cuscinetto.
    const needItems=budgets.filter(b=>!b.archived&&budgetTarget(b)>0).map(b=>({id:b.id,name:b.name,amount:budgetNeed(b,daysLeft),
      over:moneyRound(Math.max(0,Number(b.spent||0)-budgetTarget(b)))}));
    const cushion=moneyRound(cushionPerWeek(settings,cycleStart(settings,now))*Math.ceil(daysLeft/7));
    if(cushion)needItems.push({id:'cushion',name:'Svago e imprevisti',amount:cushion,over:0});
    const needTotal=moneyRound(needItems.reduce((s,x)=>s+x.amount,0)),free=moneyRound(margin-needTotal);
    return{needItems,needTotal,free,freePerDay:free>0?Math.floor(free/daysLeft*100)/100:0,today,salary,cycleStart:cycleStart(settings,now),
      primaryAccountId:primary?.id??null,spendingAccountId:spending?.id??null,
      primary:rows.find(x=>x.isPrimary)||null,
      spending:rows.find(x=>x.isSpending)||null,accounts:rows,
      obligations:tagged,obligationsCount:tagged.length,
      totalBalance:sum('balance'),totalReserved,goalReserved:goals.total,goalItems:goals.items,
      daysLeft,perDay:Math.floor(spendable/daysLeft*100)/100,manualWeddingReserved:moneyRound(manualWedding.reduce((s,c)=>s+c.amount,0)),
      totalBudget:budgetTotal,totalFree:spendable,liquid,margin,
      totalShortfall:sum('shortfall'),budgetsAssigned:false,
      accountAssignmentInferred:tagged.some(c=>c.assumed),
      spendingAccountInferred:false,
      spendingAvailable:spendable};
  }

  function calculate(snapshot={},now=new Date()){
    const {accounts=[],budgets=[],liabilities=[],commitments=[],goals=[],settings=[]}=snapshot;
    const available=accountAvailability(snapshot,now);
    const {today,salary}=available;
    const total=accounts.reduce((s,a)=>s+Number(a.balance||0),0);
    const protectedTotal=accounts.filter(a=>a.protected&&!a.archived)
      .reduce((s,a)=>s+Number(a.balance||0),0);
    const ordinary=available.accounts.filter(a=>!a.protected).reduce((s,a)=>s+a.balance,0);
    const activeDue=available.obligations,due=available.totalReserved;
    const overallShortfall=Math.max(0,due-ordinary);
    const accountCoverage=available.accounts.filter(a=>!a.protected).map(a=>({
      accountId:a.id,accountName:a.name,due:a.reservedDue,balance:a.balance,
      shortfall:a.shortfall
    }));
    const fundingShortfall=accountCoverage.reduce((s,a)=>s+a.shortfall,0);
    const primaryAccount=accounts.find(a=>Number(a.id)===Number(available.primaryAccountId));
    const primaryDue=available.primary?.reservedDue||0;
    const primaryShortfall=available.primary?.shortfall||0;
    const blockingShortfall=Math.max(overallShortfall,fundingShortfall);
    const budgetRemaining=available.totalBudget;
    const afterDue=Math.max(0,ordinary-due);
    const spendable=available.spendingAvailable;
    const days=Math.max(1,daysBetween(today,salary)+1);
    const salaryNet=Number(setting(settings,'salaryNet',0)||0);
    const monthlyBudget=budgets.filter(b=>!b.archived)
      .reduce((s,b)=>s+budgetTarget(b),0);
    const fixedData=fixedBreakdown(liabilities,commitments,now),fixed=fixedData.total;
    const rateTotal=fixedData.items.filter(x=>x.kind==='liability').reduce((s,x)=>s+x.amount,0);
    const recurringTotal=fixedData.items.filter(x=>x.kind==='recurring').reduce((s,x)=>s+x.amount,0);
    const goalCapacity=Math.max(0,salaryNet-monthlyBudget-fixed);
    const goal=primaryGoal(goals,now),goalNeed=goal?goalStats(goal,now).monthly:null;
    return{today,salary,total,protectedTotal,ordinary,activeDue,due,overallShortfall,
      accountCoverage,fundingShortfall,primaryShortfall,primaryReserveShortfall:primaryShortfall,
      blockingShortfall,primary:primaryAccount||null,primaryDue,budgetRemaining,afterDue,
      unbankedSavingsReserve:available.goalReserved,spendable,days,daily:spendable/days,
      salaryNet,monthlyBudget,fixed,rateTotal,recurringTotal,
      fixedItems:fixedData.items,goalCapacity,goal,goalNeed,
      goalGap:goalNeed?Math.max(0,goalNeed-goalCapacity):0,
      availability:available};
  }

  function monthSequence(now=new Date(),count=6){const out=[];for(let i=0;i<count;i++){const d=new Date(now.getFullYear(),now.getMonth()+i,1,12);out.push({key:iso(d).slice(0,7),date:d})}return out}
  function projection(snapshot,months=6,now=new Date()){
    return monthSequence(now,months).map(({key,date})=>{
      const b=monthBreakdown(snapshot,key,now);
      return{month:key,date,cycleStart:b.cycleStart,cycleEnd:b.cycleEnd,fixed:b.fixedTotal,rateTotal:b.rateTotal,recurringTotal:b.recurringTotal,oneOffTotal:b.oneOffTotal,overdueTotal:b.overdueTotal,monthlyBudget:b.budgetTotal,plannedOutflow:b.plannedOutflow,salaryNet:b.salaryNet,capacity:b.capacity,goalNeed:b.goalNeed,gap:b.gap,budgetItems:b.budgetItems,rateItems:b.rateItems,recurringItems:b.recurringItems,oneOffItems:b.oneOffItems,overdueItems:b.overdueItems};
    });
  }

  // The intended day of month survives short months (31 -> 28 Feb -> 31 Mar).
  // It applies only while the date is clamped at month end: a user-moved date wins.
  function monthAnchor(date,anchorDay){
    const d=parse(date);if(!d)return null;
    const day=d.getDate(),last=new Date(d.getFullYear(),d.getMonth()+1,0).getDate(),a=Number(anchorDay)||0;
    return day===last&&a>day?Math.min(31,a):day;
  }

  function nextDateByCadence(date,cadence,anchorDay){
    if(!date)return null;const d=parse(date),c=norm(cadence);if(!d)return null;
    const days=recurrenceDays(c);
    if(days)d.setDate(d.getDate()+days);
    else if(c.includes('mensil')||c.includes('ogni mese')){
      const day=monthAnchor(date,anchorDay);d.setDate(1);d.setMonth(d.getMonth()+1);
      const max=new Date(d.getFullYear(),d.getMonth()+1,0).getDate();d.setDate(Math.min(day,max));
    }else return null;
    return iso(d);
  }

  async function syncBudgetCycle(db,snapshot,now=new Date()){
    const {budgets=[],settings=[]}=snapshot,current=cycleStart(settings,now),stored=String(setting(settings,'activeBudgetCycle','')||'');
    if(!stored){await db.put('settings',{key:'activeBudgetCycle',value:current});return{changed:false,initialized:true,current}}
    if(stored===current)return{changed:false,current};
    const history=Array.isArray(setting(settings,'budgetCycleHistory',[]))?setting(settings,'budgetCycleHistory',[]):[],model=calculate(snapshot,now);
    history.unshift({cycle:stored,closedAt:iso(now),salary:model.salaryNet,budgetTarget:model.monthlyBudget,budgetSpent:budgets.reduce((s,b)=>s+Number(b.spent||0),0),fixed:model.fixed,goalCapacity:model.goalCapacity,budgets:budgets.map(b=>({id:b.id,name:b.name,target:budgetTarget(b),spent:Number(b.spent||0)}))});
    await db.put('settings',{key:'budgetCycleHistory',value:history.slice(0,12)});for(const b of budgets)await db.put('budgets',{...b,spent:0});await db.put('settings',{key:'activeBudgetCycle',value:current});return{changed:true,previous:stored,current};
  }

  async function repairSchedules(db,snapshot,now=new Date()){
    const {liabilities=[],commitments=[]}=snapshot;let changed=false;
    for(const original of liabilities.filter(x=>!x.archived)){
      const l={...original},linked=commitments.filter(c=>Number(c.liabilityId)===Number(l.id)||(l.scheduleKey&&c.liabilityKey===l.scheduleKey)),noBalloon=!Number(l.finalPayment||0),finishedByCount=l.installmentsRemaining!=null&&Number(l.installmentsRemaining)<=0,finishedByResidual=l.remaining!=null&&Number(l.remaining)<=0;
      // Never auto-complete a loan while its next due date or an unpaid installment exists.
      // A stale zero residual/count alone is not proof that the final bill was paid.
      const openCommitment=linked.some(c=>!c.archived&&c.active!==false&&!c.paidDate);
      if(!l.completed&&noBalloon&&(finishedByCount||finishedByResidual)&&!l.nextDueDate&&!openCommitment){l.completed=true;l.monthly=0;await db.put('liabilities',l);changed=true}
      if(l.completed){for(const c of linked.filter(c=>c.active!==false)){await db.put('commitments',{...c,active:false,note:[c.note,'Piano completato'].filter(Boolean).join(' · ')});changed=true}continue}
      if(l.recurrenceEnd&&l.nextDueDate&&String(l.nextDueDate)>String(l.recurrenceEnd)&&Number(l.finalPayment||0)>0){l.regularMonthly=l.regularMonthly??l.monthly;l.monthly=0;l.monthlyPhaseComplete=true;l.nextDueDate=l.finalPaymentDate||'';await db.put('liabilities',l);changed=true}
      const cutoff=l.recurrenceEnd||l.finalDueDate||'';
      for(const c of linked.filter(c=>c.active!==false&&c.dueDate)){const isFinal=Number(l.finalPayment||0)>0&&l.finalPaymentDate&&String(c.dueDate)===String(l.finalPaymentDate)&&Number(c.amount||0)===Number(l.finalPayment||0);if(cutoff&&String(c.dueDate)>String(cutoff)&&!isFinal){await db.put('commitments',{...c,active:false});changed=true}}
      if(Number(l.finalPayment||0)>0&&l.monthlyPhaseComplete&&l.finalPaymentDate){const exists=linked.some(c=>c.active!==false&&String(c.dueDate)===String(l.finalPaymentDate)&&Number(c.amount||0)===Number(l.finalPayment||0));if(!exists){await db.add('commitments',{name:l.name||'Pagamento finale',amount:Number(l.finalPayment),dueDate:l.finalPaymentDate,cadence:'Una tantum',estimated:false,active:true,recurring:false,generated:true,liabilityId:l.id,liabilityKey:l.scheduleKey||'',note:'Pagamento finale collegato al finanziamento'});changed=true}}
      else if(!l.monthlyPhaseComplete&&Number(l.monthly||0)>0&&l.nextDueDate){
        const beyond=cutoff&&String(l.nextDueDate)>String(cutoff);
        const expected=liabilityAmountForMonth(l,monthKey(l.nextDueDate));
        // A one-day edit of the due date must not create a second installment.
        // Existing unpaid or paid installments with the same monthly amount,
        // within 3 days, represent the same installment until manually corrected.
        const exists=linked.some(c=>{
          if(!c.dueDate||(!c.paidDate&&(c.archived||c.active===false)))return false;
          if(monthKey(c.dueDate)!==monthKey(l.nextDueDate))return false;
          if(Math.abs(Number(c.amount||0)-expected)>0.005)return false;
          const days=Math.abs((parse(c.dueDate)-parse(l.nextDueDate))/86400000);
          return days<=3;
        });
        if(!beyond&&!exists&&expected>0){
          await db.add('commitments',{name:l.name,amount:expected,dueDate:l.nextDueDate,
            cadence:'Mensile',estimated:false,active:true,recurring:true,generated:true,
            accountId:l.accountId||null,liabilityId:l.id,liabilityKey:l.scheduleKey||'',
            note:'Scadenza collegata al piano rate'});
          changed=true;
        }
      }
    }
    const groups=new Map();for(const c of commitments){if(c.archived||c.liabilityId||c.liabilityKey)continue;const cadence=norm(c.cadence);if(!(c.recurring===true||isRecurringCadence(cadence)))continue;const key=norm(c.name);if(!key)continue;const old=groups.get(key);if(!old||String(c.dueDate||'')>String(old.dueDate||''))groups.set(key,c)}
    const today=iso(now);for(const latest of groups.values()){if(latest.active!==false||latest.recurrenceStopped)continue;const anchor=monthAnchor(latest.dueDate,latest.anchorDay);let next=nextDateByCadence(latest.dueDate,latest.cadence,anchor);if(!next)continue;while(next<today)next=nextDateByCadence(next,latest.cadence,anchor);if(latest.recurrenceEnd&&next>latest.recurrenceEnd)continue;if(commitments.some(c=>c.active!==false&&norm(c.name)===norm(latest.name)&&c.dueDate===next))continue;const copy={...latest};delete copy.id;delete copy.paidDate;delete copy.paidAmount;copy.dueDate=next;copy.anchorDay=anchor;copy.active=true;copy.generated=true;copy.recurring=true;copy.estimated=!!(latest.variableAmount||latest.estimated);await db.add('commitments',copy);changed=true}
    return{changed};
  }

  return{norm,iso,parse,monthAnchor,goalMoved,goalReserve,isCashAccount,weddingObligations,parseQuickEntry,activityReminders,salaryForecastMap,projectedIncome,calculate,accountAvailability,scheduledCommitments,loanCycleAudit,liabilityAmountForMonth,salaryDate,cycleStart,salaryCycleBounds,budgetTarget,budgetNeed,budgetCeiling,monthlyEquivalent,fixedMonthly,fixedBreakdown,monthBreakdown,goalStats,primaryGoal,projection,nextDateByCadence,syncBudgetCycle,repairSchedules};
})();
if(typeof module!=='undefined'&&module.exports)module.exports=FinanceEngine;
