/* Finanze — interazioni. Legge i dati, non li modifica mai. */
(()=>{
  const $=(s,r=document)=>r.querySelector(s),$$=(s,r=document)=>[...r.querySelectorAll(s)];
  const still=()=>matchMedia('(prefers-reduced-motion: reduce)').matches||document.documentElement.dataset.motion==='off';
  const euro=n=>new Intl.NumberFormat('it-IT',{style:'currency',currency:'EUR',useGrouping:'always'}).format(Number(n||0));
  const day=new Intl.DateTimeFormat('it-IT',{day:'numeric',month:'short'});
  const noon=s=>new Date(s+'T12:00:00');
  const between=(a,b)=>Math.round((noon(b)-noon(a))/864e5);
  const el=(tag,cls,text)=>{const n=document.createElement(tag);if(cls)n.className=cls;if(text!=null)n.textContent=text;return n};

  async function snapshot(){
    const keys=['accounts','budgets','commitments','liabilities','settings','weddingProjects'];
    const rows=await Promise.all(keys.map(k=>FinanceDB.getAll(k)));
    return Object.fromEntries(keys.map((k,i)=>[k,rows[i]]));
  }

  /* Righello del ciclo: da uno stipendio al prossimo, con oggi e le uscite ancora da pagare. */
  function ruler(data){
    const card=$('#spendCard');if(!card)return;
    $('.cycle-ruler',card)?.remove();return;
    const a=FinanceEngine.accountAvailability(data,new Date());
    const total=between(a.cycleStart,a.salary),gone=between(a.cycleStart,a.today),left=between(a.today,a.salary);
    if(!(total>0))return;
    const at=d=>Math.min(100,Math.max(0,between(a.cycleStart,d)/total*100));
    const box=el('span','cycle-ruler'),track=el('span','cycle-track');
    track.setAttribute('aria-hidden','true');
    const fill=el('i','cycle-fill');fill.style.width=at(a.today)+'%';track.append(fill);
    const byDay=new Map();
    for(const o of a.obligations){const d=o.dueDate<a.today?a.today:o.dueDate;byDay.set(d,(byDay.get(d)||0)+Number(o.amount||0))}
    const max=Math.max(1,...byDay.values());
    for(const [d,sum] of byDay){const n=el('i','cycle-due');n.style.left=at(d)+'%';n.style.height=(8+14*sum/max)+'px';track.append(n)}
    const now=el('i','cycle-now');now.style.left=at(a.today)+'%';track.append(now);
    const legend=el('span','cycle-legend');
    const countdown=left<=0?'Stipendio atteso oggi':left===1?'Domani lo stipendio':left+' giorni allo stipendio';
    legend.append(el('span','',day.format(noon(a.cycleStart))),el('b','',countdown),el('span','',day.format(noon(a.salary))));
    box.append(track,legend);
    box.dataset.day=String(gone);
    $('.spend-meta',card).before(box);
    card.setAttribute('aria-label',$('#spendLabel').textContent+' '+$('#spendValue').textContent+'. '+countdown+'. Apri il dettaglio del saldo e degli impegni.');
  }

  /* Riepilogo visibile anche a sezione chiusa. */
  function glance(id,text,alert){
    const summary=$('#'+id+'>summary');if(!summary)return;
    let n=$('.fold-meta',summary);
    if(!n){n=el('span','fold-meta');summary.append(n)}
    n.textContent=text;n.classList.toggle('alert',!!alert);
  }
  function folds(data){
    const loans=data.liabilities.filter(l=>!l.completed&&!l.archived).length;
    glance('loanFold',loans?loans+(loans===1?' attivo':' attivi'):'Nessuno');
    const budgets=data.budgets.filter(b=>!b.archived&&FinanceEngine.budgetTarget(b)>0);
    const over=budgets.filter(b=>Number(b.spent||0)>FinanceEngine.budgetTarget(b)).length;
    const rest=budgets.reduce((s,b)=>s+Math.max(0,FinanceEngine.budgetTarget(b)-Number(b.spent||0)),0);
    glance('budgetFold',!budgets.length?'Da impostare':over?over+(over===1?' superato':' superati'):'Restano '+euro(rest),over);
  }

  let queued=false,run=0;
  function refresh(){
    if(queued)return;queued=true;
    requestAnimationFrame(async()=>{
      queued=false;const mine=++run;
      try{const data=await snapshot();if(mine!==run)return;ruler(data);folds(data)}catch(e){console.warn(e)}
    });
  }

  /* Barra in basso: indicatore che scorre e pagina che entra dal lato giusto. */
  function navigation(){
    const bar=$('.tabbar'),tabs=$$('.tab',bar),order=['plan','today','movements','wallets','goals','wedding'];
    const pill=el('i','tab-indicator');pill.setAttribute('aria-hidden','true');bar.prepend(pill);
    let current='today';
    const sync=()=>{
      const view=$('.view.active');if(!view)return;
      const name=view.id.replace('view-',''),i=tabs.findIndex(t=>t.classList.contains('active'));
      pill.style.setProperty('--tab',String(Math.max(0,i)));pill.hidden=i<0;
      if(name===current)return;
      const forward=order.indexOf(name)>order.indexOf(current);current=name;
      $$('.view').forEach(v=>v.classList.remove('enter-next','enter-prev'));
      if(!still()){void view.offsetWidth;view.classList.add(forward?'enter-next':'enter-prev')}
    };
    const watch=new MutationObserver(sync);
    $$('.view').forEach(v=>watch.observe(v,{attributes:true,attributeFilter:['class']}));
    sync();
  }

  /* Trascina l'intestazione del pannello verso il basso per chiuderlo. Il pulsante × resta. */
  function sheetDrag(){
    const sheet=$('#sheet'),handles=[$('.sheet-grabber',sheet),$('.sheet-head',sheet)];
    let start=null,dy=0,t0=0;
    const reset=()=>{sheet.classList.remove('dragging');sheet.style.transform='';start=null;dy=0};
    handles.forEach(h=>{
      h.addEventListener('pointerdown',e=>{if(e.target.closest('button')||!e.isPrimary)return;start=e.clientY;t0=e.timeStamp;dy=0;h.setPointerCapture(e.pointerId);sheet.classList.add('dragging')});
      h.addEventListener('pointermove',e=>{if(start==null)return;dy=Math.max(0,e.clientY-start);sheet.style.transform='translate(-50%,'+dy+'px)'});
      h.addEventListener('pointerup',e=>{
        if(start==null)return;
        const close=dy>120||(dy>40&&dy/Math.max(1,e.timeStamp-t0)>.6);
        reset();if(close)$('[data-close-sheet]',sheet).click();
      });
      h.addEventListener('pointercancel',reset);
    });
  }

  document.addEventListener('DOMContentLoaded',()=>{
    navigation();sheetDrag();
    const watch=new MutationObserver(refresh);
    ['#spendValue','#spendDaily','#spendDays','#spendLabel','#budgetList','#liabilityList'].forEach(s=>{const n=$(s);if(n)watch.observe(n,{childList:true})});
    refresh();
  });
})();
