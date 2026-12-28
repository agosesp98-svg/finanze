/* Finanze — allinea saldi, suggerimenti di spesa, budget residuo, avviso doppioni,
   promemoria backup e scadenze nel calendario. */
(()=>{
  const norm=s=>String(s||'').trim().toLocaleLowerCase('it-IT');
  const cents=n=>Math.round((Number(n)+Number.EPSILON)*100)/100;
  const days=(a,b)=>Math.abs(Date.parse(a+'T12:00:00Z')-Date.parse(b+'T12:00:00Z'))/86400000;
  const shift=(day,n)=>new Date(Date.parse(day+'T12:00:00Z')+n*86400000).toISOString().slice(0,10);
  const open=c=>!c.archived&&c.active!==false&&!c.paidDate&&c.dueDate;

  /* I nomi usati più spesso negli ultimi quattro mesi, con conto e categoria dell'ultima volta. */
  function suggestions(movements,today,limit=6,planned=[]){
    const from=shift(today,-120),seen=new Map(),bills=new Set(planned.map(c=>norm(c.name)));
    for(const m of movements){
      const key=norm(m.title);
      if(m.type!=='expense'||m.date<from||m.commitmentId!=null||m.liabilityId!=null||m.weddingProjectId||!key||key==='spesa'||bills.has(key))continue;
      const item=seen.get(key)||{count:0,last:null};
      item.count++;
      if(!item.last||m.date>item.last.date||m.date===item.last.date&&Number(m.id)>Number(item.last.id))item.last=m;
      seen.set(key,item);
    }
    return [...seen.values()].sort((a,b)=>b.count-a.count||String(b.last.date).localeCompare(a.last.date)).slice(0,limit)
      .map(({last})=>({title:last.title,accountId:last.accountId,budgetId:last.budgetId??null,category:last.category||''}));
  }

  /* La stessa uscita inserita due volte: in Piano e in Matrimonio, oppure due volte in Piano. */
  function duplicates(commitments,wedding,ignored=[]){
    const found=[],live=commitments.filter(open);
    const same=(a,b)=>Math.abs(Number(a)-Number(b))<.005;
    for(const c of live)for(const w of wedding){
      const supplier=norm(String(w.name).split('·')[0]),key='w:'+c.id+':'+w.supplierId+':'+w.installmentId;
      if(supplier&&norm(c.name).includes(supplier)&&same(c.amount,w.amount)&&days(c.dueDate,w.dueDate)<=31&&!ignored.includes(key))
        found.push({key,type:'wedding',commitment:c,wedding:w});
    }
    live.forEach((a,i)=>live.slice(i+1).forEach(b=>{
      const key='c:'+a.id+':'+b.id;
      if(norm(a.name)===norm(b.name)&&same(a.amount,b.amount)&&days(a.dueDate,b.dueDate)<=10&&!ignored.includes(key))
        found.push({key,type:'commitment',commitment:a,other:b});
    }));
    return found;
  }

  function calendar(items,stamp){
    const text=s=>String(s).replace(/\\/g,'\\\\').replace(/\n/g,'\\n').replace(/([,;])/g,'\\$1');
    const lines=['BEGIN:VCALENDAR','VERSION:2.0','PRODID:-//Finanze//Scadenze//IT','CALSCALE:GREGORIAN'];
    for(const x of items)lines.push('BEGIN:VEVENT','UID:'+x.uid+'@finanze','DTSTAMP:'+stamp,
      'DTSTART;VALUE=DATE:'+x.date.replace(/-/g,''),'DTEND;VALUE=DATE:'+shift(x.date,1).replace(/-/g,''),
      'SUMMARY:'+text(x.title),'BEGIN:VALARM','ACTION:DISPLAY','DESCRIPTION:'+text(x.title),'TRIGGER:-PT15H','END:VALARM','END:VEVENT');
    lines.push('END:VCALENDAR');
    return lines.join('\r\n')+'\r\n';
  }

  if(typeof module!=='undefined'){module.exports={suggestions,duplicates,calendar};return}

  const $=(s,r=document)=>r.querySelector(s),$$=(s,r=document)=>[...r.querySelectorAll(s)];
  const euro=new Intl.NumberFormat('it-IT',{style:'currency',currency:'EUR'}),money=n=>euro.format(Number(n)||0);
  const dayFmt=new Intl.DateTimeFormat('it-IT',{day:'numeric',month:'long'}),when=d=>dayFmt.format(FinanceEngine.parse(d));
  const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const today=()=>FinanceEngine.iso(new Date());
  const data=()=>FinanceApp.state();
  const setting=key=>data().settings.find(x=>x.key===key)?.value;
  const keep=(key,value)=>FinanceDB.put('settings',{key,value});
  const changed=()=>document.dispatchEvent(new Event('finanze:finance-changed'));
  const obligations=()=>FinanceEngine.weddingObligations(data().weddingProjects);

  /* ---------- Allinea saldi ---------- */
  function openAlign(){
    const accounts=data().accounts.filter(a=>!a.archived);
    const categories=data().budgets.filter(b=>!b.archived&&FinanceEngine.budgetTarget(b)>0);
    FinanceApp.openSheet('Allinea saldi','<form id="alignForm" class="form">'+
      '<p class="helper">Scrivi quanto c’è davvero. Cambia solo i conti che non tornano.</p>'+
      accounts.map(a=>'<div class="align-row" data-id="'+a.id+'"><div class="align-head"><label for="al'+a.id+'">'+esc(a.name)+'</label>'+
        '<input id="al'+a.id+'" type="number" inputmode="decimal" step="0.01" min="0" value="'+Number(a.balance||0).toFixed(2)+'"></div>'+
        '<div class="align-extra" hidden><p class="align-diff"></p>'+
        '<select aria-label="Come registrare la differenza di '+esc(a.name)+'"></select>'+
        '<div class="align-expense" hidden><input type="text" autocomplete="off" aria-label="Che cos’era" placeholder="Che cos’era?">'+
        '<select aria-label="Categoria"><option value="">Da classificare</option>'+categories.map(b=>'<option value="'+b.id+'">'+esc(b.name)+'</option>').join('')+'</select></div></div></div>').join('')+
      '<label class="check-row align-transfer" hidden><input type="checkbox" id="alTransfer"><span></span></label>'+
      '<div class="inline-error" role="alert" id="alError"></div><button class="primary-button" type="submit" disabled>Salva i saldi</button></form>');
    const form=$('#alignForm'),button=$('.primary-button',form),transfer=$('.align-transfer',form);
    const rows=()=>$$('.align-row',form).map(row=>{
      const account=accounts.find(a=>String(a.id)===row.dataset.id),raw=$('.align-head input',row).value;
      return{row,account,value:raw===''?null:cents(raw),diff:raw===''?0:cents(Number(raw)-Number(account.balance||0))};
    });
    const pair=list=>{const c=list.filter(x=>x.diff);return c.length===2&&Math.abs(c[0].diff+c[1].diff)<.005?c.sort((a,b)=>a.diff-b.diff):null};
    const paint=()=>{
      const list=rows(),two=pair(list);
      transfer.hidden=!two;
      if(two)$('span',transfer).textContent='Sono '+money(two[1].diff)+' spostati da '+two[0].account.name+' a '+two[1].account.name;
      else $('input',transfer).checked=false;
      const moving=$('input',transfer).checked;
      for(const x of list){
        const extra=$('.align-extra',x.row),select=$('select',extra);
        extra.hidden=!x.diff||moving;
        const sign=x.diff<0?'out':'in';
        if(x.diff&&select.dataset.sign!==sign){
          select.dataset.sign=sign;
          select.innerHTML='<option value="fix">Solo correzione del saldo</option><option value="move">'+(sign==='out'?'Spesa che non avevo registrato':'Entrata che non avevo registrato')+'</option>';
        }
        $('.align-diff',extra).textContent=x.diff?(x.diff<0?'Mancano ':'Ci sono in più ')+money(Math.abs(x.diff)):'';
        const named=$('.align-expense',extra);
        named.hidden=select.value!=='move';
        $('select',named).hidden=sign==='in';
      }
      button.disabled=!list.some(x=>x.diff);
    };
    form.addEventListener('input',paint);form.addEventListener('change',paint);
    form.onsubmit=async e=>{
      e.preventDefault();if(button.disabled)return;
      const list=rows().filter(x=>x.diff),error=$('#alError');
      if(list.some(x=>x.value<0)){error.textContent='Un saldo non può essere negativo.';return}
      button.disabled=true;
      const date=today(),cycle=FinanceEngine.cycleStart(data().settings,new Date());
      try{
        const two=$('input',transfer).checked&&pair(list);
        if(two)await FinanceDB.recordTransfer({amount:two[1].diff,accountId:two[0].account.id,toAccountId:two[1].account.id,date});
        else for(const x of list){
          const extra=$('.align-extra',x.row);
          if($('select',extra).value==='move'){
            const type=x.diff<0?'expense':'income';
            const budget=type==='expense'?categories.find(b=>String(b.id)===$('.align-expense select',extra).value):null;
            await FinanceDB.recordMovement({type,date,title:$('.align-expense input',extra).value.trim()||budget?.name||'',amount:Math.abs(x.diff),
              accountId:x.account.id,budgetId:budget?.id??null,category:budget?.name||(type==='expense'?'Da classificare':''),budgetCycle:cycle});
          }else await FinanceDB.saveAccount({...x.account,balance:x.value},date);
        }
        FinanceApp.closeSheet();changed();FinanceApp.toast('Saldi allineati');
      }catch(err){changed();error.textContent=(err.message||'Salvataggio non riuscito.')+' Chiudi e riapri per vedere i saldi aggiornati.'}
    };
  }

  /* ---------- Suggerimenti e budget nel foglio della spesa ---------- */
  function enhanceExpense(form){
    if(form.dataset.extras||!$('#mvCategory',form))return;form.dataset.extras='1';
    const title=$('#mvTitle',form),list=suggestions(data().movements,today(),6,data().commitments);
    if(list.length){
      const host=document.createElement('div');host.className='choice-chips suggest-chips';host.setAttribute('role','group');host.setAttribute('aria-label','Spese frequenti');
      host.innerHTML=list.map((s,i)=>'<button type="button" data-suggest="'+i+'">'+esc(s.title)+'</button>').join('');
      $('#mvAmount',form).closest('.field').after(host);
      const mark=()=>$$('button',host).forEach(b=>{const on=list[Number(b.dataset.suggest)].title===title.value;b.classList.toggle('active',on);b.setAttribute('aria-pressed',String(on))});
      title.addEventListener('input',mark);mark();
      host.addEventListener('click',e=>{
        const chip=e.target.closest('[data-suggest]');if(!chip)return;
        const s=list[Number(chip.dataset.suggest)],select=$('#mvCategory',form),account=$('#mvAccount',form);
        title.value=s.title;
        const wanted=s.budgetId!=null?'budget:'+s.budgetId:s.category?'custom:'+encodeURIComponent(s.category):'';
        select.value=[...select.options].some(o=>o.value===wanted)?wanted:'';
        $$('#mvChips button',form).forEach(b=>{const on=b.dataset.chip===select.value;b.classList.toggle('active',on);b.setAttribute('aria-pressed',String(on))});
        if([...account.options].some(o=>o.value===String(s.accountId))){account.value=String(s.accountId);account.dispatchEvent(new Event('change',{bubbles:true}))}
        mark();paint();
      });
    }
    const note=document.createElement('p');note.className='budget-left';note.setAttribute('aria-live','polite');
    $('#mvChips',form).after(note);
    const paint=()=>{
      const value=$('#mvCategory',form).value,b=value.startsWith('budget:')&&data().budgets.find(x=>String(x.id)===value.slice(7));
      note.hidden=!b;if(!b)return;
      const amount=Number($('#mvAmount',form).value)||0,left=cents(FinanceEngine.budgetTarget(b)-Number(b.spent||0)-amount);
      note.classList.toggle('over',left<0);
      note.textContent=left<0?'Budget superato di '+money(-left):(amount?'Dopo questa spesa restano ':'Nel budget restano ')+money(left);
    };
    form.addEventListener('input',paint);form.addEventListener('finanze:filled',paint);
    $('#mvChips',form).addEventListener('click',paint);
    paint();
    // Il tastierino crea il suo display subito dopo: il residuo va lì, senza occupare una riga in più.
    setTimeout(()=>$('.pad-screen',form)?.append(note));
  }

  /* ---------- Avvisi in Home: doppioni e backup ---------- */
  const card=(title,text,actions)=>'<article class="activity-card"><div class="activity-card-head"><div><b>'+esc(title)+'</b><small>'+esc(text)+'</small></div></div><div class="activity-actions">'+actions+'</div></article>';
  const button=(attr,label)=>'<button type="button" class="secondary-button" '+attr+'>'+label+'</button>';
  let found=[];
  function paintAlerts(){
    const panel=$('.home-panel');if(!panel)return;
    let host=$('#extraAlerts');
    if(!host){host=document.createElement('div');host.id='extraAlerts';panel.prepend(host)}
    const s=data();
    found=duplicates(s.commitments,obligations(),setting('ignoredDuplicates')||[]);
    let html=found.map((d,i)=>card('Forse è contata due volte',
      d.type==='wedding'?d.commitment.name+' ('+when(d.commitment.dueDate)+') e '+d.wedding.name+' in Matrimonio: stesso importo, '+money(d.wedding.amount)+'.'
        :d.commitment.name+', '+money(d.commitment.amount)+': il '+when(d.commitment.dueDate)+' e il '+when(d.other.dueDate)+'.',
      button('data-dup-merge="'+i+'"','È la stessa: contala una volta')+button('data-dup-keep="'+i+'"','Sono due'))).join('');
    const last=setting('lastBackupAt'),snooze=setting('backupSnoozedUntil');
    const stale=!last||days(today(),last)>=7;
    if(s.movements.length&&stale&&!(snooze>today()))
      html+=card('Fai un backup',last?'L’ultimo è del '+when(last)+'. I dati stanno solo su questo telefono.':'I dati stanno solo su questo telefono.',
        button('data-backup','Salva ora')+button('data-backup-later','Domani'));
    host.innerHTML=html;
  }
  async function mergeDuplicate(d){
    if(!d)return;
    const c=d.commitment;
    if(d.type==='wedding'){
      const project=data().weddingProjects.find(p=>p.id===d.wedding.projectId);
      const copy=JSON.parse(JSON.stringify(project));
      const installment=copy.suppliers.find(x=>x.id===d.wedding.supplierId).installments.find(x=>x.id===d.wedding.installmentId);
      installment.due=c.dueDate;
      await FinanceDB.put('weddingProjects',copy);
      await FinanceDB.put('commitments',{...c,active:false,archived:true,note:'Doppione: resta solo in Matrimonio.'});
      document.dispatchEvent(new Event('finanze:wedding-movements-changed'));
    }else{
      const extra=d.other.liabilityId||d.other.liabilityKey?c:d.other;
      if(extra.liabilityId||extra.liabilityKey){FinanceApp.toast('Sono legate a un finanziamento: controllale in Piano');return}
      await FinanceDB.put('commitments',{...extra,active:false,archived:true,note:'Doppione archiviato.'});
    }
    changed();FinanceApp.toast('Ora è contata una volta sola');
  }

  /* ---------- Scadenze nel calendario ---------- */
  function exportCalendar(){
    const from=today(),to=shift(from,365),s=data();
    const items=[...s.commitments.filter(open).map(c=>({uid:'uscita-'+c.id,date:c.dueDate,title:'Pagare '+c.name+' · '+money(c.amount)})),
      ...obligations().map(w=>({uid:'matrimonio-'+w.supplierId+'-'+w.installmentId,date:w.dueDate,title:'Pagare '+w.name+' · '+money(w.amount)}))]
      .filter(x=>x.date>=from&&x.date<=to);
    if(!items.length){FinanceApp.toast('Non ci sono scadenze da esportare');return}
    const stamp=new Date().toISOString().replace(/[-:]|\.\d{3}/g,'');
    const url=URL.createObjectURL(new Blob([calendar(items,stamp)],{type:'text/calendar'})),a=document.createElement('a');
    a.href=url;a.download='scadenze-finanze.ics';document.body.append(a);a.click();a.remove();
    setTimeout(()=>URL.revokeObjectURL(url),30000);
    FinanceApp.toast(items.length+' scadenze pronte per il calendario');
  }

  document.addEventListener('click',async e=>{
    if(e.target.closest('[data-align]')){openAlign();return}
    if(e.target.closest('[data-calendar]')){exportCalendar();return}
    const merge=e.target.closest('[data-dup-merge]');
    if(merge){merge.disabled=true;await mergeDuplicate(found[Number(merge.dataset.dupMerge)]);return}
    const two=e.target.closest('[data-dup-keep]');
    if(two){await keep('ignoredDuplicates',[...(setting('ignoredDuplicates')||[]),found[Number(two.dataset.dupKeep)].key]);changed();return}
    if(e.target.closest('[data-backup-later]')){await keep('backupSnoozedUntil',shift(today(),1));changed()}
  });
  document.addEventListener('finanze:rendered',paintAlerts);
  document.addEventListener('DOMContentLoaded',()=>{
    const body=$('#sheetBody');
    new MutationObserver(()=>{const form=$('#movementForm',body);if(form)enhanceExpense(form)}).observe(body,{childList:true});
  });
})();
