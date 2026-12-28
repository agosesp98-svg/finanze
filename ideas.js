/* Finanze — "me lo posso permettere?", riepilogo del mese, spese ricorrenti,
   soldi da riavere e importi nascosti. */
(()=>{
  const norm=s=>String(s||'').trim().toLocaleLowerCase('it-IT');
  const cents=n=>Math.round((Number(n)+Number.EPSILON)*100)/100;
  const stamp=day=>Date.parse(day+'T12:00:00Z');
  const shift=(day,n)=>new Date(stamp(day)+n*86400000).toISOString().slice(0,10);
  const monthBefore=key=>{const [y,m]=key.split('-').map(Number);return m===1?(y-1)+'-12':y+'-'+String(m-1).padStart(2,'0')};
  const lastDay=key=>{const [y,m]=key.split('-').map(Number);return new Date(Date.UTC(y,m,0)).getUTCDate()};
  const nextMonth=(day,anchor)=>{const [y,m]=day.split('-').map(Number),key=m===12?(y+1)+'-01':y+'-'+String(m+1).padStart(2,'0');return key+'-'+String(Math.min(anchor,lastDay(key))).padStart(2,'0')};

  /* Che cosa resta dopo una spesa ipotetica, ed eventualmente con uno stipendio diverso. Non salva nulla. */
  function afford(engine,state,amount,{salaryOn='',salaryNet=null,budgetId=null}={},now=new Date()){
    let view=state;
    if(salaryOn){
      const rest=state.settings.filter(x=>x.key!=='nextSalaryDate'&&x.key!=='salaryDelayedTo');
      view={...state,settings:[...rest,{key:'nextSalaryDate',value:salaryOn},{key:'salaryDelayedTo',value:salaryOn}]};
    }
    const a=engine.accountAvailability(view,now);
    const left=cents(a.margin-amount),days=Math.max(1,a.daysLeft);
    let cash=cents(a.liquid-a.goalReserved-amount);
    const uncovered=[];
    for(const x of [...a.obligations].sort((p,q)=>String(p.dueDate).localeCompare(String(q.dueDate)))){
      cash=cents(cash-Number(x.amount||0));
      if(cash<0)uncovered.push({name:x.name,amount:Number(x.amount||0),date:x.dueDate});
    }
    const lines=state.budgets.filter(b=>!b.archived&&engine.budgetTarget(b)>0)
      .map(b=>({id:b.id,name:b.name,rest:cents(Math.max(0,engine.budgetTarget(b)-Number(b.spent||0))),over:cents(Math.max(0,Number(b.spent||0)-engine.budgetTarget(b)))}));
    const budgets=cents(lines.reduce((s,b)=>s+b.rest,0));
    // Se la spesa rientra in un budget, quella parte è già messa da parte: non va contata due volte.
    const covered=Math.min(amount,lines.find(b=>String(b.id)===String(budgetId))?.rest||0);
    const free=cents(left-(budgets-covered));
    const cycle=engine.monthBreakdown(view,a.salary.slice(0,7),now);
    const income=salaryNet==null?cycle.salaryNet:salaryNet;
    return{left,days,perDay:left>0?Math.floor(left/days*100)/100:0,before:cents(a.margin),salary:a.salary,
      uncovered,budgets,lines,covered,free,liquid:cents(a.liquid),reserved:cents(a.totalReserved),goals:cents(a.goalReserved),income,nextFree:cents(income-cycle.plannedOutflow),nextOutflow:cents(cycle.plannedOutflow)};
  }

  /* Uscite di un mese per voce, confrontate con il mese prima (stessi giorni se il mese è in corso). */
  function recap(movements,month,today){
    const previous=monthBefore(month),until=month===today.slice(0,7)?Number(today.slice(8)):31;
    const rows=new Map();let total=0,before=0,count=0,earlier=0;
    for(const m of movements){
      if(m.type!=='expense'||!m.date)continue;
      const key=m.date.slice(0,7);
      if(key!==month&&key!==previous||Number(m.date.slice(8))>until)continue;
      const category=norm(m.category)==='da classificare'?'':m.category;
      const name=String(category||m.title||'Da classificare').trim();
      const row=rows.get(norm(name))||{name,now:0,before:0};
      const value=Number(m.amount||0);
      if(key===month){row.now=cents(row.now+value);total=cents(total+value);count++}
      else{row.before=cents(row.before+value);before=cents(before+value);earlier++}
      rows.set(norm(name),row);
    }
    const list=[...rows.values()];
    return{month,previous,partial:until<31,until,total,before,count,hasBefore:earlier>0,
      rows:list.filter(x=>x.now>0).sort((a,b)=>b.now-a.now),
      grown:list.filter(x=>x.now>x.before).sort((a,b)=>(b.now-b.before)-(a.now-a.before)).slice(0,3)};
  }

  /* Spese con lo stesso nome che tornano circa ogni mese, con importo simile, e non sono già in Piano. */
  function subscriptions(movements,commitments,today,ignored=[]){
    const planned=new Set(commitments.map(c=>norm(c.name))),groups=new Map(),found=[];
    for(const m of movements){
      const key=norm(m.title);
      if(m.type!=='expense'||!key||key==='spesa'||m.commitmentId!=null||m.liabilityId!=null||m.weddingProjectId||planned.has(key)||ignored.includes(key))continue;
      if(!groups.has(key))groups.set(key,[]);
      groups.get(key).push(m);
    }
    for(const [key,list] of groups){
      list.sort((a,b)=>String(a.date).localeCompare(b.date));
      const chain=[list.at(-1)];
      for(let i=list.length-2;i>=0;i--){
        const gap=(stamp(chain[0].date)-stamp(list[i].date))/86400000;
        if(gap<25)continue;
        if(gap>36||Math.abs(list[i].amount-chain[0].amount)>chain[0].amount*.15)break;
        chain.unshift(list[i]);
      }
      const last=chain.at(-1);
      // Due volte nello stesso mese o frequenze più fitte sono abitudini, non abbonamenti.
      if(chain.length<2||list.filter(m=>m.date>=chain[0].date).length>chain.length+(chain.length>2?1:0)||chain.length===2&&cents(chain[0].amount)!==cents(chain[1].amount)||(stamp(today)-stamp(last.date))/86400000>40)continue;
      const anchor=Number(last.date.slice(8));
      let due=nextMonth(last.date,anchor);while(due<today)due=nextMonth(due,anchor);
      found.push({key,name:last.title,amount:cents(last.amount),yearly:cents(last.amount*12),times:chain.length,due,anchor,accountId:last.accountId});
    }
    return found.sort((a,b)=>b.yearly-a.yearly);
  }

  if(typeof module!=='undefined'){module.exports={afford,recap,subscriptions};return}

  const $=(s,r=document)=>r.querySelector(s),$$=(s,r=document)=>[...r.querySelectorAll(s)];
  const euro=new Intl.NumberFormat('it-IT',{style:'currency',currency:'EUR',useGrouping:'always'}),money=n=>euro.format(Number(n)||0);
  const dayFmt=new Intl.DateTimeFormat('it-IT',{day:'numeric',month:'long'}),when=d=>dayFmt.format(FinanceEngine.parse(d));
  const monthFmt=new Intl.DateTimeFormat('it-IT',{month:'long',year:'numeric'}),monthName=k=>monthFmt.format(FinanceEngine.parse(k+'-01'));
  const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const today=()=>FinanceEngine.iso(new Date());
  const data=()=>FinanceApp.state();
  const setting=key=>data().settings.find(x=>x.key===key)?.value;
  const changed=()=>document.dispatchEvent(new Event('finanze:finance-changed'));
  const accounts=()=>data().accounts.filter(a=>!a.archived&&!a.protected);
  const accountSelect=id=>'<select id="'+id+'">'+accounts().map(a=>'<option value="'+a.id+'">'+esc(a.name)+'</option>').join('')+'</select>';
  const line=(title,detail,value,cls='')=>'<div class="idea-row"><span><b>'+esc(title)+'</b>'+(detail?'<small>'+esc(detail)+'</small>':'')+'</span><strong class="'+cls+'">'+value+'</strong></div>';

  /* ---------- Me lo posso permettere? ---------- */
  function openAfford(){
    const salary=FinanceEngine.accountAvailability(data()).salary;
    FinanceApp.openSheet('Me lo posso permettere?','<form id="affordForm" class="form">'+
      '<div class="field"><label for="afAmount">Quanto costa (€)</label><input id="afAmount" type="number" inputmode="decimal" min="0" step="0.01" placeholder="0,00"></div>'+
      '<div class="field"><label for="afBudget">È una spesa di</label><select id="afBudget"><option value="">Altro, fuori dai budget</option>'+
      data().budgets.filter(b=>!b.archived&&FinanceEngine.budgetTarget(b)>0).map(b=>'<option value="'+b.id+'">'+esc(b.name)+'</option>').join('')+'</select></div>'+
      '<details class="more-fields"><summary>Prova uno stipendio diverso o in ritardo</summary>'+
      '<div class="field"><label for="afDate">Arriva il</label><input id="afDate" type="date" min="'+salary+'" value="'+salary+'"></div>'+
      '<div class="field"><label for="afSalary">Di quanto (€)</label><input id="afSalary" type="number" inputmode="decimal" min="0" step="0.01" placeholder="Quello previsto"></div></details>'+
      '<div id="afResult" class="idea-result" aria-live="polite"></div>'+
      '<p class="helper">È solo una prova: non viene salvato nulla.</p></form>');
    const form=$('#affordForm'),out=$('#afResult');
    const paint=()=>{
      const amount=Math.max(0,Number($('#afAmount').value)||0),date=$('#afDate').value,net=$('#afSalary').value;
      const r=afford(FinanceEngine,data(),amount,{salaryOn:date>salary?date:'',salaryNet:net===''?null:Math.max(0,Number(net)),budgetId:$('#afBudget').value||null});
      const state=r.left<0?'no':r.free<0?'warn':'yes';
      const title=state==='no'?(amount?'No, ':'')+'mancano '+money(-r.left)+' per le scadenze'
        :state==='warn'?(amount?'Solo togliendo ':'I budget superano di ')+money(-r.free)+(amount?' ai budget':' quello che ti resta')
        :(amount?'Sì, ti restano ':'Liberi oggi ')+money(r.free);
      let html='<div class="idea-verdict '+state+'"><b>'+title+'</b><span>'+
        (state==='no'?'Prima dello stipendio del ':state==='warn'?'Le scadenze sono coperte, i budget no, fino al ':'Scadenze e budget coperti fino al ')+when(r.salary)+'</span></div>';
      const minus=n=>'− '+money(n);
      html+='<h3>Il conto</h3>'+line('Nei portafogli','',money(r.liquid))+line('Scadenze da pagare','',minus(r.reserved))+
        (r.goals?line('Messi da parte per obiettivi','',minus(r.goals)):'')+
        r.lines.map(b=>line('Budget '+b.name,b.over?'Già superato di '+money(b.over):'Ancora da spendere',minus(b.rest))).join('')+
        (amount?line('Questa spesa',r.covered?money(r.covered)+' sono già nel budget':'',minus(cents(amount-r.covered))):'')+
        line(r.free<0?'Mancano':'Restano liberi','',money(Math.abs(r.free)),r.free<0?'negative':'');
      if(r.uncovered.length)html+='<h3>Scadenze scoperte</h3>'+r.uncovered.slice(0,4).map(x=>line(x.name,when(x.date),money(x.amount),'negative')).join('');
      html+=line(r.nextFree<0?'Con lo stipendio dopo mancano':'Dallo stipendio dopo avanzano',money(r.income)+' meno '+money(r.nextOutflow)+' tra budget e scadenze',money(Math.abs(r.nextFree)),r.nextFree<0?'negative':'');
      out.innerHTML=html;
    };
    form.addEventListener('input',paint);form.onsubmit=e=>e.preventDefault();paint();
  }

  /* ---------- Riepilogo del mese ---------- */
  function openRecap(){
    const months=[...new Set(data().movements.filter(m=>m.type==='expense'&&m.date).map(m=>m.date.slice(0,7)))].sort().reverse();
    if(!months.length){FinanceApp.toast('Non ci sono ancora spese da riassumere');return}
    FinanceApp.openSheet('Riepilogo del mese','<div class="form"><div class="field"><label for="rcMonth">Mese</label><select id="rcMonth">'+
      months.map(k=>'<option value="'+k+'">'+esc(monthName(k))+'</option>').join('')+'</select></div><div id="rcResult" class="idea-result" aria-live="polite"></div></div>');
    const paint=()=>{
      const r=recap(data().movements,$('#rcMonth').value,today()),diff=cents(r.total-r.before),top=r.rows[0]?.now||1;
      const versus=(r.partial?'nei primi '+r.until+' giorni di ':'in ')+monthName(r.previous);
      let html='<div class="idea-verdict"><b>'+money(r.total)+' spesi</b><span>'+(!r.hasBefore?'Non ci sono spese '+versus+' da confrontare':diff===0?'Come '+versus:money(Math.abs(diff))+(diff>0?' in più che ':' in meno che ')+versus)+'</span></div>';
      if(r.hasBefore&&r.grown.length)html+='<h3>Cresciute di più</h3>'+r.grown.map(x=>line(x.name,x.before?'Prima '+money(x.before):'Prima niente','+ '+money(x.now-x.before))).join('');
      html+='<h3>Dove sono finiti</h3>'+r.rows.slice(0,8).map(x=>'<div class="idea-bar">'+line(x.name,'',money(x.now))+'<i><em style="width:'+Math.max(3,x.now/top*100)+'%"></em></i></div>').join('');
      const rest=r.rows.slice(8).reduce((s,x)=>s+x.now,0);
      if(rest)html+=line('Tutto il resto','',money(rest));
      $('#rcResult').innerHTML=html;
    };
    $('#rcMonth').onchange=paint;paint();
  }

  /* ---------- Abbonamenti e spese ricorrenti ---------- */
  function openSubscriptions(){
    const s=data(),ignored=setting('ignoredSubscriptions')||[];
    const planned=FinanceEngine.scheduledCommitments(s.commitments,new Date(),2,[]);
    const known=new Map();
    for(const c of planned){const monthly=FinanceEngine.monthlyEquivalent(c);if(monthly&&!known.has(norm(c.name)))known.set(norm(c.name),{name:c.name,cadence:c.cadence,amount:c.amount,yearly:cents(monthly*12)})}
    const list=[...known.values()].sort((a,b)=>b.yearly-a.yearly);
    const found=subscriptions(s.movements,s.commitments,today(),ignored);
    const total=cents([...list,...found].reduce((t,x)=>t+x.yearly,0));
    FinanceApp.openSheet('Spese ricorrenti','<div class="form"><div class="idea-result">'+
      '<div class="idea-verdict"><b>'+money(total)+' in un anno</b><span>'+money(total/12)+' al mese in media</span></div>'+
      (found.length?'<h3>Notate nei movimenti</h3>'+found.map((x,i)=>'<div class="idea-item">'+line(x.name,x.times+' mesi di fila, '+money(x.amount)+' al mese',money(x.yearly)+' l’anno')+
        '<div class="activity-actions"><button type="button" class="secondary-button" data-sub-add="'+i+'">Metti in Piano</button><button type="button" class="secondary-button" data-sub-no="'+i+'">Non è fissa</button></div></div>').join('')
        :'<p class="helper">Nessuna nuova spesa ricorrente: compaiono qui quando una spesa con lo stesso nome torna per due mesi.</p>')+
      (list.length?'<h3>Già in Piano</h3>'+list.map(x=>line(x.name,x.cadence+', '+money(x.amount),money(x.yearly)+' l’anno')).join(''):'')+
      '</div></div>');
    $$('#sheetBody [data-sub-add]').forEach(b=>b.onclick=async()=>{
      b.disabled=true;const x=found[Number(b.dataset.subAdd)];
      const account=accounts().find(a=>a.id===x.accountId)||accounts()[0];
      await FinanceDB.add('commitments',{name:x.name,amount:x.amount,dueDate:x.due,cadence:'Mensile',accountId:account?.id??null,anchorDay:x.anchor,active:true,recurring:true,estimated:false});
      FinanceApp.closeSheet();changed();FinanceApp.toast(x.name+' messa in Piano dal '+when(x.due));
    });
    $$('#sheetBody [data-sub-no]').forEach(b=>b.onclick=async()=>{
      b.disabled=true;
      await FinanceDB.put('settings',{key:'ignoredSubscriptions',value:[...ignored,found[Number(b.dataset.subNo)].key]});
      b.closest('.idea-item').remove();changed();
    });
  }

  /* ---------- Soldi da riavere ---------- */
  const credits=()=>setting('credits')||[];
  const openCredits=()=>credits().filter(c=>cents(c.amount-c.returned)>0);
  function openCreditsSheet(){
    const list=openCredits(),closed=credits().filter(c=>!list.includes(c)).slice(-5).reverse();
    const total=cents(list.reduce((s,c)=>s+c.amount-c.returned,0));
    FinanceApp.openSheet('Soldi da riavere','<div class="form">'+
      (list.length?'<div class="idea-result"><div class="idea-verdict"><b>'+money(total)+' da riavere</b></div>'+list.map(c=>'<div class="idea-item" data-credit="'+c.id+'">'+
        line(c.who,[c.what,when(c.date),c.returned?'rientrati '+money(c.returned):''].filter(Boolean).join(', '),money(c.amount-c.returned))+
        '<div class="align-extra"><input type="number" inputmode="decimal" min="0.01" step="0.01" value="'+cents(c.amount-c.returned).toFixed(2)+'" aria-label="Quanto è rientrato da '+esc(c.who)+'">'+accountSelect('crTo'+c.id).replace('<select','<select aria-label="Su quale conto"')+'</div>'+
        '<div class="activity-actions"><button type="button" class="secondary-button" data-credit-back>Rientrati</button><button type="button" class="secondary-button" data-credit-delete>Elimina</button></div></div>').join('')+'</div>':'<p class="helper">Segna qui ciò che hai prestato o anticipato: non conta come spesa e quando rientra non conta come entrata.</p>')+
      '<form id="creditForm" class="form"><h3>Nuovo</h3><div class="field"><label for="crWho">Chi te li deve</label><input id="crWho" autocomplete="off" required></div>'+
      '<div class="field"><label for="crAmount">Importo (€)</label><input id="crAmount" type="number" inputmode="decimal" min="0.01" step="0.01" required></div>'+
      '<div class="field"><label for="crWhat">Per cosa (facoltativo)</label><input id="crWhat" autocomplete="off"></div>'+
      '<div class="field"><label for="crFrom">Usciti da</label>'+accountSelect('crFrom')+'</div>'+
      '<label class="check-row"><input type="checkbox" id="crDone"><span>Il saldo è già aggiornato</span></label>'+
      '<button class="primary-button" type="submit">Segna</button></form>'+
      (closed.length?'<div class="idea-result"><h3>Chiusi</h3>'+closed.map(c=>line(c.who,c.what,money(c.amount))).join('')+'</div>':'')+
      '<p id="crError" class="inline-error" role="alert"></p></div>');
    const body=$('#sheetBody'),error=$('#crError');
    const run=async(button,task,message)=>{
      button.disabled=true;error.textContent='';
      try{await task();FinanceApp.closeSheet();changed();FinanceApp.toast(message)}
      catch(err){error.textContent=err.message||'Salvataggio non riuscito.';error.scrollIntoView({block:'nearest'});button.disabled=false}
    };
    $('#creditForm').onsubmit=e=>{e.preventDefault();run($('#creditForm .primary-button'),()=>FinanceDB.addCredit({who:$('#crWho').value,what:$('#crWhat').value,amount:Number($('#crAmount').value),accountId:Number($('#crFrom').value),date:today(),alreadyOut:$('#crDone').checked}),'Segnato tra i soldi da riavere')};
    $$('[data-credit]',body).forEach(item=>{
      const id=item.dataset.credit;
      $('[data-credit-back]',item).onclick=e=>run(e.target,()=>FinanceDB.returnCredit(id,Number($('input',item).value),Number($('select',item).value),today()),'Rientro registrato');
      $('[data-credit-delete]',item).onclick=e=>{if(confirm('Eliminare questa voce? I saldi tornano come prima di segnarla.'))run(e.target,()=>FinanceDB.removeCredit(id),'Voce eliminata')};
    });
  }

  /* ---------- Importi nascosti ---------- */
  const EYE='<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M2 12s3.5-6.500 10-6.500S22 12 22 12s-3.500 6.500-10 6.500S2 12 2 12Z"/><circle cx="12" cy="12" r="3"/><path class="eye-slash" d="M4 4l16 16"/></svg>';
  let hidden=false;
  try{hidden=localStorage.getItem('finanze-hide-amounts')==='1'}catch{}
  function paintEye(){
    document.documentElement.classList.toggle('hide-amounts',hidden);
    const b=$('#eyeBtn');if(!b)return;
    b.setAttribute('aria-pressed',String(hidden));b.setAttribute('aria-label',hidden?'Mostra gli importi':'Nascondi gli importi');
  }

  document.addEventListener('click',e=>{
    if(e.target.closest('#eyeBtn')){hidden=!hidden;try{localStorage.setItem('finanze-hide-amounts',hidden?'1':'0')}catch{}paintEye();return}
    if(e.target.closest('[data-afford]'))openAfford();
    else if(e.target.closest('[data-recap]'))openRecap();
    else if(e.target.closest('[data-recurring]'))openSubscriptions();
    else if(e.target.closest('[data-credits]'))openCreditsSheet();
  });
  document.addEventListener('finanze:rendered',()=>{
    const total=openCredits().reduce((s,c)=>s+c.amount-c.returned,0),out=$('#creditsTotal');
    if(out)out.textContent=total?money(total):'';
  });
  document.addEventListener('DOMContentLoaded',()=>{
    $('.top-actions')?.insertAdjacentHTML('afterbegin','<button id="eyeBtn" class="icon-button" type="button">'+EYE+'</button>');
    paintEye();
  });
  paintEye();
})();
