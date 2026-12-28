const FinanceApp=(()=>{
  const STORES=['accounts','budgets','commitments','expectedIncomes','goals','liabilities','movements','settings','weddingProjects'];
  const state=Object.fromEntries(STORES.map(s=>[s,[]]));
  const $=(s,r=document)=>r.querySelector(s),$$=(s,r=document)=>[...r.querySelectorAll(s)];
  const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#039;'}[c]));
  const norm=FinanceEngine.norm,money=v=>new Intl.NumberFormat('it-IT',{style:'currency',currency:'EUR',useGrouping:'always',maximumFractionDigits:2}).format(Number(v||0));
  const money0=v=>new Intl.NumberFormat('it-IT',{style:'currency',currency:'EUR',useGrouping:'always',maximumFractionDigits:0}).format(Number(v||0));
  const dueFmt=new Intl.DateTimeFormat('it-IT',{day:'numeric',month:'short',year:'numeric'});
  const dueLabel=value=>value&&parse(value)?dueFmt.format(parse(value)):'Data da definire';
  const dateFmt=new Intl.DateTimeFormat('it-IT',{day:'numeric',month:'short'}),dateLong=new Intl.DateTimeFormat('it-IT',{day:'numeric',month:'long'}),monthFmt=new Intl.DateTimeFormat('it-IT',{month:'short',year:'numeric'});
  const today=()=>FinanceEngine.iso(new Date()),parse=FinanceEngine.parse,clamp=(n,a,b)=>Math.min(b,Math.max(a,n));
  const CATEGORY_KEY='customExpenseCategories';
  let movementFilter='all',movementQuery='',movementLimit=30,scheduledExpanded=false,toastTimer=null,customCategories=[];

  const icons={
    calendar:'<rect x="4" y="5" width="16" height="15" rx="3"/><path d="M8 3v4M16 3v4M4 10h16"/>',card:'<rect x="3.5" y="5.5" width="17" height="13" rx="3"/><path d="M3.5 10h17M7 15h4"/>',wallet:'<path d="M5 6h13a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H6a3 3 0 0 1-3-3V7a3 3 0 0 1 3-3h11"/><path d="M15 11h5v4h-5a2 2 0 0 1 0-4Z"/>',lock:'<rect x="5" y="10" width="14" height="10" rx="3"/><path d="M8 10V7.5a4 4 0 0 1 8 0V10"/>',down:'<path d="M12 4v15m-5-5 5 5 5-5"/>',up:'<path d="M12 20V5m-5 5 5-5 5 5"/>',arrows:'<path d="M5 8h14m-4-4 4 4-4 4M19 16H5m4 4-4-4 4-4"/>',edit:'<path d="m4 20 4.2-1 10-10a2.1 2.1 0 0 0-3-3l-10 10L4 20Z"/><path d="m13.5 7.5 3 3"/>'
  };
  const svg=n=>`<svg viewBox="0 0 24 24" aria-hidden="true">${icons[n]||icons.wallet}</svg>`;

  async function load(){const values=await Promise.all(STORES.map(s=>FinanceDB.getAll(s)));STORES.forEach((s,i)=>state[s]=values[i]||[]);sortState();customCategories=Array.isArray(setting(CATEGORY_KEY,[]))?setting(CATEGORY_KEY,[]):[]}
  function sortState(){state.accounts.sort((a,b)=>(a.order||0)-(b.order||0));state.budgets.sort((a,b)=>(a.order||0)-(b.order||0));state.commitments.sort((a,b)=>String(a.dueDate||'').localeCompare(String(b.dueDate||'')));state.movements.sort((a,b)=>String(b.date||'').localeCompare(String(a.date||''))||Number(b.id||0)-Number(a.id||0))}
  const setting=(key,fallback=null)=>state.settings.find(x=>x.key===key)?.value??fallback;
  async function saveSetting(key,value){await FinanceDB.put('settings',{key,value});const old=state.settings.find(x=>x.key===key);if(old)old.value=value;else state.settings.push({key,value})}
  const model=()=>FinanceEngine.calculate(state);

  async function maintain(){
    await load();
    if(!state.accounts.some(x=>!x.archived&&norm(x.kind)==='contanti')){
      const cash=state.accounts.find(x=>x.archived&&!x.protected&&norm(x.kind)==='contanti'&&norm(x.name)==='contanti');
      if(cash){await FinanceDB.put('accounts',{...cash,archived:false});await load()}
      else if(!state.accounts.some(x=>norm(x.kind)==='contanti')){await FinanceDB.add('accounts',{name:'Contanti',kind:'Contanti',balance:0,protected:false,archived:false,order:state.accounts.length});await load()}
    }
    if(!state.settings.some(x=>x.key==='weeklyCushion')){await saveSetting('weeklyCushion',30)}
    if(!state.settings.some(x=>x.key==='decemberCushion')){await saveSetting('decemberCushion',50)}
    const cycle=await FinanceEngine.syncBudgetCycle(FinanceDB,state);if(cycle.changed)await load();
    const schedules=await FinanceEngine.repairSchedules(FinanceDB,state);if(schedules.changed)await load();
  }

  function decodeBase64Url(value){try{const n=String(value||'').replace(/-/g,'+').replace(/_/g,'/'),p=n+'='.repeat((4-n.length%4)%4);return new TextDecoder().decode(Uint8Array.from(atob(p),c=>c.charCodeAt(0)))}catch{return ''}}
  async function consumeRatePatch(){
    const url=new URL(location.href),hash=new URLSearchParams(url.hash.replace(/^#/,'')),raw=hash.get('ratePlanPatch')||url.searchParams.get('ratePlanPatch');if(!raw)return false;
    let patch=[];try{patch=JSON.parse(decodeBase64Url(raw))}catch{}
    if(Array.isArray(patch))for(const spec of patch){const l=state.liabilities.find(x=>norm(x.name)===norm(spec?.match));if(!l)continue;for(const k of ['finalDueDate','recurrenceEnd','finalPaymentDate','nextDueDate','firstDueDate','installmentsRemaining','installmentsTotal','scheduleNote'])if(spec[k]!==undefined&&spec[k]!==null)l[k]=spec[k];await FinanceDB.put('liabilities',l)}
    hash.delete('ratePlanPatch');url.searchParams.delete('ratePlanPatch');url.hash=hash.toString()?`#${hash.toString()}`:'';history.replaceState(null,'',url.pathname+(url.search||'')+url.hash);await load();return true;
  }

  function accountIcon(a){const initials=esc((a.name||'?').split(/\s+/).map(x=>x[0]).join('').slice(0,2).toUpperCase());return `<span class="account-fallback">${a.protected?'🔒':norm(a.kind).includes('contant')?'€':initials}</span>`}
  let renderedDay='',dayRefreshRunning=false;
  function render(){renderToday();renderMovements();renderPlan();renderGoals();renderedDay=today();document.dispatchEvent(new Event('finanze:rendered'))}
  async function checkDayChange(){
    if(document.hidden||!renderedDay||renderedDay===today()||dayRefreshRunning)return;
    dayRefreshRunning=true;
    try{await refresh()}catch(err){console.error('Aggiornamento ciclo non riuscito',err)}finally{dayRefreshRunning=false}
  }

  function renderToday(){
    const now=new Date(),availability=FinanceEngine.accountAvailability(state,now);
    const banner=$('#todayStatus');
    const warnings=availability.accounts.filter(a=>!a.protected&&a.shortfall>0);
    banner.className='status-banner';banner.replaceChildren();
    if(warnings.length&&availability.margin>=0){
      banner.classList.add('show','warning');
      banner.innerHTML='<span class="status-dot"></span><span>'+warnings.map(w=>'Sposta '+money(w.shortfall)+' su <b>'+esc(w.name)+'</b> per gli addebiti').join(' · ')+'.</span>';
    }
    const short=availability.free<0;
    $('#spendCard').classList.toggle('danger',short);
    $('#spendLabel').textContent=(short?'Ti mancano da qui al ':'Liberi fino al ')+dateLong.format(parse(availability.salary));
    const big=money(Math.abs(availability.free)),cut=big.lastIndexOf(',');
    $('#spendValue').innerHTML=esc(big.slice(0,cut))+'<span class="cents">'+esc(big.slice(cut))+'</span>';
    renderHomeFeed(now);
    const days=availability.daysLeft;
    $('#spendDaily').textContent=short?(availability.margin<0?'Rivedi le spese prima di pagare altro':'Dopo le scadenze hai '+money(availability.margin)):money(availability.freePerDay)+' al giorno';
    $('#spendDays').textContent=short?'':days===1?'ultimo giorno':'per '+days+' giorni';
    const row=(label,value,cls='')=>'<div class="math-row '+cls+'"><span>'+label+'</span><strong>'+value+'</strong></div>';
    $('#homeMath').innerHTML=row('Nei portafogli',money(availability.liquid))+
      row('Scadenze da pagare','− '+money(availability.totalReserved))+
      (availability.goalReserved?row('Messi da parte per obiettivi','− '+money(availability.goalReserved)):'')+
      availability.needItems.map(x=>row(esc(x.name),'− '+money(x.amount))).join('')+
      row(short?'Mancano':'Liberi',money(Math.abs(availability.free)),'total'+(short?' negative':''));
    const budgets=state.budgets.filter(b=>!b.archived&&FinanceEngine.budgetTarget(b)>0);
    $('#homeSpendingLedger').hidden=!budgets.length;
    $('#homeSpendingValue').textContent=money(availability.totalBudget);
    const budgetNote=$('#homeSpendingNote');
    budgetNote.classList.toggle('budget-warning',availability.totalBudget>availability.spendingAvailable);
    budgetNote.textContent='Ogni budget vale un quarto a settimana, almeno una anche se superato. La benzina conta per quello che resta.';
    $('#homeBudgets').innerHTML=budgets.map(b=>{const target=FinanceEngine.budgetTarget(b),spent=Number(b.spent||0),over=spent>target;return '<button type="button" class="home-budget'+(over?' over':'')+'" data-budget="'+b.id+'"><span><b>'+esc(b.name)+'</b><strong>'+money(FinanceEngine.budgetNeed(b,availability.daysLeft))+(over?' <small>superato di '+money(spent-target)+'</small>':'')+'</strong></span><i><em style="width:'+clamp(spent/target*100,0,100)+'%"></em></i></button>'}).join('');
    $('#homePayday').textContent='Poi arriva lo stipendio: '+money(FinanceEngine.projectedIncome(state,availability.salary.slice(0,7)));
    const currentCycle=FinanceEngine.cycleStart(state.settings,now).slice(0,7);
    const breakdown=FinanceEngine.monthBreakdown(state,currentCycle,now);
    const cycleLast=parse(breakdown.cycleEnd);
    cycleLast.setDate(cycleLast.getDate()-1);
    $('#upcomingCycle').textContent='Entro il '+dueLabel(availability.salary)+', già tolte dal totale';
    const allDues=availability.obligations;
    const dues=[...allDues].sort((a,b)=>String(a.dueDate).localeCompare(String(b.dueDate)));
    const dueRows=(allDue=>allDue?dues:dues.slice(0,4))(allDuesOpen).map(x=>{
      const projected=!!x.projected;
      const loan=!!(x.liabilityId||x.liabilityKey);
      const action=x.wedding?'data-wedding-pay="'+esc(x.supplierId+'|'+x.installmentId)+'"':!projected&&x.id
        ?'data-pay-commitment="'+esc(x.id)+'"'
        :loan&&x.liabilityId
          ?'data-forecast-liability="'+esc(x.liabilityId)+'" data-forecast-date="'+esc(x.dueDate)+'"'
          :projected&&x.sourceCommitmentId
            ?'data-forecast-commitment="'+esc(x.sourceCommitmentId)+'" data-forecast-date="'+esc(x.dueDate)+'"'
            :'data-commitment="'+esc(x.id)+'"';
      const late=String(x.dueDate)<today(),payable=x.wedding||(!projected&&x.id);
      const account=availability.accounts.find(a=>Number(a.id)===Number(x.accountId));
      return '<button class="list-row home-due-row'+(late?' late':'')+'" type="button" '+action+
        ' aria-label="'+esc((payable?'Paga ':'')+x.name+', scadenza '+dueLabel(x.dueDate)+', '+money(x.amount))+'">'+
        '<span class="row-copy"><b>'+esc(x.name)+'</b><span>'+
        (late?'Scaduta · ':x.dueDate===today()?'Oggi · ':'')+esc(dateLong.format(parse(x.dueDate)))+
        ' · '+esc(x.wedding?'Matrimonio':account?.name||'Conto da verificare')+
        (projected?' · prevista':x.estimated?' · stimata':'')+'</span></span>'+
        '<strong class="home-due-amount">'+money(x.amount)+'</strong>'+
        (payable?'<span class="pill-button" aria-hidden="true">Paga</span>':'<span class="chevron" aria-hidden="true">›</span>')+'</button>';
    });
    $('#upcomingList').innerHTML=dueRows.length?dueRows.join('')
      :'<div class="home-empty">Niente da pagare prima del prossimo stipendio.</div>';
    const foot=$('#homeDueFoot');
    foot.hidden=dues.length<=4;
    foot.textContent=allDuesOpen?'Mostra meno':'Mostra tutte le '+dues.length;

    const project=state.weddingProjects.find(p=>p.id==='wedding-main');
    const shortcut=$('#homeWeddingShortcut');
    if(shortcut){
      const next=FinanceEngine.weddingObligations(state.weddingProjects).sort((a,b)=>a.dueDate.localeCompare(b.dueDate))[0];
      shortcut.hidden=!project;
      $('#homeWeddingMeta').textContent=next?next.name+' · '+money(next.amount):'Fornitori, risparmio e previsioni';
    }
    renderActivities(now);


    $$('.hero-stack i').forEach((n,i)=>{const w=availability.accounts[i];n.style.background=w?walletColor(w.id):''});
    const badge=$('#dueBadge');badge.hidden=!dues.length;badge.textContent=dues.length;
    $('#accountsStrip').innerHTML=availability.accounts.length?
      availability.accounts.map(a=>{
        const extra=a.protected?'Risparmio protetto':a.manual?(a.reservedDue?'Spese manuali previste '+money(a.reservedDue):'Portafoglio · modifica saldo'):a.shortfall?'Da integrare '+money(a.shortfall):a.reservedDue?'Addebiti '+money(a.reservedDue):'Saldo disponibile';
        const art=safeImage(state.accounts.find(x=>Number(x.id)===Number(a.id))?.image),style=art?'foto':walletStyle(a);
        return '<article class="wallet-card'+(style?' art art-'+style:'')+'" style="--card-color:'+walletColor(a.id)+'">'+
          '<button class="account-card'+(a.protected?' protected':'')+'" data-account="'+esc(a.id)+'" type="button" aria-label="'+esc(a.name+', saldo '+money(a.balance)+', '+extra)+'">'+
          (art?'<img class="card-art" src="'+art+'" alt="">':style==='nera'||style==='blu'?'<i class="card-chip" aria-hidden="true"></i>':style==='banconota'?'<i class="note-value" aria-hidden="true">20</i>':'')+
          '<span class="wallet-heading"><b>'+esc(a.name)+'</b><small>'+esc(a.kind||'Conto')+'</small></span><strong>'+money(a.balance)+'</strong>'+
          '<small class="account-available-note">'+esc(extra)+'</small></button>'+
          '<div class="wallet-card-actions">'+[['expense','up','Spesa da '],['income','down','Entrata su '],['transfer','arrows','Trasferisci da ']].map(([m,ic,l])=>'<button type="button" data-wallet-action="'+m+'" data-wallet-id="'+esc(a.id)+'" aria-label="'+esc(l+a.name)+'">'+svg(ic)+'</button>').join('')+'</div></article>';
      }).join('')
      :'<div class="home-empty">Nessun conto aggiunto. Puoi crearne uno dalle Impostazioni.</div>';
  }

  const CARD_COLORS=['#ffdc3d','#43e6b0','#4bb4ff','#ff8ba0','#bda4ff','#ffa64d'];
  /* Grafiche originali scelte dal nome del conto; l'utente può sostituirle con una sua immagine. */
  function walletStyle(a){
    const name=norm((a?.name||'')+' '+(a?.kind||''));
    if(/poste/.test(name))return 'nera';
    if(/\bisp\b|intesa/.test(name))return 'blu';
    if(/contant/.test(name))return 'banconota';
    return '';
  }
  function walletColor(id){
    const list=state.accounts.filter(a=>!a.archived),i=list.findIndex(a=>Number(a.id)===Number(id));
    return {nera:'#2a2a31',blu:'#1f68d0',banconota:'#8fd6ee'}[walletStyle(list[i])]||CARD_COLORS[Math.max(0,i)%CARD_COLORS.length];
  }
  const safeImage=v=>typeof v==='string'&&/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(v)?v:'';
  function readCardImage(file){
    return new Promise((resolve,reject)=>{
      const url=URL.createObjectURL(file),img=new Image();
      img.onload=()=>{const k=Math.min(1,900/img.width),c=document.createElement('canvas');c.width=Math.round(img.width*k);c.height=Math.round(img.height*k);c.getContext('2d').drawImage(img,0,0,c.width,c.height);URL.revokeObjectURL(url);resolve(c.toDataURL('image/jpeg',.88))};
      img.onerror=()=>{URL.revokeObjectURL(url);reject(Error('Immagine non leggibile'))};
      img.src=url;
    });
  }
  function avatar(m){
    const name=String((m.type==='expense'&&!isUnclassified(m)&&m.category)||m.title||m.category||'?').trim();
    return '<span class="avatar" style="--dot:'+walletColor(m.accountId)+'">'+(m.type==='transfer'?'⇄':esc(name.charAt(0).toUpperCase()||'?'))+'</span>';
  }
  function renderHomeFeed(now){
    const start=FinanceEngine.cycleStart(state.settings,now);
    const spent=state.movements.filter(m=>m.type==='expense'&&m.date>=start&&m.date<=today());
    $('#heroSpent').textContent=money(spent.reduce((s,m)=>s+Number(m.amount||0),0));
    const groups=[...new Set([...spent].reverse().map(m=>String((!isUnclassified(m)&&m.category)||m.title||'?').trim().charAt(0).toUpperCase()))];
    $('#heroBubbles').innerHTML=groups.slice(0,3).map((c,i)=>'<i style="--bubble:'+CARD_COLORS[i]+'">'+esc(c)+'</i>').join('')+(groups.length>3?'<i>+'+(groups.length-3)+'</i>':'');
    const recent=[...state.movements].sort((a,b)=>String(b.date).localeCompare(String(a.date))||Number(b.id)-Number(a.id)).slice(0,12);
    $('#homeMovements').innerHTML=recent.map(m=>{
      const plus=m.type==='income'||m.direction==='in',minus=m.type==='expense'||m.direction==='out';
      return '<button class="list-row feed-row" type="button" data-movement="'+m.id+'">'+avatar(m)+
        '<span class="row-copy"><b>'+esc(m.title||m.category||'Movimento')+'</b><span>'+esc(m.date?dueLabel(m.date):'')+'</span></span>'+
        '<span class="row-value'+(plus?' positive':'')+'">'+(plus?'+':minus?'−':'')+money(Math.abs(Number(m.amount||0)))+'</span></button>';
    }).join('')||'<div class="home-empty">Ancora nessun movimento. Tocca “Spesa” per il primo.</div>';
  }
  function showHomeTab(name){
    $$('[data-home-tab]').forEach(b=>{const on=b.dataset.homeTab===name;b.classList.toggle('active',on);b.setAttribute('aria-pressed',String(on))});
    $$('[data-home-panel]').forEach(p=>p.hidden=p.dataset.homePanel!==name);
  }

  let allActivities=false,allDuesOpen=false,planPanel='due';
  function renderActivities(now=new Date()){
    const host=$('#homeActivities');if(!host)return;
    const reminders=FinanceEngine.activityReminders(state,now).filter(a=>a.kind==='salary'||a.kind==='end');
    host.hidden=!reminders.length;
    const list=$('#homeActivityList'),more=$('#homeActivityMore');
    $('#homeActivityCount').textContent=reminders.length+' '+(reminders.length===1?'attività':'attività');
    list.innerHTML=reminders.slice(0,allActivities?reminders.length:3).map(a=>{
      const action=a.kind==='salary'?'data-open-salary':a.kind==='wedding'?'data-wedding-pay="'+esc(a.supplierId+'|'+a.installmentId)+'"':a.kind==='end'?'data-commitment="'+esc(a.id)+'"':'data-pay-commitment="'+esc(a.id)+'"';
      const label=a.kind==='salary'?'Conferma accredito':a.kind==='end'?'Verifica':'Registra pagamento';
      return '<article class="activity-card"><div class="activity-card-head"><div><b>'+esc(a.title)+'</b><small>'+esc(a.detail)+' · '+esc(dueLabel(a.date))+(a.estimated?' · Stima':'')+'</small></div>'+(a.amount!=null?'<strong>'+money(a.amount)+'</strong>':'')+'</div><div class="activity-actions"><button type="button" class="secondary-button" '+action+'>'+label+'</button><button type="button" class="text-button" data-snooze-activity="'+esc(a.key)+'">Domani</button></div></article>';
    }).join('');
    more.hidden=reminders.length<=3;more.textContent=allActivities?'Mostra meno':'Mostra tutte ('+reminders.length+')';
    // No action is removed from the calendar or reserve by snoozing.
  }
  async function snoozeActivity(key){
    const todayDate=new Date(),date=new Date(todayDate);date.setDate(date.getDate()+1);
    if(!FinanceEngine.activityReminders(state,todayDate).some(a=>a.key===key))return;
    const previous=setting('activitySnoozes',{})||{},next=Object.fromEntries(Object.entries(previous).filter(([,v])=>typeof v==='string'&&v>today()));
    next[key]=FinanceEngine.iso(date);
    await saveSetting('activitySnoozes',next);renderToday();toast('Promemoria rinviato a domani. Scadenza invariata.');
  }

  function isUnclassified(m){return m.type==='expense'&&!m.budgetId&&(!m.category||norm(m.category)==='da classificare')}
  function renderMovements(){
    const now=new Date(),start=FinanceEngine.cycleStart(state.settings,now);
    const startDate=parse(start),cycleEnd=FinanceEngine.iso(new Date(startDate.getFullYear(),startDate.getMonth()+1,startDate.getDate(),12));
    const spent=state.movements.filter(m=>m.type==='expense'&&m.date>=start&&m.date<cycleEnd)
      .reduce((s,m)=>s+Number(m.amount||0),0);
    const income=state.movements.filter(m=>m.type==='income'&&m.date>=start&&m.date<cycleEnd)
      .reduce((s,m)=>s+Number(m.amount||0),0);
    $('#movementCycleExpenses').textContent=money(spent);
    $('#movementCycleIncomes').textContent=money(income);

    const count=state.movements.filter(isUnclassified).length,notice=$('#unclassifiedNotice');
    notice.hidden=!count;
    if(count)notice.innerHTML='<span><b>'+count+'</b> '+(count===1?'movimento da classificare':'movimenti da classificare')+
      '</span><button type="button" data-filter="unclassified">Mostra</button>';
    $$('#movementFilters button').forEach(button=>{
      const active=button.dataset.filter===movementFilter;
      button.classList.toggle('active',active);
      button.setAttribute('aria-pressed',active?'true':'false');
    });
    const query=norm(movementQuery.trim());
    let items=state.movements.filter(m=>{
      if(movementFilter==='expense'&&m.type!=='expense')return false;
      if(movementFilter==='income'&&m.type!=='income')return false;
      if(movementFilter==='unclassified'&&!isUnclassified(m))return false;
      if(!query)return true;
      const account=state.accounts.find(a=>Number(a.id)===Number(m.accountId));
      const content=[m.title,m.category,account?.name,m.date,Number(m.amount||0).toFixed(2)].join(' ');
      return norm(content).includes(query);
    });
    const total=items.length;
    items=items.slice(0,movementLimit);
    $('#movementResultsCount').textContent=query||movementFilter!=='all'
      ?total+' '+(total===1?'risultato':'risultati'):'';
    const monthLabel=new Intl.DateTimeFormat('it-IT',{month:'long',year:'numeric'});
    let lastMonth='';
    const content=items.map(m=>{
      const key=String(m.date||'').slice(0,7);
      let header='';
      if(key!==lastMonth){
        lastMonth=key;
        const parsed=key?parse(key+'-01'):null;
        header='<div class="movement-month-label">'+(parsed?esc(monthLabel.format(parsed)):'Senza data')+'</div>';
      }
      const account=state.accounts.find(x=>Number(x.id)===Number(m.accountId));
      const positive=m.type==='income'||m.direction==='in',negative=m.type==='expense'||m.direction==='out';
      const ic=positive?'down':negative?'up':m.type==='transfer'?'arrows':'edit';
      const sign=positive?'+':negative?'−':'';
      const cat=isUnclassified(m)?'Da classificare':m.category||'';
      const label=[m.date?dueLabel(m.date):'',cat,account?.name||''].filter(Boolean).join(' · ');
      return header+'<button class="list-row movement-row" data-movement="'+m.id+'" type="button">'+
        '<span class="row-icon '+(positive?'green':negative?'red':'')+'">'+svg(ic)+'</span>'+
        '<span class="row-copy"><b>'+esc(m.title||'Movimento')+'</b><span>'+esc(label)+'</span></span>'+
        '<span class="row-value '+(positive?'positive':negative?'negative':'')+'">'+sign+money(Math.abs(Number(m.amount||0)))+'</span>'+
        '<span class="chevron" aria-hidden="true">›</span></button>';
    }).join('');
    $('#movementList').innerHTML=content||(query?
      '<div class="empty">Nessun movimento trovato. Prova con un altro termine.</div>':
      '<div class="empty">Nessun movimento da mostrare.</div>');
    const more=$('#movementLoadMore');
    more.hidden=total<=movementLimit;
    if(!more.hidden)more.textContent='Mostra altri '+Math.min(30,total-movementLimit)+' movimenti';
  }

  function commitmentRow(x){
    const forecast=!!x.projected;
    const action=x.wedding?`data-wedding-pay="${esc(x.supplierId+'|'+x.installmentId)}"`:forecast?(x.sourceLiabilityId?`data-forecast-liability="${esc(x.sourceLiabilityId)}" data-forecast-date="${esc(x.dueDate)}"`:`data-forecast-commitment="${esc(x.sourceCommitmentId)}" data-forecast-date="${esc(x.dueDate)}"`):`data-commitment="${x.id}"`;
    return `<button class="list-row ${forecast?'forecast-row':''}" ${action} type="button"><span class="row-icon orange">${svg('calendar')}</span><span class="row-copy"><b>${esc(x.name)}</b><span>${esc(dueLabel(x.dueDate))}${x.cadence?` · ${esc(x.cadence)}`:''}${forecast?' · prevista':x.estimated?' · stimata':''}</span></span><span class="row-value"><strong>${money(x.amount)}</strong></span><span class="chevron">›</span></button>`;
  }
  function openForecast(id,date){
    const item=state.commitments.find(c=>String(c.id)===String(id));
    if(!item)return;
    openSheet('Scadenza prevista',`<div class="sheet-section"><h3>${esc(item.name)}</h3><div class="kpi-grid"><div class="kpi"><small>Data prevista</small><strong>${esc(date)}</strong></div><div class="kpi"><small>Importo previsto</small><strong>${money(item.amount)}</strong></div></div><p class="helper">Questa scadenza deriva dalla ricorrenza ${esc(item.cadence||'periodica')}. Non è un movimento effettuato e non viene registrata due volte. Il pagamento effettivo diventerà disponibile dopo la scadenza precedente.</p><button type="button" class="secondary-button" data-commitment="${item.id}">Gestisci la ricorrenza</button></div>`);
  }
  function openLoanForecast(id,date){
    const l=state.liabilities.find(x=>String(x.id)===String(id));if(!l)return;
    const finalDate=l.finalPaymentDate||'',isFinal=finalDate===date&&Number(l.finalPayment||0)>0;
    const amount=isFinal?Number(l.finalPayment):FinanceEngine.liabilityAmountForMonth(l,String(date).slice(0,7));
    openSheet('Scadenza prevista',`<div class="sheet-section"><h3>${esc(l.name)}</h3><div class="kpi-grid"><div class="kpi"><small>Data</small><strong>${esc(date)}</strong></div><div class="kpi"><small>Importo</small><strong>${money(amount)}</strong></div></div><p class="helper">${isFinal?'Pagamento finale: è collegato al relativo obiettivo di risparmio e non viene sommato una seconda volta nel margine mensile. La data precisa può essere da confermare.':'È una previsione della rata prevista dal contratto, non un pagamento già registrato.'}</p><button class="secondary-button" data-liability="${l.id}" type="button">Gestisci finanziamento</button></div>`);
  }
  function renderPlan(){
    const now=new Date(),cycleKey=FinanceEngine.cycleStart(state.settings,now).slice(0,7);
    const available=FinanceEngine.accountAvailability(state,now);
    const primary=available.primary,spending=available.spending;
    const b=FinanceEngine.monthBreakdown(state,cycleKey,now);
    const lastDate=parse(b.cycleEnd);lastDate.setDate(lastDate.getDate()-1);
    const cycleLabel=dueLabel(b.cycleStart)+' – '+dueLabel(FinanceEngine.iso(lastDate));
    $('#planSummary').innerHTML=
      '<button class="plan-income-card" type="button" data-open-salary-forecast><span><small>Prossimo stipendio · '+esc(dueLabel(available.salary))+'</small><strong>'+money(FinanceEngine.projectedIncome(state,available.salary.slice(0,7)))+'</strong><small>Importo netto previsto</small></span><span class="plan-income-edit">Modifica ›</span></button>';

    $('#budgetList').innerHTML=state.budgets.some(b=>!b.archived&&FinanceEngine.budgetTarget(b)>0)?state.budgets.filter(b=>!b.archived&&FinanceEngine.budgetTarget(b)>0).map(b=>{const target=FinanceEngine.budgetTarget(b),ceiling=FinanceEngine.budgetCeiling(b),spent=Number(b.spent||0),pct=target?spent/target*100:0,cls=spent>ceiling?'danger':spent>target?'over':'';return `<button class="budget-row ${cls}" data-budget="${b.id}" type="button"><div class="budget-top"><b>${esc(b.name)}</b><strong>${spent>target?'Superato di '+money(spent-target):'Restano '+money(target-spent)}</strong></div><div class="budget-sub"><span>Speso ${money(spent)} su ${money(target)}</span><span>${Math.round(pct)}%</span></div><div class="progress blue"><i style="width:${clamp(pct,0,100)}%"></i></div></button>`}).join(''):'<div class="empty">Nessun budget.</div>';
    const allScheduled=FinanceEngine.scheduledCommitments(state.commitments,now,6,state.liabilities);
    const scheduled=[...allScheduled,...FinanceEngine.weddingObligations(state.weddingProjects).filter(x=>x.dueDate<FinanceEngine.iso(new Date(now.getFullYear(),now.getMonth()+6,1,12)))].sort((a,b)=>String(a.dueDate).localeCompare(String(b.dueDate)));
    const count=scheduled.length,visible=scheduledExpanded?scheduled:scheduled.slice(0,5);
    $('#scheduledList').innerHTML=visible.length?visible.map(commitmentRow).join('')
      :'<div class="empty">Nessuna uscita programmata.</div>';
    const expand=$('#scheduledExpand');
    expand.hidden=count<=5;
    expand.textContent=scheduledExpanded?'Mostra meno':'Mostra tutte le '+count+' scadenze';
    const liabilities=state.liabilities.filter(l=>!l.completed&&!l.archived);
    const loanSummary=liabilities.length===1?'1 finanziamento attivo':liabilities.length+' finanziamenti attivi';
    const homeLoanSummary=$('#homeLoanSummary'),loanCount=$('#loanCount');
    if(homeLoanSummary)homeLoanSummary.textContent=liabilities.length?loanSummary+' · Gestisci rate e scadenze':'Apri per consultare rate e finanziamenti';
    if(loanCount)loanCount.textContent=liabilities.length?loanSummary:'Nessun finanziamento attivo';
    $('#liabilityList').innerHTML=liabilities.length?liabilities.map(l=>{
      const remaining=l.remaining!=null&&Number.isFinite(Number(l.remaining))?money(l.remaining):'Piano attivo';
      const bits=[];
      if(l.installmentsRemaining!=null)bits.push(`${Number(l.installmentsRemaining)} ${Number(l.installmentsRemaining)===1?'rata rimasta':'rate rimaste'}`);
      if(l.finalDueDate)bits.push(`fine ${dueLabel(l.finalDueDate)}`);
      else if(l.recurrenceEnd)bits.push(`rate fino al ${dueLabel(l.recurrenceEnd)}`);
      if(l.finalPaymentDate)bits.push(`pagamento finale ${dueLabel(l.finalPaymentDate)}`);
      const next=allScheduled.find(x=>String(x.liabilityId)===String(l.id)||(l.scheduleKey&&String(x.liabilityKey)===String(l.scheduleKey)));
      const nextDate=next?.dueDate||l.nextDueDate||l.finalPaymentDate||'';
      const final=nextDate&&l.finalPaymentDate===nextDate&&Number(l.finalPayment||0)>0;
      const amount=next?.amount??(final?Number(l.finalPayment):FinanceEngine.liabilityAmountForMonth(l,String(nextDate||today()).slice(0,7)));
      return `<button class="list-row" data-liability="${l.id}" type="button">
        <span class="row-icon">${svg('card')}</span>
        <span class="row-copy"><b>${esc(l.name)}</b><span>${remaining}</span>${bits.length?`<span class="rate-meta">${esc(bits.join(' · '))}</span>`:''}</span>
        <span class="row-value row-value-stack"><strong>${money(amount)}</strong><small class="row-date">${final?'Finale':'Scad.'} ${esc(dueLabel(nextDate))}</small></span>
        <span class="chevron">›</span></button>`;
    }).join(''):'<div class="empty">Nessuna rata attiva.</div>';
    const excluded=state.liabilities.filter(l=>l.completed||l.archived);
    const excludedHost=$('#excludedLoansDetails'),excludedList=$('#excludedLoanList');
    if(excludedHost&&excludedList){
      excludedHost.hidden=!excluded.length;
      const count=$('#excludedLoansSummary');
      if(count)count.textContent='Finanziamenti esclusi ('+excluded.length+')';
      excludedList.innerHTML=excluded.map(l=>{
        const reason=[l.archived?'Archiviato':null,l.completed?'Completato':null].filter(Boolean).join(' · ');
        const date=l.nextDueDate||l.finalPaymentDate||'';
        return `<button class="list-row" data-liability="${l.id}" type="button"><span class="row-icon">${svg('card')}</span>
          <span class="row-copy"><b>${esc(l.name)}</b><span>${esc(reason)}${date?' · '+esc(dueLabel(date)):''}</span></span>
          <span class="chevron">›</span></button>`;
      }).join('');
    }
    renderProjection();renderHistory();
  }

  function renderProjection(){
    const host=$('#projectionList');if(!host)return;
    const months=FinanceEngine.projection(state,7).slice(1);
    const endInclusive=end=>{
      const d=FinanceEngine.parse(end);d.setDate(d.getDate()-1);return FinanceEngine.iso(d);
    };
    host.innerHTML=months.map(r=>{
      const dates=[...r.rateItems,...r.recurringItems,...r.oneOffItems,...r.overdueItems]
        .filter(x=>!x.fundedByGoal);
      const sum=Number(r.plannedOutflow||0);
      const period=dueLabel(r.cycleStart)+' – '+dueLabel(endInclusive(r.cycleEnd));
      return '<div class="projection-row clean-projection-row">'+
        '<div class="clean-projection-title"><b>'+esc(monthFmt.format(r.date))+'</b>'+
        '<small>Entrate '+money(r.salaryNet)+'</small><small>Uscite e budget '+money(sum)+'</small></div>'+
        '<div class="clean-projection-money"><small>Margine stimato</small><strong class="'+(r.capacity<0?'negative':'')+'">'+
          (r.salaryNet?money(r.capacity):'—')+'</strong></div>'+
        '<div class="clean-projection-foot"><span>'+esc(period)+'</span><span>Dettaglio</span></div></div>';
    }).join('');
  }

  function renderHistory(){const host=$('#historyList');if(!host)return;const h=Array.isArray(setting('budgetCycleHistory',[]))?setting('budgetCycleHistory',[]):[];host.innerHTML=h.length?h.slice(0,6).map(x=>`<div class="history-row"><b>${esc(x.cycle)}</b><strong>${money0(x.budgetSpent||0)}</strong><span>Speso nel ciclo</span><span>Target ${money0(x.budgetTarget||0)}</span></div>`).join(''):'<div class="empty">Lo storico comparirà dal prossimo ciclo stipendio.</div>'}

  function renderGoals(){
    const active=state.goals.filter(g=>!g.archived&&!g.completed&&Number(g.target||0)>Number(g.current||0))
      .sort((a,b)=>{
        const rank=g=>Number(g.priorityRank)||(norm(g.priority)==='alta'?1:norm(g.priority)==='media'?2:3);
        return rank(a)-rank(b)||String(a.targetDate||'9999').localeCompare(String(b.targetDate||'9999'));
      });
    const wedding=state.weddingProjects.find(p=>p.id==='wedding-main');
    const weddingLink=$('#goalWeddingShortcut');
    if(weddingLink)$('#goalWeddingMeta').textContent=wedding?'Fornitori, pagamenti e risparmio · '+dueLabel(wedding.date):'Configura il piano dedicato';
    const totalSaved=active.reduce((sum,g)=>sum+Number(g.current||0),0);
    const totalRemaining=active.reduce((sum,g)=>sum+Math.max(0,Number(g.target||0)-Number(g.current||0)),0);
    $('#goalTotalSaved').textContent=money(totalSaved);
    $('#goalTotalRemaining').textContent=money(totalRemaining);
    $('#goalsCount').textContent=active.length+' '+(active.length===1?'attivo':'attivi');
    const key=FinanceEngine.cycleStart(state.settings,new Date()).slice(0,7);
    const cycle=FinanceEngine.monthBreakdown(state,key);
    $('#goalCapacity').textContent=cycle.salaryNet
      ?'':'Per stimare quanto puoi mettere da parte, imposta lo stipendio nelle Impostazioni.';
    const reserve=FinanceEngine.goalReserve(state);
    const held=new Map(reserve.items.map(x=>[String(x.id),x.amount]));
    const reached=state.goals.filter(g=>!g.archived&&!g.spentAt&&Number(g.target||0)>0&&Number(g.current||0)>=Number(g.target));
    $('#goalsReached').innerHTML=reached.length?'<div class="section-title clean-section-title"><h2>Raggiunti</h2></div><div class="list-card">'+reached.map(g=>'<div class="reached-row"><button type="button" data-goal="'+g.id+'"><b>'+esc(g.name)+'</b><span>'+money(g.current)+(held.has(String(g.id))?' tolti dal disponibile':'')+'</span></button><button type="button" class="pill-button" data-goal-spent="'+g.id+'">Li ho usati</button></div>').join('')+'</div>':'';
    const order=v=>Number(v.priorityRank)||(norm(v.priority)==='alta'?1:norm(v.priority)==='media'?2:3);
    $('#goalsList').innerHTML=active.length?active.map(g=>{
      const s=FinanceEngine.goalStats(g);
      const priority=order(g),deadline=g.targetDate?'Entro '+dueLabel(g.targetDate):'Senza scadenza';
      const late=g.targetDate&&g.targetDate<today();
      const required=late?' · data superata':s.monthly?' · servono '+money0(s.monthly)+' al mese':'';
      const where=g.location==='separate'?'Tenuti altrove':held.has(String(g.id))?money(held.get(String(g.id)))+' tolti dal disponibile':'';
      return '<article class="goal-card clean-goal-card">'+
        '<div class="clean-goal-top"><small>PRIORITÀ '+priority+'</small>'+
          '<button class="clean-goal-edit" data-goal="'+g.id+'" type="button" aria-label="Modifica '+esc(g.name)+'">Modifica</button></div>'+
        '<h3>'+esc(g.name)+'</h3>'+
        '<div class="clean-goal-values"><strong>'+money(s.current)+'</strong><span>su '+money(s.target)+'</span></div>'+
        '<div class="progress green" role="progressbar" aria-valuenow="'+Math.round(s.pct)+'" aria-valuemin="0" aria-valuemax="100" aria-label="Completamento '+esc(g.name)+'">'+
          '<i style="width:'+clamp(s.pct,0,100)+'%"></i></div>'+
        '<div class="clean-goal-bottom"><span>'+Math.round(s.pct)+'% completato</span><span>'+money(s.remaining)+' mancanti</span></div>'+
        '<p class="clean-goal-deadline">'+esc(deadline+required)+'</p>'+
        (where?'<p class="clean-goal-where">'+esc(where)+'</p>':'')+
        '<button class="clean-goal-action" data-contribute="'+g.id+'" type="button">Metti da parte</button>'+
        '</article>';
    }).join(''):'<div class="clean-empty-goals"><strong>Nessun obiettivo attivo.</strong>'+
      '<p>Crea il primo obiettivo per pianificare un accantonamento.</p>'+
      '<button type="button" class="secondary-button" data-new-goal>Crea un obiettivo</button></div>';
  }

  let sheetReturnFocus=null;
  function openSheet(title,html){if(!$('#sheet').classList.contains('open'))sheetReturnFocus=document.activeElement;$('#sheetTitle').textContent=title;$('#sheetBody').innerHTML=html;$('#sheetBackdrop').classList.add('open');$('#sheet').classList.add('open');$('#sheet').setAttribute('aria-hidden','false');document.body.style.overflow='hidden';requestAnimationFrame(()=>{const target=$('#sheetBody [autofocus]')||$('#sheet [data-close-sheet]');target?.focus({preventScroll:true})})}
  function closeSheet(){$('#sheetBackdrop').classList.remove('open');$('#sheet').classList.remove('open');$('#sheet').setAttribute('aria-hidden','true');document.body.style.overflow='';if(sheetReturnFocus?.isConnected)sheetReturnFocus.focus({preventScroll:true});sheetReturnFocus=null}
  function toast(message,undoId=null){
    const el=$('#toast');clearTimeout(toastTimer);el.replaceChildren(document.createTextNode(message));
    if(undoId!=null){
      const b=document.createElement('button');b.type='button';b.textContent='Annulla';b.className='toast-undo';
      b.onclick=async()=>{b.disabled=true;try{await FinanceDB.reviseQuickMovement(undoId);await refresh('Registrazione annullata');document.dispatchEvent(new Event('finanze:wedding-movements-changed'))}catch(err){toast(err.message||'Annullamento non disponibile')}};
      el.appendChild(b);
    }
    el.classList.add('show');toastTimer=setTimeout(()=>el.classList.remove('show'),undoId!=null?10000:3000);
  }
  function accountOptions(selected,includeProtected=true){return state.accounts.filter(a=>!a.archived&&(includeProtected||!a.protected)).map(a=>`<option value="${a.id}" ${String(a.id)===String(selected)?'selected':''}>${esc(a.name)} · ${money(a.balance)}</option>`).join('')}
  function categoryOptions(selectedBudget='',selectedCategory=''){let html='<option value="">Da classificare</option>';html+=state.budgets.filter(b=>!b.archived&&FinanceEngine.budgetTarget(b)>0).map(b=>`<option value="budget:${b.id}" ${String(b.id)===String(selectedBudget)?'selected':''}>${esc(b.name)}</option>`).join('');html+=customCategories.map(c=>`<option value="custom:${encodeURIComponent(c)}" ${!selectedBudget&&norm(c)===norm(selectedCategory)?'selected':''}>${esc(c)}</option>`).join('');return html}
  function categoryChoice(value){if(String(value).startsWith('budget:'))return{budget:state.budgets.find(b=>String(b.id)===String(value).slice(7)),custom:''};if(String(value).startsWith('custom:')){try{return{budget:null,custom:decodeURIComponent(String(value).slice(7))}}catch{return{budget:null,custom:String(value).slice(7)}}}return{budget:null,custom:''}}

  function openQuickAdd(mode='expense',selected=null){
    const primary=state.accounts.find(a=>!a.archived&&Number(a.id)===Number(selected||setting('primaryAccountId',0)))||state.accounts.find(a=>!a.archived&&!a.protected);
    if(mode==='transfer'){openSheet('Trasferisci',`<div class="segmented"><button data-quick-mode="expense">Spesa</button><button data-quick-mode="income">Entrata</button><button class="active" data-quick-mode="transfer">Trasferisci</button></div><form id="transferForm" class="form"><div class="field"><label for="trAmount">Importo</label><input id="trAmount" type="number" min="0.01" step="0.01" inputmode="none" required></div><div class="field"><label for="trFrom">Da</label><select id="trFrom">${accountOptions(primary?.id)}</select></div><div class="field"><label for="trTo">A</label><select id="trTo">${accountOptions(state.accounts.find(a=>!a.archived&&a.id!==primary?.id&&norm(a.kind)==='contanti')?.id||state.accounts.find(a=>!a.archived&&a.id!==primary?.id)?.id)}</select></div><div class="field"><label for="trDate">Data</label><input id="trDate" type="date" value="${today()}"></div><div id="trError" class="inline-error"></div><button class="primary-button">Salva trasferimento</button></form>`);$('#transferForm').onsubmit=saveTransfer;return}
    const isExpense=mode==='expense';
    const chips=isExpense?[['','Da classificare'],...state.budgets.filter(b=>!b.archived&&FinanceEngine.budgetTarget(b)>0).map(b=>['budget:'+b.id,b.name]),...customCategories.map(c=>['custom:'+encodeURIComponent(c),c])]:[];
    openSheet(isExpense?'Nuova spesa':'Nuova entrata','<div class="segmented"><button class="'+(isExpense?'active':'')+'" data-quick-mode="expense">Spesa</button><button class="'+(isExpense?'':'active')+'" data-quick-mode="income">Entrata</button><button data-quick-mode="transfer">Trasferisci</button></div>'+
      '<form id="movementForm" class="form">'+
      '<div class="field amount-field"><label for="mvAmount">Importo (€)</label><input id="mvAmount" type="number" min="0.01" step="0.01" inputmode="none" placeholder="0,00" required></div>'+
      (isExpense?'<div class="field"><label for="mvCategory">Categoria</label><div class="choice-chips" id="mvChips">'+chips.map(([v,l],i)=>'<button type="button" data-chip="'+esc(v)+'" class="'+(i?'':'active')+'" aria-pressed="'+!i+'">'+esc(l)+'</button>').join('')+'</div><select id="mvCategory" class="visually-hidden" tabindex="-1">'+categoryOptions()+'</select></div>':'')+
      '<div class="field"><label for="mvAccount">Portafoglio</label><select id="mvAccount">'+accountOptions(primary?.id)+'</select></div>'+
      (isExpense?'':'<label class="check-row"><input id="mvSalary" type="checkbox"> È lo stipendio</label>')+
      '<details class="more-fields"><summary>Descrizione, data e compilazione da frase</summary>'+
      '<div class="field"><label for="mvTitle">Descrizione</label><input id="mvTitle" autocomplete="off" placeholder="'+(isExpense?'Es. supermercato':'Es. rimborso')+'"></div>'+
      '<div class="field"><label for="mvDate">Data</label><input id="mvDate" type="date" value="'+today()+'"></div>'+
      '<div class="quick-phrase"><label for="quickPhrase">Scrivi '+(isExpense?'la spesa':'l’entrata')+' in una frase</label><div class="quick-phrase-row"><input id="quickPhrase" type="text" autocomplete="off" placeholder="'+(isExpense?'Es. 20 euro di benzina in contanti':'Es. ricevuto 50 euro su conto')+'"><button class="secondary-button" id="quickPhraseFill" type="button">Compila</button></div><p id="quickPhraseFeedback" role="status" aria-live="polite"></p></div></details>'+
      '<div id="mvError" class="inline-error" role="alert"></div><button class="primary-button">Salva '+(isExpense?'spesa':'entrata')+'</button></form>');
    const paint=()=>$$('#mvChips button').forEach(b=>{const on=b.dataset.chip===$('#mvCategory').value;b.classList.toggle('active',on);b.setAttribute('aria-pressed',String(on))});
    const chipHost=$('#mvChips');if(chipHost)chipHost.onclick=e=>{const b=e.target.closest('[data-chip]');if(!b)return;$('#mvCategory').value=b.dataset.chip;paint()};
    $('#movementForm').onsubmit=e=>saveMovement(e,mode);
    const fill=()=>{
      const raw=$('#quickPhrase').value.trim();if(!raw)return;
      const p=FinanceEngine.parseQuickEntry(raw,state);
      $('#mvAmount').value=p.amount!=null?String(p.amount):'';
      if(p.accountId!=null)$('#mvAccount').value=String(p.accountId);
      if(isExpense&&p.budgetId!=null)$('#mvCategory').value='budget:'+p.budgetId;
      else if(isExpense&&p.category)$('#mvCategory').value='custom:'+encodeURIComponent(p.category);
      if(p.title)$('#mvTitle').value=p.title;
      if(isExpense)paint();
      $('#movementForm').dispatchEvent(new Event('finanze:filled'));
      $('#quickPhraseFeedback').textContent=(p.notes.length?p.notes.join(' ')+' ':'')+'Controlla i campi e salva solo se sono corretti.';
    };
    $('#quickPhraseFill').onclick=fill;
    $('#quickPhrase').addEventListener('keydown',e=>{if(e.key==='Enter'){e.preventDefault();fill()}});
  }

  async function saveMovement(e,mode){
    e.preventDefault();const btn=$('#movementForm .primary-button');if(btn.disabled)return;
    const amount=Number($('#mvAmount').value||0),account=state.accounts.find(a=>String(a.id)===$('#mvAccount').value),title=$('#mvTitle').value.trim(),date=$('#mvDate').value||today();
    if(!account||!Number.isFinite(amount)||amount<=0)return;
    const choice=mode==='expense'?categoryChoice($('#mvCategory').value):{budget:null,custom:''};
    // Offer matching unpaid obligations before writing a separate movement.
    const normalized=norm(title);
    const matches=mode==='expense'&&normalized.length>=3?state.commitments.filter(x=>!x.archived&&x.active!==false&&!x.paidDate&&x.dueDate&&Math.abs(Number(x.amount)-amount)<.005&&Math.abs((parse(x.dueDate)-parse(date))/86400000)<=10&&(norm(x.name).includes(normalized)||normalized.includes(norm(x.name)))):[];
    if(matches.length===1&&confirm('Esiste già una scadenza per '+matches[0].name+'. Vuoi registrarla come pagamento invece di creare una spesa separata?')){payCommitment(matches[0].id);return}
    const weddingMatches=mode==='expense'&&normalized.length>=3?FinanceEngine.weddingObligations(state.weddingProjects).filter(x=>Math.abs(x.amount-amount)<.005&&Math.abs((parse(x.dueDate)-parse(date))/86400000)<=31&&(norm(x.name).includes(normalized)||normalized.includes(norm(x.name)))):[];
    if(weddingMatches.length===1&&confirm('Esiste un pagamento Matrimonio con lo stesso importo. Vuoi registrarlo nella scadenza esistente?')){
      const x=weddingMatches[0];closeSheet();
      const trigger=document.createElement('button');trigger.dataset.weddingPay=x.supplierId+'|'+x.installmentId;
      trigger.hidden=true;document.body.appendChild(trigger);trigger.click();trigger.remove();return;
    }
    btn.disabled=true;
    try{
      const cycle=FinanceEngine.cycleStart(state.settings,new Date());
      if(date>today())throw Error('Per una spesa futura, crea una scadenza nel Piano.');
      if(choice.budget&&FinanceEngine.cycleStart(state.settings,parse(date))!==cycle)throw Error('Per un movimento di un ciclo precedente usa una categoria senza budget attivo.');
      const id=await FinanceDB.recordMovement({type:mode,date,title:title||choice.budget?.name||choice.custom||'',amount,accountId:account.id,budgetId:choice.budget?.id??null,category:choice.budget?.name||choice.custom||(mode==='expense'?'Da classificare':$('#mvSalary')?.checked?'Stipendio':''),budgetCycle:cycle});
      closeSheet();await refresh();document.dispatchEvent(new CustomEvent('finanze:saved',{detail:{amount:money(amount),text:mode==='expense'?'Spesa registrata da '+account.name:'Entrata registrata su '+account.name}}));toast(mode==='expense'?'Spesa registrata':'Entrata registrata',id);
      document.dispatchEvent(new Event('finanze:wedding-movements-changed'));
    }catch(err){$('#mvError').textContent=err.message||'Registrazione non riuscita.';btn.disabled=false}
  }
  async function saveTransfer(e){
    e.preventDefault();const btn=$('#transferForm .primary-button');if(btn.disabled)return;
    btn.disabled=true;
    try{
      const date=$('#trDate').value||today();if(date>today())throw Error('Registra il trasferimento dopo averlo effettuato.');
      const moved=Number($('#trAmount').value),id=await FinanceDB.recordTransfer({amount:moved,accountId:Number($('#trFrom').value),toAccountId:Number($('#trTo').value),date});
      closeSheet();await refresh();document.dispatchEvent(new CustomEvent('finanze:saved',{detail:{amount:money(moved),text:'Trasferimento registrato'}}));toast('Trasferimento registrato',id);document.dispatchEvent(new Event('finanze:wedding-movements-changed'));
    }catch(err){$('#trError').textContent=err.message||'Trasferimento non riuscito.';btn.disabled=false}
  }
  function openSalaryForecast(){
    const map=FinanceEngine.salaryForecastMap(state),key=FinanceEngine.salaryDate(state.settings).slice(0,7);
    openSheet('Previsioni stipendio','<p class="helper">Indica il mese di accredito, non di competenza. Puoi includere tredicesima e quattordicesima. Non modifica il saldo reale.</p>'+
      '<form id="salaryForecastForm" class="form"><div class="field"><label for="sfMonth">Mese di accredito</label><input id="sfMonth" type="month" value="'+esc(key)+'" required></div>'+
      '<div class="field"><label for="sfAmount">Netto totale stimato (€)</label><input id="sfAmount" type="number" step=".01" min="0" inputmode="decimal" value="'+FinanceEngine.projectedIncome(state,key)+'" required></div><p id="sfError" role="alert" class="inline-error"></p><button class="primary-button">Salva previsione</button></form>'+
      '<div class="sheet-section"><h3>Entrate già pianificate</h3><div class="allocation-list">'+Object.keys(map).sort().filter(m=>m>=key).map(m=>'<div class="allocation-row"><span>'+esc(m)+'</span><strong>'+money(map[m])+'</strong></div>').join('')+'</div></div>');
    $('#sfMonth').onchange=()=>{$('#sfAmount').value=String(FinanceEngine.projectedIncome(state,$('#sfMonth').value))};
    $('#salaryForecastForm').onsubmit=async e=>{e.preventDefault();const btn=$('#salaryForecastForm button');btn.disabled=true;try{await FinanceDB.setSalaryForecast($('#sfMonth').value,Number($('#sfAmount').value));closeSheet();await refresh('Previsione aggiornata in Piano e Matrimonio');document.dispatchEvent(new Event('finanze:wedding-movements-changed'))}catch(err){$('#sfError').textContent=err.message;btn.disabled=false}};
  }

  function openMovement(id){
    const m=state.movements.find(x=>String(x.id)===String(id));if(!m)return;
    const editable=FinanceDB.editableMovement(m,state.weddingProjects,state.movements);
    const cycle=FinanceEngine.cycleStart(state.settings,new Date());
    const canEdit=editable&&(m.budgetId==null||m.budgetCycle===cycle);
    const account=state.accounts.find(a=>Number(a.id)===Number(m.accountId));
    if(canEdit){
      openSheet('Dettaglio movimento','<form id="editMovementForm" class="form">'+
        '<div class="field"><label for="emAmount">Importo (€)</label><input id="emAmount" type="number" min=".01" step=".01" inputmode="decimal" value="'+Number(m.amount).toFixed(2)+'" required></div>'+
        '<div class="field"><label for="emAccount">'+(m.type==='transfer'?'Da':'Portafoglio')+'</label><select id="emAccount">'+accountOptions(m.accountId)+'</select></div>'+
        (m.type==='transfer'?'<div class="field"><label for="emTo">A</label><select id="emTo">'+accountOptions(m.toAccountId)+'</select></div>':'<div class="field"><label for="emTitle">Descrizione</label><input id="emTitle" value="'+esc(m.title)+'"></div>')+
        (m.type==='expense'?'<div class="field"><label for="emCategory">Categoria</label><select id="emCategory">'+categoryOptions(m.budgetId,m.category)+'</select></div>':'')+
        '<div class="field"><label for="emDate">Data</label><input id="emDate" type="date" max="'+today()+'" value="'+esc(m.date)+'" required></div>'+
        '<p class="helper">La modifica aggiorna il saldo e l’eventuale budget, senza creare un secondo movimento.</p><p id="emError" class="inline-error" role="alert"></p>'+
        '<button class="primary-button">Salva modifica</button><button type="button" class="danger-button" id="emUndo">Annulla registrazione</button></form>');
      let busy=false;
      const run=async changes=>{if(busy)return;busy=true;const buttons=$$('#editMovementForm button');buttons.forEach(b=>b.disabled=true);try{await FinanceDB.reviseQuickMovement(m.id,changes);closeSheet();await refresh(changes?'Movimento aggiornato':'Registrazione annullata');document.dispatchEvent(new Event('finanze:wedding-movements-changed'))}catch(err){const el=$('#emError');if(el)el.textContent=err.message;buttons.forEach(b=>b.disabled=false);busy=false}};
      $('#editMovementForm').onsubmit=e=>{e.preventDefault();const choice=m.type==='expense'?categoryChoice($('#emCategory').value):{};run({amount:Number($('#emAmount').value),accountId:Number($('#emAccount').value),toAccountId:Number($('#emTo')?.value),title:$('#emTitle')?.value||m.title,date:$('#emDate').value,budgetId:choice.budget?.id??null,category:choice.budget?.name||choice.custom||'Da classificare'})};
      $('#emUndo').onclick=()=>{if(confirm('Annullare questa registrazione? Il saldo e il budget verranno ripristinati. Non annulla un pagamento realmente effettuato.'))run(null)};
      return;
    }
    const linked=m.commitmentId!=null||m.liabilityId!=null||m.weddingProjectId||m.salaryGuide||m.expectedIncomeId!=null||m.goalId!=null||state.weddingProjects.some(p=>(p.suppliers||[]).some(s=>(s.installments||[]).some(i=>(i.paymentMovementIds||[]).some(x=>Number(x)===Number(m.id)))));
    const meta='<div class="sheet-section"><h3>'+esc(m.title||'Movimento')+'</h3><div class="kpi-grid"><div class="kpi"><small>Importo</small><strong>'+money(m.amount)+'</strong></div><div class="kpi"><small>Data</small><strong>'+esc(dueLabel(m.date))+'</strong></div></div><p class="helper">'+esc(account?.name||'Portafoglio non disponibile')+' · '+esc(m.category||'Senza categoria')+'</p></div>';
    if(m.linkedUndo?.version===1){
      let reason='';try{FinanceDB.prepareLinkedUndo(state,m.id)}catch(err){reason=err.message}
      openSheet('Dettaglio pagamento',meta+'<p class="helper">Annullare una registrazione ripristina il saldo e la scadenza nell’app. Non annulla un addebito o un bonifico realmente effettuato.</p>'+
        (reason?'<p class="helper">'+esc(reason)+'</p>':'<button type="button" class="danger-button" id="undoLinkedPayment">Annulla registrazione</button>')+
        '<p id="undoLinkedError" class="inline-error" role="alert"></p>');
      const b=$('#undoLinkedPayment');if(b)b.onclick=async()=>{if(b.disabled||!confirm('Annullare solo la registrazione di questo pagamento?'))return;b.disabled=true;try{await FinanceDB.undoLinkedPayment(m.id);closeSheet();await refresh('Registrazione annullata: saldo e scadenza ripristinati');document.dispatchEvent(new Event('finanze:wedding-movements-changed'))}catch(err){const el=$('#undoLinkedError');if(el)el.textContent=err.message;b.disabled=false}};
      return;
    }
    if(m.type==='credit'){openSheet('Dettaglio movimento',meta+'<p class="helper">Fa parte dei soldi da riavere: gestiscilo da lì.</p><button type="button" class="secondary-button" data-credits>Apri Soldi da riavere</button>');return}
    if(linked||m.type!=='expense'||FinanceEngine.cycleStart(state.settings,parse(m.date))!==cycle){
      openSheet('Dettaglio movimento',meta+'<p class="helper">'+(linked?'Questo movimento è collegato a un piano. Modificalo dalla relativa funzione per non alterare scadenze o saldi.':'Movimento storico o già riconciliato. Le modifiche monetarie sono disabilitate per proteggere i saldi.')+'</p>'+
        (m.weddingProjectId?'<button type="button" class="secondary-button" data-view="wedding">Apri Matrimonio</button>':m.liabilityId?'<button type="button" class="secondary-button" data-liability="'+esc(m.liabilityId)+'">Apri finanziamento</button>':''));
      return;
    }
    openSheet('Classifica spesa',meta+'<form id="classifyForm" class="form"><div class="field"><label for="clTitle">Descrizione</label><input id="clTitle" value="'+esc(m.title||'')+'"></div><div class="field"><label for="clCategory">Categoria</label><select id="clCategory">'+categoryOptions(m.budgetId,m.category)+'</select></div><p class="helper">Puoi classificare il movimento storico senza modificare importo e saldo.</p><p id="clError" role="alert" class="inline-error"></p><button class="primary-button">Aggiorna</button></form>');
    $('#classifyForm').onsubmit=async e=>{e.preventDefault();const b=$('#classifyForm button');b.disabled=true;try{const choice=categoryChoice($('#clCategory').value);await FinanceDB.classifyMovement(m.id,$('#clTitle').value,choice.budget?.id??null,choice.budget?.name||choice.custom||'Da classificare');closeSheet();await refresh('Movimento aggiornato')}catch(err){$('#clError').textContent=err.message;b.disabled=false}};
  }

  function openAccount(id){const a=state.accounts.find(x=>String(x.id)===String(id));if(!a)return;openSheet(a.name,`<div class="wallet-actions"><button class="secondary-button" data-wallet-action="expense" data-wallet-id="${a.id}">Spesa</button><button class="secondary-button" data-wallet-action="income" data-wallet-id="${a.id}">Entrata</button><button class="secondary-button" data-wallet-action="transfer" data-wallet-id="${a.id}">Trasferisci</button></div><p class="helper">Rettifica il saldo se il denaro effettivo è diverso da quello registrato.</p><form id="accountForm" class="form"><div class="field"><label for="acName">Nome</label><input id="acName" value="${esc(a.name)}" required></div><div class="field"><label for="acBalance">Saldo</label><input id="acBalance" type="number" step="0.01" value="${Number(a.balance||0).toFixed(2)}" required></div><div class="form-grid"><div class="field"><label for="acKind">Tipo</label><select id="acKind"><option ${a.kind==='Conto corrente'?'selected':''}>Conto corrente</option><option ${a.kind==='Prepagata'?'selected':''}>Prepagata</option><option ${a.kind==='Contanti'?'selected':''}>Contanti</option><option ${a.kind==='Risparmio'?'selected':''}>Risparmio</option></select></div><div class="field"><label for="acProtected">Disponibilità</label><select id="acProtected"><option value="false" ${!a.protected?'selected':''}>Spendibile</option><option value="true" ${a.protected?'selected':''}>Protetto</option></select></div></div><div class="field card-image-field"><label for="acImage">Immagine della carta</label><input id="acImage" type="file" accept="image/*">${safeImage(a.image)?'<button type="button" class="text-button" id="acImageRemove">Togli immagine</button>':''}<p class="helper">Resta solo su questo telefono e nei tuoi backup.</p></div><button class="primary-button">Salva</button></form>`);const rm=$('#acImageRemove');if(rm)rm.onclick=async()=>{const {image,...rest}=a;await FinanceDB.put('accounts',rest);closeSheet();await refresh('Immagine tolta')};$('#accountForm').onsubmit=async e=>{e.preventDefault();const next=Number($('#acBalance').value||0);let image='';const file=$('#acImage').files[0];if(file){try{image=await readCardImage(file)}catch(err){toast(err.message);return}}await FinanceDB.saveAccount({...a,name:$('#acName').value.trim(),balance:next,kind:$('#acKind').value,protected:$('#acProtected').value==='true',...(image?{image}:{})},today());closeSheet();await refresh('Conto aggiornato')}}
  function newAccount(){openSheet('Nuovo conto',`<form id="newAccountForm" class="form"><div class="field"><label for="naName">Nome</label><input id="naName" required></div><div class="form-grid"><div class="field"><label for="naBalance">Saldo</label><input id="naBalance" type="number" step="0.01" value="0"></div><div class="field"><label for="naKind">Tipo</label><select id="naKind"><option>Conto corrente</option><option>Prepagata</option><option>Contanti</option><option>Risparmio</option></select></div></div><div class="field"><label for="naProtected">Disponibilità</label><select id="naProtected"><option value="false">Spendibile</option><option value="true">Protetto</option></select></div><button class="primary-button">Aggiungi conto</button></form>`);$('#newAccountForm').onsubmit=async e=>{e.preventDefault();await FinanceDB.add('accounts',{name:$('#naName').value.trim(),balance:Number($('#naBalance').value||0),kind:$('#naKind').value,protected:$('#naProtected').value==='true',order:state.accounts.length});closeSheet();await refresh('Conto aggiunto')}}

  function openBudget(id=null){const b=id?state.budgets.find(x=>String(x.id)===String(id)):null;openSheet(b?'Budget':'Nuovo budget',`<form id="budgetForm" class="form"><div class="field"><label for="buName">Categoria</label><input id="buName" value="${esc(b?.name||'')}" required></div><div class="form-grid"><div class="field"><label for="buTarget">Target</label><input id="buTarget" type="number" min="0" step="0.01" value="${b?FinanceEngine.budgetTarget(b).toFixed(2):''}" required></div><div class="field"><label for="buCeiling">Tetto massimo</label><input id="buCeiling" type="number" min="0" step="0.01" value="${b?FinanceEngine.budgetCeiling(b).toFixed(2):''}"></div></div>${b?`<div class="field"><label for="buSpent">Già speso nel ciclo</label><input id="buSpent" type="number" min="0" step="0.01" value="${Number(b.spent||0).toFixed(2)}"></div>`:''}<p class="helper">Il target entra nel piano mensile. Il tetto è solo una soglia di allerta.</p><button class="primary-button">Salva budget</button>${b?'<button type="button" class="danger-button" id="buDelete">Elimina budget</button>':''}</form>`);const bd=$('#buDelete');if(bd)bd.onclick=async()=>{if(!confirm('Eliminare il budget “'+b.name+'”? Le spese registrate restano.'))return;await FinanceDB.put('budgets',{...b,archived:true});closeSheet();await refresh('Budget eliminato')};$('#budgetForm').onsubmit=async e=>{e.preventDefault();const target=Math.max(0,Number($('#buTarget').value||0)),ceiling=Math.max(target,Number($('#buCeiling').value||target)),value={...(b||{}),name:$('#buName').value.trim(),budget:target,targetBudget:target,ceilingBudget:ceiling,spent:b?Math.max(0,Number($('#buSpent').value||0)):0,order:b?.order??state.budgets.length};if(b)await FinanceDB.put('budgets',value);else await FinanceDB.add('budgets',value);closeSheet();await refresh('Budget aggiornato')}}

  function cadenceOptions(current){
    const value=norm(current||'Una tantum');
    const chosen=value.includes('21 giorni')||value.includes('3 settiman')?'Ogni 21 giorni':
      value.includes('14 giorni')||value.includes('2 settiman')?'Ogni 14 giorni':
      value.includes('settiman')?'Settimanale':
      value.includes('mensil')||value.includes('ogni mese')?'Mensile':'Una tantum';
    const choices=[
      ['Una tantum','Una tantum'],
      ['Settimanale','Ogni settimana'],
      ['Ogni 14 giorni','Ogni 2 settimane'],
      ['Ogni 21 giorni','Ogni 3 settimane'],
      ['Mensile','Ogni mese']
    ];
    return choices.map(([v,label])=>'<option value="'+v+'"'+(v===chosen?' selected':'')+'>'+label+'</option>').join('');
  }

  function openCommitment(id=null){const item=id?state.commitments.find(x=>String(x.id)===String(id)):null;const linked=item&&(item.liabilityId||item.liabilityKey);const primary=state.accounts.find(a=>Number(a.id)===Number(item?.accountId||setting('primaryAccountId',0)))||state.accounts.find(a=>!a.protected);openSheet(item?'Uscita programmata':'Nuova uscita',`<form id="commitmentForm" class="form"><div class="field"><label for="cmName">Nome</label><input id="cmName" value="${esc(item?.name||'')}" ${linked?'disabled':''} required></div><div class="form-grid"><div class="field"><label for="cmAmount">Importo</label><input id="cmAmount" type="number" min="0.01" step="0.01" value="${item?Number(item.amount||0).toFixed(2):''}" ${linked?'disabled':''} required></div><div class="field"><label for="cmDate">Data</label><input id="cmDate" type="date" value="${item?.dueDate||today()}" ${linked?'disabled':''} required></div></div><div class="field"><label for="cmAccount">Portafoglio previsto</label><select id="cmAccount">${accountOptions(primary?.id,false)}</select></div>${linked?'<p class="helper">Importo e data sono gestiti dal piano rate.</p>':`<div class="field"><label for="cmCadence">Frequenza</label><select id="cmCadence">${cadenceOptions(item?.cadence)}</select><p class="helper">Prima scadenza: usa la data indicata sopra. Le successive saranno calcolate dalla frequenza scelta.</p></div>`}<div class="form-actions">${item&&item.active!==false?`<button type="button" class="secondary-button" data-pay-commitment="${item.id}">Segna pagata</button>`:'<span></span>'}<button class="primary-button">Salva</button></div>${item&&!linked&&item.active!==false&&!item.recurring?'<button type="button" class="danger-button" id="cmDelete">Elimina uscita</button>':''}</form>`);const cd=$('#cmDelete');if(cd)cd.onclick=async()=>{if(!confirm('Eliminare “'+item.name+'”? Nessun saldo cambia.'))return;await FinanceDB.put('commitments',{...item,archived:true,active:false});closeSheet();await refresh('Uscita eliminata')};$('#commitmentForm').onsubmit=async e=>{e.preventDefault();const cadence=linked?item.cadence:$('#cmCadence').value,value={...(item||{}),name:linked?item.name:$('#cmName').value.trim(),amount:linked?item.amount:Number($('#cmAmount').value||0),dueDate:linked?item.dueDate:$('#cmDate').value,cadence,accountId:Number($('#cmAccount').value)||null,anchorDay:linked?item.anchorDay:Number($('#cmDate').value.slice(8,10))||null,active:item?.active!==false,recurring:linked?item.recurring:cadence!=='Una tantum',estimated:item?.estimated||false};if(item)await FinanceDB.put('commitments',value);else await FinanceDB.add('commitments',value);closeSheet();await refresh('Uscita aggiornata')}}

  function payCommitment(id){
    const item=state.commitments.find(x=>String(x.id)===String(id));
    if(!item||item.active===false||item.paidDate||item.archived){
      toast('Questa scadenza non risulta più da pagare');return;
    }
    const linked=state.liabilities.find(l=>Number(l.id)===Number(item.liabilityId)||
      !!(item.liabilityKey&&l.scheduleKey===item.liabilityKey));
    const preferred=state.accounts.find(a=>!a.archived&&!a.protected&&
      Number(a.id)===Number(item.accountId||linked?.accountId||setting('primaryAccountId',0)))||
      state.accounts.find(a=>!a.archived&&!a.protected);
    openSheet('Registra pagamento',
      '<form id="payForm" class="form pay-form">'+
      '<div class="pay-hero"><b>'+esc(item.name)+'</b><span>Scadenza '+esc(dueLabel(item.dueDate))+(item.estimated?' · stimata':'')+'</span>'+
        '<label class="pay-amount"><span class="visually-hidden">Importo pagato in euro</span>'+
        '<input id="payAmount" type="number" inputmode="decimal" min="0.01" step="0.01" value="'+Number(item.amount||0).toFixed(2)+'" required>'+
        '<i aria-hidden="true">€</i></label><small>Tocca l’importo per cambiarlo</small></div>'+
      (item.note?'<p class="helper">'+esc(item.note)+'</p>':'')+
      '<div class="pay-rows">'+
        '<div class="pay-row"><label for="payDate">Pagato il</label><input id="payDate" type="date" max="'+today()+'" value="'+today()+'" required></div>'+
        '<div class="pay-row"><label for="payAccount">Da</label><select id="payAccount">'+accountOptions(preferred?.id,false).replace(/ · [^<]*(?=<\/option>)/g,'')+'</select></div>'+
      '</div>'+
      '<p class="pay-after" aria-live="polite"></p>'+
      '<div id="payError" class="inline-error" role="alert"></div>'+
      '<button class="primary-button" type="submit">Conferma pagamento</button>'+
      '<p class="helper pay-note">Se l’hai già inserita come spesa, non registrarla di nuovo.</p></form>');
    const preview=()=>{const amount=$('#payAmount'),sum=Number(amount.value)||0,acc=state.accounts.find(x=>String(x.id)===$('#payAccount').value),out=$('.pay-after');
      amount.style.width=Math.max(4,amount.value.length+.3)+'ch';
      if(!acc){out.textContent='';return}
      const left=Number(acc.balance||0)-sum,short=left<-0.00001;
      out.classList.toggle('short',short);
      out.innerHTML='<span>'+(short?'Saldo insufficiente, mancano':'Su '+esc(acc.name)+' resteranno')+'</span><b>'+money(Math.abs(left))+'</b>'};
    $('#payForm').addEventListener('input',preview);$('#payForm').addEventListener('change',preview);preview();
    $('#payForm').onsubmit=async e=>{
      e.preventDefault();
      const sum=Number($('#payAmount').value),accountId=Number($('#payAccount').value),
        paymentDate=$('#payDate').value,btn=$('#payForm button[type="submit"]');
      if(btn.disabled)return;
      if(!sum||sum<=0||!paymentDate||paymentDate>today()||!accountId){
        $('#payError').textContent='Inserisci importo, data e conto.';return;
      }
      const account=state.accounts.find(x=>Number(x.id)===accountId);
      if(!account||Number(account.balance||0)+0.00001<sum){
        $('#payError').textContent='Saldo insufficiente sul conto selezionato.';return;
      }
      btn.disabled=true;
      try{
        await FinanceDB.payScheduledCommitment(item.id,accountId,sum,paymentDate);
        closeSheet();await refresh('Rata pagata e saldo aggiornato');
      }catch(err){
        $('#payError').textContent=err.message||'Impossibile registrare il pagamento.';
        btn.disabled=false;
      }
    };
  }

  function openLiability(id){
    const l=state.liabilities.find(x=>String(x.id)===String(id));if(!l)return;
    const statusNote=(l.archived||l.completed||l.monthlyPhaseComplete)
      ?'<p class="helper loan-editor-notice">Questo finanziamento ha uno stato che può escluderne le rate dalle previsioni. Controlla importo, date e stato prima di riattivarlo.</p>':'';
    openSheet('Rata / finanziamento',
      '<form id="liabilityForm" class="form">'+
      '<div class="field"><label for="liName">Nome</label><input id="liName" value="'+esc(l.name)+'" required></div>'+
      '<div class="form-grid"><div class="field"><label for="liMonthly">Rata mensile</label><input id="liMonthly" type="number" min="0" step="0.01" value="'+Number(l.monthly||0).toFixed(2)+'"></div>'+
      '<div class="field"><label for="liRemaining">Residuo</label><input id="liRemaining" type="number" min="0" step="0.01" value="'+(l.remaining==null?'':Number(l.remaining).toFixed(2))+'"></div></div>'+
      '<div class="form-grid form-grid-dates"><div class="field"><label for="liNext">Prossima scadenza</label><input id="liNext" type="date" value="'+esc(l.nextDueDate||'')+'"></div>'+
      '<div class="field"><label for="liEnd">Fine rate ordinarie</label><input id="liEnd" type="date" value="'+esc(l.recurrenceEnd||l.finalDueDate||'')+'"></div></div>'+
      '<div class="form-grid"><div class="field"><label for="liRemainCount">Rate rimanenti</label><input id="liRemainCount" type="number" min="0" step="1" value="'+(l.installmentsRemaining??'')+'"></div>'+
      '<div class="field"><label for="liTotalCount">Rate totali</label><input id="liTotalCount" type="number" min="0" step="1" value="'+(l.installmentsTotal??'')+'"></div></div>'+
      '<div class="form-grid form-grid-final-dates"><div class="field"><label for="liFinalPayment">Pagamento finale</label><input id="liFinalPayment" type="number" min="0" step="0.01" value="'+(Number(l.finalPayment||0)||'')+'"></div>'+
      '<div class="field"><label for="liFinalDate">Data pagamento finale</label><input id="liFinalDate" type="date" value="'+esc(l.finalPaymentDate||'')+'"></div></div>'+
      '<div class="field"><label for="liAccount">Portafoglio previsto</label><select id="liAccount"><option value="">Conto principale</option>'+accountOptions(l.accountId,false)+'</select></div>'+
      '<div class="loan-editor-state"><h3>Stato del finanziamento</h3>'+statusNote+
      '<label class="loan-check-row"><span><b>Completato</b><small>Se attivo, non prevede altre rate</small></span><input id="liCompleted" type="checkbox" '+(l.completed?'checked':'')+'></label>'+
      '<label class="loan-check-row"><span><b>Archiviato</b><small>Escluso dal piano e dalle previsioni</small></span><input id="liArchived" type="checkbox" '+(l.archived?'checked':'')+'></label>'+
      '<label class="loan-check-row"><span><b>Rate ordinarie concluse</b><small>Restano soltanto eventuali pagamenti finali</small></span><input id="liMonthlyPhaseComplete" type="checkbox" '+(l.monthlyPhaseComplete?'checked':'')+'></label>'+
      '</div><div id="liError" class="inline-error" role="alert"></div>'+
      '<button class="primary-button" type="submit">Salva finanziamento</button></form>'+
      (()=>{const next=state.commitments.filter(c=>!c.archived&&c.active!==false&&!c.paidDate&&
        (Number(c.liabilityId)===Number(l.id)||(l.scheduleKey&&c.liabilityKey===l.scheduleKey))&&
        Math.abs(Number(c.amount||0)-Number(l.monthly||0))<0.01)
        .sort((a,b)=>String(a.dueDate).localeCompare(String(b.dueDate)))[0];
        return next?'<div class="sheet-section"><h3>Prossima rata</h3><p class="helper">'+
          esc(dueLabel(next.dueDate))+' · '+money(next.amount)+'</p>'+
          '<button class="secondary-button" type="button" data-pay-commitment="'+next.id+
          '">Segna rata come pagata</button></div>':''})());
    $('#liabilityForm').onsubmit=async e=>{
      e.preventDefault();
      const name=$('#liName').value.trim(),monthly=Math.max(0,Number($('#liMonthly').value||0)),
        due=$('#liNext').value,finished=$('#liCompleted').checked,archived=$('#liArchived').checked,
        phase=$('#liMonthlyPhaseComplete').checked;
      if(!name){$('#liError').textContent='Inserisci il nome del finanziamento.';return}
      if(!finished&&!archived&&!phase&&(!due||monthly<=0)){
        $('#liError').textContent='Per includere le rate servono una rata mensile positiva e la data della prossima scadenza.';
        return;
      }
      if(phase&&!l.monthlyPhaseComplete&&!finished&&!archived){
        if(!confirm('Confermi che tutte le rate ordinarie sono terminate? Se prosegui, le rate mensili non compariranno più nelle previsioni.')){
          return;
        }
      }
      const activeLinked=state.commitments.find(x=>
        !x.archived&&x.active!==false&&!x.paidDate&&
        (Number(x.liabilityId)===Number(l.id)||(l.scheduleKey&&x.liabilityKey===l.scheduleKey))&&
        x.dueDate&&due&&x.dueDate!==due&&
        x.dueDate.slice(0,7)===due.slice(0,7)&&
        Math.abs((parse(x.dueDate)-parse(due))/86400000)<=3&&
        Math.abs(Number(x.amount||0)-monthly)<0.005);
      if(activeLinked&&!phase&&!finished&&!archived){
        $('#liError').textContent='Esiste già una rata non pagata il '+
          dueLabel(activeLinked.dueDate)+'. Per cambiarne la data, apri quella scadenza; non crearne un doppione.';
        return;
      }
      // An old archived loan with the same financing must not be reactivated.
      if(!finished&&!archived){
        const finalAmount=Number($('#liFinalPayment').value||0),finalDate=$('#liFinalDate').value;
        const duplicate=state.liabilities.find(other=>Number(other.id)!==Number(l.id)&&
          !other.archived&&!other.completed&&Math.abs(Number(other.monthly||0)-monthly)<0.005&&
          finalAmount>0&&Math.abs(Number(other.finalPayment||0)-finalAmount)<0.005&&
          finalDate&&other.finalPaymentDate===finalDate);
        if(duplicate){
          $('#liError').textContent='Esiste già il finanziamento attivo "'+
            duplicate.name+'". Non riattivare una seconda copia dello stesso piano.';
          return;
        }
      }
      l.name=name;l.monthly=monthly;
      l.remaining=$('#liRemaining').value===''?null:Math.max(0,Number($('#liRemaining').value));
      l.nextDueDate=due;
      const end=$('#liEnd').value;
      l.finalPayment=Math.max(0,Number($('#liFinalPayment').value||0));
      if(l.finalPayment>0){l.recurrenceEnd=end;l.finalDueDate=end}
      else{l.finalDueDate=end;l.recurrenceEnd=end}
      l.installmentsRemaining=$('#liRemainCount').value===''?null:Number($('#liRemainCount').value);
      l.installmentsTotal=$('#liTotalCount').value===''?null:Number($('#liTotalCount').value);
      l.finalPaymentDate=$('#liFinalDate').value;
      l.accountId=Number($('#liAccount').value)||null;
      l.completed=finished;l.archived=archived;l.monthlyPhaseComplete=phase;
      if(l.completed){l.monthly=0;l.nextDueDate=''}
      await FinanceDB.put('liabilities',l);
      closeSheet();await refresh('Finanziamento aggiornato: verifica il ciclo in Prossimi mesi');
    };
  }

  function openGoal(id=null){
    const g=id?state.goals.find(x=>String(x.id)===String(id)):null,separate=g?.location==='separate';
    openSheet(g?'Obiettivo':'Nuovo obiettivo','<form id="goalForm" class="form">'+
      '<div class="field"><label for="goName">Nome</label><input id="goName" value="'+esc(g?.name||'')+'" required></div>'+
      '<div class="form-grid"><div class="field"><label for="goTarget">Cifra da raggiungere (€)</label><input id="goTarget" type="number" min="0.01" step="0.01" inputmode="decimal" value="'+(g?Number(g.target||0).toFixed(2):'')+'" required></div>'+
      '<div class="field"><label for="goCurrent">Già da parte (€)</label><input id="goCurrent" type="number" min="0" step="0.01" inputmode="decimal" value="'+Number(g?.current||0).toFixed(2)+'"></div></div>'+
      '<div class="field"><label for="goWhere">Dove sono questi soldi</label><select id="goWhere"><option value="wallets"'+(separate?'':' selected')+'>Nei miei portafogli: toglili dal disponibile</option><option value="separate"'+(separate?' selected':'')+'>Altrove: non toccare il disponibile</option></select></div>'+
      '<div class="form-grid"><div class="field"><label for="goDate">Entro quando</label><input id="goDate" type="date" value="'+esc(g?.targetDate||'')+'"></div><div class="field"><label for="goPriority">Priorità</label><select id="goPriority">'+['Alta','Media','Bassa'].map(x=>'<option'+((g?.priority||'Alta')===x?' selected':'')+'>'+x+'</option>').join('')+'</select></div></div>'+
      '<button class="primary-button">Salva obiettivo</button>'+(g?'<button type="button" class="danger-button" id="goDelete">Elimina obiettivo</button>':'')+'</form>');
    $('#goalForm').onsubmit=async e=>{
      e.preventDefault();
      const priority=$('#goPriority').value;
      const value={...(g||{}),name:$('#goName').value.trim(),target:Math.max(0,Number($('#goTarget').value||0)),current:Math.max(0,Number($('#goCurrent').value||0)),location:$('#goWhere').value,targetDate:$('#goDate').value,priority,priorityRank:priority==='Alta'?1:priority==='Media'?2:3,createdAt:g?.createdAt||today()};
      value.completed=value.target>0&&value.current>=value.target;
      if(g)await FinanceDB.put('goals',value);else await FinanceDB.add('goals',value);
      closeSheet();await refresh(value.completed?'Obiettivo raggiunto':'Obiettivo salvato');
    };
    const del=$('#goDelete');if(del)del.onclick=async()=>{if(!confirm('Eliminare l’obiettivo “'+g.name+'”? I soldi restano nei conti. Non si può annullare.'))return;await FinanceDB.remove('goals',g.id);closeSheet();await refresh('Obiettivo eliminato')};
  }
  async function spendGoal(id){
    const g=state.goals.find(x=>String(x.id)===String(id));if(!g)return;
    if(!confirm('Hai già usato i soldi di “'+g.name+'”? Non verranno più tolti dal disponibile. Registra a parte la spesa, se non l’hai fatto.'))return;
    await FinanceDB.put('goals',{...g,spentAt:today()});await refresh('Obiettivo chiuso');
  }
  function contributeGoal(id){
    const g=state.goals.find(x=>String(x.id)===String(id));if(!g)return;
    const source=state.accounts.find(a=>!a.archived&&!a.protected),safe=state.accounts.filter(a=>!a.archived&&a.protected);
    openSheet('Metti da parte','<form id="contributionForm" class="form">'+
      '<div class="field"><label for="coAmount">Importo (€)</label><input id="coAmount" type="number" min="0.01" step="0.01" inputmode="decimal" required autofocus></div>'+
      '<div class="field"><label for="coSource">Dal portafoglio</label><select id="coSource">'+accountOptions(source?.id,false)+'</select></div>'+
      '<div class="field"><label for="coTarget">Dove vanno</label><select id="coTarget"><option value="">Restano lì (li tolgo dal disponibile)</option>'+safe.map((a,i)=>'<option value="'+a.id+'"'+(i===0&&g.location!=='separate'?' selected':'')+'>Sposto su '+esc(a.name)+'</option>').join('')+'</select></div>'+
      '<div id="coError" class="inline-error" role="alert"></div><button class="primary-button">Metti da parte</button></form>');
    $('#contributionForm').onsubmit=async e=>{
      e.preventDefault();const btn=$('#contributionForm .primary-button');if(btn.disabled)return;
      const amount=Number($('#coAmount').value||0),margin=FinanceEngine.accountAvailability(state).margin;
      if(amount>margin&&!confirm('Ti restano '+money(Math.max(0,margin))+' liberi: con questa cifra non copri più tutte le scadenze. Continuare?'))return;
      btn.disabled=true;
      try{
        const result=await FinanceDB.contributeGoal({goalId:g.id,amount,accountId:Number($('#coSource').value),toAccountId:Number($('#coTarget').value)||null,movedBefore:FinanceEngine.goalMoved(g,state),date:today()});
        closeSheet();await refresh(result.completed?'Obiettivo raggiunto':'Messi da parte');
      }catch(err){$('#coError').textContent=err.message;btn.disabled=false}
    };
  }

  function openSettings(){const m=model(),primary=Number(setting('primaryAccountId',m.primary?.id||0)),spending=FinanceEngine.accountAvailability(state).spendingAccountId;openSheet('Impostazioni',`<div class="sheet-section"><h3>Conti</h3><div class="list-card">${state.accounts.filter(a=>!a.archived).map(a=>`<button class="list-row" data-account="${a.id}" type="button"><span class="row-icon">${svg(a.protected?'lock':'wallet')}</span><span class="row-copy"><b>${esc(a.name)}</b><span>${a.protected?'Protetto':esc(a.kind||'Conto')}</span></span><span class="row-value">${money(a.balance)}</span><span class="chevron">›</span></button>`).join('')}</div><button class="text-button" data-new-account type="button">+ Aggiungi conto</button></div><div class="sheet-section"><h3>Stipendio e sicurezza</h3><form id="salarySettings" class="form"><div class="form-grid"><div class="field"><label for="setSalary">Netto mensile</label><input id="setSalary" type="number" min="0" step="0.01" value="${m.salaryNet||''}"></div><div class="field"><label for="setSalaryDate">Prossimo accredito</label><input id="setSalaryDate" type="date" value="${m.salary}"></div></div><div class="field"><label for="setPrimary">Conto principale per addebiti</label><select id="setPrimary">${accountOptions(primary,false)}</select></div><p class="helper">I budget sono condivisi fra tutti i portafogli spendibili. Il conto principale è solo il riferimento per gli addebiti senza conto assegnato.</p><div class="field"><label for="setCushion">Cuscinetto a settimana per svago e imprevisti (€)</label><input id="setCushion" type="number" min="0" step="1" inputmode="decimal" value="${Number(setting('weeklyCushion',30))}"></div><div class="field"><label for="setDecCushion">Cuscinetto a settimana nel ciclo di dicembre (€)</label><input id="setDecCushion" type="number" min="0" step="1" inputmode="decimal" value="${Number(setting('decemberCushion',50))}"></div><button class="secondary-button">Aggiorna</button></form></div><div class="sheet-section"><h3>Categorie spesa extra</h3><div id="categoryChips" class="category-chips">${categoryChips()}</div><div class="category-add"><input id="categoryName" placeholder="Nuova categoria"><button id="addCategory" class="secondary-button" type="button">Aggiungi</button></div><p class="helper">Tracciano spese senza trasformarle in budget mensili.</p></div><div class="sheet-section"><h3>Dati</h3><div class="stack"><button class="secondary-button" data-backup type="button">Esporta backup</button><button class="secondary-button" data-incremental-import type="button">Applica aggiornamento privato</button><p class="helper">Modifica soltanto le voci previste nel file, dopo la verifica. Saldi e movimenti non vengono toccati.</p><details class="payment-fields"><summary>Ripristino e strumenti avanzati</summary><button class="secondary-button" data-import type="button">Ripristina backup completo</button><button class="secondary-button" data-import-plan type="button">Importa piano completo (precedente formato)</button><p class="helper">Il ripristino sostituisce i dati locali. Prima esporta un backup.</p></details><button class="danger-button" data-reset type="button">Azzera dati locali</button></div></div>
  <div class="sheet-section app-version-panel">
    <h3>Aggiornamenti dell’app</h3>
    <p class="helper">Versione installata: <strong id="finanzeVersionLabel">Rilevamento...</strong></p>
    <button class="secondary-button" type="button" data-check-updates>Verifica aggiornamenti e ricarica</button>
    <p id="finanzeUpdateStatus" class="helper" role="status" aria-live="polite"></p>
    <p class="helper">L’aggiornamento non cancella conti, movimenti o piani salvati su questo dispositivo.</p>
  </div>`);$('#salarySettings').onsubmit=async e=>{e.preventDefault();await saveSetting('salaryNet',Number($('#setSalary').value||0));await saveSetting('nextSalaryDate',$('#setSalaryDate').value);await saveSetting('primaryAccountId',Number($('#setPrimary').value)||null);await saveSetting('weeklyCushion',Math.max(0,Number($('#setCushion').value)||0));await saveSetting('decemberCushion',Math.max(0,Number($('#setDecCushion').value)||0));closeSheet();await refresh('Impostazioni aggiornate')};$('#addCategory').onclick=async()=>{const value=$('#categoryName').value.trim();if(!value)return;if(!customCategories.some(x=>norm(x)===norm(value)))customCategories.push(value);await saveCustomCategories();$('#categoryName').value='';$('#categoryChips').innerHTML=categoryChips()}}
  function categoryChips(){return customCategories.length?customCategories.map((c,i)=>`<button type="button" data-remove-category="${i}">${esc(c)} ×</button>`).join(''):'<span class="helper">Nessuna categoria extra.</span>'}
  async function saveCustomCategories(){customCategories=[...new Map(customCategories.map(x=>[norm(x),x])).values()].filter(Boolean);await saveSetting(CATEGORY_KEY,customCategories)}

  function openSpendDetail(){
    const v=FinanceEngine.accountAvailability(state,new Date()),primary=v.primary,spending=v.spending;
    const rows=v.accounts.filter(a=>!a.protected).map(a=>
      '<div class="availability-account-detail"><h3>'+esc(a.name)+'</h3>'+
        '<div class="allocation-list">'+
          '<div class="allocation-row"><span>Saldo attuale</span><strong>'+money(a.balance)+'</strong></div>'+
          '<div class="allocation-row"><span>'+(a.manual?'Spese manuali previste':'Addebiti non pagati')+'</span><strong>− '+money(a.reservedDue)+'</strong></div>'+
          (a.budgetReserved?'<div class="allocation-row"><span>Budget quotidiano riservato</span><strong>− '+money(a.budgetReserved)+'</strong></div>':'')+
          '<div class="allocation-row fixed"><span>Non impegnati</span><strong>'+money(a.free)+'</strong></div>'+
        '</div>'+
        (a.manual?'<p class="helper">Nessun addebito automatico. Le spese manuali previste sono coperte dalla liquidità complessiva.</p>':'')+
        (a.shortfall?'<p class="availability-shortfall">Mancano '+money(a.shortfall)+' per coprire gli impegni attribuiti a questo conto.</p>':'')+
      '</div>').join('');
    const due=v.obligations.slice().sort((a,b)=>String(a.dueDate).localeCompare(String(b.dueDate)));
    const dueRows=due.map(d=>{
      const account=v.accounts.find(a=>Number(a.id)===Number(d.accountId));
      return '<div class="allocation-row availability-due-line"><span><b>'+esc(d.name)+'</b>'+
        '<small>'+esc(dueLabel(d.dueDate))+' · '+esc(d.wedding?'Matrimonio · quota personale':account?.name||'Conto da verificare')+
        (d.projected?' · Previsione':'')+(d.assumed?' · Conto attribuito automaticamente':'')+
        '</small></span><strong>'+money(d.amount)+'</strong></div>';
    }).join('');
    openSheet('Quanto resta davvero',
      '<div class="sheet-section availability-detail-top">'+
        '<div class="kpi-grid"><div class="kpi"><small>Liquidità totale</small><strong>'+money(v.liquid)+'</strong></div>'+
        '<div class="kpi"><small>Dopo le scadenze</small><strong>'+money(v.margin)+'</strong></div></div>'+
        '<p class="helper">Tolti anche '+money(v.needTotal)+' per budget e cuscinetto, '+(v.free<0?'mancano '+money(-v.free):'restano liberi '+money(v.free))+'. I risparmi protetti sono esclusi.</p></div>'+
      (v.goalItems.length?'<div class="sheet-section"><h3>Messi da parte per obiettivi · '+money(v.goalReserved)+'</h3><div class="allocation-list">'+v.goalItems.map(x=>'<div class="allocation-row"><span>'+esc(x.name)+'</span><strong>'+money(x.amount)+'</strong></div>').join('')+'</div></div>':'')+
      '<div class="sheet-section"><h3>Conto per conto</h3>'+rows+(v.manualWeddingReserved?'<p class="helper">Pagamenti Matrimonio da coprire dalla liquidità complessiva: '+money(v.manualWeddingReserved)+'</p>':'')+'</div>'+
      '<div class="sheet-section"><h3>Scadenze da coprire entro il '+esc(dueLabel(v.salary))+
        ' · '+money(v.totalReserved)+'</h3>'+
        (dueRows?'<div class="allocation-list">'+dueRows+'</div>':'<p class="helper">Non ci sono scadenze non pagate registrate.</p>')+
        '</div>'+
      '<p class="helper availability-disclaimer">Importi e date si basano sui dati presenti nell’app.</p>');
  }

  async function exportBackup(){
    const payload=await FinanceDB.exportAll(),name=`finanze-backup-${today()}.json`,text=JSON.stringify(payload,null,2);
    const file=typeof File==='function'?new File([text],name,{type:'application/json'}):null;
    let saved=false;
    // Su iPhone il foglio di condivisione permette "Salva su File".
    if(file&&matchMedia('(pointer: coarse)').matches&&navigator.canShare?.({files:[file]})){
      try{await navigator.share({files:[file]});saved=true}catch(err){if(err?.name==='AbortError')return}
    }
    if(!saved){const url=URL.createObjectURL(new Blob([text],{type:'application/json'})),a=document.createElement('a');a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000)}
    await saveSetting('lastBackupAt',today());render();toast('Backup esportato');
  }
  async function importIncremental(file){
    if(!file)return;
    try{
      if(file.size>262144)throw Error('File troppo grande.');
      const patch=JSON.parse(await file.text());await load();
      const p=FinanceDB.prepareIncremental(state,patch);
      if(p.skipped){toast('Aggiornamento già applicato. Nessun dato modificato.');return}
      const describe=v=>typeof v==='number'?money(v):v===null?'Non impostata':v.archived?'Archiviata':v.active===false?'Disattivata':money(v.amount)+(v.dueDate?' · '+dueLabel(v.dueDate):'')+(v.recurrenceEnd?' · termina '+dueLabel(v.recurrenceEnd):'')+(v.estimated?' · stimata':'');
      openSheet('Verifica aggiornamento','<p class="helper">Saranno modificate solo queste voci. Nessun saldo o movimento sarà cambiato.</p><div class="allocation-list">'+p.rows.map(row=>'<div class="incremental-row"><b>'+esc(row.label)+'</b><small>Prima: '+esc(describe(row.before))+'</small><small>Dopo: '+esc(describe(row.after))+'</small></div>').join('')+'</div><p id="incrementalError" class="inline-error" role="alert"></p><button id="incrementalApply" type="button" class="primary-button">Applica '+p.rows.length+' modifiche</button><button type="button" class="secondary-button" data-close-sheet>Annulla</button>');
      $('#incrementalApply').onclick=async()=>{const btn=$('#incrementalApply');if(btn.disabled)return;btn.disabled=true;try{const result=await FinanceDB.applyIncremental(patch);closeSheet();await refresh(result.skipped?'Aggiornamento già applicato':'Aggiornamento applicato');document.dispatchEvent(new Event('finanze:wedding-movements-changed'))}catch(err){$('#incrementalError').textContent=err.message;btn.disabled=false}};
    }catch(err){toast(err.message||'Aggiornamento non valido')}
  }
  async function importBackup(file){if(!file)return;try{const data=JSON.parse(await file.text());if(data.kind==='finanze-incremental-update'){await importIncremental(file);return}if(!confirm('Ripristinare il backup completo? I dati locali attuali saranno sostituiti. Esporta prima un backup di sicurezza.'))return;await FinanceDB.importAll(data);location.reload()}catch{toast('Backup non valido')}}
  async function refresh(message=''){await load();await maintain();await load();render();if(message)toast(message)}
  function showPlan(name){
    planPanel=name;
    $$('[data-plan-tab]').forEach(b=>{const on=b.dataset.planTab===name;b.classList.toggle('active',on);b.setAttribute('aria-pressed',String(on))});
    $$('[data-panel]').forEach(p=>p.hidden=p.dataset.panel!==name);
  }
  function switchView(view){$$('.view').forEach(v=>v.classList.toggle('active',v.id===`view-${view}`));$$('.tab').forEach(t=>{const a=t.dataset.view===(view==='wedding'?'goals':view);t.classList.toggle('active',a);t.setAttribute('aria-current',a?'page':'false')});window.scrollTo({top:0,behavior:'instant'})}

  function bind(){document.addEventListener('click',e=>{
    const jump=e.target.closest('[data-jump-loans]');
    if(jump){
      closeSheet();
      switchView('plan');
      const title=$('#loanManagementTitle');
      showPlan('loans');
      if(title)requestAnimationFrame(()=>{
        title.scrollIntoView({block:'start',behavior:'smooth'});
        title.focus({preventScroll:true});
      });
      return;
    }
    const planJump=e.target.closest('[data-plan-jump]');
    if(planJump){
      const target=document.getElementById(planJump.dataset.planJump);
      if(target){const panel=target.closest('[data-panel]');if(panel)showPlan(panel.dataset.panel);}
      target?.scrollIntoView({block:'start',behavior:'smooth'});
      target?.querySelector('h2')?.focus({preventScroll:true});
      return;
    }
    const snooze=e.target.closest('[data-snooze-activity]');if(snooze){snoozeActivity(snooze.dataset.snoozeActivity).catch(err=>toast(err.message||'Rinvio non riuscito'));return}
    if(e.target.closest('#homeDueFoot')){allDuesOpen=!allDuesOpen;renderToday();return}
    const tabbed=e.target.closest('[data-plan-tab]');if(tabbed){showPlan(tabbed.dataset.planTab);return}
    if(e.target.closest('#fab')){openQuickAdd();return}
    const homeTab=e.target.closest('[data-home-tab]');if(homeTab){showHomeTab(homeTab.dataset.homeTab);return}
    if(e.target.closest('[data-new-account]')){newAccount();return}
    if(e.target.closest('#homeActivityMore')){allActivities=!allActivities;renderToday();return}
    if(e.target.closest('[data-open-salary-forecast]')){openSalaryForecast();return}
    if(e.target.closest('[data-open-salary]')){switchView('today');showHomeTab('math');const guide=$('#salaryGuide');guide.open=true;guide.scrollIntoView({block:'start'});$('#salaryGuideAmount')?.focus();return}
    if(e.target.closest('[data-incremental-import]')){$('#incrementalFileInput').click();return}
    if(e.target.closest('[data-open-expense]')){openQuickAdd('expense');return}
    if(e.target.closest('#movementLoadMore')){movementLimit+=30;renderMovements();return}
    if(e.target.closest('#scheduledExpand')){scheduledExpanded=!scheduledExpanded;renderPlan();return}
    if(e.target.closest('#homeManageAccounts')){openSettings();return}
    const nav=e.target.closest('[data-view]');if(nav){if($('#sheet').classList.contains('open'))closeSheet();switchView(nav.dataset.view);return}if(e.target.closest('#quickAdd')){openQuickAdd();return}if(e.target.closest('#settingsBtn')){openSettings();return}if(e.target.closest('[data-close-sheet]')||e.target.id==='sheetBackdrop'){closeSheet();return}const wa=e.target.closest('[data-wallet-action]');if(wa){openQuickAdd(wa.dataset.walletAction,wa.dataset.walletId);return}const qm=e.target.closest('[data-quick-mode]');if(qm){openQuickAdd(qm.dataset.quickMode);return}const acc=e.target.closest('[data-account]');if(acc){openAccount(acc.dataset.account);return}const mov=e.target.closest('[data-movement]');if(mov){openMovement(mov.dataset.movement);return}const bud=e.target.closest('[data-budget]');if(bud){openBudget(bud.dataset.budget);return}const loanForecast=e.target.closest('[data-forecast-liability]');if(loanForecast){openLoanForecast(loanForecast.dataset.forecastLiability,loanForecast.dataset.forecastDate);return}const forecast=e.target.closest('[data-forecast-commitment]');if(forecast){openForecast(forecast.dataset.forecastCommitment,forecast.dataset.forecastDate);return}const com=e.target.closest('[data-commitment]');if(com){openCommitment(com.dataset.commitment);return}const pay=e.target.closest('[data-pay-commitment]');if(pay){payCommitment(pay.dataset.payCommitment);return}const li=e.target.closest('[data-liability]');if(li){openLiability(li.dataset.liability);return}const goal=e.target.closest('[data-goal]');if(goal){openGoal(goal.dataset.goal);return}const spent=e.target.closest('[data-goal-spent]');if(spent){spendGoal(spent.dataset.goalSpent).catch(err=>toast(err.message));return}const contribute=e.target.closest('[data-contribute]');if(contribute){contributeGoal(contribute.dataset.contribute);return}const filter=e.target.closest('[data-filter]');if(filter){movementFilter=filter.dataset.filter;movementLimit=30;renderMovements();return}const remove=e.target.closest('[data-remove-category]');if(remove){const i=Number(remove.dataset.removeCategory);if(customCategories[i]!=null){customCategories.splice(i,1);saveCustomCategories().then(()=>{$('#categoryChips').innerHTML=categoryChips()})}return}if(e.target.closest('[data-new-budget]')){openBudget();return}if(e.target.closest('[data-new-commitment]')){openCommitment();return}if(e.target.closest('[data-new-goal]')){openGoal();return}if(e.target.closest('[data-new-account]')){newAccount();return}if(e.target.closest('[data-backup]')){exportBackup();return}if(e.target.closest('[data-import]')){$('#backupInput').click();return}if(e.target.closest('[data-reset]')){if(confirm('Vuoi davvero cancellare tutti i dati locali?')){document.dispatchEvent(new Event('finanze:data-reset'));FinanceDB.clearAll().then(()=>location.reload())}return}if(e.target.closest('#spendCard')){openSpendDetail();return}});$('#movementSearch')?.addEventListener('input',e=>{
    movementQuery=e.target.value;
    movementLimit=30;
    renderMovements();
  });
  $('#incrementalFileInput').addEventListener('change',e=>{const file=e.target.files?.[0];e.target.value='';importIncremental(file)});
  $('#backupInput').addEventListener('change',e=>{const file=e.target.files?.[0];e.target.value='';importBackup(file)});document.addEventListener('keydown',e=>{if(!$('#sheet').classList.contains('open')||$('#weddingDialog')?.open)return;if(e.key==='Escape'){e.preventDefault();closeSheet();return}if(e.key==='Tab'){const nodes=$$('button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),a[href],summary', $('#sheet')).filter(x=>x.getClientRects().length);if(!nodes.length)return;const first=nodes[0],last=nodes[nodes.length-1];if(e.shiftKey&&document.activeElement===first){e.preventDefault();last.focus()}else if(!e.shiftKey&&document.activeElement===last){e.preventDefault();first.focus()}}})}

  document.addEventListener('finanze:wedding-changed',()=>refresh().catch(console.error));
  document.addEventListener('finanze:finance-changed',()=>refresh().catch(err=>{console.error(err);toast('Impossibile aggiornare i saldi')}));

  async function init(){try{await load();await consumeRatePatch();await maintain();await load();render();bind();document.addEventListener('visibilitychange',checkDayChange);window.addEventListener('focus',checkDayChange);window.addEventListener('pageshow',checkDayChange);setInterval(checkDayChange,30000);if('serviceWorker'in navigator)navigator.serviceWorker.register('./sw.js').then(r=>r.update()).catch(()=>{})}catch(err){console.error(err);toast('Errore nel caricamento dei dati')}requestAnimationFrame(()=>setTimeout(()=>$('#boot').classList.add('hide'),120))}
  return{init,openSheet,closeSheet,toast,state:()=>state};
})();
document.addEventListener('DOMContentLoaded',FinanceApp.init);
